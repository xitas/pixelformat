'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');
const { readZip } = require('../read-images.js');

const { Names, Zip } = loadScripts(['SvgFile', 'Formats', 'Names', 'Zip']);

test('stores files with their names, dates and checksums', async () => {
  const large = new Uint8Array(4 * 1024 * 1024 + 5).map((_, i) => i * 7); // More than is read at once.
  const date = new Date(2026, 11, 27, 13, 14, 16);
  const zip = await Zip.create([{ name: 'photo.webp', blob: new Blob(['one']) }, { name: 'photo.webp', blob: new Blob([large]) }, { name: 'Grüße 日本 🎈.png', blob: new Blob([]) }], { date });
  assert.equal(zip.type, 'application/zip');
  const files = readZip(new Uint8Array(await zip.arrayBuffer()));
  assert.deepEqual(files.map(({ name }) => name), ['photo.webp', 'photo (2).webp', 'Grüße 日本 🎈.png']);
  assert.equal(files[0].bytes.toString(), 'one');
  assert.ok(files[1].bytes.equals(large));
  assert.deepEqual(files[2].date, date);
  assert.deepEqual(readZip(new Uint8Array(await (await Zip.create([])).arrayBuffer())), []);
});

test('the checksum is the known one, also in pieces', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(Zip.crc32(bytes), 0xcbf43926);
  assert.equal(Zip.crc32(bytes.subarray(4), Zip.crc32(bytes.subarray(0, 4))), 0xcbf43926);
});

test('refuses more than the plain form of ZIP can hold', async () => {
  const blob = new Blob(['x']);
  await assert.rejects(Zip.create(Array(65535).fill({ name: 'a', blob })), /at most 65,534 files/);
  await assert.rejects(Zip.create([{ name: 'a', blob: { size: 0xffffffff } }]), /too large for one ZIP file/);
  const { size } = await Zip.create([{ name: 'abc', blob }]);
  assert.equal((await Zip.create([{ name: 'abc', blob }], { maxBytes: size })).size, size);
  await assert.rejects(Zip.create([{ name: 'abc', blob }], { maxBytes: size - 1 }), /too large/);
});

test('names stay unique, also when only the case differs or the number is taken', () => {
  assert.deepEqual(Names.unique(['a.png', 'A.png', 'a (2).png', 'a.png', 'b', 'b', '.x', '.x']), ['a.png', 'A (2).png', 'a (2) (2).png', 'a (3).png', 'b', 'b (2)', '.x', '.x (2)']);
  assert.equal(new Set(Names.unique(Array(20_000).fill('a.png'))).size, 20_000);
});

test('keeps folders, and no path leads out of them', () => {
  const cases = {
    'holiday/day 1/a.png': 'holiday/day 1/a.png', '../../etc/passwd': 'etc/passwd', '/etc/a.png': 'etc/a.png', 'C:\\x.png': 'C__x.png', 'C:/x.png': 'C_/x.png',
    'a/./b//../c.png': 'a/b/c.png', '..\\..\\a.png': '.._.._a.png', '..': 'file', '': 'file', '...': 'file', 'a\0b.png': 'a_b.png', 'gpj.\u202egnp': 'gpj._gnp',
    'con/NUL.png': '_con/_NUL.png', 'aux.tar.gz': '_aux.tar.gz', 'com1': '_com1', 'lpt¹.txt': '_lpt¹.txt', 'console/com10.png': 'console/com10.png', 'nul .png': '_nul .png',
    'end. /x. /y.png ': 'end/x/y.png', ' /a.png': 'a.png', '. ./a?*.png': 'a__.png',
  };
  for (const [name, safe] of Object.entries(cases)) assert.deepEqual(Names.unique([name]), [safe], JSON.stringify(name));
  assert.ok(Names.unique([`${'f'.repeat(999)}/${'x'.repeat(999)}`])[0].length < 430);
  assert.equal(Names.output('con.png', 'webp'), '_con.webp');
  assert.equal(Names.output(' .hidden.png', 'webp'), 'hidden.webp');
});

test('names are unique within their folder, and differ from folders', () => {
  assert.deepEqual(Names.unique(['a/x.png', 'b/x.png', 'A/X.png', 'x.png']), ['a/x.png', 'b/x.png', 'A/X (2).png', 'x.png']);
  assert.deepEqual(Names.unique(['a', 'a/b', 'a/b/c']), ['a (2)', 'a/b (2)', 'a/b/c']);
});

test('splits what is too large for one ZIP file', async () => {
  const files = ['a.png', 'a.png', 'c.png', 'd.png'].map((name, i) => ({ name, blob: new Blob(['x'.repeat(i === 2 ? 880 : 300)]) }));
  const maxBytes = 1000;
  const parts = Zip.parts(files, { maxBytes });
  assert.deepEqual(parts.map((part) => part.map(({ name }) => name)), [['a.png', 'a (2).png'], ['c.png'], ['d.png']]);
  for (const part of parts) assert.ok((await Zip.create(part, { maxBytes })).size <= maxBytes);
  const { size } = await Zip.create(files);
  assert.deepEqual([Zip.parts(files, { maxBytes: size }).length, Zip.parts(files, { maxBytes: size - 1 }).length], [1, 2], 'full to the last byte');
  assert.deepEqual([Zip.parts(files, { maxFiles: 2 }).length, Zip.parts(files).length, Zip.parts([]).length], [2, 1, 0]);
});

test('the name of a result has the new extension', () => {
  for (const [name, expected] of [['photo.jpg', 'photo.webp'], ['photo.final.JPEG', 'photo.final.webp'], ['v1.2', 'v1.2.webp'], ['photo', 'photo.webp'], ['.png', 'image.webp'], ['', 'image.webp'], ['a/b.png', 'a_b.webp'], ['..', 'image.webp']]) {
    assert.equal(Names.output(name, 'webp'), expected, name);
  }
  assert.equal(Names.output('photo.jpg', 'png', { suffix: '-small' }), 'photo-small.png');
  assert.equal(Names.output(`${'x'.repeat(999)}.jpg`, 'png').length, 204);
});
