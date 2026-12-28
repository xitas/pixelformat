'use strict';

// Reads files with random damage: nothing may fail or take long.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { ROOT, loadScripts, readFixture } = require('../unit/helpers.js');
const { chunk, jpeg, makeTiffs, picture, png, riff, riffChunk, tiffFile, webpWithExif, PHOTO } = require('../../tools/make-fixtures.js');

const { Cleaner, Compress, SvgFile, Formats, Metadata, Names, PngPack, Resolution, TiffRead } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Names', 'Zip', 'Cleaner', 'PngPack', 'Writers', 'TiffRead', 'Encode', 'Fit', 'Colors', 'Compress']);
const SEED = Number(process.env.SEED ?? Date.now() % 1e9);
const ROUNDS = 20_000;

// The mulberry32 generator.
let state = SEED;
function random(limit) {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * limit);
}

// Fails only with a message for people, and never holds more than was asked for.
function readTiff(bytes) {
  try {
    const { width, height, data } = TiffRead.read(bytes);
    assert.equal(data.length, width * height * 4);
    return true;
  } catch (error) {
    if (!(error instanceof Formats.ImageError)) throw error;
    assert.match(error.message, /^This (?:TIFF file|image) .+\.$/);
    return false;
  }
}

test(`random damage never breaks the readers (SEED=${SEED})`, (t) => {
  t.diagnostic(`SEED=${SEED}`);
  const files = fs.readdirSync(path.join(ROOT, 'tests', 'fixtures')).map(readFixture);
  for (let round = 0; round < ROUNDS; round++) {
    let bytes = files[random(files.length)].slice();
    const { type } = Formats.detect(bytes);
    // Mostly near the start, where the headers are.
    for (let i = random(8); i >= 0; i--) bytes[random(random(2) ? bytes.length : Math.min(bytes.length, 300))] = random(3) ? random(256) : 255 * random(2);
    if (random(4) === 0) bytes = bytes.slice(0, random(bytes.length));
    const start = performance.now();
    try {
      Formats.detect(bytes);
      const size = Formats.dimensions(bytes, type);
      if (size) assert.ok(size.width > 0 && size.height > 0);
      Formats.isAnimated(bytes, type);
      Formats.isCutOff(bytes, type);
      assert.ok(Array.isArray(Metadata.kinds(Metadata.read(bytes, type))));
      if (type === 'svg') SvgFile.prepare(bytes);
      if (type === 'tiff') readTiff(bytes);
    } catch (error) {
      error.message = `Round ${round} with SEED=${SEED}, ${type}: ${error.message}`;
      throw error;
    }
    assert.ok(performance.now() - start < 1000, `round ${round} with SEED=${SEED} is slow`);
  }
});

// Damage to the numbers of the directory does the most.
test(`damaged TIFF files are read in part or refused (SEED=${SEED})`, (t) => {
  t.diagnostic(`SEED=${SEED}`);
  const files = Object.values(makeTiffs()).map(({ bytes }) => new Uint8Array(bytes));
  const VALUES = [0, 1, 2, 7, 8, 255, 65535, 2 ** 24, 2 ** 31, 2 ** 32 - 1];
  let opened = 0;
  for (let round = 0; round < ROUNDS; round++) {
    let bytes = files[random(files.length)].slice();
    const view = new DataView(bytes.buffer);
    const isLittle = bytes[0] === 0x49;
    const start = view.getUint32(4, isLittle);
    const count = view.getUint16(start, isLittle);
    for (let i = random(3); i > 0; i--) {
      const at = start + 2 + random(count) * 12 + [0, 2, 4, 8, 8, 8][random(6)];
      if (random(2)) view.setUint16(at, random(2) ? random(400) : VALUES[random(7)], isLittle);
      else if (at + 4 <= bytes.length) view.setUint32(at, random(2) ? random(bytes.length * 2) : VALUES[random(VALUES.length)], isLittle);
    }
    for (let i = random(4); i > 0; i--) bytes[start + random(bytes.length - start)] = random(256);
    if (random(5) === 0) bytes = bytes.slice(0, random(bytes.length));
    const started = performance.now();
    try {
      if (readTiff(bytes)) opened++;
    } catch (error) {
      error.message = `Round ${round} with SEED=${SEED}: ${error.message}`;
      throw error;
    }
    assert.ok(performance.now() - started < 1000, `round ${round} with SEED=${SEED} is slow`);
  }
  assert.ok(opened > ROUNDS / 10 && opened < ROUNDS, `${opened} were opened`);
});

