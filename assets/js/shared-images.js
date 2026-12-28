'use strict';

// Images from the Share menu of a phone, on their way from the service worker to the
// page. Both load this file: the worker keeps the images in a cache of their own, and
// the page reads them once and deletes them. They never go through the network.
//
//   receive(caches, request)  for the worker: keeps the images of a share and
//                             promises its id, or "failed" when that isn't possible
//   take(caches, id)          for the page: promises { files, leftOut }, or null when
//                             there is nothing with this id. Afterwards nothing is
//                             kept, also of older shares that no page has read.
//   addressOf(id), idFrom(hash)   the id as the end of the page's address, which
//                             browsers send to nobody
const SharedImages = (() => {
  const CACHE = 'pixelstudio-shared';
  const FAILED = 'failed';
  const MAX_FILES = 100;
  const MAX_BYTES = 500e6;

  const keyOf = (id, name) => `shared/${id}/${name}`;

  // The files that fit, in their order, and how many do not.
  function pick(files) {
    const taken = [];
    let bytes = 0;
    for (const file of files) {
      if (taken.length === MAX_FILES || bytes + file.size > MAX_BYTES) continue;
      taken.push(file);
      bytes += file.size;
    }
    return { taken, leftOut: files.length - taken.length };
  }

  async function receive(caches, request) {
    const id = crypto.randomUUID();
    let cache = null;
    const kept = [];
    const keep = (name, body) => {
      kept.push(keyOf(id, name));
      return cache.put(keyOf(id, name), new Response(body));
    };
    try {
      const form = await request.formData();
      const { taken, leftOut } = pick([...form.values()].filter((value) => typeof value !== 'string'));
      cache = await caches.open(CACHE);
      for (const [i, file] of taken.entries()) await keep(i, file);
      // Goes last: without it the share is not complete.
      const list = taken.map(({ name, type, lastModified }) => ({ name, type, lastModified }));
      await keep('list', JSON.stringify({ list, leftOut }));
      return id;
    } catch {
      // There may be no room for the images.
      for (const key of kept) await cache.delete(key).catch(() => {});
      return FAILED;
    }
  }

  async function read(cache, id) {
    const saved = await cache.match(keyOf(id, 'list'));
    if (!saved) return null;
    const { list, leftOut } = await saved.json();
    const files = [];
    for (const [i, { name, type, lastModified }] of list.entries()) {
      const blob = await (await cache.match(keyOf(id, i))).blob();
      files.push(new File([blob], name, { type, lastModified }));
    }
    return { files, leftOut };
  }

  async function take(caches, id) {
    try {
      if (!(await caches.has(CACHE))) return null;
      try {
        return id ? await read(await caches.open(CACHE), id) : null;
      } finally {
        await caches.delete(CACHE);
      }
    } catch {
      return null; // The browser may allow no caches, or parts are missing.
    }
  }

  const addressOf = (id) => `#share=${id}`;
  const idFrom = (hash) => /^#share=([\w-]+)$/.exec(hash)?.[1] ?? null;

  return { CACHE, FAILED, MAX_FILES, MAX_BYTES, pick, receive, take, addressOf, idFrom };
})();
