'use strict';

// Makes an image file smaller in its own format and size in pixels. JPEG, WebP and
// AVIF are saved again with a quality, PNG and TIFF without loss. The result is never
// larger: otherwise it is the picture data as it was, without hidden information
// where Cleaner can remove that. So it is too when saving again with a quality gains
// less than 5% on that, as it isn't worth the loss.
//
//   save(source, bytes, type, { quality })   a promise of { blob, isKept, isCleaned,
//              isRedrawn }. `source` is of Decode.open. `isKept` says that the picture
//              data is that of the file, `isCleaned` that no hidden information is
//              left, and `isRedrawn` that the pixels went through a canvas, which
//              turns them upright and makes their colors sRGB. The print resolution
//              stays either way
//   check(bytes, type)   fails for a file that would lose more than quality
//
// Such files fail with a Formats.ImageError with the code "left-out": nothing is
// wrong with them.
const Compress = (function build() {
  const LOSSY = ['jpeg', 'webp', 'avif'];
  const LEAST_GAIN = 5; // In percent, for these.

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

  // The bytes of the file with its pixels packed again, or null when that isn't
  // possible without changing how it looks.
  async function packTiff(bytes) {
    const image = TiffRead.read(bytes);
    if (image.pages > 1) throw leaveOut(`This TIFF file has ${image.pages} pages. Compressing it would keep only the first one.`);
    if (image.hasLayers) throw leaveOut('This TIFF file has layers, which would be lost.');
    if (image.bits > 8) throw leaveOut(`This TIFF file has ${image.bits} bits for each color. Compressing it would keep only 8 of them.`);
    if (image.isDamaged || typeof CompressionStream === 'undefined') return null;
    const icc = await Metadata.colorProfile(bytes, 'tiff');
    const space = icc && String.fromCharCode(...icc.subarray(16, 20));
    const samples = samplesOf(image.data, space !== 'RGB ');
    if (space && space !== (samples > 2 ? 'RGB ' : 'GRAY')) return null;
    const packed = await Encode.deflate(differences(image, samples));
    return Writers.tiff(image, packed, { samples, isPredicted: true, orientation: image.orientation, icc, resolution: Resolution.read(bytes, 'tiff') });
  }

  // Without loss, any gain is worth it.
  const isWorthIt = (before, after, type) => (LOSSY.includes(type) ? after * 100 <= before * (100 - LEAST_GAIN) : after < before);

  async function save(source, bytes, type, { quality }) {
    check(bytes, type);
    const { mime } = Formats.TYPES[type];
    const cleaned = Cleaner.clean(bytes, type);
    let made = null;
    if (type === 'png') made = cleaned && (await PngPack.pack(cleaned));
    else if (type === 'tiff') made = await packTiff(bytes);
    else {
      made = (await Encode.encode(source, type, source, { quality })).blob;
      const resolution = Resolution.read(bytes, type);
      if (resolution) made = Resolution.add(new Uint8Array(await made.arrayBuffer()), type, resolution);
    }
    const kept = cleaned ?? bytes;
    if (made && isWorthIt(kept.length, made.size ?? made.length, type)) {
      return { blob: made instanceof Blob ? made : new Blob([made], { type: mime }), isKept: false, isCleaned: true, isRedrawn: LOSSY.includes(type) };
    }
    return { blob: new Blob([kept], { type: mime }), isKept: true, isCleaned: cleaned !== null, isRedrawn: false };
  }

  return { check, save, source: `const Compress = (${build})();` };
})();
