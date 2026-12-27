'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Queue } = loadScripts(['Queue']);
const image = (id) => ({ id });
const turn = () => new Promise((resolve) => setImmediate(resolve));

// A queue whose work ends when the test says so.
function start({ ids = [1, 2, 3], chosen = 1, settings = { q: 1 } } = {}) {
  const jobs = [];
  const queue = Queue.create({ process: ({ id }, { q }) => new Promise((resolve, reject) => jobs.push({ name: `${id}/${q}`, resolve, reject })) });
  queue.setImages(ids.map(image), chosen);
  queue.setSettings(settings);
  queue.setActive(true);
  const end = async (method = 'resolve') => {
    const job = jobs.at(-1);
    job[method](method === 'resolve' ? job.name : new Error(job.name));
    await turn();
  };
  const states = () => ids.map((id) => queue.entry(id)?.state);
  return { queue, end, states, started: () => jobs.map(({ name }) => name) };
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
  const { queue, end, states, started } = start({ ids: [1, 2] });
  await end();
  queue.setSettings({ q: 2 }); // While 2 is worked on.
  assert.deepEqual(states(), ['waiting', 'waiting']);
  assert.equal(queue.entry(1).result, null, 'the old result is let go of at once');
  queue.setSettings({ q: 3 });
  await end(); // The old work on 2 ends, and is of no use.
  assert.deepEqual(states(), ['working', 'waiting']);
  await end();
  await end();
  assert.deepEqual(started(), ['1/1', '2/1', '1/3', '2/3']);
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
  await end();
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
  assert.deepEqual([states(), queue.entry(1).result], [['done', 'failed', 'waiting'], '1/1']);
  await end(); // The work on 3 from before, which is of no use, and then again.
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
