'use strict';

// Image formats: tells them apart by their bytes, never by the file name, and
// reads what has to be known before a browser may decode one. Pure.
//
//   TYPES                     { png: { name, mime, extension }, … }
//   ImageError                an error with a `code` and a message for people
//   detect(bytes)             { type } or { type: null, name } of what it is instead
//   identify(bytes)           the type, or fails with an ImageError
//   parts(bytes, type)        the segments or chunks as [{ id, start, end }]
//   isCutOff(bytes, type), isAnimated(bytes, type)
//   largestIcon(bytes)        { start, end, isPng, entry } in an icon file, or null
//   dimensions(bytes, type)   { width, height } as the file states them, or null
const Formats = (function build() {
  const TYPES = {
    png: { name: 'PNG', mime: 'image/png', extension: 'png' },
    jpeg: { name: 'JPEG', mime: 'image/jpeg', extension: 'jpg' },
    webp: { name: 'WebP', mime: 'image/webp', extension: 'webp' },
    avif: { name: 'AVIF', mime: 'image/avif', extension: 'avif' },
    gif: { name: 'GIF', mime: 'image/gif', extension: 'gif' },
    bmp: { name: 'BMP', mime: 'image/bmp', extension: 'bmp' },
    ico: { name: 'ICO', mime: 'image/x-icon', extension: 'ico' },
    tiff: { name: 'TIFF', mime: 'image/tiff', extension: 'tif' },
    svg: { name: 'SVG', mime: 'image/svg+xml', extension: 'svg' },
    heic: { name: 'HEIC', mime: 'image/heic', extension: 'heic' },
    jxl: { name: 'JPEG XL', mime: 'image/jxl', extension: 'jxl' },
  };
  const MAX_PARTS = 1_000_000;

  // Files that people may take for images, to say what they are.
  const OTHERS = [
    ['25504446', 'a PDF document'],
    ['504b0304', 'a ZIP archive or an Office document'],
    ['1f8b', 'a gzip file, such as SVGZ. Unpack it first'],
    ['38425053', 'a Photoshop document'],
    ['1a45dfa3', 'a WebM or Matroska video'],
    ['49492a00100000004352', 'a Canon raw photo'],
    ['46554a4946494c4d', 'a Fujifilm raw photo'],
  ];

  // An error whose message is meant for the person using the app.
  class ImageError extends Error {
    constructor(code, message) {
      super(message);
      this.name = 'ImageError';
      this.code = code;
    }
  }

  const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  function textAt(bytes, start, length) {
    return String.fromCharCode(...bytes.subarray(start, Math.min(start + length, bytes.length)));
  }

  function startsWith(bytes, hex) {
    for (let i = 0; i < hex.length / 2; i++) if (bytes[i] !== parseInt(hex.slice(i * 2, i * 2 + 2), 16)) return false;
    return true;
  }

  // The brands of a file made of boxes, which AVIF and HEIC share with videos.
  function readBrands(bytes) {
    if (bytes.length < 12 || textAt(bytes, 4, 4) !== 'ftyp') return null;
    const end = Math.min(viewOf(bytes).getUint32(0), bytes.length, 512);
    const brands = [textAt(bytes, 8, 4)];
    for (let at = 16; at + 4 <= end; at += 4) brands.push(textAt(bytes, at, 4));
    return brands;
  }

  // Returns { type }, or { type: null, name } with a name for files that are
  // something else, or { type: null, name: null }. The first 64 KB are enough.
  function detect(bytes) {
    const is = (hex) => startsWith(bytes, hex);
    if (is('89504e470d0a1a0a')) return { type: 'png' };
    if (is('ffd8ff')) return { type: 'jpeg' };
    if (/^GIF8[79]a/.test(textAt(bytes, 0, 6))) return { type: 'gif' };
    if (textAt(bytes, 0, 4) === 'RIFF' && textAt(bytes, 8, 4) === 'WEBP') return { type: 'webp' };
    if (is('ff0a') || is('0000000c4a584c200d0a870a')) return { type: 'jxl' };
    const other = OTHERS.find(([hex]) => is(hex));
    if (other) return { type: null, name: other[1] };
    if (is('49492a00') || is('4d4d002a') || is('49492b00') || is('4d4d002b')) return { type: 'tiff' };

    const brands = readBrands(bytes);
    if (brands) {
      if (brands.some((brand) => /^avi[fs]$/.test(brand))) return { type: 'avif' };
      if (brands.some((brand) => /^(?:hei[cxms]|hev[cxms]|mif1|msf1)$/.test(brand))) return { type: 'heic' };
      return { type: null, name: brands[0] === 'crx ' ? 'a Canon raw photo' : 'a video' };
    }
    // Two letters or three zeros are not much, so the headers have to make sense.
    if (is('424d') && bytes.length >= 26 && [12, 40, 52, 56, 64, 108, 124].includes(viewOf(bytes).getUint32(14, true))) return { type: 'bmp' };
    if ((is('00000100') || is('00000200')) && bytes.length >= 22 && viewOf(bytes).getUint16(4, true) > 0 && bytes[9] === 0) return { type: 'ico' };

    const first = bytes.subarray(0, 65536);
    if (SvgFile.isSvg(first)) return { type: 'svg' };
    if (/^\s*<(?:!doctype\s+html|html)\b/i.test(new TextDecoder().decode(first.subarray(0, 1024)))) return { type: null, name: 'a web page' };
    return { type: null, name: null };
  }

  // The same, but fails with a message for anything that isn't an image.
  function identify(bytes) {
    if (!bytes.length) throw new ImageError('empty', 'This file is empty.');
    const { type, name } = detect(bytes);
    if (type) return type;
    throw new ImageError('unknown', name ? `This file is not an image, but ${name}.` : 'This file is not an image of a known format.');
  }

  // ===== The parts of a file =====

  // The segments of a JPEG up to its pixels, the chunks of a PNG or of a WebP, as
  // { id, start, end } of their content. Stops where the file makes no sense.
  function parts(bytes, type) {
    const view = viewOf(bytes);
    const found = [];
    const add = (id, start, length) => {
      found.push({ id, start: Math.min(start, bytes.length), end: Math.min(start + length, bytes.length) });
      return start + length <= bytes.length && found.length < MAX_PARTS;
    };
    if (type === 'jpeg') {
      for (let at = 2; at + 4 <= bytes.length; ) {
        if (bytes[at] !== 0xff) break;
        const id = bytes[at + 1];
        if (id === 0xff) at += 1; // Filling.
        else if (id === 0x01 || (id >= 0xd0 && id <= 0xd8)) at += 2; // Without content.
        else if (id === 0xd9) break;
        else {
          const length = view.getUint16(at + 2);
          if (length < 2 || !add(id, at + 4, length - 2) || id === 0xda) break;
          at += 2 + length;
        }
      }
    } else if (type === 'png') {
      for (let at = 8; at + 12 <= bytes.length; ) {
        const length = view.getUint32(at);
        const id = textAt(bytes, at + 4, 4);
        if (!add(id, at + 8, length) || id === 'IEND') break;
        at += 12 + length;
      }
    } else if (type === 'webp') {
      for (let at = 12; at + 8 <= bytes.length; ) {
        const length = view.getUint32(at + 4, true);
        if (!add(textAt(bytes, at, 4), at + 8, length)) break;
        at += 8 + length + (length % 2);
      }
    }
    return found;
  }

  // Whether the end is missing, which browsers may hide by showing gray.
  function isCutOff(bytes, type) {
    if (type === 'png') return parts(bytes, type).at(-1)?.id !== 'IEND';
    if (type === 'webp') return bytes.length >= 12 && viewOf(bytes).getUint32(4, true) + 8 > bytes.length;
    if (type !== 'jpeg') return false;
    const pixels = parts(bytes, type).at(-1);
    if (pixels?.id !== 0xda) return true;
    for (let at = bytes.length - 2; at >= pixels.end; at--) if (bytes[at] === 0xff && bytes[at + 1] === 0xd9) return false;
    return true;
  }

  function isAnimated(bytes, type) {
    if (type === 'png') return parts(bytes, type).some(({ id }) => id === 'acTL');
    if (type === 'webp') return parts(bytes, type).some(({ id }) => id === 'ANIM');
    if (type === 'avif') return readBrands(bytes)?.[0] === 'avis';
    if (type !== 'gif' || bytes.length < 13) return false;
    const tableSize = (flags) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
    let frames = 0;
    for (let at = 13 + tableSize(bytes[10]); at < bytes.length; ) {
      if (bytes[at] === 0x2c) {
        if (++frames > 1) return true;
        at += 11 + tableSize(bytes[at + 9]);
      } else if (bytes[at] === 0x21) at += 2;
      else return false;
      while (bytes[at] > 0) at += bytes[at] + 1;
      at += 1;
    }
    return false;
  }

  // The entry of an icon file with the most pixels: { start, end, isPng, entry }.
  function largestIcon(bytes) {
    const view = viewOf(bytes);
    const count = Math.min(view.getUint16(4, true), Math.floor((bytes.length - 6) / 16));
    let best = null;
    for (let i = 0; i < count; i++) {
      const at = 6 + i * 16;
      const start = view.getUint32(at + 12, true);
      const end = start + view.getUint32(at + 8, true);
      if (start < 6 + count * 16 || end > bytes.length || end - start < 24) continue;
      const area = (bytes[at] || 256) * (bytes[at + 1] || 256);
      const depth = view.getUint16(at + 6, true);
      if (best && (area < best.area || (area === best.area && depth <= best.depth))) continue;
      best = { area, depth, start, end, entry: bytes.subarray(at, at + 16), isPng: startsWith(bytes.subarray(start, end), '89504e47') };
    }
    return best;
  }

  // The size as the file states it, as { width, height }, or null. Read before
  // decoding, as a small file can claim to be a huge image.
  function dimensions(bytes, type) {
    const view = viewOf(bytes);
    const size = (width, height) => (width > 0 && height > 0 ? { width, height } : null);
    try {
      if (type === 'png') return size(view.getUint32(16), view.getUint32(20));
      if (type === 'gif') return size(view.getUint16(6, true), view.getUint16(8, true));
      if (type === 'bmp') {
        if (view.getUint32(14, true) === 12) return size(view.getUint16(18, true), view.getUint16(20, true));
        return size(Math.abs(view.getInt32(18, true)), Math.abs(view.getInt32(22, true)));
      }
      if (type === 'ico') {
        const icon = largestIcon(bytes);
        if (icon?.isPng) return dimensions(bytes.subarray(icon.start, icon.end), 'png');
        return icon && size(icon.entry[0] || 256, icon.entry[1] || 256);
      }
      if (type === 'jpeg') {
        const frame = parts(bytes, type).find(({ id }) => id >= 0xc0 && id <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(id));
        return frame ? size(view.getUint16(frame.start + 3), view.getUint16(frame.start + 1)) : null;
      }
      if (type === 'tiff') {
        const isLittle = bytes[0] === 0x49;
        const start = view.getUint32(4, isLittle);
        const sides = [0, 0];
        for (let i = 0; i < Math.min(view.getUint16(start, isLittle), 100); i++) {
          const at = start + 2 + i * 12;
          const side = view.getUint16(at, isLittle) - 256;
          if (side === 0 || side === 1) sides[side] = view.getUint16(at + 2, isLittle) === 3 ? view.getUint16(at + 8, isLittle) : view.getUint32(at + 8, isLittle);
        }
        return size(...sides);
      }
      if (type === 'webp') {
        const [first] = parts(bytes, type);
        const at = first?.start;
        if (first?.id === 'VP8X') return size(1 + (view.getUint32(at + 4, true) & 0xffffff), 1 + (view.getUint32(at + 6, true) >>> 8));
        if (first?.id === 'VP8 ') return size(view.getUint16(at + 6, true) & 0x3fff, view.getUint16(at + 8, true) & 0x3fff);
        if (first?.id !== 'VP8L') return null;
        const bits = view.getUint32(at + 1, true);
        return size(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
      }
      if (type === 'avif' || type === 'heic') {
        // Parts of an image have sizes of their own; the largest is the whole.
        let best = null;
        for (let at = 4; at + 16 <= Math.min(bytes.length, 65536); at++) {
          if (bytes[at] !== 0x69 || textAt(bytes, at, 4) !== 'ispe') continue;
          const found = size(view.getUint32(at + 8), view.getUint32(at + 12));
          if (found && (!best || found.width * found.height > best.width * best.height)) best = found;
        }
        return best;
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error; // Past the end of the file.
    }
    return null;
  }

  return { TYPES, ImageError, detect, identify, parts, isCutOff, isAnimated, largestIcon, dimensions, source: `const Formats = (${build})();` };
})();
