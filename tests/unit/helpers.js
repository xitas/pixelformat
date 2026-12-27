'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

// The file in assets/js that defines each global.
const FILES = {
  Decode: 'decode.js',
  Encode: 'encode.js',
  Engine: 'engine.js',
  Formats: 'formats.js',
  Metadata: 'metadata.js',
  Names: 'names.js',
  Resize: 'resize.js',
  Settings: 'settings.js',
  Support: 'support.js',
  SvgFile: 'svg-file.js',
  Theme: 'theme.js',
  Writers: 'writers.js',
  Zip: 'zip.js',
};

// Runs page scripts together, the way <script> tags share globals, and returns
// their globals.
function loadScripts(names, { window = {}, document = {} } = {}) {
  const source = names
    .map((name) => fs.readFileSync(path.join(ROOT, 'assets', 'js', FILES[name]), 'utf8'))
    .join('\n');
  return new Function('window', 'document', `${source}\nreturn { ${names.join(', ')} };`)(window, document);
}

const readFixture = (name) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', name)));

function fakeStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => void items.set(key, String(value)),
    removeItem: (key) => void items.delete(key),
  };
}

module.exports = { ROOT, loadScripts, readFixture, fakeStorage };
