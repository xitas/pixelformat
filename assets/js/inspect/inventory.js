'use strict';

// Every entry a file has besides its picture, wherever it is stored, with the kinds of
// detail it is. Nothing unknown is opened: it is named by its first bytes.
//
//   list(bytes, kind)     promises { entries, pictures }. An entry is { place, name, value,
//                         groups }, a picture inside of the file { place, name, size, mime,
//                         bytes, groups }. For a kind of PhotoParts; fails for damaged files
//   ofReport(report)      the entries as far as FileInfo has read them, for other kinds and for
//                         damaged files. `report` needs its `raw`
//   found(report, hidden) the kinds that the report shows, by the reader of FileInfo alone
//   groupsOf(entries)     the kinds of these entries that can be removed
const Inventory = (function build() {
  const MAX_DEPTH = 2; // Pictures in pictures.
  const MOST_SEARCHED = 64 * 1024 * 1024;
  // What videos after a photo say about where they were taken.
  const PLACE_MARKS = ['\xa9xyz', 'loci', 'com.apple.quicktime.location', 'GPSLatitude', 'GPSCoordinates'];
  const NAME_KEYS = /^(author|copyright|creator|artist|owner)$/i;
  const DATE_KEYS = /^(?:creation time|date\b.*|modify date)$/i;

  const size = (bytes) => `${Bytes.fmtInt(bytes.length)} bytes`;
  const firstBytes = (bytes) => HiddenData.sniff(bytes.subarray(0, 512));
  const both = (groups, more) => [...new Set([...groups, ...more])];

  async function list(bytes, kind, depth = 0) {
    const all = { entries: [], pictures: [] };
    for (const part of await PhotoParts.split(bytes, kind)) await addPart(all, part, depth);
    return all;
  }

  const damagedPart = (part, what) => ({ place: part.place, name: `Damaged ${what} data`, value: size(part.content), groups: ['mixed'] });

  // A picture in the file, and what is hidden in that.
  async function addPicture({ entries, pictures }, { place, name, content, groups }, depth) {
    const kind = FileInfo.detectFormat(content);
    pictures.push({ place, name, size: content.length, mime: kind ? `image/${kind}` : null, bytes: content, groups });
    if (!PhotoParts.KINDS.includes(kind)) return;
    if (depth >= MAX_DEPTH) return;
    try {
      const inside = await list(content, kind, depth + 1);
      for (const entry of inside.entries) entries.push({ ...entry, place: `${place}: ${entry.place}`, groups: both(entry.groups, groups) });
      for (const picture of inside.pictures) pictures.push({ ...picture, place: `${place}: ${picture.place}`, groups: both(picture.groups, groups) });
    } catch (error) {
      if (!(error instanceof Formats.ImageError)) throw error;
      entries.push({ place, name: `${name}, damaged`, value: size(content), groups: both(groups, ['mixed']) });
    }
  }

  function dateOf(content) {
    if (content.length < 7) return size(content);
    const two = (number) => String(number).padStart(2, '0');
    const [month, day, hour, minute, second] = content.subarray(2);
    return `${content[0] * 256 + content[1]}-${two(month)}-${two(day)} ${two(hour)}:${two(minute)}:${two(second)}`;
  }

  async function addPhotoshop(all, part, depth) {
    for (const { id, name, label, content } of IptcEdit.resources(part.content)) {
      const inner = { place: part.place, content };
      const groups = Groups.photoshop(id);
      if (label) all.entries.push({ place: part.place, name: `Name of ${name}`, value: label, groups: ['mixed'] });
      if (id === Iptc.PHOTOSHOP_IPTC) await addPart(all, { ...inner, type: 'iptc', place: 'IPTC' }, depth);
      else if (id === 0x0424) await addPart(all, { ...inner, type: 'xmp', place: 'Photoshop: XMP' }, depth);
      else if (id === 0x040c || id === 0x0409) {
        all.entries.push({ place: part.place, name, value: size(content), groups });
        if (content.length > 28) await addPicture(all, { place: 'Photoshop', name: 'Small preview', content: content.subarray(28), groups }, depth);
      } else {
        const value = id === 0x040b ? Bytes.cleanText(Bytes.decodeText(content)) : content.length <= 16 ? Exif.genericValue(content) : size(content);
        all.entries.push({ place: part.place, name, value, groups });
      }
    }
  }

  async function addPart(all, part, depth) {
    const { entries } = all;
    const { type, place, content } = part;
    const add = (name, value, groups) => entries.push({ place, name, value, groups });
    switch (type) {
      case 'exif': {
        try {
          for (const { name, value, groups, place: own } of ExifEdit.list(content)) entries.push({ place: own, name, value, groups });
        } catch {
          entries.push(damagedPart(part, 'EXIF'));
          return;
        }
        const preview = ExifEdit.preview(content);
        if (preview) await addPicture(all, { place: 'EXIF', name: 'Small preview', content: preview, groups: ['previews'] }, depth);
        return;
      }
      case 'xmp':
        try {
          for (const { name, value, groups } of XmpEdit.list(Bytes.decodeText(content))) add(name, Bytes.truncate(value), groups);
        } catch {
          entries.push(damagedPart(part, 'XMP'));
        }
        return;
      case 'iptc':
        try {
          for (const { name, value, groups } of IptcEdit.list(content)) add(name, Bytes.truncate(value), groups);
        } catch {
          entries.push(damagedPart(part, 'IPTC'));
        }
        return;
      case 'photoshop':
        try {
          await addPhotoshop(all, part, depth);
        } catch {
          entries.push(damagedPart(part, 'Photoshop'));
        }
        return;
      case 'text':
        add(Bytes.truncate(Bytes.cleanText(part.key), 200), Bytes.truncate(Bytes.cleanText(Bytes.decodeText(content))), place === 'PNG' ? Groups.png(part.key) : ['text']);
        if (part.note) add(`${Bytes.cleanText(part.key)}: language and translated name`, part.note, both(Groups.png(part.key), ['mixed']));
        return;
      case 'profile': return void add(part.name ?? 'Color profile', content.length <= 8 ? Exif.genericValue(content) : size(content), part.isText ? ['profile', 'mixed'] : ['profile']);
      case 'time': return void add('Last change', `${dateOf(content)} UTC`, ['dates']);
      case 'preview': return void add(part.name, size(content), ['previews', 'mixed']);
      case 'head': return void add(part.hasPreview ? 'Small preview (JFIF)' : 'More data than usual in the first segment', size(content), part.hasPreview ? ['previews', 'mixed'] : ['mixed']);
      case 'frame': return void add('Unknown data in a picture of the animation', size(content), ['mixed']);
      case 'index':
        if (part.isSound) add('List of pictures', size(content), ['previews']);
        if (!part.isSound || part.hasMore) add(part.isSound ? 'More data in the list of pictures' : 'List of pictures that are not there', size(content), ['previews', 'mixed']);
        return;
      case 'extra': return void (await addPicture(all, { place: `${place}, number ${part.number + 1}`, name: part.name, content, groups: ['previews'] }, depth));
      case 'other': return void add(part.name, `${size(content)}, by its first bytes: ${firstBytes(content)}`, ['mixed']);
      case 'trailing': return void (await addTrailing(all, part, depth));
      default:
    }
  }

  async function addTrailing(all, { place, content }, depth) {
    all.entries.push({ place, name: 'Data', value: `${size(content)}, by its first bytes: ${firstBytes(content)}`, groups: ['trailing'] });
    if (PhotoParts.KINDS.includes(FileInfo.detectFormat(content))) await addPicture(all, { place, name: 'Picture', content, groups: ['trailing'] }, depth);
    const letters = Bytes.latin1.decode(content.subarray(0, MOST_SEARCHED));
    if (PLACE_MARKS.some((mark) => letters.includes(mark))) all.entries.push({ place, name: 'Mark of a location', value: 'It may tell where this was taken', groups: ['location', 'trailing'] });
  }

  // Where a TIFF file has its pixels. In EXIF data of other files these have no use.
  const LAYOUT = [0xfe, 0xff, 0x111, 0x116, 0x117, 0x118, 0x119, 0x11d, 0x13d, 0x140, 0x142, 0x143, 0x144, 0x145, 0x152, 0x153, 0x15b];
  const DIRECTORIES = { 'IFD0 · Main image': 'ifd0', 'EXIF sub-IFD': 'exif', 'GPS sub-IFD': 'gps' };

  function ofReport(report) {
    const entries = [];
    for (const { name: title, tags } of report.exif?.groups ?? []) {
      const directory = DIRECTORIES[title];
      for (const { id, name, value } of tags) entries.push({ place: directory === 'gps' ? 'EXIF, GPS' : 'EXIF', name: name === 'Unknown tag' ? `Tag ${id}` : name, value, groups: report.kind === 'tiff' && LAYOUT.includes(parseInt(id, 16)) ? ['keep'] : Groups.exif(directory, parseInt(id, 16), 0) });
    }
    const add = (place, what, read) => {
      try {
        for (const { name, value, groups } of read()) entries.push({ place, name, value: Bytes.truncate(value), groups });
      } catch {
        entries.push({ place, name: `Damaged ${what} data`, value: 'It can’t be taken apart', groups: ['mixed'] });
      }
    };
    if (report.raw.xmp) add('XMP', 'XMP', () => XmpEdit.list(report.raw.xmp));
    if (report.raw.iptc) add('IPTC', 'IPTC', () => IptcEdit.list(report.raw.iptc));
    for (const { key, value } of report.text) entries.push({ place: 'Text', name: key, value, groups: Groups.png(key) });
    return entries;
  }

  function found(report, hidden) {
    const fields = report.exif?.fields ?? {};
    const iptc = report.iptc?.fields ?? {};
    const inXmp = (...keys) => keys.some((key) => report.xmp?.fields.some((field) => field.key === key));
    const { events = 0, photoshopHistory = false, ids = [] } = report.xmp?.history ?? {};
    const inText = (test) => report.text.some(({ key }) => test(key));
    const isOther = (key) => !NAME_KEYS.test(key) && !Groups.isTrack(key) && !DATE_KEYS.test(key) && !/^(?:software|source|raw profile type.*)$/i.test(key);
    const there = {
      location: report.gps || iptc.city || iptc.region || iptc.country || iptc.location,
      names: fields.artist || fields.copyright || fields.cameraOwner || fields.bodySerialNumber || fields.lensSerialNumber || fields.uniqueId || events || photoshopHistory || ids.length || report.iptc?.ids.length || report.iptc?.hasHistory
        || inXmp('dc:creator', 'dc:rights', 'photoshop:Credit') || iptc.creator || iptc.credit || iptc.source || iptc.copyright || inText((key) => NAME_KEYS.test(key) || Groups.isTrack(key)),
      previews: report.thumbnails.length || report.multiPicture?.length > 1,
      dates: fields.dateTaken || fields.dateDigitized || fields.dateModified || report.gps?.timestamp || iptc.dateCreated || inText((key) => DATE_KEYS.test(key))
        || inXmp('xmp:CreateDate', 'xmp:ModifyDate', 'xmp:MetadataDate', 'photoshop:DateCreated', 'exif:DateTimeOriginal') || report.encoding.some(([name]) => name === 'Last modified (tIME)'),
      camera: fields.make || fields.model || fields.lensMake || fields.lensModel || fields.software || fields.hostComputer || fields.iso || fields.aperture || fields.shutterSpeed || report.exif?.hasMakerNote
        || photoshopHistory || inXmp('tiff:Make', 'tiff:Model', 'aux:Lens', 'exifEX:LensModel', 'xmp:CreatorTool') || inText((key) => /^software$/i.test(key)),
      text: fields.description || fields.userComment || fields.keywords || iptc.title || iptc.caption || iptc.keywords || iptc.instructions || inXmp('dc:title', 'dc:description', 'dc:subject')
        || inText(isOther) || hidden?.unknown?.length,
      trailing: hidden?.trailing,
      profile: report.icc,
    };
    return Groups.KEYS.filter((key) => there[key]);
  }

  // Unknown data has no box of its own. It is under that of other text.
  const groupsOf = (entries) => Groups.KEYS.filter((key) => entries.some(({ groups }) => groups.includes(key) || (key === 'text' && groups.every((group) => group === 'mixed'))));

  return { list, ofReport, found, groupsOf, source: `const Inventory = (${build})();` };
})();
