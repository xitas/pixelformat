'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { SharedImages } = loadScripts(['SharedImages']);
const { CACHE, FAILED, MAX_FILES, MAX_BYTES, receive, take, pick, addressOf, idFrom } = SharedImages;

// A stand-in for the browser's caches. canPut(key) may refuse.
function fakeCaches(canPut = () => true) {
  const stores = new Map();
  return {
    stores,
    keys: (name = CACHE) => [...(stores.get(name)?.keys() ?? [])],
    has: async (name) => stores.has(name),
    delete: async (name) => stores.delete(name),
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async put(key, response) {
          if (!canPut(key)) throw new DOMException('Full', 'QuotaExceededError');
          store.set(key, await response.blob());
        },
        match: async (key) => (store.has(key) ? new Response(store.get(key)) : undefined),
        delete: async (key) => store.delete(key),
      };
    },
  };
}

function share(files) {
  const form = new FormData();
  form.append('title', 'Holiday');
  for (const file of files) form.append('images', file);
  return new Request('https://example.com/share', { method: 'POST', body: form });
}

const photo = (name, text = name) => new File([text], name, { type: 'image/jpeg' });

test('shared images are kept until they are read once', async () => {
  const caches = fakeCaches();
  await caches.open('other-app');
  const id = await receive(caches, share([photo('Käse 1.jpg', 'one'), photo('2.jpg', 'two')]));
  assert.match(id, /^[\da-f-]{36}$/);
  assert.equal(caches.keys().length, 3);
  const { files, leftOut } = await take(caches, id);
  assert.deepEqual(files.map(({ name, type }) => [name, type]), [['Käse 1.jpg', 'image/jpeg'], ['2.jpg', 'image/jpeg']]);
  assert.deepEqual(await Promise.all(files.map((file) => file.text())), ['one', 'two']);
  assert.equal(leftOut, 0);
  assert.deepEqual([...caches.stores.keys()], ['other-app'], 'nothing is left');
  assert.equal(await take(caches, id), null, 'only once');
});

test('any start of the page deletes what nobody has read', async () => {
  const caches = fakeCaches();
  await receive(caches, share([photo('1.jpg')]));
  assert.equal(await take(caches, null), null);
  assert.deepEqual([...caches.stores.keys()], []);
  await receive(caches, share([photo('1.jpg')]));
  const id = await receive(caches, share([photo('2.jpg')]));
  assert.deepEqual((await take(caches, id)).files.map(({ name }) => name), ['2.jpg']);
  assert.deepEqual([...caches.stores.keys()], []);
});

test('takes the images that fit, and counts the others', async () => {
  const sized = (size) => ({ size });
  assert.deepEqual([MAX_FILES, MAX_BYTES], [100, 500_000_000]);
  const many = Array.from({ length: 103 }, () => sized(1));
  assert.deepEqual([pick(many).taken.length, pick(many).leftOut], [100, 3]);
  const [a, b, c, d] = [sized(300e6), sized(200e6 + 1), sized(200e6), sized(1)];
  assert.deepEqual(pick([a, b, c, d]), { taken: [a, c], leftOut: 2 });

  const caches = fakeCaches();
  const id = await receive(caches, share(Array.from({ length: 102 }, (_, i) => photo(`${i}.jpg`))));
  const { files, leftOut } = await take(caches, id);
  assert.deepEqual([files.length, files.at(-1).name, leftOut], [100, '99.jpg', 2]);
});

test('without room for all images it keeps none', async () => {
  const caches = fakeCaches((key) => !key.endsWith('/1'));
  assert.equal(await receive(caches, share([photo('1.jpg'), photo('2.jpg')])), FAILED);
  assert.deepEqual(caches.keys(), []);
  assert.equal(await receive(caches, new Request('https://example.com/share', { method: 'POST', body: 'no form' })), FAILED);
});

test('a share that is not complete is not read, and is deleted', async () => {
  const caches = fakeCaches();
  const id = await receive(caches, share([photo('1.jpg')]));
  caches.stores.get(CACHE).delete(`shared/${id}/0`);
  assert.equal(await take(caches, id), null);
  assert.deepEqual([...caches.stores.keys()], []);
});

test('a browser that allows no caches is no error', async () => {
  const refuse = async () => { throw new DOMException('No', 'SecurityError'); };
  assert.equal(await take({ has: refuse }, 'a'), null);
  assert.equal(await take(undefined, null), null);
});

test('the id goes into the part of the address that is not sent', () => {
  assert.equal(addressOf('a-1'), '#share=a-1');
  assert.equal(idFrom(addressOf('a-1')), 'a-1');
  for (const hash of ['', '#convert', '#share=', '#share=a/b', '#reshare=a']) assert.equal(idFrom(hash), null, hash);
});
