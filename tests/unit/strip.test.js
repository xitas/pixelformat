'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Strip } = loadScripts(['SvgFile', 'Formats', 'Strip']);

test('a small picture that is not ready has the format in its place', () => {
  const cases = [['jpeg', 'x.png', 'JPEG'], [null, 'photo.heic', 'HEIC'], [null, 'README', 'File'], [null, 'a.', 'File']];
  for (const [type, name, text] of cases) assert.equal(Strip.formatOf({ type, name }), text);
});

test('draws only the tiles in view and a few beside them', () => {
  const range = (scroll, count = 1000, width = 720) => Strip.range({ count, step: 72, scroll, width });
  assert.deepEqual(range(0), [0, 14]);
  assert.deepEqual(range(7200), [96, 114]);
  assert.deepEqual(range(7201), [96, 115]);
  assert.deepEqual(range(71_280), [986, 1000]);
  assert.deepEqual([range(0, 3), range(0, 0), range(0, 1000, 0)], [[0, 3], [0, 0], [0, 4]]);
  assert.deepEqual(range(99_999, 5), [5, 5], 'after most images were removed');
});

test('knows which tiles can be seen', () => {
  const inView = (scroll, count = 1000, width = 720) => Strip.inView({ count, step: 72, scroll, width });
  assert.deepEqual([inView(0), inView(7201), inView(0, 3), inView(0, 1000, 0), inView(99_999, 5)], [[0, 10], [100, 111], [0, 3], [0, 0], [5, 5]]);
});

test('scrolls to a tile no further than needed', () => {
  const reveal = (at, scroll) => Strip.reveal({ at, step: 72, scroll, width: 720 });
  assert.deepEqual([reveal(0, 0), reveal(9, 0), reveal(10, 0), reveal(999, 0), reveal(5, 720), reveal(12, 720)], [0, 0, 72, 71_280, 360, 720]);
});