test(`damaged color profiles are never a problem (SEED=${SEED})`, async (t) => {
  t.diagnostic(`SEED=${SEED}`);
  // The profile that Chromium writes, in each format that can hold one.
  const webp = readFixture('lossy.webp');
  const at = Buffer.from(webp).indexOf('ICCP');
  const icc = Buffer.from(webp.subarray(at + 8, at + 8 + new DataView(webp.buffer).getUint32(at + 4, true)));
  const photo = Buffer.from(readFixture('photo.jpg'));
  const files = [
    ['webp', webp],
    ['png', png(picture(2, 2), chunk('iCCP', Buffer.concat([Buffer.from('ICC Profile\0\0'), zlib.deflateSync(icc)])))],
    ['jpeg', Buffer.concat([photo.subarray(0, 2), Buffer.from([0xff, 0xe2, (icc.length + 16) >> 8, (icc.length + 16) & 255]), Buffer.from('ICC_PROFILE\0\x01\x01'), icc, photo.subarray(2)])],
    ['tiff', tiffFile({ main: [[0x8773, 2, icc.toString('latin1')]] })],
  ].map(([type, bytes]) => ({ type, bytes: new Uint8Array(bytes) }));
  for (const { bytes, type } of files) assert.equal(await Metadata.hasSrgbProfile(bytes, type), true, type);
  for (let round = 0; round < ROUNDS / 4; round++) {
    const { bytes: whole, type } = files[random(files.length)];
    let bytes = whole.slice();
    for (let i = random(8); i >= 0; i--) bytes[random(Math.min(bytes.length, 1000))] = random(3) ? random(256) : 255 * random(2);
    if (random(4) === 0) bytes = bytes.slice(0, random(bytes.length));
    const start = performance.now();
    assert.equal(typeof (await Metadata.hasSrgbProfile(bytes, type)), 'boolean', `round ${round} with SEED=${SEED}`);
    assert.ok(performance.now() - start < 1000, `round ${round} with SEED=${SEED} is slow`);
  }
});

// Either a file is refused, or what comes out is no larger, still a file of the same
// size in pixels, and has only the orientation and the resolution left.
test(`removing information from damaged files refuses them or is thorough (SEED=${SEED})`, async (t) => {
  t.diagnostic(`SEED=${SEED}`);
  const exif = tiffFile({ ...PHOTO, main: [[0x10f, 2, 'Fixture'], [0x112, 3, [6]], [0x11a, 5, [[300, 1]]], [0x11b, 5, [[600, 2]]], [0x128, 3, [2]]] });
  const text = Buffer.from('XML:com.adobe.xmp\0\0\0\0\0GPSLatitude');
  const photo = jpeg(picture(), { exif });
  const lossless = Buffer.from(readFixture('lossless.webp')).subarray(12);
  const frame = riffChunk('ANMF', Buffer.concat([Buffer.alloc(16, 1), lossless, riffChunk('XMP ', text)]));
  const files = [
    ['jpeg', photo], ['jpeg', readFixture('progressive.jpg')], ['jpeg', readFixture('hostile-exif.jpg')], ['jpeg', Buffer.concat([photo, photo])],
    ['png', png(picture(2, 2), chunk('eXIf', exif), chunk('iTXt', text), chunk('tEXt', text))], ['png', readFixture('alpha.png')],
    ['webp', webpWithExif(picture(), exif)], ['webp', readFixture('lossy.webp')],
    ['webp', riff(riffChunk('VP8X', Buffer.from([0x1e, 0, 0, 0, 15, 0, 0, 7, 0, 0])), riffChunk('ANIM', Buffer.alloc(6)), frame, frame, riffChunk('EXIF', exif))],
  ].map(([type, bytes]) => ({ type, bytes: new Uint8Array(bytes) }));
  for (const { bytes, type } of files) assert.ok(Cleaner.clean(bytes, type), type);
  let cleaned = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const { bytes: whole, type } = files[random(files.length)];
    let bytes = whole.slice();
    for (let i = random(6); i > 0; i--) bytes[random(random(2) ? bytes.length : Math.min(bytes.length, 300))] = random(3) ? random(256) : 255 * random(2);
    const at = random(bytes.length);
    // A part missing, a part twice, or the end missing.
    if (random(6) === 0) bytes = new Uint8Array(Buffer.concat([bytes.subarray(0, at), bytes.subarray(Math.min(bytes.length, at + random(40)))]));
    else if (random(6) === 0) bytes = new Uint8Array(Buffer.concat([bytes.subarray(0, at), bytes.subarray(random(at + 1))]));
    else if (random(6) === 0) bytes = bytes.slice(0, at);
    const start = performance.now();
    const about = `round ${round} with SEED=${SEED}, ${type}`;
    const result = Cleaner.clean(bytes, type);
    assert.ok(performance.now() - start < 1000, `${about} is slow`);
    if (!result) continue;
    cleaned++;
    assert.ok(result.length <= bytes.length, about);
    assert.deepEqual(Formats.dimensions(result, type), Formats.dimensions(bytes, type), about);
    const metadata = Metadata.read(result, type);
    assert.deepEqual(Metadata.kinds(metadata).filter((kind) => kind !== 'icc'), [], about);
    assert.deepEqual(Cleaner.clean(result, type), result, `${about} is not done`);
    const resolution = Resolution.read(bytes, type);
    if (resolution) assert.ok([resolution.x, resolution.y].every((value) => value >= 1 && value <= 30_000 && Number(value.toFixed(3)) === value), about);
    if (type === 'png' && round % 4 === 0) {
      const packed = await PngPack.pack(result);
      assert.ok(!packed || packed.length < result.length, about);
    }
  }
  assert.ok(cleaned > ROUNDS / 10 && cleaned < ROUNDS, `${cleaned} were cleaned`);
});

