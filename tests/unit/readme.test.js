'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./helpers.js');
const { DEFAULT_PORT } = require('../../tools/serve.js');

const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const files = (folder) => fs.readdirSync(path.join(ROOT, folder));

test('links to files exist, with the same upper and lower case', () => {
  const paths = [...readme.matchAll(/\]\(([^)\s]+)\)/g)].map(([, address]) => address).filter((address) => !/^(?:https?:|#)/.test(address));
  assert.ok(paths.includes('LICENSE'));
  for (const each of paths) {
    let folder = '.';
    for (const name of each.split('/')) {
      assert.ok(files(folder).includes(name), each);
      folder = path.join(folder, name);
    }
  }
});

test('every command exists, and every command is described', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const [, name] of readme.matchAll(/`npm run ([\w:-]+)`/g)) assert.ok(scripts[name], name);
  for (const name of Object.keys(scripts)) assert.ok(readme.includes(name === 'test' ? '`npm test`' : `\`npm run ${name}\``), name);
  assert.ok(readme.includes(`http://127.0.0.1:${DEFAULT_PORT}/pixelformat/`));
});
