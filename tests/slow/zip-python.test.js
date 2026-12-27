'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadScripts } = require('../unit/helpers.js');

const { Zip } = loadScripts(['SvgFile', 'Formats', 'Names', 'Zip']);
// On Windows "python3" may only be an offer to install it.
const python = ['python3', 'python'].find((name) => /^Python 3/.test(spawnSync(name, ['--version'], { encoding: 'utf8' }).stdout ?? ''));

const SCRIPT = `
import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    print(json.dumps([z.testzip(), [[i.filename, i.file_size, list(i.date_time)] for i in z.infolist()]]))
`;

test('Python reads the ZIP files', { skip: !python && 'Python 3 is not installed' }, async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelstudio-zip-'));
  try {
    const file = path.join(folder, 'images.zip');
    const files = [{ name: 'a.png', blob: new Blob(['one']) }, { name: 'a.png', blob: new Blob([new Uint8Array(5_000_000).fill(7)]) }, { name: 'é 日本 🎈.png', blob: new Blob([]) }];
    const zip = await Zip.create(files, { date: new Date(2026, 1, 3, 4, 5, 6) });
    fs.writeFileSync(file, Buffer.from(await zip.arrayBuffer()));
    const { stdout, stderr } = spawnSync(python, ['-I', '-c', SCRIPT, file], { encoding: 'utf8' });
    const date = [2026, 2, 3, 4, 5, 6];
    assert.deepEqual(JSON.parse(stdout || JSON.stringify(stderr)), [null, [['a.png', 3, date], ['a (2).png', 5_000_000, date], ['é 日本 🎈.png', 0, date]]]);
  } finally {
    fs.rmSync(folder, { recursive: true });
  }
});
