'use strict';

// Finds the best way to save an image that fits into a number of bytes, by trying it
// as few times as possible. Sizes don't always fall steadily, so only what was really
// made and really fits is ever given back. Pure.
//
//   best({ limit, steps, first, make })   for `steps` ways from worst to best. make(i)
//              promises something with a `size`. Returns a promise of { found, least,
//              tries }: `found` is { step, made } of the best that fits, or null, and
//              then `least` is the same of the smallest that was made. At most
//              MOST_TRIES tries for up to 128 steps
//   shrink({ limit, width, height, size, make })   for an image that has `size` bytes in
//              its full size, which are too many. make({ width, height }) promises the
//              same. A promise of { found, tries }, with { width, height, made } of the
//              largest that fits, or null
//   MOST_TRIES
const Fit = (function build() {
  const MOST_TRIES = 8;
  const CLOSE = 0.97; // A smaller picture that fills this much of the limit is enough.

  async function best({ limit, steps, first = steps >> 1, make }) {
    let [below, above] = [-1, steps]; // The best step that fits, and the worst that doesn't.
    let [low, high] = [null, null]; // Their sizes.
    let [found, least] = [null, null];
    let tries = 0;

    // Sizes grow about evenly in their logarithm. So a guess between two known ones is
    // good, but it may only go as far from the middle as the tries that are left allow.
    function next() {
      const room = 2 ** (MOST_TRIES - tries - 1) - 1; // What halving can still search after this.
      const [from, to] = [Math.max(below + 1, above - 1 - room), Math.min(above - 1, below + 1 + room)];
      let guess = (below + above) >> 1;
      if (!tries) guess = first;
      else if (low && high && high > low) guess = below + Math.floor(((Math.log(limit) - Math.log(low)) / (Math.log(high) - Math.log(low))) * (above - below));
      // When even much worse ones may be too large, the worst tells most.
      else if (!low && high > limit * 2) guess = 0;
      if (from > to) return (below + above) >> 1;
      return Math.min(Math.max(guess, from, below + 1), to, above - 1);
    }

    while (above - below > 1 && tries < MOST_TRIES) {
      const step = next();
      const made = await make(step);
      tries++;
      if (!least || made.size < least.made.size) least = { step, made };
      if (made.size <= limit) {
        [below, low] = [step, made.size];
        found = { step, made };
      } else {
        [above, high] = [step, made.size];
        if (step === 0) break; // Nothing can be expected to be smaller.
      }
    }
    return { found, least, tries };
  }

  async function shrink({ limit, width, height, size, make }) {
    let [fits, tooLarge] = [0, { scale: 1, size }];
    let [found, last] = [null, null];
    let tries = 0;
    const at = (scale) => ({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
    while (tries < MOST_TRIES) {
      // As if the size went with the number of pixels, and a little below that.
      const from = last && last.size <= limit ? last : tooLarge;
      let scale = from.scale * Math.sqrt((limit * 0.985) / from.size);
      if (!(scale > fits && scale < tooLarge.scale)) scale = (fits + tooLarge.scale) / 2;
      const wanted = at(scale);
      if (found && wanted.width === found.width && wanted.height === found.height) break;
      const made = await make(wanted);
      tries++;
      last = { scale, size: made.size };
      if (made.size <= limit) {
        fits = scale;
        found = { ...wanted, made };
        if (made.size >= limit * CLOSE) break;
      } else {
        tooLarge = last;
        if (wanted.width === 1 && wanted.height === 1) break;
      }
      if ((tooLarge.scale - fits) * Math.max(width, height) < 1) break;
    }
    return { found, tries };
  }

  return { best, shrink, MOST_TRIES, source: `const Fit = (${build})();` };
})();
