'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Queue } = loadScripts(['Queue']);
const image = (id) => ({ id });
const turn = () => new Promise((resolve) => setImmediate(resolve));

// A queue whose work ends when the test says so.
function start({ ids = [1, 2, 3], chosen = 1, settings = { q: 1 }, ...options } = {}) {
  const jobs = [];
  const queue = Queue.create({ ...options, process: ({ id }, { q }, { signal }) => new Promise((resolve, reject) => jobs.push({ name: `${id}/${q}`, resolve, reject, signal })) });
  queue.setImages(ids.map(image), chosen);
  queue.setSettings(settings);
  queue.setActive(true);
  const end = async (method = 'resolve', name = jobs.at(-1).name) => {
    const job = jobs.findLast((each) => each.name === name);
    job[method](method === 'resolve' ? job.name : new Error(job.name));
    await turn();
  };
  const states = () => ids.map((id) => queue.entry(id)?.state);
  return { queue, end, states, jobs, started: () => jobs.map(({ name }) => name) };
}

test('works on the chosen image first, then the others one after another', async () => {
  const { queue, end, states, started } = start({ ids: [1, 2, 3, 4], chosen: 3 });
  assert.deepEqual(started(), ['3/1']);
  await end();
  assert.deepEqual(started(), ['3/1', '1/1']);
  queue.setImages([1, 2, 3, 4].map(image), 4); // Chosen while 1 is worked on.
  assert.deepEqual(states(), ['working', 'waiting', 'done', 'waiting']);
  for (let i = 0; i < 3; i++) await end();
  assert.deepEqual(started(), ['3/1', '1/1', '4/1', '2/1']);
  assert.equal(queue.entry(3).result, '3/1');
});

test('makes every result again when the settings change, and the newest win', async () => {
  const { queue, end, states, jobs, started } = start({ ids: [1, 2] });
  await end();
  queue.setSettings({ q: 2 }); // While 2 is worked on.
  assert.deepEqual(states(), ['working', 'waiting']);
  assert.equal(queue.entry(1).result, null, 'the old result is let go of at once');
  queue.setSettings({ q: 3 });
  await end('resolve', '2/1'); // The old work on 2 ends, and is of no use.
  await end('resolve', '1/2');
  assert.deepEqual(jobs.map(({ signal }) => signal.aborted), [false, true, true, false]);
  assert.deepEqual(states(), ['working', 'waiting']);
  await end();
  await end();
  assert.deepEqual(started(), ['1/1', '2/1', '1/2', '1/3', '2/3']);
  assert.deepEqual([queue.entry(1).result, queue.entry(2).result], ['1/3', '2/3']);
  queue.setSettings({ q: 3 });
  assert.deepEqual(states(), ['done', 'done'], 'the same settings change nothing');
});

test('an error stops no other image, and is tried again with new settings', async () => {
  const { queue, end, states } = start();
  await end('reject');
  await end();
  await end();
  assert.deepEqual(states(), ['failed', 'done', 'done']);
  assert.equal(queue.entry(1).error.message, '1/1');
  queue.setSettings({ q: 2 });
  assert.deepEqual(states(), ['working', 'waiting', 'waiting']);
});

test('forgets removed images, also while they are worked on', async () => {
  const { queue, end, started } = start({ ids: [1, 2] });
  queue.setImages([image(2)], 2);
  await end('resolve', '1/1');
  assert.equal(queue.entry(1), null);
  assert.deepEqual(started(), ['1/1', '2/1']);
});

test('brings finished work back, unless the settings have changed', async () => {
  const { queue, end, states, started } = start();
  const all = [1, 2, 3].map(image);
  await end();
  await end('reject');
  const saved = queue.save(); // While 3 is worked on.
  queue.setImages([], null);
  assert.deepEqual(states(), [undefined, undefined, undefined]);
  queue.restore(saved);
  queue.setImages(all, 1);
  assert.deepEqual([states(), queue.entry(1).result], [['done', 'failed', 'working'], '1/1']);
  await end();
  assert.deepEqual([states()[2], started()], ['done', ['1/1', '2/1', '3/1', '3/1']]);

  const older = queue.save();
  queue.setImages([], null);
  queue.setSettings({ q: 2 });
  queue.restore(older);
  queue.setImages(all, 1);
  assert.deepEqual(states(), ['working', 'waiting', 'waiting']);
});

test('rests while its tool is not shown', async () => {
  const { queue, end, started } = start();
  queue.setActive(false);
  await end();
  assert.deepEqual([started(), queue.entry(1).result], [['1/1'], '1/1']);
  queue.setActive(true);
  assert.deepEqual(started(), ['1/1', '2/1']);
});

test('tells when images are finished, failed or gone', async () => {
  const { queue, end } = start();
  const told = [];
  queue.whenDone([1]).then(() => told.push('one'));
  queue.whenDone().then(() => told.push('all'));
  assert.deepEqual(queue.open(), [1, 2, 3]);
  await end();
  assert.deepEqual(told, ['one']);
  await end('reject');
  assert.deepEqual(told, ['one']);
  queue.setImages([image(1), image(2)], 1);
  await turn();
  assert.deepEqual([told, queue.open()], [['one', 'all'], []]);
});

