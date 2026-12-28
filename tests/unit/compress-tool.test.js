'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const NAMES = ['SvgFile', 'Formats', 'Metadata', 'Names', 'Support', 'Pool', 'Engine', 'Labels', 'Views', 'Tools', 'CompressTool'];
const load = (hostname) => loadScripts(NAMES, { window: { location: { hostname } } });
const { CompressTool, Engine, Formats, Support } = load('127.0.0.1');
const ALL = { webp: true, avif: true };

test('is there only on this computer until it is released', () => {
  for (const hostname of ['localhost', '127.0.0.1']) {
    const { Tools, CompressTool: tool } = load(hostname);
    assert.equal(Tools.get('compress'), tool, hostname);
    assert.equal(Tools.resolve('#compress').id, 'compress');
  }
  // A page opened from a file has no host.
  for (const hostname of ['xitas.github.io', '', 'localhost.example.com', '127.0.0.1.example.com', 'example.com', '192.168.1.5']) {
    const { Tools } = load(hostname);
    assert.equal(Tools.get('compress'), null, hostname);
    const { missing } = Tools.resolve('#compress');
    assert.match(missing.reason, /^Compress is not available yet/);
  }
});

test('says for each format whether and why it is left out', () => {
  const left = (writable) => Object.keys(Formats.TYPES).filter((type) => CompressTool.whyNot(type, writable));
  assert.deepEqual(left(ALL), ['gif', 'bmp', 'ico', 'svg', 'heic', 'jxl']);
  assert.deepEqual(left({}), ['webp', 'avif', 'gif', 'bmp', 'ico', 'svg', 'heic', 'jxl']);
  for (const type of left({})) assert.match(CompressTool.whyNot(type, {}), new RegExp(`${Formats.TYPES[type].name} .+\\.$`));
  assert.equal(CompressTool.whyNot(null, ALL), null, 'the engine tells what an unknown file is');
});

const DEFAULTS = { aim: 'quality', quality: 75, size: 200, unit: 'KB', mayShrink: false, colors: 'reduce', isDithered: true };

test('begins with the quality 75 and 200 KB, and keeps saved choices only when they make sense', () => {
  assert.deepEqual(CompressTool.clean({}), DEFAULTS);
  for (const quality of [null, undefined, 0, 101, 7.5, '80', NaN]) assert.equal(CompressTool.clean({ quality }).quality, 75);
  for (const size of [null, '300', 0, -5, 0.5, NaN, Infinity, 2_000_000]) assert.deepEqual(CompressTool.clean({ size }), DEFAULTS);
  assert.deepEqual(CompressTool.clean({ size: 2e6, unit: 'MB' }), { ...DEFAULTS, unit: 'MB' });
  assert.deepEqual(CompressTool.clean({ aim: 'x', unit: 'GB', mayShrink: 1, colors: null, isDithered: 'no' }), DEFAULTS);
  const own = { aim: 'size', quality: 1, size: 1.5, unit: 'MB', mayShrink: true, colors: 'lossless', isDithered: false };
  assert.deepEqual(CompressTool.clean(own), own);
});

test('1 KB is 1,000 bytes', () => {
  const cases = [[200, 'KB', 200_000], [1, 'KB', 1000], [1.5, 'MB', 1_500_000], [0.3, 'MB', 300_000], [1000, 'MB', 1e9], [0.9, 'KB', null], [1001, 'MB', null], [NaN, 'KB', null], [null, 'KB', null]];
  for (const [size, unit, bytes] of cases) assert.equal(CompressTool.limitOf({ size, unit }), bytes, `${size} ${unit}`);
});

test('only what matters is a setting, for each type', () => {
  const byQuality = CompressTool.settingsOf(DEFAULTS);
  assert.deepEqual(byQuality, { quality: 0.75, colors: 'reduce', isDithered: true });
  const bySize = CompressTool.settingsOf({ ...DEFAULTS, aim: 'size', colors: 'lossless' });
  assert.deepEqual(bySize, { limit: 200_000, mayShrink: false, colors: 'lossless' });
  assert.deepEqual(CompressTool.optionsFor('jpeg', byQuality), { quality: 0.75 });
  assert.deepEqual(CompressTool.optionsFor('png', byQuality), byQuality);
  assert.deepEqual(CompressTool.optionsFor('png', { quality: 0.75, colors: 'lossless' }), { colors: 'lossless' });
  assert.deepEqual(CompressTool.optionsFor('tiff', byQuality), {});
  assert.deepEqual(CompressTool.optionsFor('webp', bySize), { limit: 200_000, mayShrink: false });
  assert.deepEqual(CompressTool.optionsFor('png', bySize), bySize);
});

test('describes results to see and to hear', () => {
  const image = { name: 'photo.jpg', size: 3_300_000 };
  const result = { original: { type: 'jpeg' }, blob: { size: 1_200_000 }, isKept: false };
  assert.deepEqual(CompressTool.describeResult(image, result), { label: 'JPEG · 1.2 MB · −64%', spoken: 'photo.jpg compressed, 1.2 MB, 64% smaller' });
  assert.deepEqual(CompressTool.describeResult(image, { ...result, isKept: true }), { label: 'Already small, kept as it was · 1.2 MB', spoken: 'photo.jpg: already small, kept as it was, 1.2 MB' });
});

