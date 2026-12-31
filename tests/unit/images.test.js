'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts, readFixture } = require('./helpers.js');

const { Images } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Images']);
const item = (name) => ({ file: new File(['x'], name) });
const names = (images) => images.all().map(({ name }) => name);

test('chooses the first image, and the next one in the place of a removed one', () => {
  let changes = 0;
  const images = Images.create(() => changes++);
  const [a, b, c] = images.add(['a', 'b', 'c'].map(item));
  assert.equal(images.chosen(), a);
  images.choose(b.id);
  images.add([item('d')]);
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

test('shows no name backwards or on two lines', () => {
  const images = Images.create();
  images.add([{ file: new File(['x'], 'photo\u202egnp.exe\n.png'), folder: 'a\u2066b' }, item('ملف.png'), item('')]);
  assert.deepEqual(names(images), ['photo_gnp.exe_.png', 'ملف.png', 'image']);
  assert.equal(images.all()[0].folder, 'a_b');
});

test('brings removed images back, in order and with the choice', () => {
  const images = Images.create();
  images.add(['a', 'b', 'c'].map(item));
  images.choose(images.all()[1].id);
  const saved = images.save();
  images.remove(images.chosen().id);
  images.clear();
  images.restore(saved);
  assert.deepEqual([names(images), images.chosen().name], [['a', 'b', 'c'], 'b']);
});

test('removes several at once, and keeps those that were added before they come back', () => {
  const images = Images.create();
  const [a, b, c, d] = images.add(['a', 'b', 'c', 'd'].map(item));
  images.choose(b.id);
  const saved = images.save();
  images.remove(b.id, c.id);
  assert.deepEqual([names(images), images.chosen()], [['a', 'd'], d]);
  images.add([item('e')]);
  images.restore(saved);
  assert.deepEqual([names(images), images.chosen()], [['a', 'b', 'c', 'd', 'e'], b]);
  images.choose(d.id);
  images.remove(c.id, d.id, images.all().at(-1).id);
  assert.equal(images.chosen(), b, 'the nearest one before it');
  images.remove(a.id, b.id);
  assert.equal(images.chosen(), null);
});

test('learns the type from the bytes and the rest from a result', async () => {
  let tell;
  const told = new Promise((resolve) => (tell = resolve));
  const images = Images.create(() => images.all()[0].type && tell());
  const [image] = images.add([{ file: new File([readFixture('photo.jpg')], 'wrong.png') }]);
  await told;
  assert.deepEqual([image.type, image.pixels, image.folder], ['jpeg', 32 * 16, '']);
  images.learn(image, { original: { width: 16, height: 32 }, metadata: { hasLocation: true }, notes: [{ code: 'animated' }], thumbnail: 'picture' });
  assert.deepEqual([image.facts, image.thumbnail], [{ width: 16, height: 32, metadata: { hasLocation: true }, isAnimated: true }, 'picture']);
  images.learn(image, {});
  assert.equal(image.facts.width, 16);
});

test('tells from the first bytes how large an image is', async () => {
  const { look } = Images;
  assert.deepEqual(await look(new File([readFixture('alpha.png')], 'a')), { type: 'png', pixels: 32 * 16, sides: { width: 32, height: 16 } });
  // Upright, as it is shown.
  assert.deepEqual(await look(new File([readFixture('photo.jpg')], 'a')), { type: 'jpeg', pixels: 32 * 16, sides: { width: 16, height: 32 } });
  assert.deepEqual(await look(new File(['x'], 'a.png')), { type: null, pixels: 0, sides: null });
  const cut = new File([readFixture('photo.jpg').subarray(0, 40)], 'a');
  assert.deepEqual(await look(cut), { type: 'jpeg', pixels: 160, sides: null }, 'a guess where the size is not at the start');
  const tiff = readFixture('picture.tif'); // Its directory is moved to the end.
  const start = 100_000;
  const moved = new Uint8Array(start + tiff.length);
  moved.set(tiff.subarray(0, 8));
  moved.set(tiff.subarray(8), start);
  new DataView(moved.buffer).setUint32(4, start);
  assert.deepEqual(await look(new File([moved], 'a')), { type: 'tiff', pixels: 32 * 16, sides: { width: 32, height: 16 } });
  assert.deepEqual(await look({ slice: () => ({ arrayBuffer: () => Promise.reject(new Error('gone')) }) }), { type: null, pixels: 0, sides: null });
  const images = Images.create();
  const [known] = images.add([{ file: new File(['x'], 'a.png'), folder: 'b/c', type: 'png', pixels: 7 }]);
  assert.deepEqual([known.folder, known.type, known.pixels], ['b/c', 'png', 7]);
});
