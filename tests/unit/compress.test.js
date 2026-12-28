'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadScripts, readFixture } = require('./helpers.js');
const { chunk, jpeg, makeTiffs, picture, png, riff, riffChunk, tiffFile, tiffOf, webpWithExif, PHOTO } = require('../../tools/make-fixtures.js');

const { Compress, Encode, Formats, Metadata, TiffRead } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Zip', 'Cleaner', 'PngPack', 'Writers', 'TiffRead', 'Encode', 'Compress']);
const exif = tiffFile(PHOTO);
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

// Saves with an encoder that makes files of `size` bytes, as Node has no canvas.
async function save(bytes, type, size = 0) {
  const asked = [];
  Encode.encode = async (source, format, { width, height }, options) => {
    asked.push([format, width, height, options]);
    return { blob: new Blob([new Uint8Array(size)], { type: Formats.TYPES[format].mime }) };
  };
  const result = await Compress.save({ width: 16, height: 8 }, new Uint8Array(bytes), type, { quality: 0.6 });
  assert.equal(result.blob.type, Formats.TYPES[type].mime);
  assert.ok(result.blob.size <= bytes.length, 'is larger');
  return { ...result, asked, bytes: await bytesOf(result.blob) };
}

test('JPEG, WebP and AVIF are saved again in the same format and size, with the quality', async () => {
  for (const [type, bytes] of [['jpeg', jpeg(picture(), { exif })], ['webp', webpWithExif(picture(), exif)], ['avif', Buffer.alloc(500, 1)]]) {
    const { asked, isKept, isCleaned, isRedrawn, blob } = await save(bytes, type, 20);
    assert.deepEqual(asked, [[type, 16, 8, { quality: 0.6 }]]);
    assert.deepEqual([isKept, isCleaned, isRedrawn, blob.size], [false, true, true, 20], type);
  }
});

test('a result that is not smaller is left, and the picture data kept without hidden information', async () => {
  for (const [type, bytes] of [['jpeg', jpeg(picture(), { exif })], ['webp', webpWithExif(picture(), exif)]]) {
    const cleaned = (await save(bytes, type, bytes.length)).blob.size;
    assert.ok(cleaned < bytes.length);
    // Also when it is smaller than the file, but not than the file without that.
    for (const size of [bytes.length + 1, bytes.length, cleaned + 1, cleaned]) {
      const result = await save(bytes, type, size);
      assert.deepEqual([result.isKept, result.isCleaned, result.isRedrawn, result.blob.size], [true, true, false, cleaned]);
      const { hasLocation, orientation } = Metadata.read(result.bytes, type);
      assert.deepEqual([hasLocation, orientation], [false, 6]);
    }
  }
});

test('saving again with a quality has to gain 5% on the cleaned file', async () => {
  // As its information can't be removed, all of an AVIF file counts: 5% of it is 50 bytes.
  const avif = Buffer.alloc(1000, 1);
  for (const [size, isKept] of [[999, true], [951, true], [950, false], [949, false]]) {
    const result = await save(avif, 'avif', size);
    assert.deepEqual([result.isKept, result.blob.size], [isKept, isKept ? 1000 : size], `${size} bytes`);
  }
  for (const [type, bytes] of [['jpeg', jpeg(picture(), { exif })], ['webp', webpWithExif(picture(), exif)]]) {
    const cleaned = (await save(bytes, type, bytes.length)).blob.size;
    const most = Math.floor(cleaned * 0.95);
    // More than 5% on the whole file, but not on the cleaned one.
    assert.ok(most + 1 < bytes.length * 0.95);
    for (const [size, isKept] of [[cleaned - 1, true], [most + 1, true], [most, false]]) {
      const result = await save(bytes, type, size);
      assert.deepEqual([result.isKept, result.isRedrawn, result.blob.size], [isKept, !isKept, isKept ? cleaned : size], `${type}, ${size} of ${cleaned} bytes`);
    }
  }
});

test('PNG and TIFF files take any gain, as nothing is lost', async () => {
  // Random samples don't pack, so only the few rows without any get smaller. Always
  // the same ones.
  const noise = Array.from({ length: 512 }, (_, i) => [...createHash('sha256').update(`${i}`).digest()]).flat();
  const at = (x, y) => (y < 3 ? [0, 0, 0, 255] : [0, 1, 2, 3].map((i) => noise[(y * 64 + x) * 4 + i]));
  const files = {
    png: png({ width: 64, height: 64, at }),
    tiff: tiffOf({ width: 64, height: 64, bits: 8, photometric: 2, samples: 3, at: (x, y) => at(x, y).slice(0, 3) }),
  };
  for (const [type, bytes] of Object.entries(files)) {
    const { isKept, blob } = await save(bytes, type);
    const gain = 1 - blob.size / bytes.length;
    assert.equal(isKept, false, type);
    assert.ok(gain > 0 && gain < 0.05, `${type} gains ${gain}`);
  }
});

