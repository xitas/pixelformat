'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { ConvertTool, Tools } = loadScripts(['SvgFile', 'Formats', 'Encode', 'Labels', 'Tools', 'ConvertTool']);
const ALL = { png: true, jpeg: true, webp: true, avif: true, bmp: true, ico: true, tiff: true, webpLossless: true };
const FEW = { ...ALL, webp: false, avif: false, webpLossless: false };

test('is the first tool', () => assert.equal(Tools.get('convert'), ConvertTool));

test('offers every format, with a reason for what the browser can’t save', () => {
  assert.deepEqual(ConvertTool.formats(ALL).map(({ name, isMore, reason }) => [name, isMore, reason]), [
    ['WebP', false, null], ['JPEG', false, null], ['PNG', false, null], ['BMP', true, null], ['ICO', true, null], ['TIFF', true, null], ['AVIF', true, null],
  ]);
  assert.deepEqual(ConvertTool.formats(FEW).filter(({ reason }) => reason).map(({ reason }) => reason), ['This browser can’t save WebP images.', 'This browser can’t save AVIF images.']);
});

test('keeps saved choices only when they make sense here', () => {
  const start = { format: 'webp', quality: 80, lossless: false, background: '#ffffff', iconSizes: [16, 32, 48, 256] };
  assert.deepEqual(ConvertTool.clean({}, ALL), start);
  assert.deepEqual(ConvertTool.clean({ format: 'exe', quality: 0, lossless: 'yes', background: 'red', iconSizes: [7] }, ALL), start);
  const saved = { format: 'avif', quality: 55, lossless: true, background: '#A0b0C0', iconSizes: [64, 16] };
  assert.deepEqual(ConvertTool.clean(saved, ALL), { ...saved, iconSizes: [16, 64] });
  const { format, lossless } = ConvertTool.clean(saved, FEW);
  assert.deepEqual([format, lossless], ['jpeg', false]);
});

test('only what matters for the format makes results again', () => {
  const choice = { quality: 70, lossless: true, background: '#112233', iconSizes: [16] };
  const options = (format) => ConvertTool.settingsOf({ ...choice, format }).options;
  assert.deepEqual(options('webp'), { lossless: true });
  assert.deepEqual(options('jpeg'), { quality: 0.7, background: '#112233' });
  assert.deepEqual(options('avif'), { quality: 0.7 });
  assert.deepEqual([options('png'), options('tiff'), options('bmp'), options('ico')], [{}, {}, { background: '#112233' }, { sizes: [16] }]);
});

test('sums up what was removed', () => {
  const text = (removed, isChecked = true) => ConvertTool.removedText({ removed, metadata: { isChecked } });
  assert.equal(text(['location', 'exif']), 'Location removed');
  assert.equal(text(['date', 'location', 'camera', 'exif']), 'Location, camera and date removed');
  assert.equal(text(['xmp']), 'Hidden information removed');
  assert.equal(text(['icc']), 'No hidden information found');
  assert.equal(text([], false), 'Only the picture itself is kept.');
});

test('describes a result to see and to hear', () => {
  const result = { format: 'webp', blob: { size: 486_000 } };
  assert.deepEqual(ConvertTool.describeResult({ name: 'coffee-shop.png', size: 5_200_000 }, result), {
    label: 'WebP · 486 KB · −91%',
    spoken: 'coffee-shop.png converted, 486 KB, 91% smaller',
  });
});
