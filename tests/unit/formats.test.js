'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts, readFixture } = require('./helpers.js');
const { chunk, png, picture, riff, riffChunk } = require('../../tools/make-fixtures.js');

const { Formats, Support } = loadScripts(['SvgFile', 'Formats', 'Support']);
const ascii = (text) => new Uint8Array(Buffer.from(text, 'latin1'));
const FIXTURES = {
  'alpha.png': ['png', 32, 16], 'photo.jpg': ['jpeg', 32, 16], 'progressive.jpg': ['jpeg', 32, 16], 'truncated.jpg': ['jpeg', 32, 16],
  'hostile-exif.jpg': ['jpeg', 32, 16], 'animated.gif': ['gif', 32, 16], 'lossy.webp': ['webp', 32, 16], 'lossless.webp': ['webp', 32, 16],
  '24-bit.bmp': ['bmp', 32, 16], '32-bit.bmp': ['bmp', 32, 16], 'sizes.ico': ['ico', 48, 48], 'picture.tif': ['tiff', 32, 16], 'tiff-rgb-lzw.tif': ['tiff', 35, 21], 'sized.svg': ['svg'], 'unsized.svg': ['svg'],
};

test('knows every fixture and its size by its bytes', () => {
  for (const [name, [type, width, height]] of Object.entries(FIXTURES)) {
    const bytes = readFixture(name);
    assert.deepEqual(Formats.detect(bytes), { type }, name);
    if (width) assert.deepEqual(Formats.dimensions(bytes, type), { width, height }, name);
  }
});

test('knows the formats without a fixture', () => {
  const sample = (type) => new Uint8Array(Buffer.from(Support.SAMPLES[type], 'base64'));
  assert.equal(Formats.detect(sample('avif')).type, 'avif');
  assert.deepEqual(Formats.dimensions(sample('avif'), 'avif'), { width: 2, height: 2 });
  assert.equal(Formats.detect(sample('jxl')).type, 'jxl');
  assert.equal(Formats.detect(sample('heic')).type, 'heic');
  assert.deepEqual(Formats.dimensions(sample('heic'), 'heic'), { width: 64, height: 64 });
  assert.equal(Formats.detect(ascii('\0\0\0\x0cJXL \r\n\x87\n')).type, 'jxl');
  const boxes = (...brands) => ascii(`\0\0\0${String.fromCharCode(12 + brands.length * 4)}ftyp${brands[0]}\0\0\0\0${brands.slice(1).join('')}`);
  assert.equal(Formats.detect(boxes('heic', 'mif1')).type, 'heic');
  assert.equal(Formats.detect(boxes('mif1', 'heic')).type, 'heic');
  assert.equal(Formats.detect(boxes('mif1', 'avif')).type, 'avif');
  assert.equal(Formats.isAnimated(boxes('avis', 'avif'), 'avif'), true);
  const cursor = readFixture('sizes.ico');
  cursor[2] = 2;
  assert.equal(Formats.detect(cursor).type, 'ico');
});

test('names what a file is when it is no image', () => {
  const messageFor = (bytes) => {
    try {
      return Formats.identify(bytes);
    } catch (error) {
      assert.ok(error instanceof Formats.ImageError);
      return error.message;
    }
  };
  assert.equal(messageFor(ascii('%PDF-1.7')), 'This file is not an image, but a PDF document.');
  assert.equal(messageFor(ascii('\0\0\0\x18ftypisom\0\0\0\0isommp42')), 'This file is not an image, but a video.');
  assert.equal(messageFor(ascii('<!DOCTYPE html><title>x</title><svg></svg>')), 'This file is not an image, but a web page.');
  assert.equal(messageFor(ascii('PK\x03\x04')), 'This file is not an image, but a ZIP archive or an Office document.');
  assert.equal(messageFor(new Uint8Array()), 'This file is empty.');
  for (const text of ['hello', 'BM is not enough, there are more letters here', '<svgx>', '<p><svg></p>', '\0\0\x01\0']) assert.equal(messageFor(ascii(text)), 'This file is not an image of a known format.', text);
});

test('finds the end of a file that was cut off', () => {
  for (const [name, [type]] of Object.entries(FIXTURES)) assert.equal(Formats.isCutOff(readFixture(name), type), name === 'truncated.jpg', name);
  for (const name of ['alpha.png', 'lossless.webp']) assert.equal(Formats.isCutOff(readFixture(name).subarray(0, 200), FIXTURES[name][0]), true, name);
  const withTail = new Uint8Array(Buffer.concat([readFixture('photo.jpg'), Buffer.alloc(100)]));
  assert.equal(Formats.isCutOff(withTail, 'jpeg'), false, 'more after the end is harmless');
});

test('knows animated images', () => {
  for (const [name, [type]] of Object.entries(FIXTURES)) assert.equal(Formats.isAnimated(readFixture(name), type), name === 'animated.gif', name);
  assert.equal(Formats.isAnimated(png(picture(), chunk('acTL', Buffer.alloc(8))), 'png'), true);
  assert.equal(Formats.isAnimated(riff(riffChunk('VP8X', Buffer.alloc(10)), riffChunk('ANIM', Buffer.alloc(6))), 'webp'), true);
});

test('chooses the largest image of an icon and none outside the file', () => {
  const bytes = readFixture('sizes.ico');
  const icon = Formats.largestIcon(bytes);
  assert.deepEqual([icon.isPng, icon.entry[0]], [true, 48]);
  new DataView(bytes.buffer).setUint32(6 + 16 + 12, 0xfffffff0, true);
  assert.equal(Formats.largestIcon(bytes).entry[0], 32);
});