test('what can’t be cleaned is kept as it is, and says so', async () => {
  for (const [type, bytes] of [['avif', Buffer.alloc(50, 1)], ['jpeg', readFixture('truncated.jpg')]]) {
    const result = await save(bytes, type, 9000);
    assert.deepEqual([result.isKept, result.isCleaned], [true, false]);
    assert.deepEqual(result.bytes, new Uint8Array(bytes));
  }
});

test('PNG files are packed again without a canvas, and lose their hidden information either way', async () => {
  const loose = png(picture(), chunk('eXIf', exif), chunk('tEXt', Buffer.from('a\0b')));
  const first = await save(loose, 'png');
  assert.deepEqual([first.asked, first.isKept, first.isCleaned, first.isRedrawn], [[], false, true, false]);
  const again = await save(first.bytes, 'png');
  assert.deepEqual([again.isKept, again.isCleaned, again.bytes], [true, true, first.bytes]);
  const { hasLocation, orientation, hasText } = Metadata.read(first.bytes, 'png');
  assert.deepEqual([hasLocation, orientation, hasText], [false, 6, false]);
});

test('TIFF files get every pixel back, in the fewest samples', async () => {
  let packed = 0;
  for (const [name, { bytes }] of Object.entries(makeTiffs())) {
    const before = TiffRead.read(new Uint8Array(bytes));
    if (before.pages > 1 || before.bits > 8) continue;
    const { isKept, asked, bytes: result } = await save(bytes, 'tiff');
    if (!isKept) packed++;
    const after = TiffRead.read(result);
    assert.deepEqual([after.width, after.height, after.orientation, asked], [before.width, before.height, before.orientation, []], name);
    assert.deepEqual(after.data, before.data, name);
  }
  assert.ok(packed > 3, `${packed} were packed`);
});

test('TIFF files keep their color profile where it still fits', async () => {
  const profile = (space) => {
    const icc = Buffer.alloc(201, 7);
    icc.write(space, 16, 'latin1');
    return icc;
  };
  const make = (samples, icc, at) => tiffOf({ width: 64, height: 64, bits: 8, photometric: samples === 1 ? 1 : 2, samples, at, more: [[34675, 7, icc]] });
  const gray = make(1, profile('GRAY'), (x, y) => [x + y]);
  const colors = make(3, profile('RGB '), (x, y) => [x, y, 9]);
  const grayInColors = make(3, profile('RGB '), (x, y) => [x, x, x]);
  for (const [bytes, space] of [[gray, 'GRAY'], [colors, 'RGB '], [grayInColors, 'RGB ']]) {
    const result = await save(bytes, 'tiff');
    assert.equal(result.isKept, false);
    assert.deepEqual(Buffer.from(await Metadata.colorProfile(result.bytes, 'tiff')), profile(space));
    assert.deepEqual(TiffRead.read(result.bytes).data, TiffRead.read(new Uint8Array(bytes)).data);
  }
  const { isKept, isCleaned } = await save(make(3, profile('CMYK'), (x, y) => [x, y, 9]), 'tiff');
  assert.deepEqual([isKept, isCleaned], [true, false]);
});

test('files that would lose more than quality are left out, with a reason', async () => {
  const anim = riff(riffChunk('VP8X', Buffer.from([2, 0, 0, 0, 15, 0, 0, 7, 0, 0])), riffChunk('ANIM', Buffer.alloc(6)));
  const cases = [
    [anim, 'webp', /^This WebP image is animated\. .*only its first picture\.$/],
    [readFixture('tiff-pages.tif'), 'tiff', /^This TIFF file has 5 pages\./],
    [readFixture('tiff-rgb-16-bit.tif'), 'tiff', /has 16 bits for each color/],
    [readFixture('animated.gif'), 'gif', /^GIF images can’t be compressed\.$/],
  ];
  for (const [bytes, type, message] of cases) await assert.rejects(save(bytes, type), { name: 'ImageError', code: 'left-out', message });
  const layered = tiffOf({ width: 8, height: 8, bits: 8, photometric: 1, samples: 1, at: () => [0], more: [[37724, 7, Buffer.from('Adobe Photoshop Document Data Block')]] });
  await assert.rejects(save(layered, 'tiff'), { code: 'left-out', message: /layers/ });
  Compress.check(new Uint8Array(png(picture(2, 2), chunk('acTL', Buffer.alloc(8)))), 'png'); // Keeps every picture.
});
