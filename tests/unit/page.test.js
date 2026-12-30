'use strict';

// Checks of the page and its scripts as text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, allScripts } = require('./helpers.js');

const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const html = read('index.html');
const scripts = allScripts().map((name) => `assets/js/${name}`);

// Ways to turn text into markup or code.
const UNSAFE = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|setHTMLUnsafe|parseHTMLUnsafe|createContextualFragment|DOMParser|srcdoc)\b|\bdocument\.write|\beval\s*\(|\bFunction\s*\(|\b(?:setTimeout|setInterval)\s*\(\s*['"`]/;

test('no script turns text into markup or code', () => {
  for (const name of [...scripts, 'sw.js']) assert.doesNotMatch(read(name), UNSAFE, name);
  for (const bad of ['a.innerHTML = b', 'a.outerHTML = b', 'a.insertAdjacentHTML(b)', 'document.writeln(a)', 'eval (a)', 'new Function(a)', "setTimeout('a')"]) assert.match(bad, UNSAFE);
});

test('the page has no inline scripts, handlers or styles', () => {
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/);
  assert.doesNotMatch(html, /\s(?:on[a-z]+|style)=/i);
});

test('the page only points to its own files', () => {
  const addresses = [...html.matchAll(/\s(?:src|href)="([^"]*)"/g)].map(([, address]) => address).filter((address) => !address.startsWith('#'));
  assert.ok(addresses.length > 5);
  for (const address of addresses) {
    assert.match(address, /^assets\//);
    assert.ok(fs.existsSync(path.join(ROOT, address)), address);
  }
  assert.doesNotMatch(['style', 'tokens', 'inspect'].map((name) => read(`assets/css/${name}.css`)).join(''), /url\(|@import/);
});

// If the site's data was cleared, a browser may send a shared photo to the server.
test('no sentence promises more about privacy than is true', () => {
  const TOO_MUCH = /never (?:leaves?|uploaded)|nothing (?:ever )?leaves|(?:images|photos|files|everything) stays? on (?:this|your) device/i;
  for (const name of ['index.html', 'README.md', 'CHANGELOG.md', 'manifest.webmanifest', 'package.json', 'assets/js/app.js', 'assets/js/pwa.js']) assert.doesNotMatch(read(name).replace(/\s+/g, ' '), TOO_MUCH, name);
  const readme = read('README.md').replace(/\s+/g, ' ');
  for (const section of ['Privacy', 'Limitations']) assert.match(readme.split(`## ${section} `)[1].split(' ## ')[0], /browser may send (?:that|the) photo to the web server/, section);
  assert.match(html, /id="menu-sharing" hidden>[^<]*open the app once[^<]*may send the photo to the web server/);
});

// Otherwise browsers get the scripts one after another, which on a slow
// connection takes several times as long.
test('the page loads every script but those of Inspect once, those at its end ahead and in the same order', () => {
  const [head, body] = html.split('<body>');
  const find = (part, pattern) => [...part.matchAll(pattern)].map(([, address]) => address);
  const ahead = find(head, /<link rel="preload" as="script" href="([^"]+)">/g);
  assert.deepEqual(ahead, find(body, /<script src="([^"]+)"><\/script>/g));
  assert.deepEqual([...find(head, /<script src="([^"]+)"><\/script>/g), ...ahead].sort(), scripts.filter((name) => name !== 'assets/js/sw-core.js' && !name.startsWith('assets/js/inspect/')).sort(), 'only the service worker loads sw-core.js');
  assert.doesNotMatch(html, /js\/inspect\//);
});

test('the version is the same in the package, the list of shortcuts and the changelog', () => {
  const { version } = JSON.parse(read('package.json'));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const lock = JSON.parse(read('package-lock.json'));
  assert.deepEqual([lock.version, lock.packages[''].version], [version, version]);
  assert.ok(html.includes(`<p class="note" id="app-version">PixelStudio ${version}</p>`));
  assert.equal(read('CHANGELOG.md').match(/^## (\S+)/m)[1], version);
});
