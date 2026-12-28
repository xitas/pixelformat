'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Fit } = loadScripts(['Fit']);

// Searches among these sizes and checks what always has to be true.
async function search(sizes, limit, first) {
  const asked = [];
  const result = await Fit.best({ limit, steps: sizes.length, first, make: async (step) => (asked.push(step), { size: sizes[step] }) });
  assert.equal(result.tries, asked.length);
  assert.ok(asked.length <= Fit.MOST_TRIES, `${asked.length} tries`);
  assert.equal(new Set(asked).size, asked.length, 'nothing is tried twice');
  assert.ok(asked.every((step) => step >= 0 && step < sizes.length));
  if (result.found) assert.ok(result.found.made.size <= limit);
  return { step: result.found?.step ?? null, least: result.least.made.size, tries: asked.length };
}
const steady = (count, start = 20_000, growth = 1.03) => Array.from({ length: count }, (_, i) => Math.round(start * growth ** i));

test('finds the very best that fits, in few tries, wherever it is', async () => {
  for (const sizes of [steady(56), steady(56, 5000, 1.08), steady(128), steady(1), steady(2), Array.from({ length: 56 }, (_, i) => 9000 + i ** 3)]) {
    let all = 0;
    for (let step = 0; step < sizes.length; step++) {
      const { step: found, tries } = await search(sizes, sizes[step], 35 % sizes.length);
      assert.equal(found, step);
      all += tries;
    }
    assert.ok(all / sizes.length <= 6.5, `${all / sizes.length} tries on average`);
  }
});

test('takes the best when all fit, and soon says when none does', async () => {
  const sizes = steady(56);
  assert.equal((await search(sizes, 1e9)).step, 55);
  assert.deepEqual(await search(sizes, sizes[0] - 1), { step: null, least: sizes[0], tries: 2 });
  assert.deepEqual(await search(sizes, 5000), { step: null, least: sizes[0], tries: 2 });
});

test('sizes that don’t grow steadily never lead over the limit', async () => {
  const jumpy = steady(56).map((size, i) => size + (i % 3 === 1 ? 4000 : 0));
  for (let limit = 15_000; limit < 110_000; limit += 700) {
    const { step } = await search(jumpy, limit);
    if (limit >= jumpy[0]) assert.ok(step !== null, `${limit}`);
  }
  for (const sizes of [Array(56).fill(5000), steady(56).reverse()]) for (const limit of [4000, 5000, 60_000]) await search(sizes, limit);
});

test('makes a picture smaller only as far as necessary', async () => {
  for (const [width, height] of [[4000, 3000], [1600, 1200], [3000, 20]]) {
    // As files are: some bytes for the pixels, and some for the rest.
    const sizeOf = (w, h) => Math.round((w * h) ** 0.93 * 0.2 + 700);
    const full = sizeOf(width, height);
    for (const part of [0.9, 0.5, 0.1]) {
      const limit = Math.round(full * part);
      if (limit < 800) continue;
      const { found, tries } = await Fit.shrink({ limit, width, height, size: full, make: async (size) => ({ size: sizeOf(size.width, size.height) }) });
      assert.ok(tries <= 6, `${tries} tries`);
      assert.ok(found.made.size <= limit && found.made.size > limit * 0.9, `${found.made.size} of ${limit}`);
      assert.ok(Math.abs(found.width / found.height - width / height) < (width / height) * 0.1);
    }
  }
});

test('gives up when even one pixel is too much', async () => {
  const { found, tries } = await Fit.shrink({ limit: 500, width: 800, height: 600, size: 90_000, make: async () => ({ size: 700 }) });
  assert.equal(found, null);
  assert.ok(tries <= Fit.MOST_TRIES);
});
