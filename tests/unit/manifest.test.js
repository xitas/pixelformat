'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, loadScripts } = require('./helpers.js');

const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const manifest = JSON.parse(read('manifest.webmanifest'));
const background = (theme) => read('assets/css/tokens.css').match(new RegExp(`:root\\[data-theme="${theme}"\\] \\{[^}]*?--bg: ([^;]+);`))[1];

test('the app has its name and stays in its own folder', () => {
  assert.equal(manifest.name, 'PixelStudio');
  assert.equal(manifest.display, 'standalone');
  for (const key of ['id', 'start_url', 'scope']) assert.equal(manifest[key], './', key);
});

test('its colors are those of the page', () => {
  assert.equal(manifest.background_color, background('dark'));
  assert.equal(manifest.theme_color, background('dark'));
  const metas = [...read('index.html').matchAll(/<meta name="theme-color" media="\(prefers-color-scheme: (\w+)\)" content="([^"]+)" data-bg="([^"]+)">/g)];
  assert.deepEqual(
    metas.map(([, ...values]) => values),
    ['light', 'dark'].map((theme) => [theme, background(theme), background(theme)]),
  );
});

test('its icons exist in the sizes it says', () => {
  for (const { src, sizes } of manifest.icons) {
    const bytes = fs.readFileSync(path.join(ROOT, src));
    assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, sizes, src);
  }
  assert.deepEqual(manifest.icons.map(({ purpose }) => purpose), ['any', 'any', 'maskable']);
});

// Only Chromium opens files with installed apps, and it can't open HEIC.
test('it opens every kind of image that Chromium can, in the window that is open', () => {
  const { Formats } = loadScripts(['SvgFile', 'Formats']);
  const [{ action, accept }, ...others] = manifest.file_handlers;
  assert.deepEqual([action, others], ['./', []]);
  const types = Object.entries(Formats.TYPES).filter(([type]) => type !== 'heic').map(([, type]) => type);
  assert.deepEqual(Object.keys(accept).sort(), types.map(({ mime }) => mime).sort());
  for (const { mime, extension } of types) assert.ok(accept[mime].includes(`.${extension}`), mime);
  assert.deepEqual(manifest.launch_handler, { client_mode: 'focus-existing' });
});

test('phones send shared images to the address that the worker answers', () => {
  const { SwCore } = loadScripts(['SwCore']);
  const { action, method, enctype, params } = manifest.share_target;
  assert.deepEqual([method, enctype], ['POST', 'multipart/form-data']);
  assert.deepEqual(params, { files: [{ name: 'images', accept: ['image/*'] }] });
  const scope = 'https://example.com/pixelstudio/';
  assert.equal(SwCore.route(method, new URL(action, scope).href, scope), 'share');
  // The page knows the address from its end.
  assert.match(read('assets/js/pwa.js'), new RegExp(`endsWith\\('/${SwCore.SHARE}'\\)`));
});

test('the page links it only from a script, so not when opened from disk', () => {
  assert.doesNotMatch(read('index.html'), /rel="manifest"|sw\.js/);
});
