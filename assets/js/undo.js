'use strict';

// Offers for a while to take back what was just done. Only the last thing can be
// taken back. Pure.
const Undo = (() => {
  const TIME_MS = 10_000;

  // onChange(text) gets the text of the offer, or null when there is none.
  function create(onChange, { time = TIME_MS } = {}) {
    let offer = null; // { text, undo }; undo holds on to all that would come back.
    let left = 0;
    let startedAt = 0;
    let timer = null;
    const holds = new Set(); // Why the time stands still.

    function stop() {
      if (timer === null) return;
      clearTimeout(timer);
      timer = null;
      left -= Date.now() - startedAt;
    }

    function go() {
      if (!offer || holds.size || timer !== null) return;
      startedAt = Date.now();
      timer = setTimeout(drop, Math.max(left, 0));
    }

    // Lets go of everything the offer held.
    function drop() {
      stop();
      if (!offer) return;
      offer = null;
      holds.clear();
      onChange(null);
    }

    // Takes the place of an earlier offer.
    function show(text, undo) {
      stop();
      offer = { text, undo };
      left = time;
      onChange(text);
      go();
    }

    function use() {
      const undo = offer?.undo;
      drop();
      undo?.();
    }

    function hold(reason, isHeld) {
      if (!offer) return;
      if (isHeld) {
        holds.add(reason);
        stop();
      } else {
        holds.delete(reason);
        go();
      }
    }

    return { show, use, drop, hold };
  }

  return { create };
})();