// Unlike in damaged files, the packed data is whole here, but says other things than the
// header: too much, too little, unknown filters, and colors that are not in the palette.
test(`PNG files that lie about their pixels are refused or keep them (SEED=${SEED})`, async (t) => {
  t.diagnostic(`SEED=${SEED}`);
  const header = (width, height, ...rest) => {
    const bytes = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, ...rest]);
    bytes.writeUInt32BE(width);
    bytes.writeUInt32BE(height, 4);
    return bytes;
  };
  const some = (length) => Buffer.from(Array.from({ length }, () => random(256)));
  let used = 0;
  for (let round = 0; round < 2000; round++) {
    const about = `round ${round} with SEED=${SEED}`;
    const [width, height] = [1 + random(40), 1 + random(40)];
    const color = [0, 2, 3, 4, 6, 3, random(256)][random(7)];
    const depth = [8, 8, 8, 1, 2, 4, 16, random(256)][random(8)];
    const isInterlaced = random(3) === 0;
    const rowBytes = Math.ceil((width * depth * ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color] ?? 1)) / 8);
    const rows = isInterlaced ? [some(random(2) ? width * height * 4 : 60)] : Array.from({ length: height + (random(8) ? 0 : random(3) - 1) }, () => Buffer.concat([Buffer.from([random(200) ? random(5) : random(256)]), random(4) ? Buffer.alloc(rowBytes, random(256)) : some(rowBytes)]));
    const extra = [
      ...(color === 3 || random(6) === 0 ? [chunk('PLTE', some(random(4) ? 3 * random(257) : random(900)))] : []),
      ...(random(2) ? [chunk('tRNS', some(random(300)))] : []),
      ...(random(8) ? [] : [chunk('acTL', some(random(12)))]),
    ];
    const dimensions = random(12) ? [width, height] : [random(3) ? random(2 ** 31) : 0, 1 + random(70_000)];
    const start = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
    const bytes = new Uint8Array(Buffer.concat([start, chunk('IHDR', header(...dimensions, depth, color, 0, 0, Number(isInterlaced))), ...extra, chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]));
    const began = performance.now();
    const before = await PngPack.read(bytes);
    const options = random(2) ? { quality: random(101) / 100 } : { limit: 1 + random(bytes.length) };
    const { blob } = await Compress.save({ width, height }, bytes, 'png', { ...options, colors: 'lossless' });
    const reduced = await Compress.save({ width, height }, bytes, 'png', { ...options, colors: 'reduce', isDithered: random(2) === 1 });
    assert.ok(performance.now() - began < 2000, `${about} is slow`);
    assert.ok(blob.size <= bytes.length && reduced.blob.size <= bytes.length, about);
    const after = new Uint8Array(await blob.arrayBuffer());
    if (before) {
      used++;
      assert.deepEqual((await PngPack.read(after)).data, before.data, about);
      const { width: across, height: down } = await PngPack.read(new Uint8Array(await reduced.blob.arrayBuffer()));
      assert.deepEqual([across, down], [width, height], about);
    }
  }
  assert.ok(used > 300 && used < 2000, `${used} were read`);
});

// What a file can be called on another system, or in a folder someone sent.
test(`no name makes a path that is unsafe to unpack (SEED=${SEED})`, (t) => {
  t.diagnostic(`SEED=${SEED}`);
  const PIECES = ['..', '.', '/', '/', '\\', ':', 'C:', ' ', 'a', 'B', '.png', '.', 'con', 'NUL', 'com1', '\0', '\n', '\u202e', '\ud83c', '\udf88', 'é', 'e\u0301', '~', '*', '<b>', ' (2)', 'x'.repeat(250)];
  const make = () => Array.from({ length: random(9) }, () => PIECES[random(PIECES.length)]).join('');
  for (let round = 0; round < ROUNDS / 4; round++) {
    const given = Array.from({ length: 1 + random(6) }, make);
    const names = Names.unique(given);
    const about = `${JSON.stringify(given)} gives ${JSON.stringify(names)}, with SEED=${SEED}`;
    assert.equal(new Set(names.map((name) => name.normalize('NFC').toLowerCase())).size, given.length, about);
    for (const name of names) {
      assert.ok(name.isWellFormed(), about);
      assert.doesNotMatch(name, /[\x00-\x1f\\:*?"<>|\u202a-\u202e]/, about);
      for (const part of name.split('/')) {
        assert.ok(part && !/^\.+$|[. ]$|^ /.test(part) && part.length < 230, about);
        assert.doesNotMatch(part, /^(?:con|nul|com1) *(?:\.|$)/i, about);
      }
    }
    assert.doesNotMatch(Names.output(given[0], 'png'), /[/\\:\0]|^\.|^(?:con|nul|com1)\./i, about);
  }
});
