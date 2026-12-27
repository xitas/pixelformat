'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, loadScripts, readFixture } = require('./helpers.js');
const { makeAll, samples } = require('../../tools/make-fixtures.js');

test('the fixtures are those the tool makes', () => {
  const all = makeAll();
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'tests', 'fixtures')).sort(), [...Object.keys(all), 'lossy.webp'].sort());
  for (const [name, bytes] of Object.entries(all)) assert.ok(bytes.equals(readFixture(name)), `${name} differs, run: node tools/make-fixtures.js`);
});

test('the samples in support.js are those the tool makes', () => {
  const { Support } = loadScripts(['SvgFile', 'Formats', 'Support']);
  for (const [type, bytes] of Object.entries(samples())) assert.equal(Support.SAMPLES[type], bytes.toString('base64'), `${type}, run: node tools/make-fixtures.js --samples`);
});
