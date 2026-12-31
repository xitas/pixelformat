'use strict';

// Takes a file apart into the picture and everything else in it, and puts it together
// again without some of the parts. The picture is never opened: its bytes are copied.
// Every length is checked, and a file that makes no sense is refused.
//
//   KINDS                  the formats this can do
//   split(bytes, kind)     promises the parts in their order, [{ type, place, whole }] with
//                          `whole` as it is in the file, and for most types `content`, what is
//                          in it, and make(content), the same part with other content.
//                          Fails with a Formats.ImageError with the code "damaged"
//     picture              pixels and what is needed to show them
//                          `isText` is for EXIF data and profiles in text, which no program follows
//     exif, xmp, iptc, photoshop, text (with its `key`), profile, time, preview, other
//     head                 the first segment of a JPEG, with `least`, the same without more
//     index                of the pictures that follow, which are of the type "extra"
//     frame                one of an animation, with parts that are not known, and `least`
//     trailing             after the end of the picture
//   join(parts, kind)      the bytes of the file
const PhotoParts = (function build() {
  const { ascii, latin1 } = Bytes;
  const { join: concat } = IptcEdit;
  const MAX_PARTS = 1_000_000;
  const XMP_ID = 'http://ns.adobe.com/xap/1.0/\0';
  const XMP_MORE_ID = 'http://ns.adobe.com/xmp/extension/\0';
  const EXIF_ID = 'Exif\0\0';

  function damaged(what) {
    throw new Formats.ImageError('damaged', `This file is damaged (${what}). Changing it could make it worse, so it was left as it is.`);
  }
  const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const letters = (text) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));

  // ===== JPEG =====

  function segment(marker, ...pieces) {
    const content = concat(pieces);
    if (content.length + 2 > 0xffff) throw new Error('too long for a segment');
    return concat([Uint8Array.of(0xff, marker, (content.length + 2) >> 8, (content.length + 2) & 255), content]);
  }

  // The first segment without a preview, and without anything after that.
  function headOf(content) {
    const [width, height] = [content[12], content[13]];
    const least = content.slice(0, 14);
    least.fill(0, 12);
    const rest = content.length - 14;
    return { least: rest ? segment(0xe0, least) : null, hasPreview: width * height > 0 && rest === width * height * 3 };
  }

  function applicationPart(marker, content, whole) {
    const starts = (id) => ascii(content, 0, id.length) === id;
    const inner = (type, place, id) => ({ type, place, whole, content: content.subarray(id.length), make: (next) => segment(marker, letters(id), next) });
    if (marker === 0xe0 && starts('JFIF\0') && content.length >= 14) {
      const { least, hasPreview } = headOf(content);
      if (!least) return { type: 'picture', whole };
      return { type: 'head', place: 'JPEG', whole, content, least, hasPreview };
    }
    if (marker === 0xe0 && starts('JFXX\0')) return { type: 'preview', place: 'JPEG', name: 'Small preview (JFIF)', whole, content: content.subarray(6) };
    if (marker === 0xe1 && starts('Exif\0')) return inner('exif', 'EXIF', EXIF_ID);
    if (marker === 0xe1 && starts(XMP_ID)) return inner('xmp', 'XMP', XMP_ID);
    if (marker === 0xe1 && starts(XMP_MORE_ID)) return { type: 'other', place: 'XMP, continued', name: 'Continued XMP', whole, content: content.subarray(XMP_MORE_ID.length + 40) };
    if (marker === 0xe2 && starts('ICC_PROFILE\0')) return { type: 'profile', place: 'Color profile', whole, content: content.subarray(14) };
    if (marker === 0xe2 && starts('MPF\0')) return { type: 'index', place: 'Pictures in this file', whole, content: content.subarray(4) };
    if (marker === 0xe2 && starts('FPXR\0')) return { type: 'preview', place: 'JPEG', name: 'Flashpix data', whole, content };
    if (marker === 0xed && starts('Photoshop 3.0\0')) return inner('photoshop', 'Photoshop', 'Photoshop 3.0\0');
    if (marker === 0xee && starts('Adobe') && content.length >= 12) {
      return content.length === 12 ? { type: 'picture', whole } : { type: 'head', place: 'JPEG', whole, content, least: segment(marker, content.subarray(0, 12)), hasPreview: false };
    }
    return { type: 'other', place: 'JPEG', name: HiddenData.appSegment(marker, ascii(content, 0, 40)).name, whole, content };
  }

  // Where packed pixels end: at the next marker that is no part of them.
  function endOfPixels(bytes, start) {
    for (let at = bytes.indexOf(0xff, start); at >= 0 && at + 1 < bytes.length; at = bytes.indexOf(0xff, at + 1)) {
      const next = bytes[at + 1];
      if (next !== 0 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) return at;
    }
    return damaged('its end is missing');
  }

  function splitJpeg(bytes) {
    const view = viewOf(bytes);
    const parts = [{ type: 'picture', whole: bytes.subarray(0, 2) }];
    let [at, hasFrame, hasPixels, index] = [2, false, false, null];
    for (;;) {
      if (at + 2 > bytes.length) damaged('its end is missing');
      if (bytes[at] !== 0xff || parts.length > MAX_PARTS) damaged('its parts are mixed up');
      const marker = bytes[at + 1];
      if (marker === 0xff) {
        at++; // Filling.
        continue;
      }
      if (marker === 0xd9) break;
      const isApplication = marker >= 0xe0 && marker <= 0xef;
      const isPicture = marker >= 0xc0 && marker <= 0xdf && marker !== 0xc8 && !(marker >= 0xd0 && marker <= 0xd8);
      if (!isApplication && !isPicture && marker !== 0xfe) damaged('it has a part that no JPEG has');
      if (at + 4 > bytes.length) damaged('its end is missing');
      const end = at + 2 + view.getUint16(at + 2);
      if (end < at + 4 || end > bytes.length) damaged('a part of it is cut off');
      const [whole, content] = [bytes.subarray(at, end), bytes.subarray(at + 4, end)];
      if (isApplication) {
        const part = applicationPart(marker, content, whole);
        if (part.type === 'index') {
          if (index) Object.assign(part, { type: 'other', name: 'Another list of pictures' });
          else index = Object.assign(part, { at: at + 8 });
        }
        parts.push(part);
        at = end;
      } else if (marker === 0xfe) {
        parts.push({ type: 'text', place: 'JPEG', key: 'Comment', whole, content });
        at = end;
      } else if (marker === 0xda) {
        if (!hasFrame) damaged('its parts are mixed up');
        hasPixels = true;
        const stop = endOfPixels(bytes, end);
        parts.push({ type: 'picture', whole: bytes.subarray(at, stop) });
        at = stop;
      } else {
        if (marker <= 0xcf && marker !== 0xc4 && marker !== 0xcc) hasFrame = true;
        parts.push({ type: 'picture', whole });
        at = end;
      }
    }
    if (!hasPixels) damaged('it has no picture');
    parts.push({ type: 'picture', whole: bytes.subarray(at, at + 2), isEnd: true });
    splitRest(bytes, at + 2, index, parts);
    return parts;
  }

  // What comes after the end: the pictures of the index, and the rest.
  function splitRest(bytes, end, index, parts) {
    let at = end;
    const trailing = (to) => at < to && parts.push({ type: 'trailing', place: 'After the end of the picture', whole: bytes.subarray(at, to), content: bytes.subarray(at, to) });
    let images = null;
    try {
      const { content } = index ?? { content: null };
      images = content && JpegInfo.readMpf(content.slice().buffer, 0, content.length);
    } catch {
      // Then nobody finds the pictures either, and they are data after the end.
    }
    const others = (images ?? []).slice(1).map((image, i) => ({ ...image, number: i + 1, start: image.offset + index?.at })).sort((a, b) => a.start - b.start);
    const isSound = others.length > 0 && others.every(({ start, size }, i) => size > 0 && start >= (i ? others[i - 1].start + others[i - 1].size : end) && start + size <= bytes.length);
    if (index) Object.assign(index, { isSound, ...(isSound && listIn(index.content)) });
    if (isSound) {
      for (const { start, size, type, number } of others) {
        trailing(start);
        const content = bytes.subarray(start, start + size);
        parts.push({ type: 'extra', place: 'Pictures in this file', name: type, number, whole: content, content, make: (next) => next });
        at = start + size;
      }
    }
    trailing(bytes.length);
  }

  // The list of pictures inside of an index, and whether there is more than that.
  function listIn(content) {
    const view = viewOf(content);
    const le = view.getUint16(0) === 0x4949;
    const start = view.getUint32(4, le);
    const count = view.getUint16(start, le);
    const tags = Array.from({ length: count }, (_, i) => start + 2 + i * 12);
    const entry = tags.find((at) => view.getUint16(at, le) === 0xb002);
    const [size, at] = [view.getUint32(entry + 4, le), view.getUint32(entry + 8, le)];
    const next = start + 2 + count * 12;
    const hasMore = tags.some((each) => view.getUint16(each, le) > 0xb002 || view.getUint16(each, le) < 0xb000) || content.length > 14 + count * 12 + size + 8 || (next + 4 <= content.length && view.getUint32(next, le) !== 0);
    return { list: content.slice(at, at + size), isLittle: le, hasMore };
  }

  // An index with nothing but its version, the number of pictures and their list.
  function writeIndex(list, le) {
    const content = new Uint8Array(50 + list.length);
    const view = viewOf(content);
    content.set(le ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]);
    view.setUint32(4, 8, le);
    view.setUint16(8, 3, le);
    [[0xb000, 7, 4, 0], [0xb001, 4, 1, list.length / 16], [0xb002, 7, list.length, 50]].forEach(([tag, type, count, value], i) => {
      const at = 10 + i * 12;
      view.setUint16(at, tag, le);
      view.setUint16(at + 2, type, le);
      view.setUint32(at + 4, count, le);
      view.setUint32(at + 8, value, le);
    });
    content.set(letters('0100'), 18);
    content.set(list, 50);
    return segment(0xe2, letters('MPF\0'), content);
  }

  function joinJpeg(all) {
    const at = all.findIndex(({ type, isSound }) => type === 'index' && isSound);
    const parts = at < 0 ? all : all.with(at, { ...all[at], whole: writeIndex(all[at].list, all[at].isLittle) });
    const index = parts[at];
    if (!index) return concat(parts.map(({ whole }) => whole));
    // The index tells the places of the pictures, from its own on.
    const places = new Map();
    let [length, main, from] = [0, 0, 0];
    for (const part of parts) {
      if (part === index) from = length + 8;
      if (part.type === 'extra') places.set(part.number, { start: length, size: part.whole.length });
      length += part.whole.length;
      if (part.isEnd) main = length;
    }
    const view = viewOf(index.whole.subarray(8 + 50));
    const le = index.isLittle;
    view.setUint32(4, main, le);
    for (const [number, { start, size }] of places) {
      view.setUint32(number * 16 + 4, size, le);
      view.setUint32(number * 16 + 8, start - from, le);
    }
    return concat(parts.map(({ whole }) => whole));
  }

  // ===== PNG =====

  const PNG_PICTURE = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'sBIT', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT']);
  const PNG_COLORS = new Set(['iCCP', 'sRGB', 'gAMA', 'cHRM', 'cICP', 'mDCV', 'cLLI']);

  function pngChunk(id, content) {
    const bytes = new Uint8Array(content.length + 12);
    const view = viewOf(bytes);
    view.setUint32(0, content.length);
    bytes.set(letters(id), 4);
    bytes.set(content, 8);
    view.setUint32(8 + content.length, Bytes.crc32(bytes.subarray(4, 8 + content.length)));
    return bytes;
  }

  // As some programs keep other data in text: its kind, its length and its bytes in digits.
  function rawProfile(key, content) {
    const lines = [`${key}\0`, key.replace(/^raw profile type /i, '').toLowerCase(), String(content.length).padStart(8)];
    const digits = Array.from(content, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return pngChunk('tEXt', letters([...lines, ...(digits.match(/.{1,72}/g) ?? []), ''].join('\n')));
  }

  // A text chunk: its key, and its text as bytes, or null where that can't be read.
  async function openText(id, content, budget) {
    const nul = content.indexOf(0);
    if (nul < 1) return { key: '', text: null };
    const key = latin1.decode(content.subarray(0, nul));
    const rest = content.subarray(nul + 1);
    if (id === 'tEXt') return { key, text: rest };
    if (id === 'zTXt') return { key, text: await Bytes.inflate(rest.subarray(1), budget) };
    const language = rest.indexOf(0, 2);
    const translated = language < 0 ? -1 : rest.indexOf(0, language + 1);
    if (translated < 0) return { key, text: null };
    const text = rest.subarray(translated + 1);
    return { key, text: rest[0] === 1 ? await Bytes.inflate(text, budget) : text, note: Bytes.cleanText(Bytes.decodeText(rest.subarray(2, translated))) };
  }

  async function textPart(id, content, whole, budget) {
    const { key, text, note = '' } = await openText(id, content, budget);
    const base = { place: 'PNG', key, whole, note };
    if (!text) return { ...base, type: 'other', name: key ? `Text “${Bytes.cleanText(key)}” that can’t be read` : 'Text without a name', content };
    if (key === 'XML:com.adobe.xmp') return { ...base, type: 'xmp', place: 'XMP', content: text, make: (next) => pngChunk('iTXt', concat([letters(`${key}\0\0\0\0\0`), next])) };
    const [, kind] = /^raw profile type (\w+)$/i.exec(key) ?? [];
    if (!kind) return { ...base, type: 'text', content: text };
    const data = PngInfo.decodeRawProfile(latin1.decode(text));
    const raw = (type, place, skipped) => ({ ...base, type, place, content: data.subarray(skipped), make: (next) => rawProfile(key, concat([data.subarray(0, skipped), next])) });
    if (data && /^(?:exif|app1|xmp)$/i.test(kind)) {
      if (ascii(data, 0, XMP_ID.length) === XMP_ID) return raw('xmp', 'XMP', XMP_ID.length);
      if (/xmp/i.test(kind)) return raw('xmp', 'XMP', 0);
      return { ...raw('exif', 'EXIF', ascii(data, 0, 6) === EXIF_ID ? 6 : 0), isText: true };
    }
    if (data && /^(?:iptc|8bim)$/i.test(kind)) return raw(data[0] === 0x1c ? 'iptc' : 'photoshop', data[0] === 0x1c ? 'IPTC' : 'Photoshop', 0);
    if (/^(?:icc|icm)$/i.test(kind)) return { ...base, type: 'profile', place: 'Color profile', content: text, isText: true };
    return { ...base, type: 'other', name: Bytes.cleanText(key), content: text };
  }

  async function splitPng(bytes) {
    const view = viewOf(bytes);
    const parts = [{ type: 'picture', whole: bytes.subarray(0, 8) }];
    const budget = Bytes.inflateBudget();
    let hasPixels = false;
    for (let at = 8; ; ) {
      if (at + 12 > bytes.length) damaged('its end is missing');
      const end = at + 12 + view.getUint32(at);
      const id = ascii(bytes, at + 4, 4);
      if (end > bytes.length) damaged('a part of it is cut off');
      if (!/^[a-z]{4}$/i.test(id) || (id === 'IHDR') !== (at === 8) || parts.length > MAX_PARTS) damaged('its parts are mixed up');
      if (view.getUint32(end - 4) !== Bytes.crc32(bytes.subarray(at + 4, end - 4))) damaged('a part of it has changed');
      const [whole, content] = [bytes.subarray(at, end), bytes.subarray(at + 8, end - 4)];
      if (PNG_PICTURE.has(id)) parts.push({ type: 'picture', whole });
      else if (PNG_COLORS.has(id)) parts.push({ type: 'profile', place: 'Color profile', name: id, whole, content });
      else if (id === 'eXIf') {
        const prefix = ascii(content, 0, 6) === EXIF_ID ? 6 : 0;
        parts.push({ type: 'exif', place: 'EXIF', whole, content: content.subarray(prefix), make: (next) => pngChunk(id, next) });
      } else if (id === 'tIME') parts.push({ type: 'time', place: 'PNG', whole, content });
      else if (['tEXt', 'zTXt', 'iTXt'].includes(id)) parts.push(await textPart(id, content, whole, budget));
      else if (bytes[at + 4] & 0x20) parts.push({ type: 'other', place: 'PNG', name: `${id} chunk`, whole, content });
      else damaged('it has a part that no other program knows'); // A capital letter: it is needed.
      hasPixels ||= id === 'IDAT';
      at = end;
      if (id !== 'IEND') continue;
      if (!hasPixels) damaged('it has no picture');
      if (at < bytes.length) parts.push({ type: 'trailing', place: 'After the end of the picture', whole: bytes.subarray(at), content: bytes.subarray(at) });
      return parts;
    }
  }

  // ===== WebP =====

  const PIXELS = ['ALPH', 'VP8 ', 'VP8L'];
  const FLAGS = { ICCP: 0x20, EXIF: 0x08, 'XMP ': 0x04 };

  function webpChunk(id, content) {
    const bytes = new Uint8Array(8 + content.length + (content.length & 1));
    bytes.set(letters(id));
    viewOf(bytes).setUint32(4, content.length, true);
    bytes.set(content, 8);
    return bytes;
  }

  function webpChunks(bytes, start, end) {
    const view = viewOf(bytes);
    const chunks = [];
    for (let at = start; at < end; ) {
      if (at + 8 > end || chunks.length > MAX_PARTS) damaged('its parts are mixed up');
      const stop = at + 8 + view.getUint32(at + 4, true);
      if (stop > end) damaged('a part of it is cut off');
      const next = Math.min(stop + (stop - at & 1), end);
      chunks.push({ id: ascii(bytes, at, 4), content: bytes.subarray(at + 8, stop), whole: bytes.subarray(at, next) });
      at = next;
    }
    return chunks;
  }

  function splitWebp(bytes) {
    const end = 8 + viewOf(bytes).getUint32(4, true);
    if (end > bytes.length) damaged('its end is missing');
    const parts = [];
    let hasPixels = false;
    for (const { id, content, whole } of webpChunks(bytes, 12, end)) {
      if (PIXELS.includes(id) || id === 'ANIM') {
        parts.push({ type: 'picture', whole });
        hasPixels ||= id !== 'ALPH';
      } else if (id === 'VP8X') {
        if (parts.length || content.length < 10) damaged('its parts are mixed up');
        parts.push({ type: 'picture', whole, isHeader: true });
      } else if (id === 'ANMF') {
        const inner = content.length >= 16 ? webpChunks(content, 16, content.length) : damaged('a part of it is cut off');
        const known = inner.filter((chunk) => PIXELS.includes(chunk.id));
        hasPixels ||= known.length > 0;
        if (known.length === inner.length) parts.push({ type: 'picture', whole });
        else parts.push({ type: 'frame', place: 'WebP', whole, content, least: webpChunk(id, concat([content.subarray(0, 16), ...known.map((chunk) => webpChunk(chunk.id, chunk.content))])) });
      } else if (id === 'ICCP') parts.push({ type: 'profile', place: 'Color profile', whole, content });
      else if (id === 'EXIF') {
        const prefix = ascii(content, 0, 6) === EXIF_ID ? 6 : 0;
        parts.push({ type: 'exif', place: 'EXIF', whole, content: content.subarray(prefix), make: (next) => webpChunk(id, concat([content.subarray(0, prefix), next])) });
      } else if (id === 'XMP ') parts.push({ type: 'xmp', place: 'XMP', whole, content, make: (next) => webpChunk(id, next) });
      else parts.push({ type: 'other', place: 'WebP', name: `${id.replace(/[^\x21-\x7e]/g, '') || 'Unnamed'} chunk`, whole, content });
    }
    if (!hasPixels) damaged('it has no picture');
    const rest = bytes.subarray(end + (end & 1));
    if (rest.length) parts.push({ type: 'trailing', place: 'After the end of the picture', whole: rest, content: rest });
    return parts;
  }

  function joinWebp(parts) {
    const inside = parts.filter(({ type }) => type !== 'trailing').map((part) => {
      if (!part.isHeader) return part.whole;
      // The header says which of these there are.
      const header = part.whole.slice();
      for (const [id, flag] of Object.entries(FLAGS)) {
        const isThere = parts.some(({ type, whole }) => type !== 'trailing' && ascii(whole, 0, 4) === id);
        header[8] = isThere ? header[8] | flag : header[8] & ~flag;
      }
      return header;
    });
    const all = concat([letters('RIFF\0\0\0\0WEBP'), ...inside, ...parts.filter(({ type }) => type === 'trailing').map(({ whole }) => whole)]);
    viewOf(all).setUint32(4, 4 + inside.reduce((sum, { length }) => sum + length, 0), true);
    return all;
  }

  // ===== GIF =====

  // After a packet, so that programs that don't know it find its end.
  const XMP_END = Uint8Array.from({ length: 258 }, (_, i) => (i === 0 ? 1 : i === 257 ? 0 : 256 - i));
  const MOST_LOOP = 24; // Bytes of a part that says how often to play.

  function splitGif(bytes) {
    if (bytes.length < 13) damaged('its end is missing');
    const tableOf = (flags) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
    const endOfBlocks = (from) => {
      let at = from;
      while (at < bytes.length && bytes[at]) at += bytes[at] + 1;
      return at < bytes.length ? at + 1 : damaged('its end is missing');
    };
    let at = 13 + tableOf(bytes[10]);
    if (at > bytes.length) damaged('its end is missing');
    const parts = [{ type: 'picture', whole: bytes.subarray(0, at) }];
    let hasPixels = false;
    for (;;) {
      if (at >= bytes.length) damaged('its end is missing');
      if (parts.length > MAX_PARTS) damaged('its parts are mixed up');
      const id = bytes[at];
      if (id === 0x3b) break;
      if (id === 0x2c) {
        if (at + 11 > bytes.length) damaged('its end is missing');
        const end = endOfBlocks(at + 11 + tableOf(bytes[at + 9]));
        parts.push({ type: 'picture', whole: bytes.subarray(at, end) });
        hasPixels = true;
        at = end;
        continue;
      }
      if (id !== 0x21) damaged('its parts are mixed up');
      const label = bytes[at + 1];
      const end = endOfBlocks(at + 2);
      parts.push(extensionPart(label, bytes.subarray(at, end)));
      at = end;
    }
    if (!hasPixels) damaged('it has no picture');
    parts.push({ type: 'picture', whole: bytes.subarray(at, at + 1) });
    if (at + 1 < bytes.length) parts.push({ type: 'trailing', place: 'After the end of the picture', whole: bytes.subarray(at + 1), content: bytes.subarray(at + 1) });
    return parts;
  }

  // The bytes of the blocks from `from` on.
  function joinBlocks(whole, from) {
    const pieces = [];
    for (let at = from; whole[at]; at += whole[at] + 1) pieces.push(whole.subarray(at + 1, at + 1 + whole[at]));
    return concat(pieces);
  }

  function extensionPart(label, whole) {
    if (label === 0xf9 && whole.length === 8) return { type: 'picture', whole };
    if (label === 0xfe) return { type: 'text', place: 'GIF', key: 'Comment', whole, content: joinBlocks(whole, 2) };
    if (label === 0x01) return { type: 'text', place: 'GIF', key: 'Text over the picture', whole, content: joinBlocks(whole, 15) };
    const app = label === 0xff && whole[2] === 11 ? ascii(whole, 3, 11) : '';
    if (/^(?:NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(app) && whole.length <= MOST_LOOP) return { type: 'picture', whole };
    if (app === 'XMP DataXMP' && whole.length > 14 + XMP_END.length) {
      return { type: 'xmp', place: 'XMP', whole, content: whole.subarray(14, whole.length - XMP_END.length), make: (next) => (next.includes(0) ? null : concat([whole.subarray(0, 14), next, XMP_END])) };
    }
    if (app.startsWith('ICCRGBG1')) return { type: 'profile', place: 'Color profile', whole, content: joinBlocks(whole, 14) };
    const name = app ? `Part of ${app.replace(/[^\x20-\x7e]/g, '')}` : `Extension 0x${label.toString(16).toUpperCase()}`;
    return { type: 'other', place: 'GIF', name, whole, content: joinBlocks(whole, app ? 14 : 2) };
  }

  const FORMATS = {
    jpeg: { split: splitJpeg, join: joinJpeg },
    png: { split: splitPng },
    webp: { split: splitWebp, join: joinWebp },
    gif: { split: splitGif },
  };
  const split = async (bytes, kind) => FORMATS[kind].split(bytes);
  const join = (parts, kind) => (FORMATS[kind].join ?? ((all) => concat(all.map(({ whole }) => whole))))(parts);

  return { KINDS: Object.keys(FORMATS), split, join, source: `const PhotoParts = (${build})();` };
})();
