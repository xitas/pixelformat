'use strict';

// Lists the entries of an EXIF block, and makes a block without some of them. The new one
// is written from what stays, so nothing else of the old one is in it. Moving the
// entries would break the notes of the camera, whose places only its maker knows; they
// go in any case. Every offset is checked.
//
//   list(bytes)                    [{ name, value, groups, ... }], also for what no entry uses
//   preview(bytes)                 the small JPEG picture in it, or null
//   remove(bytes, chosen, { preview })   { bytes, isChanged }: `bytes` without what goes
//                                  with these Groups, or null when nothing is left. A
//                                  `preview` takes the place of the small picture; null
//                                  leaves it out. Fails with an Error where the block is
//                                  damaged
//   orientation(bytes)             1 to 8, also of a damaged block where that is possible
//   least({ orientation, isLittle })   a block that says only that, or null for 1
const ExifEdit = (function build() {
  const { TYPE_SIZES } = Tiff;
  const POINTERS = { 0x8769: 'exif', 0x8825: 'gps', 0xa005: 'interop' };
  const [PREVIEW_AT, PREVIEW_SIZE, ORIENTATION, MAKER_NOTE] = [0x0201, 0x0202, 0x0112, 0x927c];
  const DISPLAY = [ORIENTATION, 0x011a, 0x011b, 0x0128]; // The turn and the resolution.
  const MAX_ENTRIES = 1024;
  const NAMES = { ifd0: Exif.IFD0_TAGS, ifd1: Exif.IFD0_TAGS, exif: Exif.EXIF_TAGS, gps: Exif.GPS_TAGS, interop: { 1: 'InteropIndex', 2: 'InteropVersion' } };
  const PLACES = { ifd0: 'EXIF', exif: 'EXIF', gps: 'EXIF, GPS', interop: 'EXIF', ifd1: 'EXIF, small preview' };

  function damaged(what) {
    throw new Error(`damaged EXIF data (${what})`);
  }

  // The directories with their entries, and where their values are. An entry whose value
  // can't be there says nothing to anyone: it is `isBroken`.
  function read(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 14) damaged('too short');
    const order = view.getUint16(0);
    const le = order === 0x4949;
    if (!le && order !== 0x4d4d) damaged('byte order');
    if (view.getUint16(2, le) !== 42) damaged('first bytes');
    const seen = new Set();

    function directory(name, offset) {
      if (offset < 8 || offset + 2 > bytes.length || seen.has(offset)) damaged(`directory ${name}`);
      seen.add(offset);
      const count = view.getUint16(offset, le);
      const end = offset + 2 + count * 12;
      if (count > MAX_ENTRIES || end > bytes.length) damaged(`directory ${name}`);
      const entries = [];
      for (let at = offset + 2; at < end; at += 12) {
        const [tag, type, number] = [view.getUint16(at, le), view.getUint16(at + 2, le), view.getUint32(at + 4, le)];
        const size = (TYPE_SIZES[type] ?? 0) * number;
        const start = size <= 4 ? at + 8 : view.getUint32(at + 8, le);
        const isBroken = !size || start + size > bytes.length;
        entries.push({ tag, type, count: number, size, start, isBroken, whole: isBroken || size > 4 || number !== 1 ? null : type === 3 ? view.getUint16(at + 8, le) : view.getUint32(at + 8, le) });
      }
      return { name, start: offset, end: Math.min(end + 4, bytes.length), entries, next: end + 4 <= bytes.length ? view.getUint32(end, le) : 0 };
    }

    const main = directory('ifd0', view.getUint32(4, le));
    const all = [main];
    for (const parent of ['ifd0', 'exif']) {
      for (const entry of all.find(({ name }) => name === parent)?.entries ?? []) {
        const name = POINTERS[entry.tag];
        if (!name || (name === 'interop') !== (parent === 'exif')) continue;
        entry.isPointer = true;
        if (entry.whole === null) damaged(`directory ${name}`);
        // Some programs leave a zero behind where they removed a directory.
        if (entry.whole) all.push(directory(name, entry.whole));
      }
    }
    // Some cameras write anything at all here.
    let small = null;
    let picture = null;
    try {
      if (main.next) small = directory('ifd1', main.next);
    } catch {
      // Nobody can read it, and it goes with the next change.
    }
    if (small) {
      all.push(small);
      const [at, size] = [PREVIEW_AT, PREVIEW_SIZE].map((tag) => small.entries.find((entry) => entry.tag === tag)?.whole);
      if (at >= 8 && size > 0 && at + size <= bytes.length && bytes[at] === 0xff && bytes[at + 1] === 0xd8) picture = { start: at, end: at + size };
    }
    return { le, view, all, picture };
  }

  // Whether there are bytes other than zeros that belong to nothing.
  function unused(bytes, { all, picture }) {
    const used = [[0, 8], ...all.flatMap(({ start, end, entries }) => [[start, end], ...entries.filter((entry) => !entry.isBroken).map((entry) => [entry.start, entry.start + entry.size])]), ...(picture ? [[picture.start, picture.end]] : [])].sort((a, b) => a[0] - b[0]);
    let [at, count] = [0, 0];
    for (const [start, end] of [...used, [bytes.length, bytes.length]]) {
      for (; at < start; at++) if (bytes[at]) count++;
      at = Math.max(at, end);
    }
    return count;
  }

  // As Tiff gives it, for Exif to put it in words.
  function valueOf(view, { type, count, size, start }, le) {
    const bytes = new Uint8Array(view.buffer, view.byteOffset + start, size);
    if (type === 2) {
      const texts = Bytes.decodeText(bytes).split('\0').map(Bytes.cleanText);
      return texts.filter((text, i) => text || i === 0).join('\0');
    }
    if (type === 7 || (type === 1 && count > 1)) return bytes.slice();
    if (count > Tiff.MAX_ARRAY_VALUES) return { omitted: true, count };
    const ratio = (get, at) => (view[get](at + 4, le) ? view[get](at, le) / view[get](at + 4, le) : NaN);
    const read = { 1: (at) => view.getUint8(at), 3: (at) => view.getUint16(at, le), 4: (at) => view.getUint32(at, le), 5: (at) => ratio('getUint32', at), 6: (at) => view.getInt8(at), 8: (at) => view.getInt16(at, le), 9: (at) => view.getInt32(at, le), 10: (at) => ratio('getInt32', at), 11: (at) => view.getFloat32(at, le), 12: (at) => view.getFloat64(at, le), 13: (at) => view.getUint32(at, le) }[type];
    const values = Array.from({ length: count }, (_, i) => read(start + i * TYPE_SIZES[type]));
    return count === 1 ? values[0] : values;
  }

  const isPreviewPlace = (directory, { tag }) => directory === 'ifd1' && (tag === PREVIEW_AT || tag === PREVIEW_SIZE);
  const groupsOf = (directory, { tag, size }) => [...new Set([...Groups.exif(directory, tag, size), ...(directory === 'ifd1' ? ['previews'] : [])])];

  function list(bytes) {
    const block = read(bytes);
    const entries = [];
    for (const { name: directory, entries: found } of block.all) {
      for (const entry of found) {
        if (entry.isPointer || entry.isBroken || isPreviewPlace(directory, entry)) continue;
        const name = NAMES[directory][entry.tag] ?? `Tag 0x${entry.tag.toString(16).toUpperCase().padStart(4, '0')}`;
        const value = valueOf(block.view, entry, block.le);
        let words;
        try {
          words = Exif.formatTagValue(name, { ...entry, value }, block.le);
        } catch {
          words = Exif.genericValue(value);
        }
        entries.push({ place: PLACES[directory], name, value: String(words).replaceAll('\0', '; '), groups: groupsOf(directory, entry), tag: entry.tag, directory });
      }
    }
    const rest = unused(bytes, block);
    if (rest) entries.push({ place: 'EXIF', name: 'Unused bytes', value: `${Bytes.fmtInt(rest)} bytes that belong to no entry`, groups: ['mixed'] });
    return entries;
  }

  function preview(bytes) {
    try {
      const { picture } = read(bytes);
      return picture && bytes.subarray(picture.start, picture.end);
    } catch {
      return null;
    }
  }

  function orientation(bytes) {
    try {
      const value = Tiff.getTag(Tiff.parseTiff(bytes.slice().buffer, 0, bytes.length).ifd0, ORIENTATION);
      return value >= 1 && value <= 8 ? value : 1;
    } catch {
      return 1;
    }
  }

  // Writes directories, each as [{ tag, type, count, data }], one after another.
  function write(le, { ifd0, exif, gps, interop, ifd1 }, picture) {
    const start = { ifd0: 8 };
    const sizeOf = (entries) => 6 + entries.length * 12 + entries.reduce((sum, { data }) => sum + (data.length > 4 ? data.length + (data.length & 1) : 0), 0);
    const pointer = (tag) => ({ tag, type: 4, count: 1, data: new Uint8Array(4) });
    const numbers = [];
    const point = (entries, tag, name) => {
      const entry = pointer(tag);
      numbers.push([entry, name]);
      return [...entries, entry];
    };
    const lists = { ifd0, exif, gps, interop, ifd1 };
    if (interop) lists.exif = point(lists.exif ?? [], 0xa005, 'interop');
    if (lists.exif) lists.ifd0 = point(lists.ifd0, 0x8769, 'exif');
    if (gps) lists.ifd0 = point(lists.ifd0, 0x8825, 'gps');
    if (ifd1) {
      const size = pointer(PREVIEW_SIZE);
      new DataView(size.data.buffer).setUint32(0, picture.length, le);
      lists.ifd1 = [...point(ifd1, PREVIEW_AT, 'picture'), size];
    }
    let end = 8;
    for (const [name, entries] of Object.entries(lists)) {
      if (!entries) continue;
      entries.sort((a, b) => a.tag - b.tag);
      start[name] = end;
      end += sizeOf(entries);
    }
    start.picture = end;
    const out = new Uint8Array(end + (ifd1 ? picture.length : 0));
    const view = new DataView(out.buffer);
    for (const [{ data }, name] of numbers) new DataView(data.buffer).setUint32(0, start[name], le);
    out.set(le ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]);
    view.setUint32(4, 8, le);
    for (const [name, entries] of Object.entries(lists)) {
      if (!entries) continue;
      let at = start[name] + 2;
      let rest = at + entries.length * 12 + 4;
      view.setUint16(start[name], entries.length, le);
      for (const { tag, type, count, data } of entries) {
        view.setUint16(at, tag, le);
        view.setUint16(at + 2, type, le);
        view.setUint32(at + 4, count, le);
        if (data.length <= 4) out.set(data, at + 8);
        else {
          view.setUint32(at + 8, rest, le);
          out.set(data, rest);
          rest += data.length + (data.length & 1);
        }
        at += 12;
      }
      view.setUint32(at, name === 'ifd0' && ifd1 ? start.ifd1 : 0, le);
    }
    if (ifd1) out.set(picture, start.picture);
    return out;
  }

  function remove(bytes, chosen, { preview: replaced } = {}) {
    const block = read(bytes);
    const picture = replaced !== undefined ? replaced : block.picture && bytes.subarray(block.picture.start, block.picture.end);
    let [isChanged, total] = [Groups.isPersonal(chosen) && unused(bytes, block) > 0, 0];
    if (replaced !== undefined && block.picture) isChanged = true;
    const lists = {};
    for (const { name, entries } of block.all) {
      const kept = entries.filter((entry) => {
        if (entry.isPointer || entry.isBroken || isPreviewPlace(name, entry)) return false;
        if (!Groups.goes(groupsOf(name, entry), chosen)) return true;
        isChanged = true;
        return false;
      }).map(({ tag, type, count, size, start }) => ({ tag, type, count, data: bytes.slice(start, start + size) }));
      total += kept.reduce((sum, { data }) => sum + data.length, 0);
      // Without its picture this directory has no meaning.
      if (name === 'ifd1' ? picture && !chosen.includes('previews') : kept.length) lists[name] = kept;
      else if (name === 'ifd1' && (kept.length || block.picture)) isChanged = true;
    }
    if (total > 2 * bytes.length) damaged('entries that share their values');
    const isNeutral = !lists.ifd1 && Object.entries(lists).every(([name, entries]) => entries.every(({ tag, data }) => Groups.exif(name, tag, data.length).includes('keep')));
    if (isNeutral && (isChanged || Groups.isAll(chosen))) {
      const kept = (lists.ifd0 ?? []).filter(({ tag }) => DISPLAY.includes(tag));
      const isTurned = orientation(bytes) !== 1;
      const isEnough = kept.some(({ tag }) => tag !== ORIENTATION && tag !== 0x0128) || isTurned;
      const isLeast = isEnough && kept.length === block.all.flatMap(({ entries }) => entries).length;
      return isLeast && !isChanged ? { bytes, isChanged } : { bytes: isEnough ? write(block.le, { ifd0: kept }) : null, isChanged: true };
    }
    if (!isChanged) return { bytes, isChanged };
    lists.ifd0 ??= [];
    for (const entries of Object.values(lists)) entries.splice(0, entries.length, ...entries.filter(({ tag }) => tag !== MAKER_NOTE));
    return { bytes: write(block.le, lists, picture), isChanged };
  }

  function least({ orientation: turn, isLittle = false }) {
    if (turn === 1) return null;
    return write(isLittle, { ifd0: [{ tag: ORIENTATION, type: 3, count: 1, data: Uint8Array.from(isLittle ? [turn, 0] : [0, turn]) }] });
  }

  return { list, preview, remove, orientation, least, source: `const ExifEdit = (${build})();` };
})();
