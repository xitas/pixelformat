'use strict';

// Makes an image file smaller in its own format and size in pixels. JPEG, WebP and
// AVIF are saved again with a quality, PNG and TIFF without loss. The result is never
// larger: otherwise it is the picture data as it was, without hidden information
// where Cleaner can remove that. So it is too when saving again with a quality gains
// less than 5% on that, as it isn't worth the loss.
//
//   save(source, bytes, type, options)   a promise of { blob, isKept, isCleaned,
//              isRedrawn, notes }. `source` is of Decode.open. `isKept` says that the
//              picture data is that of the file, `isCleaned` that no hidden information
//              is left, and `isRedrawn` that the pixels went through a canvas in sRGB
//              and upright. The print resolution stays either way. Where they apply also
//              `quality`, `colors` (how many a palette has), `isReduced` (when it had
//              more), `isOver` (larger than `limit`), and `width` and `height` when these
//              are smaller than before.
//              Options: `quality` from 0 to 1; or `limit`, the most bytes, for the best
//              quality that fits, but none below LEAST_QUALITY; `mayShrink`, to make the
//              picture smaller in pixels when that isn't enough; `colors`, "reduce" or
//              "lossless", for PNG; `isDithered`; and `signal`, to stop between tries
//   check(bytes, type)   fails for a file that would lose more than quality
//
// Such files fail with a Formats.ImageError with the code "left-out": nothing is
// wrong with them.
//   LEAST_QUALITY
const Compress = (function build() {
  const LOSSY = ['jpeg', 'webp', 'avif'];
  const LEAST_GAIN = 5; // In percent, for these.
  // For fitting into a size, in percent. Below 40, skies get bands and edges get dirt.
  const [LEAST_QUALITY, FIRST_QUALITY, BEST_QUALITY] = [40, 75, 95];
  const COUNTS = [16, 23, 32, 45, 64, 90, 128, 181, 256]; // Of colors, for the same.

  const leaveOut = (message) => new Formats.ImageError('left-out', message);

  function check(bytes, type) {
    if (![...LOSSY, 'png', 'tiff'].includes(type)) throw leaveOut(`${Formats.TYPES[type].name} images can’t be compressed.`);
    if (type !== 'png' && Formats.isAnimated(bytes, type)) throw leaveOut(`This ${Formats.TYPES[type].name} image is animated. Compressing it would keep only its first picture.`);
  }

  // The fewest samples that hold every pixel: gray or colors, with opacity or not.
  function samplesOf(data, mayBeGray) {
    let [isGray, isOpaque] = [mayBeGray, true];
    for (let i = 0; i < data.length && (isGray || isOpaque); i += 4) {
      if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) isGray = false;
      if (data[i + 3] !== 255) isOpaque = false;
    }
    return (isGray ? 1 : 3) + (isOpaque ? 0 : 1);
  }

  // Each sample as the difference to the one on its left, which packs better.
  function differences({ width, height, data }, samples) {
    const result = new Uint8Array(width * height * samples);
    const channels = samples > 2 ? [0, 1, 2, 3].slice(0, samples) : [0, 3].slice(0, samples);
    let to = 0;
    for (let y = 0, from = 0; y < height; y++) {
      for (let x = 0; x < width; x++, from += 4) {
        for (const channel of channels) result[to++] = data[from + channel] - (x ? data[from + channel - 4] : 0);
      }
    }
    return result;
  }

  // `made` is { size, content } and what else there is to say about it.
  const madeOf = (content, more = {}) => ({ content, size: content.size ?? content.length, ...more });

  // Without loss, any gain is worth it.
  const isWorthIt = (before, after, isLossy) => (isLossy ? after * 100 <= before * (100 - LEAST_GAIN) : after < before);

  function goOn({ signal }) {
    if (signal?.aborted) throw new Formats.ImageError('stopped', 'The work on this image was stopped.');
  }

  // The best of some ways to save an image that fits. When none does, a smaller picture
  // if that is allowed, or else the smallest file. `ways` is { steps, first, make } as
  // for Fit.best, and `shrunk` makes one of { width, height }, or is null.
  async function fit({ width, height }, { steps, first, make }, shrunk, options) {
    const { limit, mayShrink = false } = options;
    const { found, least } = await Fit.best({ limit, steps, first, make: (step) => {
      goOn(options);
      return make(step);
    } });
    if (found) return found.made;
    if (mayShrink && shrunk) {
      const small = await Fit.shrink({ limit, width, height, size: least.made.size, make: (size) => {
        goOn(options);
        return shrunk(size);
      } });
      if (small.found) return { ...small.found.made, width: small.found.width, height: small.found.height };
    }
    return { ...least.made, isOver: true };
  }

  // ===== JPEG, WebP and AVIF =====

  async function saveLossy({ source, bytes, type, options }) {
    const resolution = Resolution.read(bytes, type);
    async function save(opened, quality) {
      const blob = await opened.save(quality);
      return madeOf(resolution ? Resolution.add(new Uint8Array(await blob.arrayBuffer()), type, resolution) : blob, { quality });
    }
    const opened = await Encode.open(source, type, { width: source.width, height: source.height });
    if (!options.limit) return save(opened, options.quality);
    const ways = { steps: BEST_QUALITY - LEAST_QUALITY + 1, first: FIRST_QUALITY - LEAST_QUALITY, make: (step) => save(opened, (LEAST_QUALITY + step) / 100) };
    return fit(source, ways, async (size) => save(await Encode.open(source, type, size), LEAST_QUALITY / 100), options);
  }

  // ===== TIFF =====

  // With its pixels packed again, or null when that isn't possible without changing
  // how it looks.
  async function saveTiff({ bytes, kept, options }) {
    const image = TiffRead.read(bytes);
    if (image.pages > 1) throw leaveOut(`This TIFF file has ${image.pages} pages. Compressing it would keep only the first one.`);
    if (image.hasLayers) throw leaveOut('This TIFF file has layers, which would be lost.');
    if (image.bits > 8) throw leaveOut(`This TIFF file has ${image.bits} bits for each color. Compressing it would keep only 8 of them.`);
    if (image.isDamaged || typeof CompressionStream === 'undefined') return null;
    const icc = await Metadata.colorProfile(bytes, 'tiff');
    const space = icc && String.fromCharCode(...icc.subarray(16, 20));
    const resolution = Resolution.read(bytes, 'tiff');
    async function pack(pixels) {
      const samples = samplesOf(pixels.data, space !== 'RGB ');
      if (space && space !== (samples > 2 ? 'RGB ' : 'GRAY')) return null;
      const packed = await Encode.deflate(differences(pixels, samples));
      return madeOf(Writers.tiff(pixels, packed, { samples, isPredicted: true, orientation: image.orientation, icc, resolution }));
    }
    const made = await pack(image);
    if (!options.limit || !made) return made;
    return fit(image, { steps: 1, make: () => (made.size < kept.length ? made : madeOf(kept)) }, async (size) => pack(await Encode.shrink(image, size)), options);
  }

  // ===== PNG =====

  const smallest = (all) => all.filter(Boolean).reduce((best, made) => (!best || made.size < best.size ? made : best), null);

  // How different a picture may look for a quality, as Colors measures it.
  const differenceFor = (quality) => 0.5 + (1 - quality) * 14;

  // Files whose pixels can't be used, or null.
  function wholeOnes(bytes) {
    if (Formats.isAnimated(bytes, 'png')) return 'Animated images';
    return bytes[24] === 16 ? 'Images with 16 bits for each color' : null;
  }

  async function savePng({ cleaned, kept, options }) {
    if (!cleaned) return null;
    const { limit = null, quality, colors = 'reduce', isDithered = true } = options;
    const mayReduce = colors === 'reduce';
    const pixels = await PngPack.read(cleaned);
    // A profile for grays alone can't go with a palette.
    const mayIndex = pixels && !(pixels.isGray && Formats.parts(cleaned, 'png').some(({ id }) => id === 'iCCP'));
    const index = async (size, indexed, isReduced) => madeOf(await PngPack.index(cleaned, { ...size, ...indexed }), { colors: indexed.palette.length >> 2, isReduced });
    const pack = async () => {
      const packed = await PngPack.pack(cleaned);
      return packed && madeOf(packed);
    };
    const exact = mayIndex ? Colors.exact(pixels.data) : null;
    const lossless = async () => smallest([exact && (await index(pixels, { ...exact, isThorough: true }, false)), await pack()]);
    const kind = wholeOnes(cleaned);
    // Packing it well takes long, so not where it can't be of use.
    let expected = null;
    const mayBeat = async (size) => (expected ??= await PngPack.estimate(pixels)) <= size * 1.25;

    if (limit === null) {
      if (exact || !mayReduce) return lossless();
      const reduced = mayIndex ? Colors.reduce(Colors.prepare(pixels.data, pixels.width, pixels.height), { difference: differenceFor(quality), isDithered }) : null;
      if (reduced) {
        const made = await index(pixels, reduced, true);
        // Regular pictures can be smaller with all their colors.
        const whole = (await mayBeat(made.size)) ? await pack() : null;
        if (whole && whole.size <= made.size) return whole;
        if (isWorthIt(kept.length, made.size, true)) return made;
      }
      goOn(options);
      const notes = [];
      if (kind) notes.push({ code: 'all-colors', text: `${kind} keep all their colors.` });
      else if (mayIndex && !reduced) notes.push({ code: 'all-colors', text: 'With 256 colors this image would look too different at this quality, so it was saved without any loss.' });
      return { ...(await pack()), notes };
    }

    const isNear = exact || !mayReduce || !mayIndex || (await mayBeat(limit));
    let same = (isNear && (await lossless())) || madeOf(kept);
    if (same.size <= limit) return same;
    goOn(options);

    const image = mayReduce && mayIndex ? Colors.prepare(pixels.data, pixels.width, pixels.height) : null;
    const most = differenceFor(LEAST_QUALITY / 100);
    const found = new Map();
    const withCount = (count) => {
      if (!found.has(count)) {
        const palette = Colors.choose(image, count);
        found.set(count, palette && Colors.apply(image, palette));
      }
      return found.get(count);
    };
    // The fewest colors that still look right: halving, as fewer look worse.
    let [from, to] = [0, image ? COUNTS.length : 0];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (withCount(COUNTS[middle])?.difference <= most) to = middle;
      else from = middle + 1;
    }
    const counts = image ? COUNTS.slice(from) : [];
    const reduce = (of, size, count) => index(size, Colors.apply(of, Colors.choose(of, count), isDithered), true);

    const shrunk = pixels && (async (size) => {
      const small = { ...(await Encode.shrink(pixels, size)), isGray: pixels.isGray };
      const few = mayIndex ? Colors.exact(small.data) : null;
      if (few) return index(small, few, false);
      if (counts.length) return reduce(Colors.prepare(small.data, small.width, small.height), small, counts[0]);
      return madeOf(await PngPack.write(cleaned, small));
    });
    // Without loss is one more way, which doesn't fit, but may be the smallest.
    const ways = counts.length
      ? { steps: counts.length, make: (step) => reduce(image, pixels, counts[step]) }
      : { steps: 1, make: () => same };
    const made = await fit(pixels ?? { width: 1, height: 1 }, ways, shrunk, options);
    if (made.isOver && !isNear && (await mayBeat(made.size))) same = (await pack()) ?? same;
    const best = made.isOver ? { ...smallest([made, same]), isOver: true } : made;
    if (!best.isOver) return best;
    const notes = [];
    if (kind && (mayReduce || options.mayShrink)) notes.push({ code: 'all-colors', text: `${kind} keep all their ${[mayReduce && 'colors', options.mayShrink && 'pixels'].filter(Boolean).join(' and ')}.` });
    else if (image && !counts.length) notes.push({ code: 'all-colors', text: 'With 256 colors this image would look too different, so it was saved without any loss.' });
    return { ...best, notes };
  }

  // ===== All =====

  async function save(source, bytes, type, options) {
    check(bytes, type);
    const { mime } = Formats.TYPES[type];
    const isLossy = LOSSY.includes(type);
    const cleaned = Cleaner.clean(bytes, type);
    const kept = cleaned ?? bytes;
    const { limit = null } = options;
    const asItWas = { blob: new Blob([kept], { type: mime }), isKept: true, isCleaned: cleaned !== null, isRedrawn: false, notes: [] };
    if (limit !== null && kept.length <= limit) return asItWas;
    const job = { source, bytes, type, cleaned, kept, options };
    const made = await (isLossy ? saveLossy(job) : type === 'png' ? savePng(job) : saveTiff(job));
    const { content, size, notes = [], isOver = limit !== null, width, height, ...facts } = { ...made, ...(made?.content && { isOver: made.isOver ?? false }) };
    // To fit, any gain will do.
    if (!content || !isWorthIt(kept.length, size, isLossy && limit === null)) return { ...asItWas, isOver, notes };
    const result = { ...facts, blob: content instanceof Blob ? content : new Blob([content], { type: mime }), isKept: false, isCleaned: true, isRedrawn: isLossy, isOver, notes };
    if (!width) return result;
    // The pixels of PNG and TIFF files may lie on their side.
    const isTurned = !isLossy && source.width > source.height !== width > height && width !== height;
    return { ...result, width: isTurned ? height : width, height: isTurned ? width : height };
  }

  return { check, save, LEAST_QUALITY, source: `const Compress = (${build})();` };
})();
