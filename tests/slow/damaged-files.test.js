'use strict';

// Reads files with random damage: nothing may fail or take long.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, loadScripts, readFixture } = require('../unit/helpers.js');

const { SvgFile, Formats, Metadata } = loadScripts(['SvgFile', 'Formats', 'Metadata']);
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
    } catch (error) {
      error.message = `Round ${round} with SEED=${SEED}, ${type}: ${error.message}`;
      throw error;
    }
    assert.ok(performance.now() - start < 1000, `round ${round} with SEED=${SEED} is slow`);
  }
});
