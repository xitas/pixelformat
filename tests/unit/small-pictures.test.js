'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { SmallPictures } = loadScripts(['SmallPictures']);
const turn = () => new Promise((resolve) => setImmediate(resolve));

function start() {
  const jobs = [];
  const seen = { isFree: true, ready: 0 };
  const small = SmallPictures.create({
    make: (image, { signal }) => new Promise((resolve, reject) => jobs.push({ image, signal, resolve, reject })),
    open: async (blob) => `canvas of ${blob}`,
    canBegin: () => seen.isFree,
    onReady: () => seen.ready++,
  });
  const end = async (method = 'resolve') => {
    const { image, [method]: finish } = jobs.at(-1);
    finish(method === 'resolve' ? { blob: image.name, width: 4, height: 3, isClear: false } : new Error('No'));
    await turn();
  };
  return { small, jobs, seen, end, asked: () => jobs.map(({ image }) => image.name) };
}
const images = ['a', 'b', 'c', 'd'].map((name) => ({ name }));

test('makes one at a time, only of images in view, and each one once', async () => {
  const { small, jobs, end, asked } = start();
  small.want(images.slice(0, 3));
  small.next();
  assert.deepEqual([asked(), small.working()], [['a'], images[0]]);
  await end();
  small.want([images[3], images[0]]); // Scrolled while b is made.
  assert.deepEqual(asked(), ['a', 'b']);
  await end('reject');
  await end();
  assert.deepEqual([asked(), small.working(), jobs.some(({ signal }) => signal.aborted)], [['a', 'b', 'd'], null, false]);
  small.want(images);
  await end();
  assert.deepEqual(asked(), ['a', 'b', 'd', 'c'], 'a file that has none is not tried again');
  assert.equal(small.of(images[0]), null);
  await turn();
  assert.deepEqual(small.of(images[0]), { canvas: 'canvas of a', width: 4, height: 3, isClear: false });
  assert.equal(small.of(images[1]), null);
});

test('waits for time, and makes way at once', async () => {
  const { small, jobs, seen, end, asked } = start();
  seen.isFree = false;
  small.want(images);
  assert.deepEqual(asked(), []);
  seen.isFree = true;
  small.next();
  seen.isFree = false;
  small.stop();
  assert.equal(jobs[0].signal.aborted, true);
  await end(); // Too late.
  assert.deepEqual([asked(), seen.ready], [['a'], 0]);
  seen.isFree = true;
  small.next();
  assert.deepEqual(asked(), ['a', 'a']);
});

test('takes a copy that was made for something else', async () => {
  const { small, asked } = start();
  const copy = { canvas: 'own', width: 9, height: 9, isClear: true };
  await small.put(images[0], copy, Promise.resolve('file'));
  small.want(images.slice(0, 1));
  assert.deepEqual([asked(), small.of(images[0])], [[], copy]);
});

test('lets go of all pixels, and opens them again when needed', async () => {
  const { small, end } = start();
  small.want([images[0]]);
  await end();
  small.of(images[0]);
  await turn();
  assert.ok(small.of(images[0]));
  small.want([images[1]]);
  small.clear();
  assert.deepEqual([small.working(), small.of(images[0])], [null, null]);
  await turn();
  assert.equal(small.of(images[0]).canvas, 'canvas of a');
});
