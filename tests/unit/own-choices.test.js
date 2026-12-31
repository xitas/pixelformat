'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { OwnChoices } = loadScripts(['OwnChoices']);

test('one choice for all images, own ones for some, and older states stay as they were', () => {
  const { start, entryOf, choiceOf, withEntry, withChoice, withOwn, shareOwn } = OwnChoices.create({ isSame: (a, b) => a.size === b.size, rest: { note: '' } });
  const [a, b] = [{}, {}];
  const first = start({ size: 1 });
  const own = withChoice(withOwn(first, b, true), b, { size: 2 });
  assert.deepEqual([a, b].map((image) => choiceOf(own, image).size), [1, 2]);
  const both = withEntry(withChoice(own, a, { size: 3 }), b, { note: 'x' });
  assert.deepEqual([a, b].map((image) => choiceOf(both, image).size), [3, 2]);
  const shared = shareOwn(both, b);
  assert.deepEqual([choiceOf(shared, a).size, entryOf(shared, b)], [2, { note: 'x', own: null }], 'the rest stays');
  assert.equal(withEntry(shared, b, { note: '' }).images.size, 0, 'nothing is kept for images without anything of their own');
  assert.deepEqual([first.images.size, choiceOf(own, a).size], [0, 1]);
  for (const same of [withOwn(own, a, false), withChoice(own, b, { size: 2 }), withEntry(own, a, { note: '' }), shareOwn(own, a)]) assert.equal(same, own);
});
