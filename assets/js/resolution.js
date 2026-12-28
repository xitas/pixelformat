'use strict';

// The print resolution of an image, such as 300 dots per inch. Saving pixels again
// loses it. Only the two numbers are taken over, rounded, so nothing else of a file
// can come along. Pure.
//
//   read(bytes, type)        { x, y, isMetric, isExif }: dots per inch, or per
//                            centimeter; `isExif` when only EXIF says so. Null when
//                            there is none, or only the 72 that cameras write when
//                            they have nothing to say
//   exif({ orientation, resolution })   the least EXIF data that says these
//   add(bytes, type, resolution)   the bytes of a JPEG, PNG or WebP file that a browser
//                            has saved, with it. WebP has no place of its own for it, so
//                            it gets EXIF data, which few programs look at
const Resolution = (function build() {
  const [MOST, UNSAID] = [30_000, 72];
  const TAG = { orientation: 0x112, x: 0x11a, y: 0x11b, unit: 0x128 };
  const VP8X = { exif: 0x08, alpha: 0x10 };

  const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const textAt = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));

  function join(...pieces) {
    const all = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0));
    let at = 0;
    for (const piece of pieces) {
      all.set(piece, at);
      at += piece.length;
    }
    return all;
  }

  // With three decimals at most, which leaves no room for a number that says more.
  function make(x, y, isMetric, isExif) {
    const [a, b] = [x, y].map((value) => Math.round(value * 1000) / 1000);
    if (![a, b].every((value) => value >= 1 && value <= MOST)) return null;
    return isExif && !isMetric && a === UNSAID && b === UNSAID ? null : { x: a, y: b, isMetric, isExif };
  }

  function read(bytes, type) {
    try {
      if (type === 'jpeg') {
        const { start, end } = Formats.parts(bytes, type).find((part) => part.id === 0xe0 && textAt(bytes, part.start, 5) === 'JFIF\0') ?? {};
        const unit = end - start >= 14 ? bytes[start + 7] : 0;
        const view = viewOf(bytes);
        const own = unit === 1 || unit === 2 ? make(view.getUint16(start + 8), view.getUint16(start + 10), unit === 2, false) : null;
        if (own) return own;
      }
      if (type === 'png') {
        const { start, end } = Formats.parts(bytes, type).find(({ id }) => id === 'pHYs') ?? {};
        const view = viewOf(bytes);
        // For each meter. The other unit there is says nothing.
        const own = end - start >= 9 && bytes[start + 8] === 1 ? make(view.getUint32(start) / 100, view.getUint32(start + 4) / 100, true, false) : null;
        if (own) return own;
      }
      const found = Metadata.exifNumbers(bytes, type, [TAG.x, TAG.y, TAG.unit]);
      const [x, y, unit] = found ?? [];
      return x && y && [null, 2, 3].includes(unit) ? make(x, y, unit === 3, true) : null;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error; // Past the end of the file.
      return null;
    }
  }

  function exif({ orientation = 1, resolution = null }) {
    const entries = [
      orientation !== 1 && [TAG.orientation, 3, orientation],
      ...(resolution ? [[TAG.x, 5, resolution.x], [TAG.y, 5, resolution.y], [TAG.unit, 3, resolution.isMetric ? 3 : 2]] : []),
    ].filter(Boolean);
    const end = 8 + 2 + entries.length * 12 + 4;
    const isSame = resolution?.x === resolution?.y; // Both can then point to the same.
    const bytes = new Uint8Array(end + (resolution ? (isSame ? 8 : 16) : 0));
    const view = viewOf(bytes);
    bytes.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8]);
    view.setUint16(8, entries.length);
    entries.forEach(([tag, type, value], i) => {
      const at = 10 + i * 12;
      view.setUint16(at, tag);
      view.setUint16(at + 2, type);
      view.setUint32(at + 4, 1);
      if (type === 3) view.setUint16(at + 8, value);
      else {
        const to = tag === TAG.y && !isSame ? end + 8 : end;
        view.setUint32(at + 8, to);
        const below = Number.isInteger(value) ? 1 : 1000;
        view.setUint32(to, Math.round(value * below));
        view.setUint32(to + 4, below);
      }
    });
    return bytes;
  }

  // JPEG has two whole numbers for it in its first segment.
  function addToJpeg(bytes, { x, y, isMetric }) {
    const [across, down] = [x, y].map((value) => Math.min(Math.round(value * (isMetric ? 2.54 : 1)), 0xffff));
    const header = Uint8Array.of(0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, across >> 8, across & 255, down >> 8, down & 255, 0, 0);
    const parts = Formats.parts(bytes, 'jpeg');
    const isFirst = parts[0]?.id === 0xe0 && textAt(bytes, parts[0].start, 5) === 'JFIF\0' && parts[0].start === 6;
    // Such a segment says how the colors are stored, which the other one may deny.
    if (!isFirst && parts.some(({ id }) => id === 0xee)) return bytes;
    return join(bytes.subarray(0, 2), header, bytes.subarray(isFirst ? parts[0].end : 2));
  }

  // PNG has a chunk for it, which goes after the first one.
  function addToPng(bytes, { x, y, isMetric }) {
    const parts = Formats.parts(bytes, 'png');
    if (parts.some(({ id }) => id === 'pHYs')) return bytes;
    const chunk = new Uint8Array(21);
    const view = viewOf(chunk);
    chunk.set([0, 0, 0, 9, 0x70, 0x48, 0x59, 0x73]);
    [x, y].forEach((value, i) => view.setUint32(8 + i * 4, Math.round(isMetric ? value * 100 : value / 0.0254)));
    chunk[16] = 1;
    view.setUint32(17, Zip.crc32(chunk.subarray(4, 17)));
    const end = 8 + 12 + 13;
    return join(bytes.subarray(0, end), chunk, bytes.subarray(end));
  }

  function addToWebp(bytes, resolution) {
    const [first, ...others] = Formats.parts(bytes, 'webp');
    if (others.some(({ id }) => id === 'EXIF')) return bytes;
    const { width, height } = Formats.dimensions(bytes, 'webp');
    const isExtended = first.id === 'VP8X';
    const hasAlpha = first.id === 'VP8L' && (bytes[first.start + 4] & 0x10) !== 0;
    const flags = (isExtended ? bytes[first.start] : hasAlpha ? VP8X.alpha : 0) | VP8X.exif;
    const start = new Uint8Array(18);
    const view = viewOf(start);
    start.set([0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, flags]);
    view.setUint32(12, width - 1, true);
    view.setUint16(15, (height - 1) & 0xffff, true);
    start[17] = (height - 1) >> 16;
    const data = exif({ resolution });
    const chunk = new Uint8Array(8);
    chunk.set([0x45, 0x58, 0x49, 0x46]);
    viewOf(chunk).setUint32(4, data.length, true);
    const all = join(bytes.subarray(0, 12), start, bytes.subarray(isExtended ? first.end : 12), chunk, data);
    viewOf(all).setUint32(4, all.length - 8, true);
    return all;
  }

  function add(bytes, type, resolution) {
    if (!resolution) return bytes;
    if (type === 'jpeg') return addToJpeg(bytes, resolution);
    if (type === 'png') return addToPng(bytes, resolution);
    return type === 'webp' ? addToWebp(bytes, resolution) : bytes;
  }

  return { read, exif, add, source: `const Resolution = (${build})();` };
})();
