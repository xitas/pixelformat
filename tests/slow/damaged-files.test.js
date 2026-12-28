'use strict';

// Reads files with random damage: nothing may fail or take long.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { ROOT, loadScripts, readFixture } = require('../unit/helpers.js');
const { chunk, makeTiffs, picture, png, tiffFile } = require('../../tools/make-fixtures.js');

const { SvgFile, Formats, Metadata, Names, TiffRead } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Names', 'TiffRead']);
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
