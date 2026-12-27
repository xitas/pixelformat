'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts, readFixture } = require('./helpers.js');

const { Images } = loadScripts(['SvgFile', 'Formats', 'Images']);
const names = (images) => images.all().map(({ name }) => name);

test('chooses the first image, and the next one in the place of a removed one', () => {
  let changes = 0;
  const images = Images.create(() => changes++);
  const [a, b, c] = images.add(['a', 'b', 'c'].map((name) => new File(['x'], name)));
  assert.equal(images.chosen(), a);
  images.choose(b.id);
  images.add([new File(['x'], 'd')]);
  assert.equal(images.chosen(), b, 'adding more keeps the choice');
  images.remove(b.id);
  assert.equal(images.chosen(), c);
  images.remove(a.id);
  assert.equal(images.chosen(), c);
  images.choose(images.all().at(-1).id);
  images.remove(images.chosen().id);
  assert.equal(images.chosen(), c, 'the last one has none after it');
  assert.equal(changes, 7);
  images.clear();
  assert.deepEqual([images.chosen(), names(images)], [null, []]);
});

test('brings removed images back, in order and with the choice', () => {
  const images = Images.create();
  images.add(['a', 'b', 'c'].map((name) => new File(['x'], name)));
  images.choose(images.all()[1].id);
  const saved = images.save();
  images.remove(images.chosen().id);
  images.clear();
  images.restore(saved);
  assert.deepEqual([names(images), images.chosen().name], [['a', 'b', 'c'], 'b']);
});

test('learns the type from the bytes and the rest from a result', async () => {
  let tell;
  const told = new Promise((resolve) => (tell = resolve));
  const images = Images.create(() => images.all()[0].type && tell());
  const [image] = images.add([new File([readFixture('photo.jpg')], 'wrong.png')]);
  await told;
  assert.equal(image.type, 'jpeg');
  images.learn(image, { original: { width: 16, height: 32 }, metadata: { hasLocation: true }, notes: [{ code: 'animated' }], thumbnail: 'picture' });
  assert.deepEqual([image.facts, image.thumbnail], [{ width: 16, height: 32, metadata: { hasLocation: true }, isAnimated: true }, 'picture']);
  images.learn(image, {});
  assert.equal(image.facts.width, 16);
});
