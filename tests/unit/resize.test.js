'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Decode, Resize } = loadScripts(['SvgFile', 'Formats', 'Support', 'Decode', 'Resize']);
const size = (options, width = 400, height = 200) => Object.values(Resize.size(width, height, options));

test('sizes by width, height, percent and both', () => {
  assert.deepEqual(size(), [400, 200]);
  assert.deepEqual(size({ width: 100 }), [100, 50]);
  assert.deepEqual(size({ height: 100 }), [200, 100]);
  assert.deepEqual(size({ percent: 25 }), [100, 50]);
  assert.deepEqual(size({ width: 100, height: 100 }), [100, 50], 'fits within');
  assert.deepEqual(size({ width: 300, height: 50 }), [100, 50], 'fits within');
  assert.deepEqual(size({ width: 100, height: 100, keepRatio: false }), [100, 100]);
  assert.deepEqual(size({ width: 100, keepRatio: false }), [100, 50]);
  assert.deepEqual(size({ width: 1 }, 5000, 3), [1, 1]);
});

test('gets larger only when asked', () => {
  assert.deepEqual(size({ width: 800 }), [400, 200]);
  assert.deepEqual(size({ percent: 200 }), [400, 200]);
  assert.deepEqual(size({ width: 800, height: 100, keepRatio: false }), [400, 100]);
  assert.deepEqual(size({ width: 800, upscale: true }), [800, 400]);
  assert.deepEqual(size({ width: 800, height: 800, upscale: true }), [800, 400]);
});

test('refuses sizes that are none', () => {
  for (const bad of [{ width: 0 }, { height: -1 }, { percent: NaN }, { width: Infinity }, { width: '5' }]) assert.throws(() => size(bad), { code: 'bad-size' });
});

test('refuses files that are too large before reading them', () => {
  const MB = 1024 * 1024;
  Decode.checkFile(200 * MB, 'jpeg');
  assert.throws(() => Decode.checkFile(200 * MB + 1, 'jpeg'), { code: 'too-large', message: 'This file has 201 MB. Files can have up to 200 MB.' });
  assert.throws(() => Decode.checkFile(21 * MB, 'svg'), /SVG files can have up to 20 MB/);
});
