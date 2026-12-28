'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Colors } = loadScripts(['Colors']);

// RGBA of each pixel of a picture.
function draw(width, height, at) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) data.set(at(x, y), i);
  return data;
}
const restore = ({ palette, indices }) => Uint8Array.from({ length: indices.length * 4 }, (_, i) => palette[indices[i >> 2] * 4 + (i % 4)]);
const smooth = draw(128, 128, (x, y) => [x * 2, y * 2, (x + y) >> 1, 255]);

// The mean difference on black and on white, by its definition.
function differenceOf(before, after) {
  let sum = 0;
  for (let i = 0; i < before.length; i += 4) {
    for (const back of [0, 255]) {
      [0.3, 0.55, 0.15].forEach((share, j) => {
        const seen = (data) => (data[i + j] * data[i + 3] + back * (255 - data[i + 3])) / 255;
        sum += (share * (seen(before) - seen(after)) ** 2) / 2;
      });
    }
  }
  return Math.sqrt(sum / (before.length / 4));
}

test('up to 256 colors stay exactly as they are, also those that can’t be seen', () => {
  for (const count of [1, 2, 200, 256]) {
    const data = draw(64, 8, (x, y) => [((y * 64 + x) % count), 7, 9, ((y * 64 + x) % count) % 3 ? 255 : (x % 2) * 0]);
    const result = Colors.exact(data);
    assert.equal(result.palette.length, count * 4);
    assert.deepEqual(restore(result), data);
    const alphas = [...result.palette].filter((_, i) => i % 4 === 3);
    assert.deepEqual(alphas, [...alphas].sort((a, b) => a - b), 'clear ones first');
  }
  assert.equal(Colors.exact(draw(257, 1, (x) => [x % 256, x >> 8, 0, 255])), null);
});

test('more colors become 256 at most, near to what they were', () => {
  const image = Colors.prepare(smooth, 128, 128);
  let last = 0;
  for (const count of [256, 64, 16, 4]) {
    const palette = Colors.choose(image, count);
    assert.ok(palette.length / 4 <= count && palette.length / 4 > count * 0.8, `${palette.length / 4} of ${count}`);
    const result = Colors.apply(image, palette);
    const really = differenceOf(smooth, restore(result));
    assert.ok(result.difference >= really - 0.01 && really > last, `${result.difference}, ${really}`);
    last = really;
  }
  const few = Colors.apply(image, Colors.choose(image, 256));
  assert.ok(few.difference < 6, `${few.difference}`);
});

test('each pixel gets the nearest color there is', () => {
  const image = Colors.prepare(smooth, 128, 128);
  const { palette, indices } = Colors.apply(image, Colors.choose(image, 40));
  for (let i = 0; i < indices.length; i += 97) {
    const own = smooth.subarray(i * 4, i * 4 + 4);
    const distances = Array.from({ length: palette.length / 4 }, (_, j) => differenceOf(own, palette.subarray(j * 4, j * 4 + 4)));
    assert.ok(distances[indices[i]] <= Math.min(...distances) + 1e-4);
  }
});

test('opaque stays opaque, clear stays clear, and what is between stays between', () => {
  const data = draw(120, 120, (x, y) => [x * 2, y * 2, 90, x < 40 ? 255 : x < 80 ? 0 : 1 + ((x + y) % 254)]);
  const image = Colors.prepare(data, 120, 120);
  for (const isDithered of [false, true]) {
    for (const count of [256, 12]) {
      const after = restore(Colors.apply(image, Colors.choose(image, count), isDithered));
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] === 255 || data[i] === 0) assert.equal(after[i], data[i]);
        else assert.ok(after[i] > 0 && after[i] < 255);
      }
    }
  }
  assert.equal(Colors.choose(image, 2), null); // Too few for the three.
});

test('pictures with very many colors are counted in groups', () => {
  const [width, height] = [400, 300];
  const data = draw(width, height, (x, y) => [x % 256, y % 256, (x * 7 + y * 13 + (x >> 8) * 50) % 256, 255]);
  assert.ok(new Set(new Uint32Array(data.buffer)).size > 65_536);
  const image = Colors.prepare(data, width, height);
  assert.ok(image.items.length < 32_769);
  const { palette, difference } = Colors.apply(image, Colors.choose(image, 256));
  assert.equal(palette.length, 1024);
  assert.ok(difference < 16, `${difference}`);
});

test('a difference that is too large gives nothing, and a small one takes fewer colors', () => {
  const image = Colors.prepare(smooth, 128, 128);
  const { difference } = Colors.apply(image, Colors.choose(image, 256));
  assert.equal(Colors.reduce(image, { difference: difference * 0.99 }), null);
  assert.equal(Colors.reduce(image, { difference: difference * 1.01 }).palette.length, 1024);
  const [some, few] = [4, 12].map((times) => Colors.reduce(image, { difference: difference * times }));
  assert.ok(some.difference <= difference * 4 && few.difference <= difference * 12);
  assert.ok(few.palette.length < some.palette.length && some.palette.length < 1024);
});

test('a small part that would look wrong counts, however large the picture', () => {
  // One corner has all the colors, and the rest is white.
  const data = draw(512, 512, (x, y) => (x < 32 && y < 32 ? [x * 8, y * 8, (x * y) % 256, 255] : [255, 255, 255, 255]));
  const image = Colors.prepare(data, 512, 512);
  const result = Colors.apply(image, Colors.choose(image, 16));
  assert.ok(result.difference > differenceOf(data, restore(result)) * 3);
});

test('dithering keeps the mean of an area, and leaves exact colors alone', () => {
  const gray = draw(64, 64, () => [100, 100, 100, 255]);
  const palette = Uint8Array.from([0, 0, 0, 255, 200, 200, 200, 255]);
  const share = (result) => result.indices.reduce((sum, value) => sum + value, 0) / result.indices.length;
  const image = Colors.prepare(gray.map((value, i) => (i % 4 === 3 ? 255 : 103)), 64, 64);
  assert.equal(share(Colors.apply(image, Uint8Array.from([95, 95, 95, 255, 111, 111, 111, 255]), false)) % 1, 0);
  assert.ok(Math.abs(share(Colors.apply(image, Uint8Array.from([95, 95, 95, 255, 111, 111, 111, 255]), true)) - 0.5) < 0.03);
  const exact = Colors.apply(Colors.prepare(draw(64, 64, (x) => (x % 2 ? [0, 0, 0, 255] : [200, 200, 200, 255])), 64, 64), palette, true);
  assert.ok(exact.indices.every((value, i) => value === 1 - (i % 2)));
});

test('gives the same result every time', () => {
  const make = () => {
    const image = Colors.prepare(smooth.slice(), 128, 128);
    return Colors.reduce(image, { difference: 20, isDithered: true });
  };
  assert.deepEqual(make(), make());
});

test('very small pictures work too', () => {
  for (const [width, height] of [[1, 1], [1, 300], [300, 1]]) {
    const image = Colors.prepare(draw(width, height, (x, y) => [x % 256, y % 256, (x + y) >> 1, 255]), width, height);
    const { indices } = Colors.reduce(image, { difference: 50, isDithered: true });
    assert.equal(indices.length, width * height);
  }
});