test('with a target, says the price of the size', () => {
  const image = { name: 'a.jpg', size: 3_300_000 };
  const original = { type: 'jpeg', width: 4000, height: 3000 };
  const same = { original, blob: { size: 198_000 }, limit: 200_000, width: 4000, height: 3000, isKept: false, isOver: false };
  const say = (more) => CompressTool.describeResult(image, { ...same, ...more });
  assert.deepEqual(say({ quality: 0.68 }), { label: 'JPEG · 198 KB · quality 68', spoken: 'a.jpg compressed, 198 KB, 94% smaller, quality 68' });
  assert.equal(say({ quality: 0.4, width: 1600, height: 1200 }).label, 'JPEG · 198 KB · quality 40 · 1600 × 1200');
  assert.equal(say({ original: { ...original, type: 'png' }, colors: 64, isReduced: true }).label, 'PNG · 198 KB · 64 colors');
  assert.equal(say({ original: { ...original, type: 'png' }, colors: 64, isReduced: false }).label, 'PNG · 198 KB · −94%');
  assert.equal(say({ isKept: true }).label, 'Already fits, kept as it was · 198 KB');
  assert.deepEqual(say({ isOver: true, quality: 0.4, blob: { size: 340_000 } }), { label: 'Smallest possible: 340 KB · quality 40', spoken: 'a.jpg: smallest possible, 340 KB, larger than asked, quality 40' });
  assert.equal(say({ isOver: true, isKept: true, blob: { size: 340_000 } }).label, 'Smallest possible: 340 KB');
  assert.equal(say({ limit: null, original: { ...original, type: 'png' }, colors: 120, isReduced: true }).label, 'PNG · 198 KB · −94% · 120 colors');
});

test('says what can be done about a file that is larger than asked', () => {
  const advice = (type, mayShrink, isOver = true) => CompressTool.adviceFor({ isOver, blob: { size: 340_000 }, original: { type } }, { mayShrink });
  assert.equal(advice('jpeg', false, false), null);
  assert.equal(advice('jpeg', false), 'Smallest possible: 340 KB. With fewer pixels it can be smaller.');
  assert.equal(advice('jpeg', true), 'Smallest possible: 340 KB.');
  assert.equal(advice('png', false), 'Smallest possible: 340 KB. As JPEG or WebP it can be much smaller. With fewer pixels it can too.');
});

test('totals say what was saved and what was kept', () => {
  const done = (before, after, isKept = false) => ({ state: 'done', before, after, result: { isKept } });
  assert.equal(CompressTool.totals([done(4_000_000, 1_000_000), done(1_200_000, 800_000), done(100_000, 100_000, true)]), '3 images · 5.3 MB → 1.9 MB · 3.4 MB saved · 1 kept as it was');
  assert.equal(CompressTool.totals([done(5000, 5000, true), done(3000, 3000, true), { state: 'left-out', before: 9 }]), '3 images · 1 left out · 8.0 KB → 8.0 KB · 2 kept as they were');
  const over = { ...done(9000, 9000), result: { isKept: true, isOver: true } };
  assert.equal(CompressTool.totals([over, over]), '2 images · 18 KB → 18 KB · 2 larger than asked');
  assert.equal(CompressTool.totals([{ state: 'working', before: 9 }]), '0 of 1 done');
});

test('says when hidden information is still in a file', () => {
  const nothing = { isChecked: true, hasLocation: false, make: null, model: null, date: null, software: null };
  const text = (type, metadata, isCleaned = false) => CompressTool.leftInside({ isCleaned, metadata: { ...nothing, ...metadata }, original: { type } });
  assert.equal(text('jpeg', { hasLocation: true }, true), null);
  assert.equal(text('tiff', {}), null, 'nothing was found');
  assert.match(text('tiff', { hasLocation: true, make: 'x' }), /TIFF files that are kept\. This one still has its location and camera\.$/);
  assert.match(text('tiff', { hasXmp: true }), /This one still has some\.$/);
  assert.equal(text('tiff', { hasIcc: true }), null);
  assert.match(text('avif', { isChecked: false }), /AVIF files that are kept\. This one may still have some\.$/);
  assert.match(text('jpeg', {}), /damaged/);
});

test('names results, and makes those that a setting doesn’t change only once', async () => {
  Support.writable = async () => ALL;
  let asked = [];
  Engine.compress = async (file, options) => {
    asked.push(options);
    return { blob: {}, name: 'photo-compressed.x', original: { type: file.type }, notes: [], isCleaned: true, isRedrawn: false, metadata: {} };
  };
  for (const [type, times] of [['jpeg', 2], ['webp', 2], ['png', 1], ['tiff', 1]]) {
    asked = [];
    const image = { file: { type }, name: 'Photo.JPEG', type, thumbnail: null };
    const first = await CompressTool.process(image, { quality: 0.75, colors: 'lossless' });
    const second = await CompressTool.process(image, { quality: 0.5, colors: 'lossless' });
    assert.deepEqual(asked.map(({ quality, suffix }) => [quality, suffix]), [[times === 2 ? 0.75 : undefined, '-compressed'], [0.5, '-compressed']].slice(0, times), type);
    assert.deepEqual([first.nameInZip, first.name, first === second], ['Photo.JPEG', 'photo-compressed.x', times === 1]);
  }
  await assert.rejects(CompressTool.process({ file: {}, name: 'a.gif', type: 'gif' }, {}), { code: 'left-out', message: /^GIF/ });
});
