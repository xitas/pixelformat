'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Labels } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Labels']);

test('writes sizes with one unit, never "1000 KB"', () => {
  const sizes = { 0: '0 bytes', 1: '1 byte', 999: '999 bytes', 1000: '1.0 KB', 9949: '9.9 KB', 9950: '10 KB', 486_200: '486 KB', 999_499: '999 KB', 999_500: '1.0 MB', 5_200_000: '5.2 MB', 999_949_999: '999.9 MB', 999_950_000: '1.0 GB' };
  for (const [bytes, text] of Object.entries(sizes)) assert.equal(Labels.size(Number(bytes)), text);
});

test('writes how much smaller or larger a result is', () => {
  const cases = [[5_200_000, 486_000, '−91%', '91% smaller'], [100, 112, '+12%', '12% larger'], [1000, 1001, 'same size', 'about the same size'], [1_000_000, 10, '−99%', '99% smaller'], [10, 35, '+250%', '250% larger']];
  for (const [before, after, short, words] of cases) assert.deepEqual([Labels.change(before, after), Labels.changeInWords(before, after)], [short, words]);
});

test('adds up what is finished', () => {
  const done = (before, after) => ({ state: 'done', before, after });
  assert.equal(Labels.totals([done(38_000_000, 6_000_000), done(400_000, 100_000)]), '2 images · 38.4 MB → 6.1 MB');
  assert.equal(Labels.totals([done(2000, 1000), { state: 'working', before: 9 }, { state: 'failed', before: 9 }]), '2 of 3 done · 1 failed · 2.0 KB → 1.0 KB');
  assert.equal(Labels.totals([{ state: 'waiting', before: 9 }]), '0 of 1 done');
  assert.equal(Labels.totals([{ state: 'failed', before: 9 }]), '1 image · 1 failed');
});

test('counts images that a tool leaves out apart from those that failed', () => {
  const entries = [{ state: 'done', before: 2000, after: 1000 }, { state: 'left-out', before: 9 }, { state: 'failed', before: 9 }];
  assert.equal(Labels.totals(entries), '3 images · 1 failed · 1 left out · 2.0 KB → 1.0 KB');
  assert.equal(Labels.totals([...entries, { state: 'waiting', before: 9 }]), '3 of 4 done · 1 failed · 1 left out · 2.0 KB → 1.0 KB');
});

test('sums up what was removed', () => {
  const text = (removed, isChecked = true) => Labels.removed({ removed, metadata: { isChecked } });
  assert.equal(text(['location', 'exif']), 'Location removed');
  assert.equal(text(['date', 'location', 'camera', 'exif']), 'Location, camera and date removed');
  assert.equal(text(['xmp']), 'Hidden information removed');
  assert.equal(text(['icc']), 'No hidden information found');
  assert.equal(text([], false), 'Only the picture itself is kept.');
});

test('lists words', () => {
  assert.deepEqual([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map(Labels.list), ['', 'a', 'a and b', 'a, b and c']);
});

test('shows letters that can’t be seen by their numbers', () => {
  const shown = {
    'gpj.\u202eexe': 'gpj.[U+202E]exe', 'a\u200bb': 'a[U+200B]b', 'a\u200b\u2060\ufeffb': 'a[3 invisible letters]b', '\u{e0041}': '[U+E0041]', 'a\u00adb': 'a[U+00AD]b',
    // What people write with stays: joined emojis, the flag of Scotland, and marks and joiners of scripts.
    '👩\u200d🚀': '👩\u200d🚀', '🏴\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}': '🏴\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}', 'می\u200cخواهم': 'می\u200cخواهم', 'Zoë, 東京': 'Zoë, 東京', '': '',
  };
  for (const [text, seen] of Object.entries(shown)) assert.equal(Labels.visible(text), seen);
  assert.equal(Labels.visible('\u200b'.repeat(1e6)), '[1000000 invisible letters]');
});

test('says when hidden information is still in a file', () => {
  const nothing = { isChecked: true, hasLocation: false, make: null, model: null, date: null, software: null };
  const text = (type, metadata, isCleaned = false) => Labels.leftInside({ isCleaned, metadata: { ...nothing, ...metadata }, original: { type } });
  assert.equal(text('jpeg', { hasLocation: true }, true), null);
  assert.equal(text('tiff', {}), null, 'nothing was found');
  assert.match(text('tiff', { hasLocation: true, make: 'x' }), /TIFF files that are kept\. This one still has its location and camera\.$/);
  assert.match(text('tiff', { hasXmp: true }), /This one still has some\.$/);
  assert.equal(text('tiff', { hasIcc: true }), null);
  assert.match(text('avif', { isChecked: false }), /AVIF files that are kept\. This one may still have some\.$/);
  assert.match(text('jpeg', {}), /damaged/);
});
