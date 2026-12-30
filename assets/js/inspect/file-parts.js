'use strict';

// What takes how much of a file: the picture, small previews, hidden information, the
// color profile and the rest. The parts always add up to the size of the file, also
// where it is damaged or made to do harm. Pure.
//
//   KINDS                            the ids of the parts, in their order
//   measure(blob, { buffer, report, hidden, pause })   promises [{ id, size }], one
//                                    for each of the KINDS. `buffer` and `report` are those of
//                                    PartReader and FileInfo, `hidden` that of HiddenData
const FileParts = (function build() {
  const { ascii, num } = Bytes;
  const { getTag, parseTiff, TYPE_SIZES } = Tiff;

  const KINDS = ['picture', 'previews', 'information', 'profile', 'other'];
  const PAUSE_EVERY = 1024;
  const PNG = { iCCP: 'profile', eXIf: 'information', tEXt: 'information', zTXt: 'information', iTXt: 'information', tIME: 'information' };
  const WEBP = { ICCP: 'profile', EXIF: 'information', 'XMP ': 'information' };
  // Tags of a TIFF file that say something of the photo: description, camera, program,
  // date, artist, computer, copyright and those of Windows.
  const TIFF_TEXTS = [0x10e, 0x10f, 0x110, 0x131, 0x132, 0x13b, 0x13c, 0x8298, 0x9c9b, 0x9c9c, 0x9c9d, 0x9c9e, 0x9c9f, 0x2bc, 0x83bb, 0x8649];

  // Nothing is counted twice, as there is never more than what is left.
  function tally(size) {
    const sums = Object.fromEntries(KINDS.map((id) => [id, 0]));
    let left = size;
    function add(id, bytes) {
      const part = Math.min(Math.max(0, Math.floor(bytes) || 0), left);
      sums[id] += part;
      left -= part;
    }
    // From one part to another, such as a preview inside of the information.
    function move(from, to, bytes) {
      const part = Math.min(bytes, sums[from]);
      sums[from] -= part;
      sums[to] += part;
    }
    return { add, move, addRest: (id) => add(id, left), list: () => KINDS.map((id) => ({ id, size: sums[id] })) };
  }

  // Up to the image data, which is where `buffer` ends.
  function measureJpeg(all, { buffer, report, hidden }, size) {
    const bytes = new Uint8Array(buffer);
    let off = 2;
    let hasPicture = false;
    all.add('picture', 2);
    while (off + 4 <= bytes.length && bytes[off] === 0xff) {
      const marker = bytes[off + 1];
      if (marker === 0xff || marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        const length = marker === 0xff ? 1 : 2;
        all.add('picture', length);
        off += length;
        continue;
      }
      hasPicture = marker === 0xda;
      const length = 2 + ((bytes[off + 2] << 8) | bytes[off + 3]);
      if (hasPicture || marker === 0xd9 || length < 4 || off + length > bytes.length) break;
      const id = ascii(bytes, off + 4, 14);
      let kind = 'picture';
      if (marker === 0xfe || (marker === 0xe1 && /^(?:Exif\0|http:\/\/ns)/.test(id)) || (marker === 0xed && id === 'Photoshop 3.0\0')) kind = 'information';
      else if (marker === 0xe2 && id.startsWith('ICC_PROFILE\0')) kind = 'profile';
      else if (marker > 0xe0 && marker <= 0xef && !(marker === 0xee && id.startsWith('Adobe'))) kind = 'other';
      all.add(kind, length);
      off += length;
    }
    if (hidden.trailing) all.add('other', hidden.trailing.size);
    if (!hasPicture) return;
    // Pictures after the main one, such as a larger preview or a depth map.
    for (const { type, size: bytesOf, offset } of (report.multiPicture ?? []).slice(1)) {
      if (offset > off && offset + bytesOf <= (hidden.end ?? size)) all.add(/thumbnail/i.test(type) ? 'previews' : 'other', bytesOf);
    }
    all.addRest('picture');
  }

  // Chunk by chunk, only their heads.
  async function measureChunks(all, blob, { start, known, isPicture, headOf, pause }) {
    const source = PartReader.createSource(blob);
    all.add('picture', start);
    let off = start;
    for (let steps = 1; off + 8 <= source.size; steps++) {
      if (pause && steps % PAUSE_EVERY === 0) await pause();
      if (!source.has(off, 8)) await source.load(off, 8);
      const { type, length } = headOf(source.view(off, 8));
      all.add(known[type] ?? (isPicture(type) ? 'picture' : 'other'), length);
      off += length;
      if (type === 'IEND') return;
    }
  }

  const PNG_WALK = {
    start: 8, known: PNG, isPicture: (type) => HiddenData.PNG_KNOWN.has(type),
    headOf: (head) => ({ type: ascii(head, 4, 4), length: 12 + new DataView(head.buffer, head.byteOffset).getUint32(0) }),
  };
  const WEBP_WALK = {
    start: 12, known: WEBP, isPicture: (type) => HiddenData.WEBP_KNOWN.has(type),
    headOf(head) {
      const length = new DataView(head.buffer, head.byteOffset).getUint32(4, true);
      return { type: ascii(head, 0, 4), length: 8 + length + (length % 2) };
    },
  };

  async function measureGif(all, { buffer, pause }) {
    const bytes = new Uint8Array(buffer);
    const tableOf = (flags) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
    let off = 13 + tableOf(bytes[10]);
    all.add('picture', off);
    const skipBlocks = (at) => {
      while (at < bytes.length && bytes[at]) at += bytes[at] + 1;
      return at + 1;
    };
    for (let steps = 1; off < bytes.length; steps++) {
      if (pause && steps % PAUSE_EVERY === 0) await pause();
      const [kind, label] = [bytes[off], bytes[off + 1]];
      if (kind === 0x3b) {
        all.add('picture', 1);
        return;
      }
      if (kind === 0x2c) {
        const next = skipBlocks(off + 11 + tableOf(bytes[off + 9]));
        all.add('picture', next - off);
        off = next;
      } else if (kind === 0x21) {
        const app = label === 0xff ? ascii(bytes, off + 3, 11) : '';
        const next = skipBlocks(off + 2);
        const id = label === 0xfe || app === 'XMP DataXMP' ? 'information' : app === 'ICCRGBG1012' ? 'profile' : [0xf9, 0x01].includes(label) || HiddenData.GIF_APPS.has(app) ? 'picture' : 'other';
        all.add(id, next - off);
        off = next;
      } else return;
    }
  }

  function measureTiff(all, { buffer }) {
    const { ifd0, exif, gps, directoryCount } = parseTiff(buffer, 0, buffer.byteLength);
    const outside = ({ type, count }) => (TYPE_SIZES[type] * count > 4 ? TYPE_SIZES[type] * count : 0);
    const profile = ifd0.tags.get(0x8773);
    if (profile) all.add('profile', outside(profile));
    for (const tag of TIFF_TEXTS) if (ifd0.tags.has(tag)) all.add('information', 12 + outside(ifd0.tags.get(tag)));
    for (const directory of [exif, gps]) {
      if (directory) all.add('information', [...directory.tags.values()].reduce((sum, entry) => sum + 12 + outside(entry), 6));
    }
    const sizes = [0x117, 0x145].map((tag) => getTag(ifd0, tag)).find((value) => value !== undefined);
    // The parts of other pages, and very long lists, are not read.
    if (sizes === undefined || directoryCount > 1 || sizes.omitted) all.addRest(ifd0.tags.has(0x111) || ifd0.tags.has(0x144) ? 'picture' : 'other');
    else all.add('picture', [sizes].flat().reduce((sum, size) => sum + (num(size) || 0), 0));
  }

  function measureHeif(all, { buffer }) {
    const bytes = new Uint8Array(buffer);
    const budget = Isobmff.boxBudget();
    const box = Isobmff.readBoxes(bytes, 0, bytes.length, budget).boxes.find(({ type }) => type === 'meta');
    if (!box) return;
    const meta = Isobmff.readMeta(bytes, box, budget);
    const { refsFrom, itemRanges } = Isobmff;
    const isIn = (id, others) => others.some((other) => refsFrom(meta, id, 'auxl').includes(other));
    const tiles = refsFrom(meta, meta.primary, 'dimg');
    const picture = new Set([meta.primary, ...tiles]);
    const isAlpha = (id) => HeifInfo.auxKind(HeifInfo.readProperties(bytes, meta, id).auxType) === 'alpha';
    for (const { id, type, contentType } of meta.items.values()) {
      const where = itemRanges(bytes, meta, id);
      if (where.error) continue;
      let kind = 'other';
      if (type === 'Exif' || (type === 'mime' && /rdf\+xml/i.test(contentType ?? ''))) kind = 'information';
      else if (picture.has(id)) kind = 'picture';
      else if (refsFrom(meta, id, 'thmb').length) kind = 'previews';
      else if (refsFrom(meta, id, 'auxl').length && isIn(id, [meta.primary]) && isAlpha(id)) kind = 'picture';
      all.add(kind, where.size);
    }
    for (const { type, start, dataStart, end } of meta.properties) {
      if (type === 'colr' && ['prof', 'rICC'].includes(ascii(bytes, dataStart, 4))) all.add('profile', end - start);
    }
  }

  const MEASURES = {
    jpeg: (all, about, blob) => measureJpeg(all, about, blob.size),
    png: (all, about, blob) => measureChunks(all, blob, { ...PNG_WALK, pause: about.pause }),
    webp: (all, about, blob) => measureChunks(all, blob, { ...WEBP_WALK, pause: about.pause }),
    gif: measureGif, tiff: measureTiff, heic: measureHeif, avif: measureHeif,
  };

  // As they are in the file: those in XMP are written as text, 4 letters for 3 bytes.
  const previewSize = ({ source, bytes }) => (source === 'XMP' ? Math.ceil(bytes.length / 3) * 4 : bytes.length);

  async function measure(blob, about) {
    const all = tally(blob.size);
    try {
      await MEASURES[about.report.kind](all, about, blob);
    } catch (error) {
      if (error instanceof Formats.ImageError) throw error; // A pause stopped the work.
      // Damaged: what is left is no known part.
    }
    for (const preview of about.report.thumbnails) if (['EXIF', 'XMP', 'Photoshop'].includes(preview.source)) all.move('information', 'previews', previewSize(preview));
    all.addRest('other');
    return all.list();
  }

  return { KINDS, measure, source: `const FileParts = (${build})();` };
})();
