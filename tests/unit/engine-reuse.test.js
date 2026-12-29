'use strict';

// The engine can be used by any tool, or by another app: it knows nothing of the
// page or of this app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, FILES, ENGINE, READING, allScripts, loadScripts } = require('./helpers.js');

const read = (name) => fs.readFileSync(path.join(ROOT, 'assets', 'js', FILES[name]), 'utf8');
const others = Object.keys(FILES).filter((name) => !ENGINE.includes(name) && !READING.includes(name));
const PAGE = /getElementById|querySelector|document\.(?:body|title|documentElement|addEventListener)|(?<!\.)\baddEventListener|localStorage|sessionStorage|\b(?:location|history)\.|\bwindow\b|pixel\s?studio/i;

// What a script refers to outside its comments.
function problems(source) {
  const code = source.replace(/\/\*[^]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  return [...others.filter((name) => new RegExp(`\\b${name}\\s*[.(]`).test(code)), ...(code.match(PAGE) ?? [])];
}

test('the engine refers to no page and no part of the app', () => {
  for (const name of [...ENGINE, ...READING]) {
    assert.deepEqual(problems(read(name)), [], name);
    assert.doesNotMatch(read(name), /pixel\s?studio/i, name);
  }
  assert.deepEqual(problems("Settings.get('x'); // Theme.current()"), ['Settings']);
  assert.deepEqual(problems("document.body.append('x')"), ['document.body']);
});

test('every script of the app is known here', () => {
  const files = allScripts().filter((name) => name !== 'app.js');
  assert.deepEqual(files.sort(), Object.values(FILES).sort());
});

test('each engine file starts with a comment that names all it offers', () => {
  const engine = loadScripts(ENGINE);
  for (const name of ENGINE) {
    const [comment] = read(name).match(/(?:^\/\/.*\n)+/m);
    for (const key of Object.keys(engine[name])) if (key !== 'source') assert.match(comment, new RegExp(`\\b${key}\\b`), `${name}.${key}`);
  }
});
