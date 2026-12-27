'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Strip } = loadScripts(['SvgFile', 'Formats', 'Strip']);

test('a small picture that is not ready has the format in its place', () => {
  const cases = [['jpeg', 'x.png', 'JPEG'], [null, 'photo.heic', 'HEIC'], [null, 'README', 'File'], [null, 'a.', 'File']];
  for (const [type, name, text] of cases) assert.equal(Strip.formatOf({ type, name }), text);
});
