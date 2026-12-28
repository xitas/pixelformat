'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, loadScripts } = require('./helpers.js');
const { compute } = require('../../tools/sw-version.js');

const { SwCore, SharedImages } = loadScripts(['SwCore', 'SharedImages']);
const SCOPE = 'https://xitas.github.io/pixelstudio/';
const read = (name) => fs.readFileSync(path.join(ROOT, name));

test('the version and the list of files are up to date', () => {
  const { version, shell } = compute();
  assert.equal(SwCore.VERSION, version, 'run: node tools/sw-version.js');
  assert.deepEqual(SwCore.SHELL, shell);
  assert.equal(SwCore.pageVersion(read('index.html').toString()), version);
  // Everything the page loads works offline.
  const loaded = [...read('index.html').toString().matchAll(/(?:src|href)="(assets\/[^"]+)"/g)].map(([, file]) => file);
  assert.ok(loaded.length > 20);
  assert.deepEqual(loaded.filter((file) => !shell.includes(file)), []);
});

test('the version changes with any file, but not with itself', () => {
  const { version } = compute();
  const withChange = (name, change) => compute(ROOT, (file) => (file === name ? Buffer.from(change(read(file).toString('latin1')), 'latin1') : read(file))).version;
  for (const name of SwCore.SHELL) assert.notEqual(withChange(name, (content) => `${content} `), version, name);
  assert.equal(withChange('index.html', (html) => html.replace(/(pixelstudio-version" content=")[^"]*/, '$1other')), version);
  assert.equal(withChange('assets/js/sw-core.js', (code) => code.replace(/VERSION = '[^']*'/, "VERSION = 'other'")), version);
});

test('answers only for the page and its files', () => {
  const route = (address, method = 'GET') => SwCore.route(method, new URL(address, SCOPE).href, SCOPE);
  for (const address of ['', 'index.html', '?from=home', '#convert']) assert.equal(route(address), 'page', address);
  for (const address of ['assets/js/app.js', 'assets/css/tokens.css', 'manifest.webmanifest']) assert.equal(route(address), 'shell', address);
  for (const address of [
    'assets/js/app.js?v=2',
    'assets/js/other.js',
    'assets/',
    'sw.js',
    'README.md',
    '/other-app/index.html',
    '/pixelstudios/index.html',
    'https://example.com/pixelstudio/index.html',
    'blob:https://xitas.github.io/pixelstudio/index.html',
  ]) {
    assert.equal(route(address), null, address);
  }
  assert.equal(route('', 'POST'), null);
  // Shared images never reach the network, whatever the address ends with.
  for (const address of ['share', 'share?a=1', 'share#a']) assert.equal(route(address, 'POST'), 'share', address);
  assert.equal(route('share'), null);
  assert.equal(route('/share', 'POST'), null);
  assert.equal(SwCore.route('GET', 'not a url', SCOPE), null);
});

test('keys never have a query or the end of the address', () => {
  const key = (address) => SwCore.keyFor(new URL(address, SCOPE).href, SCOPE);
  assert.equal(key('#share=1'), 'index.html');
  assert.equal(key('index.html?a=1#share=1'), 'index.html');
  assert.equal(key('assets/js/app.js'), 'assets/js/app.js');
  assert.equal(key('/other-app/'), null);
});

test('deletes only old caches of this app', () => {
  assert.equal(SwCore.SHELL_CACHE, `pixelstudio-shell-${SwCore.VERSION}`);
  assert.deepEqual(
    SwCore.stale([SwCore.SHELL_CACHE, SharedImages.CACHE, 'pixelstudio-shell-old', 'pixelstudio-other', 'text-diff-shell-1', 'pixelstudios-1', 'my-pixelstudio-1']),
    ['pixelstudio-shell-old', 'pixelstudio-other'],
    'a page may be about to read the shared images',
  );
  assert.equal(SwCore.SHARED_CACHE, SharedImages.CACHE);
});

// Runs sw.js with a stand-in for the browser. `server` answers fetch().
function startWorker(server) {
  const stores = new Map();
  const listeners = {};
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      addAll: async (requests) => {
        for (const { url } of requests) store.set(url, await server(url));
      },
      match: async (key) => store.get(key)?.clone(),
      put: async (key, response) => void store.set(key, response),
    };
  };
  const caches = { open, has: async (name) => stores.has(name), keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name) };
  const self = {
    registration: { scope: SCOPE },
    clients: { claim: async () => {} },
    skipWaiting: () => (self.skipped = true),
    addEventListener: (type, listener) => (listeners[type] = listener),
  };
  class Request {
    constructor(url) {
      this.url = url;
    }
  }
  new Function('self', 'caches', 'fetch', 'importScripts', 'Request', 'SwCore', 'SharedImages', read('sw.js').toString())(
    self, caches, async ({ url }) => server(url), () => {}, Request, SwCore, SharedImages,
  );
  const wait = async (type) => {
    let done;
    listeners[type]({ waitUntil: (promise) => (done = promise) });
    await done;
  };
  const get = async (address) => {
    let answer = null;
    listeners.fetch({ request: { method: 'GET', url: new URL(address, SCOPE).href }, respondWith: (promise) => (answer = promise) });
    return answer && (await answer).text();
  };
  const share = async (body) => {
    let answer = null;
    const request = { method: 'POST', url: `${SCOPE}share`, formData: async () => body };
    listeners.fetch({ request, respondWith: (promise) => (answer = promise) });
    return answer;
  };
  return { self, caches, stores, listeners, wait, get, share };
}

const page = (version, text) => `<meta name="pixelstudio-version" content="${version}">${text}`;

test('the worker answers from the network or its saved files', async () => {
  let version = SwCore.VERSION;
  let online = true;
  let status = 200;
  const worker = startWorker((url) => {
    if (!online) throw new TypeError('offline');
    const isPage = !/assets|manifest/.test(url);
    return new Response(isPage ? page(version, 'now') : `network ${url}`, { status });
  });
  worker.stores.set('pixelstudio-shell-old', new Map());
  worker.stores.set('other-app', new Map());
  await worker.wait('install');
  await worker.wait('activate');
  assert.deepEqual([...worker.stores.keys()], ['other-app', SwCore.SHELL_CACHE]);
  const saved = [...worker.stores.get(SwCore.SHELL_CACHE).keys()];
  assert.deepEqual(saved, SwCore.SHELL);

  // The saved page and scripts always belong together.
  worker.stores.get(SwCore.SHELL_CACHE).set('index.html', new Response('saved page'));
  assert.equal(await worker.get('#share=1'), page(version, 'now'));
  version = 'newer';
  assert.equal(await worker.get(''), 'saved page');
  version = SwCore.VERSION;
  status = 503;
  assert.equal(await worker.get(''), 'saved page');
  online = false;
  assert.equal(await worker.get('?a=1#share=1'), 'saved page');
  assert.equal(await worker.get('assets/js/app.js'), 'network assets/js/app.js');
  assert.equal(await worker.get('README.md'), null);
  assert.deepEqual([...worker.stores.get(SwCore.SHELL_CACHE).keys()], saved, 'answering saves nothing');

  assert.equal(worker.self.skipped, undefined);
  worker.listeners.message({ data: { type: 'skip-waiting' } });
  assert.equal(worker.self.skipped, true);
});

test('the worker keeps shared images for the page and never sends them', async () => {
  const worker = startWorker(() => assert.fail('no request'));
  const form = new FormData();
  form.append('images', new File(['one'], '1.jpg', { type: 'image/jpeg' }));
  const answer = await worker.share(form);
  assert.equal(answer.status, 303);
  const address = new URL(answer.headers.get('location'));
  assert.equal(address.href.split('#')[0], SCOPE, 'the id is not in the part that is sent');
  const { files } = await SharedImages.take(worker.caches, SharedImages.idFrom(address.hash));
  assert.deepEqual(files.map(({ name }) => name), ['1.jpg']);
  assert.deepEqual([...worker.stores.keys()], []);

  // Also when they can't be read.
  assert.match((await worker.share(null)).headers.get('location'), /#share=failed$/);
});

test('the worker does not install files of another version', async () => {
  const worker = startWorker(() => new Response(page('newer', '')));
  await assert.rejects(worker.wait('install'), /another version/);
});
