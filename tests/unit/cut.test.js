'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts, readFixture } = require('./helpers.js');

const { Cleaner, Crop, Cut, Formats } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Zip', 'Cleaner', 'Crop', 'Cut']);

// The rest needs a canvas, see tests/browser/engine.spec.js.
test('a picture that nothing is changed about is not saved again, only cleaned', async () => {
  for (const [name, type] of [['photo.jpg', 'jpeg'], ['alpha.png', 'png'], ['lossy.webp', 'webp'], ['animated.gif', 'gif']]) {
    const bytes = readFixture(name);
    const { width, height } = Formats.dimensions(bytes, type);
    const cleaned = Cleaner.clean(bytes, type);
    const { blob, ...result } = await Cut.save({ width, height }, bytes, type, { edit: Crop.START, shape: 'original', wanted: { width: width * 2 } });
    assert.deepEqual(result, { format: type, width, height, isKept: true, isCleaned: type !== 'gif', isRedrawn: false, notes: [] }, name);
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), cleaned ?? bytes, name);
    assert.equal(blob.type, Formats.TYPES[type].mime);
  }
});

test('keeps the format where the browser can save it, and takes PNG otherwise', () => {
  const all = { png: true, jpeg: true, bmp: true, ico: true, tiff: true, webp: true, avif: true };
  const formats = Object.fromEntries(Object.keys(Formats.TYPES).map((type) => [type, Cut.formatFor(type, all)]));
  assert.deepEqual(Object.keys(formats).filter((type) => formats[type] === type).sort(), ['avif', 'bmp', 'jpeg', 'png', 'tiff', 'webp']);
  assert.deepEqual([...new Set(['gif', 'svg', 'ico', 'heic', 'jxl'].map((type) => formats[type]))], ['png']);
  assert.deepEqual(['webp', 'avif'].map((type) => Cut.formatFor(type, { ...all, webp: false, avif: false })), ['png', 'png']);
});
