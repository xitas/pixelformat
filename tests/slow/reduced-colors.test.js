'use strict';

// Reduces the colors of random pictures, writes and reads them back, and fits files
// into random sizes, which may never be exceeded.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('../unit/helpers.js');
const { pixels } = require('../unit/png-reader.js');
const { png } = require('../../tools/make-fixtures.js');

const { Colors, Compress, Encode, Fit, PngPack } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Zip', 'Cleaner', 'PngPack', 'Writers', 'TiffRead', 'Encode', 'Fit', 'Colors', 'Compress']);
const SEED = Number(process.env.SEED ?? Date.now() % 1e9);

// The mulberry32 generator.
let state = SEED;
function random(limit) {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * limit);
}

// Areas of one color, slopes and noise, opaque or not.
function draw() {
  const [width, height] = [1 + random(90), 1 + random(90)];
  const data = new Uint8Array(width * height * 4);
  const kinds = Array.from({ length: 1 + random(5) }, () => ({ kind: random(3), color: [random(256), random(256), random(256), [255, 0, random(256)][random(3)]], slope: random(9) }));
  for (let i = 0; i < width * height; i++) {
    const [x, y] = [i % width, Math.floor(i / width)];
    const { kind, color, slope } = kinds[Math.floor((x * kinds.length) / width)];
    for (let j = 0; j < 4; j++) data[i * 4 + j] = !kind || (j === 3 && color[3] === 255) ? color[j] : kind === 1 ? (color[j] + (x + y) * slope) >> 2 : random(256);
  }
  return { width, height, data, bytes: new Uint8Array(png({ width, height, at: (x, y) => data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4) })) };
}

function run(name, rounds, work) {
  test(`${name} (SEED=${SEED})`, async (t) => {
    t.diagnostic(`SEED=${SEED}`);
    for (let round = 0; round < rounds; round++) {
      try {
        await work();
      } catch (error) {
        error.message = `Round ${round} with SEED=${SEED}: ${error.message}`;
        throw error;
      }
    }
  });
}

run('random pictures with fewer colors come back as they were reduced', 700, async () => {
  const picture = draw();
  const { width, height, data } = picture;
  assert.deepEqual((await PngPack.read(picture.bytes)).data, data);
  const exact = Colors.exact(data);
  const image = Colors.prepare(data, width, height);
  const result = exact ?? Colors.reduce(image, { difference: random(60), isDithered: random(2) === 1 }) ?? Colors.apply(image, Colors.choose(image, 3 + random(254)), random(2) === 1);
  assert.ok(result.palette.length <= 1024 && result.indices.every((index) => index * 4 < result.palette.length));
  const after = pixels(await PngPack.index(picture.bytes, { width, height, ...result })).data;
  if (exact) assert.deepEqual(after, Buffer.from(data));
  assert.deepEqual(after, Buffer.from(data.map((_, i) => result.palette[result.indices[i >> 2] * 4 + (i & 3)])));
  // Opaque stays opaque, and clear stays clear.
  const kindOf = (alpha) => (alpha === 255 ? 2 : alpha ? 1 : 0);
  assert.ok(data.every((value, i) => i % 4 !== 3 || kindOf(value) === kindOf(after[i])));
});

run('a file size is never exceeded without saying so', 250, async () => {
  const { bytes, width, height } = draw();
  Encode.shrink = async (image, size) => ({ ...size, data: Uint8Array.from({ length: size.width * size.height * 4 }, (_, i) => image.data[i % image.data.length]) });
  const limit = 1 + random(bytes.length);
  const { blob, isOver } = await Compress.save({ width, height }, bytes, 'png', { limit, mayShrink: random(2) === 1, colors: ['reduce', 'lossless'][random(2)], isDithered: random(2) === 1 });
  assert.ok(isOver ? blob.size > limit : blob.size <= limit, `${blob.size} of ${limit}`);
  assert.ok(blob.size <= bytes.length);
});

run('the search is never wrong about sizes that jump up and down', 20_000, async () => {
  const [steps, jumps] = [1 + random(128), 1 + random(400)];
  const sizes = Array.from({ length: steps }, (_, i) => 100 + i * random(60) + random(jumps));
  const limit = random(6000);
  const { found, least, tries } = await Fit.best({ limit, steps, first: random(steps), make: async (i) => ({ size: sizes[i] }) });
  assert.ok(tries <= Fit.MOST_TRIES);
  if (found) assert.ok(found.made.size <= limit && found.made.size === sizes[found.step]);
  else assert.ok(least.made.size > limit);
});
