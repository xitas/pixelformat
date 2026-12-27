'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createServer, listen } = require('../../tools/serve.js');

let root;
let server;
let port;

// Sends the path exactly as given; fetch() would resolve ".." first.
function request(rawPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    http
      .request({ host: '127.0.0.1', port, path: rawPath, method, agent: false }, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => (body += chunk));
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
      })
      .on('error', reject)
      .end();
  });
}

test.before(async () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelformat-serve-'));
  root = path.join(parent, 'site');
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(parent, 'outside.txt'), 'outside');
  fs.writeFileSync(path.join(root, 'index.html'), '<h1>home</h1>');
  fs.writeFileSync(path.join(root, 'assets', 'App.js'), 'app');
  fs.writeFileSync(path.join(root, '.git', 'config'), 'secret');
  fs.writeFileSync(path.join(root, '.env'), 'secret');
  server = createServer(root);
  port = new URL(await listen(server)).port;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(path.dirname(root), { recursive: true });
});

test('serves files and the index page under /pixelformat/', async () => {
  const home = await request('/pixelformat/?x=1');
  assert.equal(home.status, 200);
  assert.equal(home.body, '<h1>home</h1>');
  assert.match(home.headers['content-type'], /^text\/html/);

  const script = await request('/pixelformat/assets/App.js');
  assert.equal(script.body, 'app');
  assert.match(script.headers['content-type'], /^text\/javascript/);

  const head = await request('/pixelformat/assets/App.js', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
});

test('redirects to the slash form', async () => {
  assert.equal((await request('/')).headers.location, '/pixelformat/');
  assert.equal((await request('/pixelformat')).headers.location, '/pixelformat/');
  assert.equal((await request('/pixelformat/assets')).headers.location, '/pixelformat/assets/');
});

for (const [name, rawPath, status] of [
  ['a path outside the base', '/index.html', 404],
  ['a missing file', '/pixelformat/missing.js', 404],
  ['a directory without an index', '/pixelformat/assets/', 404],
  ['a file with a trailing slash', '/pixelformat/index.html/', 404],
  ['the wrong case in a file name', '/pixelformat/assets/app.js', 404],
  ['the wrong case in a directory', '/pixelformat/Assets/App.js', 404],
  ['the wrong case in the base', '/PixelFormat/', 404],
  ['a trailing dot, which Windows ignores', '/pixelformat/index.html.', 404],
  ['a dotfile', '/pixelformat/.env', 403],
  ['a file in a dot directory', '/pixelformat/.git/config', 403],
  ['an encoded dotfile', '/pixelformat/%2eenv', 403],
  ['".."', '/pixelformat/../outside.txt', 403],
  ['an encoded ".."', '/pixelformat/%2e%2e/outside.txt', 403],
  ['".." with an encoded slash', '/pixelformat/assets%2f..%2f..%2foutside.txt', 403],
  ['".." with backslashes', '/pixelformat/..%5coutside.txt', 400],
  ['an alternate data stream', '/pixelformat/index.html::$DATA', 400],
  ['a malformed escape', '/pixelformat/%zz', 400],
]) {
  test(`refuses ${name}`, async () => {
    const response = await request(rawPath);
    assert.equal(response.status, status);
    assert.equal(response.body, `${status}\n`);
  });
}

test('refuses methods other than GET and HEAD', async () => {
  assert.equal((await request('/pixelformat/', 'POST')).status, 405);
});
