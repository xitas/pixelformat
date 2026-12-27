'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Labels } = loadScripts(['Labels']);

test('writes sizes with one unit, never "1000 KB"', () => {
  const sizes = { 0: '0 bytes', 1: '1 byte', 999: '999 bytes', 1000: '1.0 KB', 9949: '9.9 KB', 9950: '10 KB', 486_200: '486 KB', 999_499: '999 KB', 999_500: '1.0 MB', 5_200_000: '5.2 MB', 999_949_999: '999.9 MB', 999_950_000: '1.0 GB' };
  for (const [bytes, text] of Object.entries(sizes)) assert.equal(Labels.size(Number(bytes)), text);
});

test('writes how much smaller or larger a result is', () => {
  const cases = [[5_200_000, 486_000, '−91%', '91% smaller'], [100, 112, '+12%', '12% larger'], [1000, 1001, 'same size', 'about the same size'], [1_000_000, 10, '−99%', '99% smaller'], [10, 35, '+250%', '250% larger']];
  for (const [before, after, short, words] of cases) assert.deepEqual([Labels.change(before, after), Labels.changeInWords(before, after)], [short, words]);
});

test('adds up what is finished', () => {
  const done = (before, after) => ({ state: 'done', before, after });
  assert.equal(Labels.totals([done(38_000_000, 6_000_000), done(400_000, 100_000)]), '2 images · 38.4 MB → 6.1 MB');
  assert.equal(Labels.totals([done(2000, 1000), { state: 'working', before: 9 }, { state: 'failed', before: 9 }]), '2 of 3 done · 1 failed · 2.0 KB → 1.0 KB');
  assert.equal(Labels.totals([{ state: 'waiting', before: 9 }]), '0 of 1 done');
  assert.equal(Labels.totals([{ state: 'failed', before: 9 }]), '1 image · 1 failed');
});

test('lists words', () => {
  assert.deepEqual([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map(Labels.list), ['', 'a', 'a and b', 'a, b and c']);
});
