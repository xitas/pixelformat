'use strict';

// What a photo says besides its pixels: where, when and with what it was taken.
// Files can be damaged or made to do harm, so every offset is checked, and
// reading never fails: what can't be read is left out. Pure.
//
//   read(bytes, type)            { isChecked, orientation, make, model, date,
//                                software, hasLocation, position, hasExif, … }
//                                `hasExif` is false when that says no more than how to
//                                show the picture: its orientation and resolution
//   exifNumbers(bytes, type, tags)   the first number of each of these tags of the
//                                main directory, or null for each that is missing
//   kinds(metadata)              the kinds there are: ['location', 'camera', …]
//   colorProfile(bytes, type)    a promise of the bytes of its color profile, or null
//   hasSrgbProfile(bytes, type)  a promise of whether that is sRGB
const Metadata = (function build() {
  const READABLE = ['jpeg', 'png', 'webp', 'tiff'];
  const MAX_ENTRIES = 1000; // In one directory.
  const MAX_TEXT = 200;
  const SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
  const TAG = {
    make: 0x10f, model: 0x110, orientation: 0x112, software: 0x131, changed: 0x132, xmp: 0x2bc,
    iptc: 0x83bb, icc: 0x8773, exif: 0x8769, gps: 0x8825, taken: 0x9003,
  };

  // How to show a picture, with the type each has: orientation, resolution and its unit.
  const [SHORT, RATIONAL] = [3, 5];
  const DISPLAY = new Map([[0x112, SHORT], [0x11a, RATIONAL], [0x11b, RATIONAL], [0x128, SHORT]]);

  const latin = (bytes) => new TextDecoder('latin1').decode(bytes);

  // UTF-8 where it is that, and otherwise Latin-1, which older cameras write.
  function decode(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return latin(bytes);
    }
  }

  // Reads the directories of a TIFF file, which is also the form of EXIF data.
  function openTiff(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const order = bytes.length >= 8 ? view.getUint16(0) : 0;
    const isLittle = order === 0x4949;
    if ((!isLittle && order !== 0x4d4d) || view.getUint16(2, isLittle) !== 42) return null;
    const seen = new Set();

    // The entries by their tag. A directory is read once, so none can loop.
    function directory(offset) {
      const entries = new Map();
      if (!(offset >= 8) || offset + 2 > bytes.length || seen.has(offset)) return entries;
      seen.add(offset);
      const count = Math.min(view.getUint16(offset, isLittle), MAX_ENTRIES, Math.floor((bytes.length - offset - 2) / 12));
      for (let i = 0; i < count; i++) {
        const at = offset + 2 + i * 12;
        const type = view.getUint16(at + 2, isLittle);
        const length = view.getUint32(at + 4, isLittle);
        const size = (SIZES[type] ?? 0) * length;
        const start = size <= 4 ? at + 8 : view.getUint32(at + 8, isLittle);
        const tag = view.getUint16(at, isLittle);
        if (size && start + size <= bytes.length && !entries.has(tag)) entries.set(tag, { type, length, start, end: start + size });
      }
      return entries;
    }

    function number(entry, index = 0) {
      if (!entry || index >= entry.length) return null;
      const at = entry.start + index * SIZES[entry.type];
      switch (entry.type) {
        case 1: return bytes[at];
        case 3: return view.getUint16(at, isLittle);
        case 4: return view.getUint32(at, isLittle);
        case 9: return view.getInt32(at, isLittle);
        case 10:
        case 5: {
          const whole = entry.type === 5 ? 'getUint32' : 'getInt32';
          const below = view[whole](at + 4, isLittle);
          return below ? view[whole](at, isLittle) / below : null;
        }
        default: return null;
      }
    }

    function text(entry) {
      if (entry?.type !== 2) return null;
      const all = bytes.subarray(entry.start, entry.end);
      const end = all.indexOf(0);
      return decode(end < 0 ? all : all.subarray(0, end)).slice(0, MAX_TEXT).replace(/\p{Cc}/gu, ' ').trim() || null;
    }

    // Whether there is nothing at all but this directory with how to show the picture:
    // no other entry or directory, and no byte that is not part of these.
    function isDisplayOnly(entries) {
      const count = view.getUint16(8, isLittle);
      const listEnd = 10 + count * 12;
      if (view.getUint32(4, isLittle) !== 8 || entries.size !== count) return false;
      // Some end here, without the offset of a next directory.
      const end = bytes.length === listEnd ? listEnd : listEnd + 4;
      if (end > bytes.length || (end > listEnd && view.getUint32(listEnd, isLittle) !== 0)) return false;
      const values = new Set();
      for (const [tag, { type, length, start, end: after }] of entries) {
        if (DISPLAY.get(tag) !== type || length !== 1) return false;
        if (type === RATIONAL) values.add(start);
        else if (view.getUint16(after)) return false; // The rest of its four bytes.
      }
      return bytes.length === end + values.size * 8 && [...values].every((start) => start >= end && (start - end) % 8 === 0);
    }

    return { first: view.getUint32(4, isLittle), directory, number, text, isDisplayOnly };
  }

  // "2024:05:06 07:08:09" as "2024-05-06 07:08:09", also without a time. Cameras without
  // a clock write zeros.
  function readDate(text) {
    const [, year, month, day, time] = text?.match(/^(\d{4})[:-](\d\d)[:-](\d\d)(?:[ T](\d\d:\d\d(?::\d\d)?))?/) ?? [];
    return Number(year) && Number(month) && Number(day) ? `${year}-${month}-${day}${time ? ` ${time}` : ''}` : null;
  }

  function readPosition(tiff, gps) {
    const angle = (refTag, tag, letters, limit) => {
      const ref = tiff.text(gps.get(refTag))?.[0].toUpperCase();
      const entry = gps.get(tag);
      const numbers = Array.from({ length: Math.min(entry?.length ?? 0, 3) }, (_, i) => tiff.number(entry, i));
      if (!numbers.length || numbers.includes(null)) return null;
      const value = numbers.reduce((sum, number, i) => sum + number / 60 ** i, 0);
      if (Math.abs(value) > limit) return null;
      return value && ref === letters[1] ? -Math.abs(value) : value;
    };
    const latitude = angle(1, 2, ['N', 'S'], 90);
    const longitude = angle(3, 4, ['E', 'W'], 180);
    return latitude === null || longitude === null ? null : { latitude, longitude };
  }

  function readExif(bytes, result) {
    const tiff = openTiff(bytes);
    if (!tiff) return;
    const main = tiff.directory(tiff.first);
    const details = tiff.directory(tiff.number(main.get(TAG.exif)));
    const gps = tiff.directory(tiff.number(main.get(TAG.gps)));
    const orientation = tiff.number(main.get(TAG.orientation));
    if (orientation >= 1 && orientation <= 8) result.orientation = orientation;
    result.make = tiff.text(main.get(TAG.make)) ?? result.make;
    result.model = tiff.text(main.get(TAG.model)) ?? result.model;
    result.software = tiff.text(main.get(TAG.software)) ?? result.software;
    result.date = readDate(tiff.text(details.get(TAG.taken))) ?? readDate(tiff.text(main.get(TAG.changed))) ?? result.date;
    // Cameras that didn't know where they were write a position that is no number.
    result.position = readPosition(tiff, gps);
    if (result.position) result.hasLocation = true;
    result.hasExif = !tiff.isDisplayOnly(main);
    return main;
  }

  function readXmp(bytes, result) {
    result.hasXmp = true;
    const all = decode(bytes);
    const value = (name) => all.match(new RegExp(`\\s?${name}(?:=["']|>)([^"'<]{1,${MAX_TEXT}})`))?.[1].trim() || null;
    if (value('exif:GPSLatitude') && value('exif:GPSLongitude')) result.hasLocation = true;
    result.make ??= value('tiff:Make');
    result.model ??= value('tiff:Model');
    result.software ??= value('xmp:CreatorTool');
    result.date ??= readDate(value('exif:DateTimeOriginal') ?? value('photoshop:DateCreated'));
  }

  function readInto(result, bytes, type) {
    let isRead = false;
    const exif = (part) => {
      result.hasExif = true;
      if (!isRead) readExif(part, result);
      isRead = true;
    };
    const begins = (part, text) => latin(part.subarray(0, text.length)) === text;

    if (type === 'tiff') {
      const main = readExif(bytes, result);
      if (!main) return;
      // A TIFF file always has a directory; only these say something of a photo.
      result.hasExif = main.has(TAG.exif) || main.has(TAG.gps);
      if (main.has(TAG.xmp)) readXmp(bytes.subarray(main.get(TAG.xmp).start, main.get(TAG.xmp).end), result);
      result.hasIcc = main.has(TAG.icc);
      result.hasIptc = main.has(TAG.iptc);
      return;
    }
    for (const { id, start, end } of Formats.parts(bytes, type)) {
      const part = bytes.subarray(start, end);
      if (type === 'jpeg') {
        if (id === 0xe1 && begins(part, 'Exif\0')) exif(part.subarray(6));
        else if (id === 0xe1 && begins(part, 'http://ns.adobe.com/x')) readXmp(part, result);
        else if (id === 0xe2 && begins(part, 'ICC_PROFILE\0')) result.hasIcc = true;
        else if (id === 0xed && begins(part, 'Photoshop 3.0\0')) result.hasIptc = true;
        else if (id === 0xfe) result.hasText = true;
      } else if (type === 'png') {
        if (id === 'eXIf') exif(part);
        else if (id === 'iCCP') result.hasIcc = true;
        else if (id === 'iTXt' && begins(part, 'XML:com.adobe.xmp\0')) readXmp(part, result);
        else if (id === 'tEXt' || id === 'zTXt' || id === 'iTXt') {
          result.hasText = true;
          // Older programs write EXIF as text, in hexadecimal digits.
          const [, digits] = begins(part, 'Raw profile type ') ? latin(part).match(/^.{17}(?:exif|APP1)\0\s*\w+\s+\d+\s([\da-f\s]+)/i) ?? [] : [];
          const raw = Uint8Array.from(digits?.replace(/\s/g, '').match(/../g) ?? [], (pair) => parseInt(pair, 16));
          if (begins(raw, 'Exif\0\0')) exif(raw.subarray(6));
        }
      } else if (id === 'EXIF') exif(begins(part, 'Exif\0\0') ? part.subarray(6) : part);
      else if (id === 'XMP ') readXmp(part, result);
      else if (id === 'ICCP') result.hasIcc = true;
    }
  }

  // `isChecked` is false for formats whose hidden information is not read here.
  function read(bytes, type) {
    const result = {
      isChecked: READABLE.includes(type), orientation: 1, make: null, model: null, date: null, software: null,
      hasLocation: false, position: null, hasExif: false, hasXmp: false, hasIcc: false, hasIptc: false, hasText: false,
    };
    try {
      if (result.isChecked) readInto(result, bytes, type);
    } catch {
      // Damaged. What was read before that point is still true.
    }
    return result;
  }

  function exifNumbers(bytes, type, tags) {
    let data = type === 'tiff' ? bytes : null;
    if (!data) {
      const id = { jpeg: 0xe1, png: 'eXIf', webp: 'EXIF' }[type];
      const begins = (part) => latin(part.subarray(0, 5)) === 'Exif\0';
      const part = Formats.parts(bytes, type).map((each) => ({ id: each.id, content: bytes.subarray(each.start, each.end) }))
        .find((each) => each.id === id && (type !== 'jpeg' || begins(each.content)));
      if (part) data = begins(part.content) ? part.content.subarray(6) : part.content;
    }
    const tiff = data && openTiff(data);
    const main = tiff?.directory(tiff.first);
    return tags.map((tag) => (main ? tiff.number(main.get(tag)) : null));
  }

  // Which kinds of information there are, for saying what was removed.
  function kinds(metadata) {
    const { hasLocation, make, model, date, software, hasExif, hasXmp, hasIptc, hasText, hasIcc } = metadata;
    const found = { location: hasLocation, camera: make || model, date, software, exif: hasExif, xmp: hasXmp, iptc: hasIptc, text: hasText, icc: hasIcc };
    return Object.keys(found).filter((kind) => found[kind]);
  }

  // ===== Color profiles =====

  const MAX_PROFILE = 4 * 1024 * 1024;
  // Small sRGB profiles that go by other names: Facebook's, and two of the
  // Compact-ICC-Profiles.
  const SRGB_NAMES = ['c2', 'c2ci', 'uRGB', 'nRGB'];

  function join(pieces) {
    const all = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0));
    let at = 0;
    for (const piece of pieces) {
      all.set(piece, at);
      at += piece.length;
    }
    return all;
  }

  // Stops at the limit, as a small file can hold a huge amount of zeros.
  async function inflate(bytes) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const pieces = [];
    for (let size = 0; size <= MAX_PROFILE; ) {
      const { done, value } = await reader.read();
      if (done) return join(pieces);
      pieces.push(value);
      size += value.length;
    }
    await reader.cancel();
    return null;
  }

  async function findProfile(bytes, type) {
    if (type === 'tiff') {
      const tiff = openTiff(bytes);
      const entry = tiff?.directory(tiff.first).get(TAG.icc);
      return entry ? bytes.subarray(entry.start, entry.end) : null;
    }
    const parts = Formats.parts(bytes, type).map(({ id, start, end }) => ({ id, content: bytes.subarray(start, end) }));
    if (type === 'webp') return parts.find(({ id }) => id === 'ICCP')?.content ?? null;
    if (type === 'png') {
      const content = parts.find(({ id }) => id === 'iCCP')?.content;
      // After a name, a zero and the kind of compression.
      return content ? inflate(content.subarray(content.indexOf(0) + 2)) : null;
    }
    // A JPEG has it in numbered pieces.
    const pieces = parts.filter(({ id, content }) => id === 0xe2 && latin(content.subarray(0, 12)) === 'ICC_PROFILE\0').map(({ content }) => content);
    return pieces.length ? join(pieces.sort((a, b) => a[12] - b[12]).map((piece) => piece.subarray(14))) : null;
  }

  async function colorProfile(bytes, type) {
    try {
      return await findProfile(bytes, type);
    } catch {
      return null;
    }
  }

  function profileName(profile) {
    const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
    const count = Math.min(view.getUint32(128), 100);
    for (let at = 132; at < 132 + count * 12; at += 12) {
      if (latin(profile.subarray(at, at + 4)) !== 'desc') continue;
      const tag = profile.subarray(view.getUint32(at + 4), view.getUint32(at + 4) + view.getUint32(at + 8));
      const tagView = new DataView(tag.buffer, tag.byteOffset, tag.byteLength);
      const kind = latin(tag.subarray(0, 4));
      if (kind === 'desc') return latin(tag.subarray(12, 12 + Math.min(tagView.getUint32(8), MAX_TEXT))).split('\0')[0].trim();
      if (kind !== 'mluc') return null;
      const [length, start] = [tagView.getUint32(20), tagView.getUint32(24)];
      return new TextDecoder('utf-16be').decode(tag.subarray(start, start + Math.min(length, MAX_TEXT))).split('\0')[0].trim();
    }
    return null;
  }

  // Whether the color profile of a file is sRGB, by the name it gives itself. Then
  // converting to sRGB changes no color. False when there is none to read.
  async function hasSrgbProfile(bytes, type) {
    try {
      const profile = await findProfile(bytes, type);
      const name = profile && latin(profile.subarray(16, 20)) === 'RGB ' ? profileName(profile) : null;
      if (!name) return false;
      // Some have the primary colors of sRGB, but another curve.
      return SRGB_NAMES.includes(name) || (/(?:^|[^a-z])sRGB/i.test(name) && !/linear|-g\d\d|labl/i.test(name));
    } catch {
      return false;
    }
  }

  return { read, exifNumbers, kinds, colorProfile, hasSrgbProfile, source: `const Metadata = (${build})();` };
})();
