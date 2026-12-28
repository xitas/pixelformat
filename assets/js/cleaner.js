'use strict';

// Removes hidden information from an image file without saving its picture again:
// EXIF, XMP, IPTC, comments, small previews, and whatever follows the picture. The
// picture data is copied byte for byte. What decides how it is shown stays: the
// color profile, transparency, resolution, animation, and of EXIF the orientation
// alone. Files can be damaged or made to do harm, so every length is checked. Pure.
//
//   clean(bytes, type)   the bytes of the clean file, never more than before, or null
//                        when the format is another than JPEG, PNG and WebP, or when
//                        the file makes no sense and could only get worse
const Cleaner = (function build() {
  const MAX_PARTS = 1_000_000;
  // The chunks of a PNG that matter for the picture. Others with a small first letter
  // can be left out of any file; that is what the letter means.
  const PNG_KEPT = new Set([
    'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'mDCV', 'cLLI', 'sBIT', 'bKGD', 'pHYs',
    'acTL', 'fcTL', 'fdAT',
  ]);
  const WEBP = { picture: ['ALPH', 'VP8 ', 'VP8L'], alpha: 0x10, animation: 0x02, icc: 0x20, exif: 0x08 };

  const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const textAt = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));

  function join(pieces) {
    const all = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0));
    let at = 0;
    for (const piece of pieces) {
      all.set(piece, at);
      at += piece.length;
    }
    return all;
  }

  // EXIF data that says only how the photo is turned. Data that is no longer than that
  // has room for nothing else, and stays.
  function onlyOrientation(exif, orientation) {
    const least = Uint8Array.of(0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0);
    return exif.length <= least.length ? exif : least;
  }

  // ===== JPEG =====

  function segment(id, content) {
    const length = content.length + 2;
    return join([Uint8Array.of(0xff, id, length >> 8, length & 255), content]);
  }

  // Of the application segments: those with colors, and the orientation.
  function applicationSegment(id, content, orientation) {
    const begins = (text) => textAt(content, 0, text.length) === text;
    if (id === 0xe0 && begins('JFIF\0') && content.length >= 14) {
      const header = content.slice(0, 14);
      header.fill(0, 12); // The size of a preview, which is left out.
      return segment(id, header);
    }
    if (id === 0xe1 && begins('Exif\0') && orientation !== 1) return segment(id, join([content.subarray(0, 6), onlyOrientation(content.subarray(6), orientation)]));
    if (id === 0xe2 && begins('ICC_PROFILE\0')) return segment(id, content);
    if (id === 0xee && begins('Adobe') && content.length >= 12) return segment(id, content.subarray(0, 12));
    return null;
  }

  // Where the packed pixels that begin here end: at the next marker that is not part
  // of them.
  function endOfScan(bytes, start) {
    for (let at = bytes.indexOf(0xff, start); at >= 0; at = bytes.indexOf(0xff, at + 1)) {
      const id = bytes[at + 1];
      if (id !== 0 && id !== 0xff && !(id >= 0xd0 && id <= 0xd7)) return at;
    }
    return bytes.length;
  }

  function cleanJpeg(bytes, orientation) {
    const view = viewOf(bytes);
    const pieces = [bytes.subarray(0, 2)];
    let [hasFrame, hasPixels, hasExif] = [false, false, false];
    for (let at = 2; at + 4 <= bytes.length || bytes[at + 1] === 0xd9; ) {
      if (bytes[at] !== 0xff || pieces.length > MAX_PARTS) return null;
      const id = bytes[at + 1];
      if (id === 0xff) {
        at += 1; // Filling.
        continue;
      }
      if (id === 0xd9) return hasPixels ? join([...pieces, bytes.subarray(at, at + 2)]) : null;
      const isApplication = id >= 0xe0 && id <= 0xef;
      const isNeeded = id >= 0xc0 && id <= 0xdf && id !== 0xc8 && !(id >= 0xd0 && id <= 0xd8);
      if (!isApplication && !isNeeded && id !== 0xfe) return null;
      const end = at + 2 + view.getUint16(at + 2);
      if (end < at + 4 || end > bytes.length) return null;
      if (isApplication) {
        const content = bytes.subarray(at + 4, end);
        const isExif = id === 0xe1 && textAt(content, 0, 5) === 'Exif\0';
        // Only the first one counts, and only before the pixels.
        const kept = isExif && (hasExif || hasPixels) ? null : applicationSegment(id, content, orientation);
        hasExif ||= isExif;
        if (kept) pieces.push(kept);
        at = end;
      } else if (id === 0xda) {
        if (!hasFrame) return null;
        hasPixels = true;
        const stop = endOfScan(bytes, end);
        pieces.push(bytes.subarray(at, stop));
        at = stop;
      } else {
        if (id <= 0xcf && ![0xc4, 0xcc].includes(id)) hasFrame = true;
        if (id !== 0xfe) pieces.push(bytes.subarray(at, end));
        at = end;
      }
    }
    return null; // The end is missing.
  }

  // ===== PNG =====

  function pngChunk(id, data) {
    const bytes = new Uint8Array(data.length + 12);
    const view = viewOf(bytes);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) bytes[4 + i] = id.charCodeAt(i);
    bytes.set(data, 8);
    view.setUint32(8 + data.length, Zip.crc32(bytes.subarray(4, 8 + data.length)));
    return bytes;
  }

  function cleanPng(bytes, orientation) {
    const view = viewOf(bytes);
    const pieces = [bytes.subarray(0, 8)];
    let [hasPixels, hasExif] = [false, false];
    for (let at = 8; at + 12 <= bytes.length; ) {
      const length = view.getUint32(at);
      const id = textAt(bytes, at + 4, 4);
      const end = at + 12 + length;
      if (end > bytes.length || !/^[a-z]{4}$/i.test(id) || pieces.length > MAX_PARTS) return null;
      if ((id === 'IHDR') !== (at === 8) || (id === 'IHDR' && length !== 13)) return null;
      const isNeeded = !(bytes[at + 4] & 0x20);
      if (isNeeded && !PNG_KEPT.has(id)) return null;
      if (PNG_KEPT.has(id)) pieces.push(bytes.subarray(at, end));
      if (id === 'eXIf' && !hasExif) {
        hasExif = true;
        if (orientation !== 1) pieces.push(pngChunk(id, onlyOrientation(bytes.subarray(at + 8, end - 4), orientation)));
      }
      if (id === 'IDAT') hasPixels = true;
      if (id === 'IEND') return hasPixels ? join(pieces) : null;
      at = end;
    }
    return null;
  }

  // ===== WebP =====

  // The chunks from `start` to `end` as [{ id, content }], or null.
  function webpChunks(bytes, start, end) {
    const view = viewOf(bytes);
    const chunks = [];
    let at = start;
    while (at < end) {
      if (at + 8 > end || chunks.length > MAX_PARTS) return null;
      const length = view.getUint32(at + 4, true);
      const next = at + 8 + length + (length % 2);
      if (next > end) return null;
      chunks.push({ id: textAt(bytes, at, 4), content: bytes.subarray(at + 8, at + 8 + length) });
      at = next;
    }
    return chunks;
  }

  function webpChunk({ id, content }) {
    const bytes = new Uint8Array(8 + content.length + (content.length % 2));
    for (let i = 0; i < 4; i++) bytes[i] = id.charCodeAt(i);
    viewOf(bytes).setUint32(4, content.length, true);
    bytes.set(content, 8);
    return bytes;
  }

  // One picture of an animation, which holds chunks of its own.
  function cleanFrame({ id, content }) {
    const chunks = content.length >= 16 ? webpChunks(content, 16, content.length) : null;
    const kept = chunks?.filter((chunk) => WEBP.picture.includes(chunk.id));
    if (!kept?.some((chunk) => chunk.id !== 'ALPH')) return null;
    return { id, content: join([content.subarray(0, 16), ...kept.map(webpChunk)]) };
  }

  function cleanWebp(bytes, orientation) {
    if (bytes.length < 20) return null;
    const end = viewOf(bytes).getUint32(4, true) + 8;
    const chunks = end <= bytes.length ? webpChunks(bytes, 12, end) : null;
    if (!chunks) return null;
    const isExtended = chunks[0]?.id === 'VP8X';
    if (isExtended ? chunks[0].content.length < 10 : !['VP8 ', 'VP8L'].includes(chunks[0]?.id)) return null;
    const flags = isExtended ? chunks[0].content[0] : 0;
    const isAnimated = (flags & WEBP.animation) !== 0;
    const kept = [];
    let [hasPicture, hasIcc, hasExif, hasSeenExif] = [false, false, false, false];
    for (const chunk of isExtended ? chunks.slice(1) : chunks) {
      const { id, content } = chunk;
      if (WEBP.picture.includes(id)) {
        kept.push(chunk);
        hasPicture ||= id !== 'ALPH' && !isAnimated;
      } else if (id === 'VP8X') return null;
      else if (!isExtended) continue; // Without the first chunk no other counts.
      else if (id === 'ICCP' && !hasIcc) {
        kept.push(chunk);
        hasIcc = true;
      } else if (id === 'ANIM' && isAnimated) kept.push(chunk);
      else if (id === 'ANMF' && isAnimated) {
        const frame = cleanFrame(chunk);
        if (!frame) return null;
        kept.push(frame);
        hasPicture = true;
      } else if (id === 'EXIF' && !hasSeenExif) {
        hasSeenExif = true;
        if (orientation === 1) continue;
        kept.push({ id, content: onlyOrientation(content.subarray(textAt(content, 0, 6) === 'Exif\0\0' ? 6 : 0), orientation) });
        hasExif = true;
      }
    }
    if (!hasPicture) return null;
    if (isExtended) {
      const header = chunks[0].content.slice(0, 10);
      header[0] = (flags & (WEBP.alpha | WEBP.animation)) | (hasIcc ? WEBP.icc : 0) | (hasExif ? WEBP.exif : 0);
      kept.unshift({ id: 'VP8X', content: header });
    }
    const all = join([bytes.subarray(0, 12), ...kept.map(webpChunk)]);
    viewOf(all).setUint32(4, all.length - 8, true);
    return all;
  }

  const CLEAN = { jpeg: cleanJpeg, png: cleanPng, webp: cleanWebp };

  function clean(bytes, type) {
    if (!Object.hasOwn(CLEAN, type) || Formats.detect(bytes).type !== type) return null;
    return CLEAN[type](bytes, Metadata.read(bytes, type).orientation);
  }

  return { clean, source: `const Cleaner = (${build})();` };
})();
