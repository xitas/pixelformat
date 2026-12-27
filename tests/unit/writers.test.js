'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { loadScripts, readFixture } = require('./helpers.js');
const { readBmp, readTiff, readIco } = require('../read-images.js');

const { Writers } = loadScripts(['Writers']);
// An odd width, for the padding of rows, and a different color everywhere.
const image = { width: 5, height: 3, data: Uint8ClampedArray.from({ length: 60 }, (_, i) => i * 4) };
const pixel = (x, y) => [...image.data.subarray((y * 5 + x) * 4, (y * 5 + x) * 4 + 4)];

function checkPixels(read, change = (rgba) => rgba) {
  assert.deepEqual([read.width, read.height], [5, 3]);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 5; x++) assert.deepEqual(read.at(x, y), change(pixel(x, y)), `${x}, ${y}`);
}

test('BMP with 24 bits', () => {
  const bytes = Writers.bmp(image);
  assert.equal(bytes.length, 54 + 16 * 3);
  assert.deepEqual([...bytes.subarray(0, 30)], [0x42, 0x4d, 102, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, 40, 0, 0, 0, 5, 0, 0, 0, 3, 0, 0, 0, 1, 0, 24, 0]);
  assert.deepEqual([...bytes.subarray(54, 57)], pixel(0, 2).slice(0, 3).reverse(), 'the last row comes first, blue first');
  checkPixels(readBmp(bytes), ([r, g, b]) => [r, g, b, 255]);
});

test('BMP with opacity', () => {
  const bytes = Writers.bmp(image, { hasAlpha: true });
  assert.equal(bytes.length, 122 + 60);
  assert.equal(Buffer.from(bytes.subarray(70, 74)).toString(), 'BGRs');
  checkPixels(readBmp(bytes));
});

test('BMP files are the same as those made another way', () => {
  for (const [name, hasAlpha] of [['24-bit.bmp', false], ['32-bit.bmp', true]]) {
    const read = readBmp(readFixture(name));
    const data = Uint8ClampedArray.from({ length: 32 * 16 * 4 }, (_, i) => read.at((i >> 2) % 32, i >> 7)[i % 4]);
    assert.deepEqual(Buffer.from(Writers.bmp({ width: 32, height: 16, data }, { hasAlpha })), Buffer.from(readFixture(name)));
  }
});

test('TIFF, plain and compressed', () => {
  const plain = Writers.tiff(image);
  assert.deepEqual([...plain.subarray(0, 10)], [0x49, 0x49, 42, 0, 8, 0, 0, 0, 14, 0]);
  assert.equal(readTiff(plain).compression, 1);
  checkPixels(readTiff(plain));
  const packed = readTiff(Writers.tiff(image, zlib.deflateSync(image.data)));
  assert.equal(packed.compression, 8);
  checkPixels(packed);
});

test('ICO with PNG images, from small to large', () => {
  const images = [256, 16, 48].map((size) => ({ size, png: Uint8Array.from({ length: size / 4 }, () => size / 16) }));
  const bytes = Writers.ico(images);
  assert.deepEqual([...bytes.subarray(0, 22)], [0, 0, 1, 0, 3, 0, 16, 16, 0, 0, 1, 0, 32, 0, 4, 0, 0, 0, 54, 0, 0, 0]);
  assert.equal(bytes[6 + 32], 0, '256 is written as 0');
  assert.deepEqual(readIco(bytes).map(({ size, bytes: png }) => [size, png.length, png[0]]), [[16, 4, 1], [48, 12, 3], [256, 64, 16]]);
});
