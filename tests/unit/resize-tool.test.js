'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const load = (hostname) => loadScripts(['SvgFile', 'Formats', 'Metadata', 'Names', 'Support', 'Crop', 'Cut', 'Engine', 'Labels', 'Tools', 'SmallPictures', 'ResizeChoices', 'CropView', 'ResizeTool'], { window: { location: { hostname } } });
const { Engine, ResizeChoices, ResizeTool } = load('localhost');
const settings = (saved) => ResizeChoices.settingsOf(ResizeChoices.clean(saved));

test('is there only on this computer until it is released', () => {
  for (const hostname of ['localhost', '127.0.0.1']) {
    const { Tools, ResizeTool: tool } = load(hostname);
    assert.equal(Tools.get('resize'), tool, hostname);
    assert.equal(Tools.resolve('#resize').id, 'resize');
  }
  // A page opened from a file has no host.
  for (const hostname of ['xitas.github.io', '', undefined, 'localhost.example.com', '127.0.0.1.example.com', 'example.com', '192.168.1.5']) {
    const { Tools } = load(hostname);
    assert.equal(Tools.get('resize'), null, hostname);
    assert.match(Tools.resolve('#resize').missing.reason, /^Resize & Crop is not available yet/);
  }
});

test('names one file by its size, and leaves the names in the ZIP file as they were', () => {
  const names = (name, type, format = type) => Object.values(ResizeTool.namesOf(name, { format, width: 1080, height: 1080, original: { type } }));
  assert.deepEqual(names('photo.jpg', 'jpeg'), ['photo-1080x1080.jpg', 'photo.jpg']);
  assert.deepEqual(names('Photo.JPEG', 'jpeg'), ['Photo-1080x1080.jpg', 'Photo.JPEG']);
  assert.deepEqual(names('party.gif', 'gif', 'png'), ['party-1080x1080.png', 'party.png']);
});

test('says what is cropped and saved, and what became of it', async () => {
  const plan = { frame: { x: 0, y: 0, width: 3143, height: 3143 }, size: { width: 1080, height: 1080 }, isUntouched: false };
  assert.equal(ResizeTool.lineOf(plan, null), 'Crop 3143 × 3143, saved as 1080 × 1080');
  assert.equal(ResizeTool.lineOf(plan, { format: 'jpeg', blob: { size: 486_000 } }), 'Crop 3143 × 3143, saved as 1080 × 1080 · JPEG · 486 KB');
  assert.equal(ResizeTool.lineOf({ ...plan, isUntouched: true }, null), 'Crop 3143 × 3143, kept as it was');

  let asked = null;
  Engine.crop = async (file, options) => {
    asked = options;
    return { blob: { size: 1000 }, format: 'jpeg', width: 50, height: 50, original: { type: 'jpeg', width: 200, height: 100 }, notes: [], isCleaned: true, isKept: false, metadata: {} };
  };
  const image = { file: {}, name: 'a.jpg', type: 'jpeg', thumbnail: null };
  const result = await ResizeTool.process(image, settings({ shape: '1:1', size: 'percent' }));
  assert.deepEqual([asked.shape, asked.wanted, asked.edit.turns, asked.thumbnail], [{ width: 1, height: 1 }, { percent: 50, mayEnlarge: false }, 0, 160]);
  assert.deepEqual([result.frame, result.name, result.nameInZip], [{ x: 50, y: 0, width: 100, height: 100 }, 'a-50x50.jpg', 'a.jpg']);
  assert.equal(ResizeTool.describeResult(image, result).spoken, 'a.jpg: crop 100 × 100, saved as 50 × 50, JPEG, 1.0 KB');
  assert.equal(ResizeTool.totals([{ state: 'done' }, { state: 'waiting' }, { state: 'failed' }]), '3 images · 1 failed');
});

test('says how many images are smaller, and what becomes of them', () => {
  const { smallerText } = ResizeTool;
  assert.equal(smallerText({ count: 3, total: 12, isCertain: true }, { mayEnlarge: false }), '3 of 12 images are smaller than this size, so they keep the size of their crop.');
  assert.equal(smallerText({ count: 1, total: 12, isCertain: false }, { mayEnlarge: true }), 'At least 1 of 12 images is smaller than this size, so it will be enlarged.');
  assert.equal(smallerText({ count: 0, total: 12, isCertain: false }, { mayEnlarge: false }), '');
});
