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

test('begins with the quality 75, and keeps a saved one only when it makes sense', () => {
  for (const quality of [null, undefined, 0, 101, 7.5, '80', NaN]) assert.deepEqual(CompressTool.clean({ quality }), { quality: 75 });
  assert.deepEqual(CompressTool.clean({ quality: 1 }), { quality: 1 });
});

test('describes results to see and to hear', () => {
  const image = { name: 'photo.jpg', size: 3_300_000 };
  const result = { original: { type: 'jpeg' }, blob: { size: 1_200_000 }, isKept: false };
  assert.deepEqual(CompressTool.describeResult(image, result), { label: 'JPEG · 1.2 MB · −64%', spoken: 'photo.jpg compressed, 1.2 MB, 64% smaller' });
  assert.deepEqual(CompressTool.describeResult(image, { ...result, isKept: true }), { label: 'Already small, kept as it was · 1.2 MB', spoken: 'photo.jpg: already small, kept as it was, 1.2 MB' });
});

test('totals say what was saved and what was kept', () => {
  const done = (before, after, isKept = false) => ({ state: 'done', before, after, result: { isKept } });
  assert.equal(CompressTool.totals([done(4_000_000, 1_000_000), done(1_200_000, 800_000), done(100_000, 100_000, true)]), '3 images · 5.3 MB → 1.9 MB · 3.4 MB saved · 1 kept as it was');
  assert.equal(CompressTool.totals([done(5000, 5000, true), done(3000, 3000, true), { state: 'left-out', before: 9 }]), '3 images · 1 left out · 8.0 KB → 8.0 KB · 2 kept as they were');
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

test('names results, and makes those without loss only once', async () => {
  Support.writable = async () => ALL;
  let asked = [];
  Engine.compress = async (file, options) => {
    asked.push(options);
    return { blob: {}, name: 'photo-compressed.x', original: { type: file.type }, notes: [], isCleaned: true, isRedrawn: false, metadata: {} };
  };
  for (const [type, times] of [['jpeg', 2], ['webp', 2], ['png', 1], ['tiff', 1]]) {
    asked = [];
    const image = { file: { type }, name: 'Photo.JPEG', type, thumbnail: null };
    const first = await CompressTool.process(image, { quality: 0.75 });
    const second = await CompressTool.process(image, { quality: 0.5 });
    assert.deepEqual(asked.map(({ quality, suffix }) => [quality, suffix]), [[0.75, '-compressed'], [0.5, '-compressed']].slice(0, times), type);
    assert.deepEqual([first.nameInZip, first.name, first === second], ['Photo.JPEG', 'photo-compressed.x', times === 1]);
  }
  await assert.rejects(CompressTool.process({ file: {}, name: 'a.gif', type: 'gif' }, {}), { code: 'left-out', message: /^GIF/ });
});
