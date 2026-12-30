'use strict';

// Works on several images at once: the chosen one first, then the others in order.
// When the settings change, every result is let go of and made again; after a stop,
// only that of the chosen image. Each tool has a queue of its own, which only begins
// work while the tool is shown. Pure.
const Queue = (() => {
  // process(image, settings, { signal }) returns a promise of a result. `signal`
  // tells when the result is of no more use. onChange(image, entry) is called when
  // the state of an image changes, and onChange() when that of many does. An entry
  // is { state, result, error, isOutdated }, with the state "waiting", "working",
  // "done" or "failed". An outdated one had a result, made with older settings.
  //
  // At most `slots` images are worked on at once, and only as many as `budget`
  // allows by costOf(image), but always one. An image whose cost is null can't be
  // begun yet. Where canRetry(error) is true, an image gets a second try while
  // nothing else is worked on.
  //
  // A queue that `isLazy` works only on the chosen image and on those that are wanted.
  // The others wait without being unfinished work. After a stop it goes on with those
  // it was at, but new settings end that, as nothing is of use any more.
  //
  // In a queue that `givesWay`, work on another image is stopped, to be done later,
  // when the chosen one has no room otherwise.
  function create({ process, onChange = () => {}, slots = 1, budget = Infinity, costOf = () => 0, canRetry = () => false, isLazy = false, givesWay = false }) {
    const entries = new Map(); // By the id of the image.
    const running = new Map(); // The same, of { entry, controller, cost }.
    let images = [];
    let chosenId = null;
    let settings = null;
    let version = 0; // Of the settings.
    let isActive = false;
    let isStopped = false;
    let waiters = [];

    const fresh = () => ({ state: 'waiting', result: null, error: null, isOutdated: false, isAlone: false, isWanted: false, isPaused: false });
    const renewed = ({ state, isOutdated }) => ({ ...fresh(), isOutdated: isOutdated || state === 'done' });
    const isUnfinished = () => [...entries.values()].some(({ state }) => state === 'waiting' || state === 'working');
    // Whether it will be worked on without anyone doing anything.
    const isOpen = (id) => {
      const entry = entries.get(id);
      if (entry?.state !== 'waiting') return entry?.state === 'working';
      return entry.isWanted || (isLazy ? id === chosenId && !entry.isPaused : !isStopped);
    };
    // Whether it waits for resume().
    const isPaused = (id) => {
      const entry = entries.get(id);
      return entry?.state === 'waiting' && (isLazy ? entry.isPaused : !isOpen(id));
    };

    function next() {
      const canBegin = (image) => entries.get(image.id).state === 'waiting' && isOpen(image.id) && costOf(image) !== null;
      const chosen = images.find(({ id }) => id === chosenId);
      return chosen && canBegin(chosen) ? chosen : images.find(canBegin);
    }

    // Images that are gone don't have to be waited for.
    function tellWaiters() {
      const ready = waiters.filter(({ ids }) => !ids.some(isOpen));
      waiters = waiters.filter((waiter) => !ready.includes(waiter));
      for (const { resolve } of ready) resolve();
    }

    // The next image waits for its turn even if a smaller one would fit, or a large
    // one could wait for ever.
    function fill() {
      while (isActive && settings) {
        const image = next();
        if (!image) return;
        const all = [...running.values()];
        const used = all.reduce((sum, { cost }) => sum + cost, 0);
        const isAlone = entries.get(image.id).isAlone || all.some(({ entry }) => entry.isAlone);
        if (!all.length || (all.length < slots && !isAlone && used + costOf(image) <= budget)) begin(image);
        else if (givesWay && image.id === chosenId) putBack([...running.keys()].at(-1));
        else return;
      }
    }

    async function begin(image) {
      const entry = entries.get(image.id);
      const work = { entry, controller: new AbortController(), cost: costOf(image) };
      running.set(image.id, work);
      entry.state = 'working';
      onChange(image, entry);
      let outcome;
      try {
        outcome = { state: 'done', result: await process(image, settings, { signal: work.controller.signal }) };
      } catch (error) {
        outcome = { state: 'failed', error };
      }
      if (running.get(image.id) !== work) return; // It was dropped.
      running.delete(image.id);
      if (outcome.error && !entry.isAlone && canRetry(outcome.error)) Object.assign(entry, { state: 'waiting', isAlone: true });
      else Object.assign(entry, outcome, { isOutdated: false, isAlone: false, isWanted: false });
      if (!isUnfinished()) isStopped = false;
      onChange(image, entry);
      tellWaiters();
      fill();
    }

    // Lets go of work that has begun.
    function drop(id) {
      const work = running.get(id);
      running.delete(id);
      work?.controller.abort();
    }

    function putBack(id) {
      drop(id);
      entries.get(id).state = 'waiting';
      onChange();
    }

    function setImages(list, chosen) {
      images = list;
      chosenId = chosen;
      const ids = new Set(images.map(({ id }) => id));
      for (const id of entries.keys()) if (!ids.has(id)) {
        entries.delete(id);
        drop(id);
      }
      for (const id of ids) if (!entries.has(id)) entries.set(id, fresh());
      if (!isUnfinished()) isStopped = false;
      tellWaiters();
      fill();
    }

    // Lets go of the results made with other settings at once. After a stop, only the
    // chosen image is worked on, and the others wait for resume().
    function setSettings(changed) {
      if (settings && JSON.stringify(changed) === JSON.stringify(settings)) return;
      settings = changed;
      version++;
      for (const id of [...running.keys()]) drop(id);
      for (const entry of entries.values()) Object.assign(entry, renewed(entry));
      if (isStopped && entries.has(chosenId)) entries.get(chosenId).isWanted = true;
      onChange();
      tellWaiters();
      fill();
    }

    // Lets go of the result of one image, to make it again.
    function renew(id) {
      const entry = entries.get(id);
      if (!entry) return;
      drop(id);
      Object.assign(entry, renewed(entry), { isWanted: entry.isWanted || isStopped });
      onChange();
      tellWaiters();
      fill();
    }

    // Ends all work at once. What is finished stays.
    function stop() {
      if (isLazy) for (const [id, entry] of entries) entry.isPaused ||= isOpen(id);
      else isStopped = isUnfinished();
      for (const id of [...running.keys()]) drop(id);
      for (const entry of entries.values()) {
        if (entry.state === 'working') entry.state = 'waiting';
        entry.isWanted = false;
      }
      onChange();
      tellWaiters();
    }

    function resume() {
      isStopped = false;
      for (const entry of entries.values()) if (entry.isPaused) Object.assign(entry, { isWanted: true, isPaused: false });
      onChange();
      fill();
    }

    // Works on these even after a stop: again on those that failed, and on those
    // that are still waiting.
    function want(ids) {
      for (const id of ids) {
        const entry = entries.get(id);
        if (entry?.state === 'failed') Object.assign(entry, fresh());
        if (entry?.state === 'waiting') Object.assign(entry, { isWanted: true, isPaused: false });
      }
      onChange();
      fill();
    }

    // Before all results are used: those that a lazy queue has not made yet.
    function wantAll() {
      if (isLazy) want([...entries.keys()].filter((id) => entries.get(id).state === 'waiting'));
    }

    // The finished work, for restore() after images were removed.
    const save = () => ({
      version,
      isStopped,
      entries: [...entries].map(([id, entry]) => [id, entry.state === 'done' || entry.state === 'failed' ? entry : renewed(entry)]),
    });

    // Goes before setImages with the images that come back. Work done with other
    // settings is of no more use. What was stopped stays so, unless work goes on.
    function restore(saved) {
      if (saved.isStopped && !isUnfinished()) isStopped = true;
      for (const [id, entry] of saved.entries) if (!entries.has(id)) entries.set(id, saved.version === version ? entry : renewed(entry));
    }

    function setActive(value) {
      isActive = value;
      fill();
    }

    const open = (ids = images.map(({ id }) => id)) => ids.filter(isOpen);

    // How many images there are in each state, and how many of those that wait for
    // resume() are outdated. `isStopped` only while there is something to go on with.
    // `total` leaves out those that a lazy queue has nothing to do with.
    function progress() {
      const count = { total: entries.size, waiting: 0, working: 0, done: 0, failed: 0 };
      for (const { state } of entries.values()) count[state]++;
      const ids = [...entries.keys()];
      const paused = ids.filter(isPaused);
      const outdated = paused.filter((id) => entries.get(id).isOutdated).length;
      if (isLazy) count.total -= ids.filter((id) => entries.get(id).state === 'waiting' && !isOpen(id) && !isPaused(id)).length;
      return { ...count, outdated, isStopped: paused.length > 0, isBusy: [...entries.keys()].some(isOpen) };
    }

    // Until none of these images is being worked on or about to be.
    function whenDone(ids = images.map(({ id }) => id)) {
      return new Promise((resolve) => {
        waiters.push({ ids, resolve });
        tellWaiters();
      });
    }

    return { setImages, setSettings, setActive, save, restore, renew, stop, resume, want, wantAll, open, isPaused, progress, whenDone, entry: (id) => entries.get(id) ?? null };
  }

  return { create };
})();
