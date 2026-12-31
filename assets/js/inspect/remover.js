'use strict';

// Removes details from a file without saving its picture again: the bytes of the picture
// are copied. A detail goes from every place it is stored in, and what nobody can take
// apart, such as the notes of a camera, goes with any personal detail. The new file is
// then read again, in several ways, and is only given out when nothing of what had to
// go is found and the picture is the same.
//
//   canClean(kind)          whether files of this kind can be cleaned
//   remove(bytes, chosen)   promises { bytes, also }: the new file, or null for one that has
//                           nothing of the chosen Groups, and the names of what went
//                           along. Fails with a Formats.ImageError: "left-out" for other
//                           formats, "damaged", or "still-there" when the check found
//                           something, with a message that says what
//   check(before, after, chosen)   the same check for any two files, for tests
const Remover = (function build() {
  const canClean = (kind) => PhotoParts.KINDS.includes(kind);
  const NAMES = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', gif: 'GIF', tiff: 'TIFF', heic: 'HEIC', avif: 'AVIF' };
  const LABELS = {
    location: 'location', names: 'names and serial numbers', previews: 'older small previews', dates: 'date and time', camera: 'camera and software',
    text: 'comments and other text', trailing: 'data after the end', profile: 'color profile',
  };
  const MAX_DEPTH = 3;

  const fail = (code, message) => {
    throw new Formats.ImageError(code, message);
  };
  const isSame = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);
  const encode = (text) => new TextEncoder().encode(text);

  // ===== Removing =====

  // A picture in the file: without what goes, or null when it can't be taken apart.
  async function cleanPicture(content, chosen, depth) {
    const kind = FileInfo.detectFormat(content);
    if (!canClean(kind) || depth >= MAX_DEPTH) return null;
    try {
      return (await removeFrom(content, kind, chosen, depth + 1)).bytes;
    } catch (error) {
      if (error instanceof Formats.ImageError) return null;
      throw error;
    }
  }

  async function cleanExif(content, chosen, depth) {
    const picture = ExifEdit.preview(content);
    let preview;
    if (picture && !chosen.includes('previews') && Groups.isPersonal(chosen)) {
      const cleaned = await cleanPicture(picture, chosen, depth);
      if (!cleaned || cleaned.length !== picture.length) preview = cleaned;
    }
    try {
      return ExifEdit.remove(content, chosen, { preview });
    } catch {
      // Without any of it, only the turn of the picture has to be known.
      if (Groups.isAll(chosen)) return { bytes: ExifEdit.least({ orientation: ExifEdit.orientation(content), isLittle: content[0] === 0x49 }), isChanged: true };
      return fail('damaged', 'The EXIF data of this file is damaged, so single details can’t be taken out of it. “All” removes all of it.');
    }
  }

  // Data that can't be taken apart goes as a whole.
  function editText(content, chosen, edit) {
    try {
      return edit();
    } catch {
      return Groups.isPersonal(chosen) ? { bytes: null, isChanged: true } : { bytes: content, isChanged: false };
    }
  }

  function cleanXmp(content, chosen) {
    return editText(content, chosen, () => {
      const { xml, isChanged } = XmpEdit.remove(Bytes.decodeText(content), chosen);
      return { bytes: !isChanged ? content : xml === null ? null : encode(xml), isChanged };
    });
  }

  const cleanIptc = (content, chosen) => editText(content, chosen, () => IptcEdit.remove(content, chosen));

  async function cleanResource({ id, content, label }, chosen, depth) {
    if (id === Iptc.PHOTOSHOP_IPTC) return cleanIptc(content, chosen);
    if (id === 0x0424) return cleanXmp(content, chosen);
    if (Groups.goes([...Groups.photoshop(id), ...(label ? ['mixed'] : [])], chosen)) return { bytes: null, isChanged: true };
    if ((id !== 0x040c && id !== 0x0409) || !Groups.isPersonal(chosen)) return { bytes: content, isChanged: false };
    const picture = content.subarray(28);
    const cleaned = await cleanPicture(picture, chosen, depth);
    if (!cleaned || cleaned.length === picture.length) return { bytes: cleaned && content, isChanged: !cleaned };
    const bytes = IptcEdit.join([content.subarray(0, 28), cleaned]);
    new DataView(bytes.buffer).setUint32(20, cleaned.length);
    return { bytes, isChanged: true };
  }

  async function cleanPhotoshop(content, chosen, depth) {
    let all;
    try {
      all = IptcEdit.resources(content);
    } catch {
      return { bytes: Groups.isPersonal(chosen) ? null : content, isChanged: Groups.isPersonal(chosen) };
    }
    const kept = [];
    let isChanged = false;
    for (const resource of all) {
      const result = await cleanResource(resource, chosen, depth);
      isChanged ||= result.isChanged;
      if (result.bytes) kept.push({ id: resource.id, whole: result.isChanged ? IptcEdit.resource(resource.id, result.bytes) : resource.whole });
    }
    const isEmpty = kept.every(({ id }) => Groups.photoshop(id).includes('keep'));
    if (isEmpty && (isChanged || Groups.isAll(chosen))) return { bytes: null, isChanged: true };
    return { bytes: isChanged ? IptcEdit.join(kept.map(({ whole }) => whole)) : content, isChanged };
  }

  const EDIT = { exif: cleanExif, xmp: cleanXmp, iptc: cleanIptc, photoshop: cleanPhotoshop };
  const PREVIEW = ['previews', 'mixed'];
  const groupsOf = ({ type, place, key, note, isSound, isText }) => ({
    profile: isText ? ['profile', 'mixed'] : ['profile'], time: ['dates'], other: ['mixed'], preview: PREVIEW, trailing: ['trailing'], extra: ['previews'], index: isSound ? ['previews'] : PREVIEW,
    text: [...(place === 'PNG' ? Groups.png(key ?? '') : ['text']), ...(note ? ['mixed'] : [])],
  })[type] ?? [];

  // The part as it stays, the same one where nothing goes from it, or null.
  async function cleanPart(part, chosen, depth) {
    const { type, content, whole } = part;
    if (type === 'picture') return part;
    if (Groups.goes(groupsOf(part), chosen)) return null;
    if (type === 'head' || type === 'frame') return Groups.isPersonal(chosen) ? { ...part, whole: part.least } : part;
    if (type === 'extra' && Groups.isPersonal(chosen)) {
      const cleaned = await cleanPicture(content, chosen, depth);
      return !cleaned ? null : cleaned.length === content.length ? part : { ...part, whole: cleaned };
    }
    if (!EDIT[type]) return part;
    const { bytes, isChanged } = await EDIT[type](content, chosen, depth);
    if (!isChanged) return part;
    if (!bytes) return null;
    const made = part.make(bytes);
    return made && { ...part, whole: made, wasLonger: whole.length };
  }

  const saysTurn = (part) => part?.type === 'exif' && !part.isText;

  async function removeFrom(bytes, kind, chosen, depth) {
    const parts = await PhotoParts.split(bytes, kind);
    let kept = [];
    for (const part of parts) kept.push(await cleanPart(part, chosen, depth));
    // Programs follow the first EXIF block only, so one is enough to say how the picture is turned.
    if (Groups.isAll(chosen)) {
      const first = kept.findIndex(saysTurn);
      kept = kept.map((part, i) => (part?.type === 'exif' && i !== first ? null : part));
    }
    // The pictures of an index go together: without one of them it would be wrong.
    if (parts.some(({ type }, i) => type === 'extra' && !kept[i])) kept = kept.map((part) => (part && (part.type === 'extra' || (part.type === 'index' && part.isSound)) ? null : part));
    const index = kept.find((part) => part?.type === 'index' && part.isSound);
    const isChanged = kept.some((part, i) => part !== parts[i]) || Boolean(index?.hasMore && Groups.isPersonal(chosen));
    return { bytes: isChanged ? PhotoParts.join(kept.filter(Boolean), kind) : bytes, isChanged };
  }

  // ===== The picture alone, read in another way than it was copied =====

  function jpegPicture(bytes) {
    const pieces = [];
    const isLeftOut = (id) => (id >= 0xe0 && id <= 0xef) || id === 0xfe;
    let at = bytes.length;
    for (const { id, start, end } of Formats.parts(bytes, 'jpeg')) {
      if (!isLeftOut(id)) pieces.push(Uint8Array.of(id), bytes.subarray(start, end));
      at = end;
    }
    // Then the pixels, up to the end mark.
    for (let from = at; ; ) {
      const mark = bytes.indexOf(0xff, at);
      if (mark < 0 || mark + 1 >= bytes.length) return null;
      const id = bytes[mark + 1];
      const isPart = id && id !== 0xff && !(id >= 0xd0 && id <= 0xd7);
      if (isPart && (id === 0xd9 || isLeftOut(id))) pieces.push(bytes.subarray(from, mark));
      if (id === 0xd9) return pieces;
      at = !isPart ? mark + (id === 0xff ? 1 : 2) : mark + 2 + bytes[mark + 2] * 256 + bytes[mark + 3];
      if (isPart && isLeftOut(id)) from = at;
    }
  }

  function pngPicture(bytes) {
    const used = ['IHDR', 'PLTE', 'tRNS', 'IDAT', 'acTL', 'fcTL', 'fdAT', 'sBIT', 'bKGD', 'pHYs', 'IEND'];
    return Formats.parts(bytes, 'png').filter(({ id }) => used.includes(id)).flatMap(({ id, start, end }) => [encode(id), bytes.subarray(start, end)]);
  }

  function webpPicture(bytes) {
    const used = ['VP8 ', 'VP8L', 'ALPH', 'ANIM'];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = Math.min(bytes.length, 8 + view.getUint32(4, true));
    const pieces = [];
    for (const { id, start, end: stop } of Formats.parts(bytes.subarray(0, end), 'webp')) {
      if (used.includes(id)) pieces.push(encode(id), bytes.subarray(start, stop));
      if (id === 'VP8X') pieces.push(Uint8Array.of(bytes[start] & 0x12), bytes.subarray(start + 4, start + 10));
      if (id !== 'ANMF') continue;
      pieces.push(bytes.subarray(start, start + 16));
      for (let at = start + 16; at + 8 <= stop; ) {
        const size = view.getUint32(at + 4, true);
        if (used.includes(Bytes.ascii(bytes, at, 4))) pieces.push(bytes.subarray(at, at + 8 + size));
        at += 8 + size + (size % 2);
      }
    }
    return pieces;
  }

  function gifPicture(bytes) {
    const table = (flags) => (flags >= 0x80 ? 3 * 2 ** ((flags % 8) + 1) : 0);
    let at = 13 + table(bytes[10]);
    const pieces = [bytes.subarray(0, at)];
    while (at < bytes.length && bytes[at] !== 0x3b) {
      const start = at;
      const isFrame = bytes[at] === 0x2c;
      at += isFrame ? 11 + table(bytes[at + 9]) : 2;
      while (bytes[at]) at += bytes[at] + 1;
      at++;
      if (isFrame || bytes[start + 1] === 0xf9) pieces.push(bytes.subarray(start, at));
    }
    return pieces;
  }

  const PICTURE = { jpeg: jpegPicture, png: pngPicture, webp: webpPicture, gif: gifPicture };

  // Whether these pieces, one after another, are the same bytes.
  function isSamePicture(before, after, kind) {
    const [a, b] = [before, after].map((bytes) => PICTURE[kind](bytes)?.filter(({ length }) => length));
    if (!a?.length || !b) return false;
    let [i, j, m, n] = [0, 0, 0, 0];
    while (i < a.length && j < b.length) {
      const [x, y] = [a[i], b[j]];
      const length = Math.min(x.length - m, y.length - n);
      for (let k = 0; k < length; k++) if (x[m + k] !== y[n + k]) return false;
      m += length;
      n += length;
      if (m === x.length) [i, m] = [i + 1, 0];
      if (n === y.length) [j, n] = [j + 1, 0];
    }
    return i === a.length && j === b.length;
  }

  // ===== The check =====

  const COMMON = /^(?:true|false|none|unknown|unspecified|not defined|yes|no|[\d\s.:/-]{1,5})$/i;
  // Brands are in the names of cameras and programs, and at times also given as an author.
  const BRANDS = /(?:Make|Model|Software|CreatorTool|softwareAgent|HostComputer|LensMake|Lens)$/;
  const MOST_COMPARED = 1e10; // Letters that all names together are looked for in.
  const EACH_TEXT = 50; // What one more text costs, in letters.
  const isLetter = (letter) => letter !== undefined && /[\p{L}\p{N}]/u.test(letter);

  // Of the history of a file only the IDs are looked for, as its other words, such as
  // "saved" or the name of a program, may well be elsewhere.
  const TRACK = /(?:^|\/)(?:(?:xmpMM|stRef|stEvt):|photoshop:History)/;
  const ID = /^(?:(?:xmp\.|adobe:|uuid:|urn:)\S{2,}|(?=.*\d)[\da-z-]{16,})$/i;

  // Names, serial numbers and IDs that had to go.
  function valuesOf(entries, chosen) {
    if (!chosen.includes('names')) return [];
    const values = entries.filter(({ groups }) => groups.includes('names')).flatMap(({ name, value }) => value.split('; ').map((each) => each.trim()).filter((each) => !TRACK.test(name) || ID.test(each)));
    return [...new Set(values)].filter((value) => value.length >= 4 && value.length <= 200 && !COMMON.test(value) && !/^[\d,.]+ (?:bytes|values)/.test(value));
  }

  // Both in small letters.
  function holds(where, what) {
    for (let at = where.indexOf(what); at >= 0; at = where.indexOf(what, at + 1)) if (!isLetter(where[at - 1]) && !isLetter(where[at + what.length])) return true;
    return false;
  }

  // Whether both numbers of a position are in a text, with at least three decimals.
  function holdsPosition(text, { latitude, longitude }) {
    const numbers = (text.match(/\d{1,3}[.,]\d{3,}/g) ?? []).map((each) => Number(each.replace(',', '.')));
    return [latitude, longitude].every((angle) => numbers.some((number) => Math.abs(number - Math.abs(angle)) < 0.0011));
  }

  const quote = (value) => `“${value.length > 40 ? `${value.slice(0, 40)}…` : value}”`;
  const boxOf = (groups) => LABELS[Groups.KEYS.find((key) => groups.includes(key))] ?? LABELS.text;
  const still = (what) => fail('still-there', `${what} The file can’t be offered, as it would still have something you chose to remove.`);

  // What is in more than one kind of place, as people write it there.
  function checkValues(before, after, chosen) {
    const values = valuesOf(before.entries, chosen);
    if (values.length) {
      const small = (text) => (text ?? '').toLowerCase();
      const texts = after.entries.filter(({ name }) => !BRANDS.test(name)).map((entry) => ({ entry, text: small(entry.value) }));
      const profile = small(after.report.icc?.description);
      const rest = after.rest.map(small);
      const letters = [...texts.map(({ text }) => text), profile, ...rest].reduce((sum, { length }) => sum + length + EACH_TEXT, 0);
      if (letters * values.length > MOST_COMPARED) fail('still-there', 'This file has more names and texts than can be checked, so no new file is offered. “All” removes all of them.');
      for (const value of values) {
        const what = small(value);
        const found = texts.find(({ text }) => holds(text, what));
        if (found) still(`${quote(value)} is also in “${found.entry.name}”. Tick “${boxOf(found.entry.groups)}” too.`);
        if (holds(profile, what)) still(`${quote(value)} is also in the color profile. Tick “${LABELS.profile}” too.`);
        if (rest.some((text) => holds(text, what))) still(`${quote(value)} is also in the data after the end. Tick “${LABELS.trailing}” too.`);
      }
    }
    if (!chosen.includes('location') || !Number.isFinite(before.report.gps?.latitude) || !Number.isFinite(before.report.gps?.longitude)) return;
    const entry = after.entries.find(({ value }) => holdsPosition(value, before.report.gps));
    if (entry) still(`The location is also in “${entry.name}”. Tick “${boxOf(entry.groups)}” too.`);
  }

  async function read(bytes) {
    const report = await FileInfo.analyze(bytes.slice().buffer);
    const { entries } = await Inventory.list(bytes, report.kind);
    const hidden = await HiddenData.scanHidden(new Blob([bytes]));
    const parts = await PhotoParts.split(bytes, report.kind);
    const turned = parts.find(saysTurn);
    const rest = parts.filter(({ type }) => type === 'trailing').flatMap(({ content }) => ['latin1', 'utf-8', 'utf-16le'].map((name) => new TextDecoder(name).decode(content)));
    return { report, entries, hidden, rest, turn: turned ? ExifEdit.orientation(turned.content) : 1 };
  }

  // Warnings that say that something can't be read.
  const damage = ({ warnings }) => warnings.filter((text) => !/^Only the first|^Some compressed/.test(text));

  async function check(before, after, chosen) {
    const wrong = () => fail('still-there', 'The new file could not be read like the original, so it is not offered. The original is as it was.');
    const old = await read(before);
    let now;
    try {
      now = await read(after);
    } catch {
      return wrong();
    }
    const [a, b] = [old.report, now.report];
    const isAlike = a.kind === b.kind && a.width === b.width && a.height === b.height && old.turn === now.turn
      && a.animation?.frames === b.animation?.frames && (chosen.includes('profile') || a.icc?.description === b.icc?.description);
    if (!isAlike || damage(b).some((text) => !damage(a).includes(text)) || !isSamePicture(before, after, a.kind)) return wrong();

    const entry = now.entries.find(({ groups }) => Groups.goes(groups, chosen));
    if (entry) still(`“${entry.name}” (${entry.place}) is still there.${chosen.includes('trailing') || !entry.groups.includes('trailing') ? '' : ` Tick “${LABELS.trailing}” too.`}`);
    const found = Inventory.found(b, now.hidden).find((key) => chosen.includes(key));
    if (found) still(`The file still has details of the kind “${LABELS[found]}”.`);
    // The short reader of the other tools has to agree.
    const short = Metadata.read(after, a.kind);
    const isThere = { location: short.hasLocation, dates: short.date, camera: short.make || short.model || short.software };
    const other = Object.keys(isThere).find((key) => isThere[key] && chosen.includes(key));
    if (other) still(`The file still has details of the kind “${LABELS[other]}”.`);
    checkValues(old, now, chosen);
    return { before: old, after: now };
  }

  // ===== All of it =====

  async function remove(bytes, chosen) {
    const kind = FileInfo.detectFormat(bytes);
    if (!canClean(kind)) fail('left-out', kind ? `Details can’t be removed from ${NAMES[kind]} files.` : 'This is not a file that details can be removed from.');
    const { bytes: made, isChanged } = await removeFrom(bytes, kind, chosen, 0);
    const { before } = await check(bytes, made, chosen);
    const also = before.entries.filter(({ groups }) => Groups.goes(groups, chosen) && !groups.some((group) => chosen.includes(group))).map(({ name }) => name);
    return { bytes: isChanged && !isSame(bytes, made) ? made : null, also: [...new Set(also)] };
  }

  return { LABELS, canClean, remove, check, source: `const Remover = (${build})();` };
})();