test('works on several at once, within the slots and the budget', async () => {
  const costs = { 1: 60, 2: 60, 3: 10, 4: 10, 5: 500, 6: null };
  const { queue, end, started } = start({ ids: [1, 2, 3, 4, 5, 6], slots: 2, budget: 100, costOf: ({ id }) => costs[id] });
  assert.deepEqual(started(), ['1/1'], 'the second does not fit, and the third does not overtake it');
  await end('resolve', '1/1');
  assert.deepEqual(started().slice(1), ['2/1', '3/1']);
  await end('resolve', '3/1');
  await end('resolve', '2/1');
  assert.deepEqual(started().slice(3), ['4/1'], 'the largest waits to be alone');
  await end('resolve', '4/1');
  assert.deepEqual(started().slice(4), ['5/1']);
  await end();
  assert.equal(started().length, 5, 'nothing is known of the last yet');
  costs[6] = 1;
  queue.setImages([1, 2, 3, 4, 5, 6].map(image), 1);
  assert.equal(started().at(-1), '6/1');
});

test('stops at once, keeps what is finished, and goes on', async () => {
  const { queue, end, states, jobs, started } = start({ ids: [1, 2, 3, 4], slots: 2 });
  await end('resolve', '1/1');
  const told = [];
  queue.whenDone().then(() => told.push('stopped'));
  queue.stop();
  assert.deepEqual(states(), ['done', 'waiting', 'waiting', 'waiting']);
  assert.deepEqual(jobs.map(({ signal }) => signal.aborted), [false, true, true]);
  assert.deepEqual(queue.progress(), { total: 4, waiting: 3, working: 0, done: 1, failed: 0, outdated: 0, isStopped: true, isBusy: false });
  await end('resolve', '2/1');
  assert.deepEqual([told, states()[1]], [['stopped'], 'waiting']);

  queue.want([4]); // One is wanted all the same.
  assert.deepEqual(states(), ['done', 'waiting', 'waiting', 'working']);
  await end();
  assert.deepEqual(states(), ['done', 'waiting', 'waiting', 'done']);
  queue.resume();
  assert.deepEqual(states(), ['done', 'working', 'working', 'done']);
  await end('resolve', '2/1');
  await end('resolve', '3/1');
  assert.equal(queue.entry(1).result, '1/1');
  assert.deepEqual(started(), ['1/1', '2/1', '3/1', '4/1', '2/1', '3/1']);
  assert.equal(queue.progress().isStopped, false);
  queue.stop(); // There is nothing to stop.
  queue.setSettings({ q: 2 });
  assert.deepEqual(states(), ['working', 'working', 'waiting', 'waiting']);
});

test('after a stop, new settings are for the chosen image until the work goes on', async () => {
  const { queue, end, states, started, jobs } = start({ ids: [1, 2, 3, 4], slots: 2 });
  const outdated = () => [1, 2, 3, 4].filter((id) => queue.entry(id).isOutdated);
  await end('resolve', '1/1');
  await end('resolve', '2/1');
  queue.stop();
  const saved = queue.save();
  queue.setSettings({ q: 2 });
  assert.deepEqual([states(), outdated()], [['working', 'waiting', 'waiting', 'waiting'], [1, 2]]);
  assert.ok([1, 2, 3, 4].every((id) => queue.entry(id).result === null), 'no old result is left');
  assert.deepEqual([queue.open(), queue.progress().outdated, queue.progress().isStopped], [[1], 1, true]);
  const told = [];
  queue.whenDone([1]).then(() => told.push(queue.entry(1).result));
  queue.setSettings({ q: 3 }); // While it is worked on.
  assert.equal(jobs.findLast(({ name }) => name === '1/2').signal.aborted, true);
  await end('resolve', '1/2');
  assert.deepEqual([states()[0], told], ['working', []]);
  await end('resolve', '1/3');
  assert.deepEqual([states(), outdated(), told], [['done', 'waiting', 'waiting', 'waiting'], [2], ['1/3']]);
  queue.setImages([1, 2, 3, 4].map(image), 3);
  assert.equal(states()[2], 'waiting', 'choosing another begins nothing');

  // Images that come back are still stopped, and never with older results.
  queue.setImages([], null);
  queue.restore(saved);
  queue.setImages([1, 2, 3, 4].map(image), 3);
  assert.deepEqual([states(), outdated(), queue.entry(2).result], [Array(4).fill('waiting'), [1, 2], null]);
  queue.resume();
  for (const name of ['3/3', '1/3', '2/3', '4/3']) await end('resolve', name);
  assert.deepEqual([1, 2, 3, 4].map((id) => queue.entry(id).result), ['1/3', '2/3', '3/3', '4/3']);
  assert.deepEqual([outdated(), queue.progress().isStopped, started().length], [[], false, 10]);
});

