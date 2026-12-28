'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { deflateSync } = require('node:zlib');
const { loadScripts, readFixture } = require('./helpers.js');
const { chunk, jpeg, makeTiffs, picture, png, riff, riffChunk, tiffFile, tiffOf, webpWithExif, PHOTO } = require('../../tools/make-fixtures.js');

const { Compress, Encode, Fit, Formats, PngPack, Metadata, Resolution, TiffRead } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Zip', 'Cleaner', 'PngPack', 'Writers', 'TiffRead', 'Encode', 'Fit', 'Colors', 'Compress']);
const exif = tiffFile(PHOTO);
const { pixels } = require('./png-reader.js');
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

// Saves with an encoder that makes files of `size` bytes, as Node has no canvas. For a
// target, `size` is a function of the quality and the size in pixels.
async function save(bytes, type, size = 0, options = { quality: 0.6 }, source = { width: 16, height: 8 }) {
  const asked = [];
  Encode.open = async (_, format, { width, height }) => {
    asked.push([format, width, height]);
    return { save: async (quality) => {
      asked.push(quality);
      return new Blob([new Uint8Array(typeof size === 'function' ? size(quality, width, height) : size)], { type: Formats.TYPES[format].mime });
    } };
  };
  // Takes every so many pixels.
  Encode.shrink = async (image, { width, height }) => {
    asked.push([type, width, height]);
    const from = (x, y) => (Math.floor((y * image.height) / height) * image.width + Math.floor((x * image.width) / width)) * 4;
    return { width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => image.data[from((i >> 2) % width, Math.floor((i >> 2) / width)) + (i % 4)]) };
  };
  const result = await Compress.save(source, new Uint8Array(bytes), type, options);
  assert.equal(result.blob.type, Formats.TYPES[type].mime);
  assert.ok(result.blob.size <= bytes.length, 'is larger');
  return { ...result, asked, bytes: await bytesOf(result.blob) };
}

