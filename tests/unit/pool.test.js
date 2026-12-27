'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Pool } = loadScripts(['SvgFile', 'Formats', 'Pool']);
const turn = () => new Promise((resolve) => setImmediate(resolve));

// A pool whose workers answer when the test says so.
function start({ size = 2, makes = () => true, restMs = 0 } = {}) {
  const workers = [];
  const pool = Pool.create({
    size,
    restMs,
    async makeWorker() {
      if (!makes(workers.length)) return null;
      const worker = {
        jobs: [],
        isEnded: false,
        postMessage: ({ id, job }) => worker.jobs.push({ id, job }),
        terminate: () => (worker.isEnded = true),
        async answer(message = {}) {
          worker.onmessage({ data: { id: worker.jobs.at(-1).id, result: `${worker.jobs.at(-1).job}!`, ...message } });
          await turn();
        },
      };
      workers.push(worker);
      return worker;
    },
  });
  const log = [];
  const run = (job, options) => pool.run(job, options).then((result) => log.push(result), (error) => log.push(error.code ?? error));
  return { run, workers, log, jobs: () => workers.map(({ jobs }) => jobs.map(({ job }) => job)) };
}

test('gives each worker one job at a time, in order, with urgent ones first', async () => {
  const { run, workers, log, jobs } = start();
  for (const job of ['a', 'b', 'c', 'd']) run(job);
  run('now', { isUrgent: true });
  await turn();
  assert.deepEqual(jobs(), [['now'], ['a']], 'no more workers than allowed');
  await workers[1].answer();
  await workers[0].answer();
  await workers[0].answer({ error: { code: 'damaged' } });
  assert.deepEqual([jobs(), log], [[['now', 'c', 'd'], ['a', 'b']], ['a!', 'now!', 'damaged']]);
});

test('a worker that crashes is replaced, and only its job fails', async () => {
  const { run, workers, log, jobs } = start();
  for (const job of ['a', 'b', 'c']) run(job);
  await turn();
  workers[0].onerror({});
  await turn();
  assert.deepEqual([log, workers.map(({ isEnded }) => isEnded), jobs()], [['crashed'], [true, false, false], [['a'], ['b'], ['c']]]);
  await workers[2].answer();
  await workers[1].answer();
  assert.deepEqual(log, ['crashed', 'c!', 'b!']);
});

test('stopping ends the work at once, begun or not', async () => {
  const { run, workers, log, jobs } = start({ size: 1 });
  const [first, second] = [new AbortController(), new AbortController()];
  run('a', { signal: first.signal });
  run('b', { signal: second.signal });
  run('c');
  await turn();
  second.abort();
  first.abort();
  await turn();
  assert.deepEqual([log, workers[0].isEnded, jobs()], [['stopped', 'stopped'], true, [['a'], ['c']]]);
  await workers[1].answer();
  first.abort();
  run('d', { signal: first.signal });
  await turn();
  assert.deepEqual(log, ['stopped', 'stopped', 'c!', 'stopped']);
});

test('leaves the work to the page where there are no workers', async () => {
  const none = start({ makes: () => false });
  none.run('a');
  none.run('b');
  await turn();
  assert.deepEqual(none.log, [null, null]);
  const one = start({ makes: (count) => count === 0 });
  one.run('a');
  one.run('b');
  await turn();
  await one.workers[0].answer();
  await one.workers[0].answer();
  assert.deepEqual(one.log, ['a!', 'b!']);
});

test('ends all resting workers but one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { run, workers, log } = start({ restMs: 100 });
  run('a');
  run('b');
  await turn();
  await workers[0].answer();
  t.mock.timers.tick(100);
  assert.ok(workers.every(({ isEnded }) => !isEnded));
  await workers[1].answer();
  t.mock.timers.tick(100);
  assert.equal(workers.filter(({ isEnded }) => isEnded).length, 1);
  run('c');
  run('d');
  await turn();
  assert.equal(workers.length, 3);
  assert.equal(log.length, 2);
});

test('works on less at once on small devices', () => {
  const cases = [
    [{ cores: 12, memory: 8 }, 4, 100], [{ cores: 12, memory: 32 }, 4, 100], [{ cores: 4, memory: 8 }, 3, 100], [{ cores: 1, memory: 8 }, 1, 100],
    [{ cores: 12 }, 3, 60], [{ cores: 3 }, 2, 60], [{ cores: 0 }, 1, 60], [{ cores: 8, memory: 8, isPhone: true }, 2, 50],
    [{ cores: 8, isPhone: true }, 2, 50], [{ cores: 8, memory: 4 }, 2, 50], [{ cores: 8, memory: 2, isPhone: true }, 1, 25],
  ];
  for (const [device, workers, megapixels] of cases) assert.deepEqual(Pool.capacity({ isPhone: false, memory: undefined, ...device }), { workers, megapixels }, JSON.stringify(device));
});

test('knows phones and tablets, also those that say they are Macs', () => {
  const { isPhone } = Pool;
  const safari = (device) => `Mozilla/5.0 (${device}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0`;
  const iPhone = 'iPhone; CPU iPhone OS 18_7 like Mac OS X';
  const mac = 'Macintosh; Intel Mac OS X 10_15_7';
  const cases = [
    [`${safari(iPhone)} Mobile/15E148 Safari/604.1`, 5, true],
    [`${safari(iPhone)} CriOS/140.0 Mobile/15E148 Safari/604.1`, 5, true],
    [`${safari(mac)} Safari/605.1.15`, 5, true], // An iPad, or an iPhone with desktop pages.
    [`${safari(mac)} Safari/605.1.15`, 0, false],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 5, true],
    ['Mozilla/5.0 (Android 15; Tablet; rv:145.0) Gecko/145.0 Firefox/145.0', 5, true],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 10, false],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0', 0, false],
  ];
  for (const [userAgent, maxTouchPoints, expected] of cases) assert.equal(isPhone({ userAgent, maxTouchPoints }), expected, `${userAgent} ${maxTouchPoints}`);
});