test('tries an image again on its own after a crash, once', async () => {
  const { queue, end, states, started } = start({ ids: [1, 2, 3, 4], slots: 2, canRetry: ({ message }) => message.startsWith('2') });
  await end('reject', '2/1');
  assert.deepEqual(states(), ['working', 'waiting', 'waiting', 'waiting'], 'nothing new begins beside it');
  await end('resolve', '1/1');
  assert.deepEqual(states(), ['done', 'working', 'waiting', 'waiting']);
  await end('reject', '2/1');
  assert.deepEqual(states(), ['done', 'failed', 'working', 'working']);
  assert.deepEqual(started(), ['1/1', '2/1', '2/1', '3/1', '4/1']);
  await end('reject', '3/1');
  assert.equal(states()[2], 'failed', 'other errors are final');
  queue.want([2, 3]);
  assert.deepEqual(states(), ['done', 'working', 'waiting', 'working']);
});

test('a lazy queue works on the chosen image only, until the others are wanted', async () => {
  const { queue, end, states, started } = start({ isLazy: true, slots: 2 });
  assert.deepEqual([started(), queue.open()], [['1/1'], [1]]);
  await end();
  assert.deepEqual([states(), queue.isPaused(2)], [['done', 'waiting', 'waiting'], false]);
  assert.deepEqual(queue.progress(), { total: 1, waiting: 2, working: 0, done: 1, failed: 0, outdated: 0, isStopped: false, isBusy: false });
  queue.setImages([1, 2, 3].map(image), 3);
  assert.deepEqual(started(), ['1/1', '3/1']);
  queue.setSettings({ q: 2 }); // Also for those that were made.
  assert.deepEqual([states(), started().at(-1)], [['waiting', 'waiting', 'working'], '3/2']);
  queue.wantAll();
  assert.deepEqual([queue.open(), queue.progress().total], [[1, 2, 3], 3]);
  for (const name of ['3/2', '1/2', '2/2']) await end('resolve', name);
  assert.deepEqual([states(), queue.progress().isBusy], [['done', 'done', 'done'], false]);
});

test('a lazy queue goes on after a stop with what it was at, and new settings end that', async () => {
  const { queue, end, states } = start({ isLazy: true, ids: [1, 2, 3] });
  await end();
  queue.wantAll();
  queue.stop();
  assert.deepEqual([states(), queue.isPaused(2), queue.progress().isStopped, queue.progress().total], [['done', 'waiting', 'waiting'], true, true, 3]);
  queue.setImages([1, 2, 3].map(image), 2);
  assert.deepEqual(states(), ['done', 'waiting', 'waiting'], 'choosing it does not go on');
  queue.resume();
  await end();
  await end();
  assert.deepEqual([states(), queue.progress().isStopped], [['done', 'done', 'done'], false]);
  queue.setSettings({ q: 2 });
  queue.wantAll();
  queue.stop();
  queue.setSettings({ q: 3 });
  assert.deepEqual([states(), queue.progress().isStopped, queue.open()], [['waiting', 'working', 'waiting'], false, [2]]);
});

test('makes the result of one image again', async () => {
  for (const isLazy of [false, true]) {
    const { queue, end, states, jobs, started } = start({ isLazy, ids: [1, 2] });
    queue.renew(1); // While it is worked on.
    assert.deepEqual([started(), jobs[0].signal.aborted], [['1/1', '1/1'], true]);
    await end();
    if (!isLazy) await end();
    queue.renew(1);
    assert.deepEqual([states(), queue.entry(1).result, queue.entry(1).isOutdated], [['working', isLazy ? 'waiting' : 'done'], null, true]);
    await end('resolve', '1/1');
    if (isLazy) {
      queue.renew(2); // Not chosen, so nobody waits for it.
      assert.deepEqual(states(), ['done', 'waiting']);
    }
    queue.renew(9);
  }
  // After a stop as well.
  const { queue, states } = start();
  queue.stop();
  queue.renew(1);
  assert.deepEqual(states(), ['working', 'waiting', 'waiting']);
});

test('a queue that gives way stops other work for the chosen image, and does it later', async () => {
  const { queue, end, states, jobs, started } = start({ ids: [1, 2, 3, 4, 5], slots: 2, givesWay: true });
  const choose = (id) => queue.setImages([1, 2, 3, 4, 5].map(image), id);
  assert.deepEqual(started(), ['1/1', '2/1']);
  choose(4);
  assert.deepEqual(started(), ['1/1', '2/1', '4/1']);
  assert.deepEqual(states(), ['working', 'waiting', 'waiting', 'working', 'waiting']);
  assert.deepEqual(jobs.map(({ signal }) => signal.aborted), [false, true, false]);
  choose(5); // Quickly after it.
  choose(1); // Has never stopped.
  assert.deepEqual(states(), ['working', 'waiting', 'waiting', 'waiting', 'working']);
  for (const name of ['1/1', '5/1', '2/1', '3/1', '4/1']) await end('resolve', name);
  assert.deepEqual(states(), Array(5).fill('done'));
});
