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

test('names can’t lead out of a folder', () => {
  assert.deepEqual(Names.unique(['../../etc/passwd', 'C:\\x.png', 'a\0b.png', '..', 'gpj.\u202egnp']), ['.._.._etc_passwd', 'C__x.png', 'a_b.png', 'file', 'gpj._gnp']);
});

test('the name of a result has the new extension', () => {
  for (const [name, expected] of [['photo.jpg', 'photo.webp'], ['photo.final.JPEG', 'photo.final.webp'], ['v1.2', 'v1.2.webp'], ['photo', 'photo.webp'], ['.png', 'image.webp'], ['', 'image.webp'], ['a/b.png', 'a_b.webp'], ['..', 'image.webp']]) {
    assert.equal(Names.output(name, 'webp'), expected, name);
  }
  assert.equal(Names.output('photo.jpg', 'png', { suffix: '-small' }), 'photo-small.png');
  assert.equal(Names.output(`${'x'.repeat(999)}.jpg`, 'png').length, 204);
});