test('JPEG, WebP and AVIF are saved again in the same format and size, with the quality', async () => {
  for (const [type, bytes] of [['jpeg', jpeg(picture(), { exif })], ['webp', webpWithExif(picture(), exif)], ['avif', Buffer.alloc(500, 1)]]) {
    const { asked, isKept, isCleaned, isRedrawn, blob } = await save(bytes, type, 20);
    assert.deepEqual(asked, [[type, 16, 8], 0.6]);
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

// ===== A file size to fit into =====

const avif = Buffer.alloc(100_000, 1); // A file that can't be cleaned, so all of it counts.
const byQuality = (quality, width, height) => Math.round(60_000 * quality ** 2 * ((width * height) / (1600 * 1200)));
const photo = { width: 1600, height: 1200 };

test('with a target, the best quality that fits is found in a few tries, from one canvas', async () => {
  for (const limit of [10_000, 20_000, 33_750, 50_000, 90_000]) {
    const { blob, quality, asked, isOver, isKept, width } = await save(avif, 'avif', byQuality, { limit }, photo);
    assert.ok(blob.size <= limit && blob.size === byQuality(quality, 1600, 1200));
    assert.ok(quality === 0.95 || byQuality(quality + 0.01, 1600, 1200) > limit, `${quality} for ${limit}`);
    assert.deepEqual([isOver, isKept, width], [false, false, undefined]);
    assert.equal(asked.filter(Array.isArray).length, 1);
    assert.ok(asked.length - 1 <= Fit.MOST_TRIES, `${asked.length - 1} tries`);
  }
});

test('a file that already fits is only cleaned, never saved again', async () => {
  const bytes = jpeg(picture(), { exif });
  const cleaned = (await save(bytes, 'jpeg', bytes.length)).blob.size;
  for (const limit of [cleaned, bytes.length]) {
    const result = await save(bytes, 'jpeg', 1, { limit });
    assert.deepEqual([result.asked, result.isKept, result.isCleaned, result.blob.size], [[], true, true, cleaned]);
    assert.ok(!result.isOver);
  }
  // One byte less, and the 5% don't matter.
  const result = await save(bytes, 'jpeg', cleaned - 1, { limit: cleaned - 1 });
  assert.deepEqual([result.isKept, result.isOver, result.blob.size], [false, false, cleaned - 1]);
});

test('what can’t fit gives the smallest there is, not below the least quality', async () => {
  const result = await save(avif, 'avif', byQuality, { limit: 5000 }, photo);
  assert.deepEqual([result.isOver, result.quality, result.blob.size], [true, Compress.LEAST_QUALITY / 100, 9600]);
  assert.ok(result.asked.every((each) => Array.isArray(each) || each >= Compress.LEAST_QUALITY / 100));
  // The file itself, when saving again makes it larger.
  const kept = await save(avif, 'avif', 200_000, { limit: 5000 }, photo);
  assert.deepEqual([kept.isOver, kept.isKept, kept.blob.size], [true, true, 100_000]);
});

test('makes the picture smaller in pixels only when asked and needed, and as little as necessary', async () => {
  const fits = await save(avif, 'avif', byQuality, { limit: 20_000, mayShrink: true }, photo);
  assert.equal(fits.width, undefined);
  const { width, height, blob, isOver } = await save(avif, 'avif', byQuality, { limit: 5000, mayShrink: true }, photo);
  assert.ok(!isOver && blob.size <= 5000 && blob.size > 4800, `${blob.size}`);
  assert.ok(Math.abs(width / height - 4 / 3) < 0.01 && width > 1130 && width < 1160, `${width} × ${height}`);
});

test('the print resolution is counted in', async () => {
  // In WebP it takes about 100 bytes more than what the browser has saved.
  const saved = (length) => new Uint8Array(riff(riffChunk('VP8L', Buffer.concat([Buffer.from([0x2f, 31, 0xc0, 3, 0]), Buffer.alloc(length)]))));
  const bytes = Resolution.add(saved(4000), 'webp', { x: 300, y: 300, isMetric: false, isExif: false });
  Encode.open = async () => ({ save: async (quality) => new Blob([saved(Math.round(quality * 100) * 10)]) });
  const limit = saved(800).length;
  const { blob, quality } = await Compress.save({ width: 32, height: 16 }, bytes, 'webp', { limit });
  assert.ok(blob.size <= limit && quality < 0.8, `${blob.size}, ${quality}`); // 0.8 would fit without it.
  assert.equal(Resolution.read(await bytesOf(blob), 'webp').x, 300);
});

test('stops between tries', async () => {
  const controller = new AbortController();
  let tries = 0;
  const size = (...facts) => {
    if (++tries === 2) controller.abort();
    return byQuality(...facts);
  };
  await assert.rejects(save(avif, 'avif', size, { limit: 20_000, signal: controller.signal }, photo), { code: 'stopped' });
  assert.equal(tries, 2);
});

test('TIFF files fit without loss, or with fewer pixels', async () => {
  const noise = createHash('sha512').update('tiff').digest();
  const bytes = tiffOf({ width: 64, height: 32, bits: 8, photometric: 2, samples: 3, at: (x, y) => [noise[x], noise[y], noise[(x * y) % 64]] });
  const source = { width: 64, height: 32 };
  const packed = (await save(bytes, 'tiff', 0, {}, source)).blob.size;
  const same = await save(bytes, 'tiff', 0, { limit: packed }, source);
  assert.deepEqual([same.isOver, same.blob.size, same.width], [false, packed, undefined]);
  const over = await save(bytes, 'tiff', 0, { limit: packed - 1 }, source);
  assert.deepEqual([over.isOver, over.blob.size], [true, packed]);
  const small = await save(bytes, 'tiff', 0, { limit: packed >> 1, mayShrink: true }, source);
  const after = TiffRead.read(small.bytes);
  assert.ok(small.blob.size <= packed >> 1 && small.width < 64);
  assert.deepEqual([after.width, after.height], [small.width, small.height]);
});

// ===== Fewer colors =====

const side = 128;
const noisy = createHash('shake256', { outputLength: side * side * 3 }).update('noise').digest();
const square = { width: side, height: side };
const drawing = (at, ...more) => new Uint8Array(png({ ...square, at }, ...more));
const colorful = drawing((x, y) => [x * 2, y * 2 - (noisy[y * side + x] & 15), (x + y) >> 1, x < 9 ? 100 : 255], chunk('gAMA', Buffer.from([0, 0, 0xb1, 0x8f])));
const wild = drawing((x, y) => [...noisy.subarray((y * side + x) * 3, (y * side + x) * 3 + 3), 255]);

test('PNG files get a palette, without loss for 256 colors and fewer', async () => {
  const pictures = [[256, (x, y) => [noisy[y * side + x], 0, 90, 255]], [200, (x, y) => [(noisy[y * side + x] % 50) * 4, x > 64 ? 90 : 0, 40, y > 64 ? 128 : 255]]];
  for (const colors of ['reduce', 'lossless']) for (const [count, at] of pictures) {
    const few = drawing(at);
    const result = await save(few, 'png', 0, { quality: 0.5, colors }, square);
    assert.deepEqual([result.isKept, result.isReduced, result.colors, result.notes], [false, false, count, []]);
    assert.deepEqual(pixels(result.bytes).data, pixels(few).data);
  }
});

test('more colors are reduced, or not at all', async () => {
  const reduced = await save(colorful, 'png', 0, { quality: 0.5, colors: 'reduce' }, square);
  assert.ok(reduced.isReduced && reduced.colors <= 256 && reduced.isCleaned && !reduced.isRedrawn);
  const after = pixels(reduced.bytes);
  assert.deepEqual([after.width, after.height, after.data[3], after.data[4 * 9 + 3]], [side, side, 100, 255]);
  assert.ok(Formats.parts(reduced.bytes, 'png').some(({ id }) => id === 'gAMA'));
  const lossless = await save(colorful, 'png', 0, { quality: 0.5, colors: 'lossless' }, square);
  assert.deepEqual([lossless.isReduced, lossless.notes], [undefined, []]);
  assert.deepEqual(pixels(lossless.bytes).data, pixels(colorful).data);
});

test('keeps all colors where that is the smallest', async () => {
  // Regular, so its rows pack to nearly nothing, and any other color breaks that.
  const regular = drawing((x, y) => [x * 2, y * 2, (x * 37 + y * 11) % 64, 255]);
  const lossless = await save(regular, 'png', 0, { colors: 'lossless' }, square);
  const reduced = await save(regular, 'png', 0, { quality: 0.2, colors: 'reduce' }, square);
  assert.deepEqual([reduced.blob.size, reduced.isReduced], [lossless.blob.size, undefined]);
  const over = await save(regular, 'png', 0, { limit: 300 }, square);
  assert.ok(over.isOver && over.blob.size <= lossless.blob.size, `${over.blob.size}, ${lossless.blob.size}`);
});

test('stays lossless and says so when it would look too different', async () => {
  const result = await save(wild, 'png', 0, { quality: 0.75, colors: 'reduce' }, square);
  assert.match(result.notes[0].text, /too different at this quality/);
  assert.deepEqual(pixels(result.bytes).data, pixels(wild).data);
});

test('16 bits and animations stay, with a note', async () => {
  const header = Buffer.from([0, 0, 0, 40, 0, 0, 0, 30, 16, 0, 0, 0, 0]);
  const deep = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.alloc(81 * 30), { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
  const cases = [[drawing((x, y) => [x * 2, y * 2, x ^ y, 255], chunk('acTL', Buffer.alloc(8, 1))), /^Animated images keep all their colors\.$/], [deep, /^Images with 16 bits for each color keep all their colors\.$/]];
  for (const [bytes, text] of cases) {
    const { notes, isReduced } = await save(bytes, 'png', 0, { quality: 0.5, colors: 'reduce' }, square);
    assert.match(notes[0].text, text);
    assert.equal(isReduced, undefined);
    assert.deepEqual((await save(bytes, 'png', 0, { quality: 0.5, colors: 'lossless' }, square)).notes, []);
  }
});

test('with a target, PNG files get as many colors as fit, then fewer pixels', async () => {
  const over = await save(colorful, 'png', 0, { limit: 1 }, square);
  const [least, most] = [over.blob.size, colorful.length];
  assert.ok(over.isOver && over.isReduced);
  let last = 0;
  for (const share of [0.02, 0.3, 0.6]) {
    const limit = Math.round(least + (most - least) * share);
    const { blob, isOver, colors = 1e6 } = await save(colorful, 'png', 0, { limit }, square);
    assert.ok(!isOver && blob.size <= limit && colors >= last, `${blob.size} of ${limit}, ${colors} colors`);
    last = colors;
  }
  const small = await save(colorful, 'png', 0, { limit: least >> 1, mayShrink: true }, square);
  const { width, height } = pixels(small.bytes);
  assert.ok(!small.isOver && small.blob.size <= least >> 1 && width < side);
  assert.deepEqual([small.width, small.height], [width, height]);
  const lossless = await save(colorful, 'png', 0, { limit: 1, colors: 'lossless' }, square);
  assert.deepEqual([lossless.isOver, lossless.isReduced], [true, undefined]);
});

test('says the size as it is seen when the pixels lie on their side', async () => {
  const bytes = new Uint8Array(png({ width: 128, height: 64, at: (x, y) => [x * 2, y * 4, x ^ y, 255] }));
  const { width, height } = await save(bytes, 'png', 0, { limit: 300, mayShrink: true }, { width: 64, height: 128 });
  assert.ok(width < height);
});
