'use strict';

// Writes ZIP files of images, which are already compressed, so they are stored as
// they are. The result refers to the given Blobs instead of copying them. Pure.
//
//   create([{ name, blob }], { date, maxBytes })   a promise of a Blob; names that
//                                                  are taken get a number, and
//                                                  "/" stands between folders
//   parts(files, { maxBytes, maxFiles })           the files in as many lists as
//                                                  they need ZIP files
//   crc32(bytes, previous)                         the checksum ZIP files use
const Zip = (function build() {
  // From here on a ZIP file needs the ZIP64 form.
  const MAX_FILES = 0xfffe;
  const MAX_BYTES = 0xfffffffe;
  const CHUNK = 4 * 1024 * 1024;
  const UTF8_NAMES = 0x800;

  const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });

  // Of one piece after another: pass the result on to the next.
  function crc32(bytes, previous = 0) {
    let crc = ~previous;
    for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return ~crc >>> 0;
  }

  async function crcOf(blob) {
    let crc = 0;
    for (let at = 0; at < blob.size; at += CHUNK) crc = crc32(new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer()), crc);
    return crc;
  }

  function dosTime(date) {
    const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
    return {
      time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
      day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
    };
  }

  // Numbers as [size in bytes, value], little-endian.
  function pack(...fields) {
    const bytes = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0));
    const view = new DataView(bytes.buffer);
    let at = 0;
    for (const [size, value] of fields) {
      if (size === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
      at += size;
    }
    return bytes;
  }

  // What a file takes besides the end of the ZIP file. 76 is for its two headers.
  const sizeOf = (blob, name) => blob.size + 76 + 2 * name.length;

  // Names are settled before, so that they are the same in any number of parts.
  function parts(files, { maxBytes = MAX_BYTES, maxFiles = MAX_FILES } = {}) {
    const names = Names.unique(files.map(({ name }) => name));
    const lists = [];
    let room = 0;
    files.forEach(({ blob }, i) => {
      const size = sizeOf(blob, new TextEncoder().encode(names[i]));
      if (!lists.length || size > room || lists.at(-1).length >= maxFiles) {
        lists.push([]);
        room = maxBytes - 22;
      }
      lists.at(-1).push({ name: names[i], blob });
      room -= size;
    });
    return lists;
  }

  // files: [{ name, blob }]. Returns a Blob.
  async function create(files, { date = new Date(), maxBytes = MAX_BYTES } = {}) {
    if (files.length > MAX_FILES) throw new Formats.ImageError('too-large', `A ZIP file can hold at most ${MAX_FILES.toLocaleString('en')} files. Download them in several parts.`);
    const names = Names.unique(files.map(({ name }) => name)).map((name) => new TextEncoder().encode(name));
    const total = files.reduce((sum, { blob }, i) => sum + sizeOf(blob, names[i]), 22);
    if (total > maxBytes) throw new Formats.ImageError('too-large', 'These files are too large for one ZIP file, which can hold 4 GB. Download them in several parts.');

    const { time, day } = dosTime(date);
    const body = [];
    const list = [];
    let offset = 0;
    for (const [i, { blob }] of files.entries()) {
      const name = names[i];
      // What both headers have in common, from the version to the length of extras.
      const shared = [[2, 20], [2, UTF8_NAMES], [2, 0], [2, time], [2, day], [4, await crcOf(blob)], [4, blob.size], [4, blob.size], [2, name.length], [2, 0]];
      body.push(pack([4, 0x04034b50], ...shared), name, blob);
      list.push(pack([4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]), name);
      offset += 30 + name.length + blob.size;
    }
    const listSize = list.reduce((sum, { length }) => sum + length, 0);
    const end = pack([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, listSize], [4, offset], [2, 0]);
    return new Blob([...body, ...list, end], { type: 'application/zip' });
  }

  return { create, parts, crc32, source: `const Zip = (${build})();` };
})();
