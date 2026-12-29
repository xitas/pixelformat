'use strict';

// Small copies of images, made one at a time and only while nothing else is to be
// done. Large files are opened for them, so only for images that can be seen. What
// was made is kept as a small file, and as pixels only for the last ones used. Pure.
const SmallPictures = (() => {
  const MOST_OPEN = 60; // Kept as pixels, about 0.4 MB each.

  // make(image, { signal }) promises { blob, width, height, isClear }, with the size
  // of the image itself. open(blob) promises its canvas. canBegin(image) tells whether
  // there is time and room now; call next() when that may have changed. onReady() is
  // called when there is one more. clear() lets go of all
  // pixels. Returns { want, next, stop, clear, put, of, working }.
  function create({ make, open, canBegin, onReady }) {
    const made = new WeakMap(); // By the image: what make() gave, or null if it failed.
    const opened = new Map(); // { canvas, width, height, isClear }, the last used at the end.
    const opening = new Set();
    let wanted = [];
    let work = null; // { image, controller }

    function keep(image, copy) {
      opened.delete(image);
      opened.set(image, copy);
      for (const old of [...opened.keys()].slice(0, -MOST_OPEN)) opened.delete(old);
    }

    async function next() {
      if (work) return;
      const image = wanted.find((each) => !made.has(each));
      if (!image || !canBegin(image)) return;
      const own = (work = { image, controller: new AbortController() });
      let result = null;
      try {
        result = await make(image, { signal: own.controller.signal });
      } catch {
        // It has none. Opening the image says what is wrong.
      }
      if (work !== own) return; // It was stopped.
      work = null;
      if (!made.has(image)) made.set(image, result);
      onReady();
      next();
    }

    // The images that can be seen, in the order of their turn.
    function want(images) {
      wanted = images;
      next();
    }

    // At once, for something that can't wait. It begins again later.
    function stop() {
      const { controller } = work ?? {};
      work = null;
      controller?.abort();
    }

    function clear() {
      stop();
      wanted = [];
      opened.clear();
    }

    // One that was made elsewhere, with a promise of its file.
    async function put(image, copy, file) {
      if (made.get(image)) return;
      keep(image, copy);
      const { width, height, isClear } = copy;
      const result = { blob: await file, width, height, isClear };
      if (result.blob) made.set(image, result);
    }

    // The copy, or null until it is ready.
    function of(image) {
      if (opened.has(image)) {
        const copy = opened.get(image);
        keep(image, copy);
        return copy;
      }
      const { blob, ...size } = made.get(image) ?? {};
      if (blob && !opening.has(image)) {
        opening.add(image);
        open(blob).then((canvas) => keep(image, { canvas, ...size }), () => made.set(image, null)).then(() => {
          opening.delete(image);
          onReady();
        });
      }
      return null;
    }

    return { want, next, stop, clear, put, of, working: () => work?.image ?? null };
  }

  return { create };
})();
