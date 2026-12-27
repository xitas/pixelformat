'use strict';

// Works on one image after another: the chosen one first, then the others in
// order. When the settings change, every result is made again. Each tool has a
// queue of its own, which only runs while the tool is shown. Pure.
const Queue = (() => {
  // process(image, settings) returns a promise of a result. onChange(image, entry)
  // is called when the state of an image changes, and onChange() when that of many
  // does. An entry is { state, result, error }, with the state "waiting",
  // "working", "done" or "failed".
  function create({ process, onChange = () => {} }) {
    const entries = new Map(); // By the id of the image.
    let images = [];
    let chosenId = null;
    let settings = null;
    let version = 0; // Of the settings.
    let isActive = false;
    let isRunning = false;
    let waiters = [];

    const fresh = () => ({ state: 'waiting', result: null, error: null });
    const isOpen = (id) => ['waiting', 'working'].includes(entries.get(id)?.state);

    function next() {
      const waiting = images.filter(({ id }) => entries.get(id).state === 'waiting');
      return waiting.find(({ id }) => id === chosenId) ?? waiting[0];
    }

    // Images that are gone don't have to be waited for.
    function tellWaiters() {
      const ready = waiters.filter(({ ids }) => !ids.some(isOpen));
      waiters = waiters.filter((waiter) => !ready.includes(waiter));
      for (const { resolve } of ready) resolve();
    }

    async function run() {
      if (isRunning) return;
      isRunning = true;
      for (let image; isActive && settings && (image = next()); ) {
        const entry = entries.get(image.id);
        const started = version;
        entry.state = 'working';
        onChange(image, entry);
        let outcome;
        try {
          outcome = { state: 'done', result: await process(image, settings) };
        } catch (error) {
          outcome = { state: 'failed', error };
        }
        // Meanwhile the image may be gone, or its result be of no more use.
        if (entries.get(image.id) !== entry || started !== version) continue;
        Object.assign(entry, outcome);
        onChange(image, entry);
        tellWaiters();
      }
      isRunning = false;
    }

    function setImages(list, chosen) {
      images = list;
      chosenId = chosen;
      const ids = new Set(images.map(({ id }) => id));
      for (const id of entries.keys()) if (!ids.has(id)) entries.delete(id);
      for (const id of ids) if (!entries.has(id)) entries.set(id, fresh());
      tellWaiters();
      run();
    }

    // Lets go of the results made with other settings at once.
    function setSettings(changed) {
      if (settings && JSON.stringify(changed) === JSON.stringify(settings)) return;
      settings = changed;
      version++;
      for (const entry of entries.values()) Object.assign(entry, fresh());
      onChange();
      run();
    }

    // The finished work, for restore() after images were removed.
    const save = () => ({ version, entries: [...entries].filter(([id]) => !isOpen(id)) });

    // Goes before setImages with the images that come back. Work done with other
    // settings is of no more use, and is done again.
    function restore(saved) {
      if (saved.version !== version) return;
      for (const [id, entry] of saved.entries) if (!entries.has(id)) entries.set(id, entry);
    }

    function setActive(value) {
      isActive = value;
      run();
    }

    const open = (ids = images.map(({ id }) => id)) => ids.filter(isOpen);

    // Until none of these images is waiting or being worked on.
    function whenDone(ids = images.map(({ id }) => id)) {
      return new Promise((resolve) => {
        waiters.push({ ids, resolve });
        tellWaiters();
      });
    }

    return { setImages, setSettings, setActive, save, restore, open, whenDone, entry: (id) => entries.get(id) ?? null };
  }

  return { create };
})();
