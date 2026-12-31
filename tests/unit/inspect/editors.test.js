'use strict';

// The parts the remover is made of: which kind an entry is, taking files apart, and
// taking single entries out of EXIF, XMP, IPTC and Photoshop data.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('./images.js');
const X = require('./rich.js');
const { files } = require('./real.js');
const { corpus } = require('./corpus.js');
const { FileInfo, Groups, Inventory, PhotoParts, ExifEdit, XmpEdit, IptcEdit, Tiff, Xmp } = require('./reading.js');

const { T } = I;
const NAMES = ['names'];

describe('the kinds of details', () => {
  it('have presets, and what is unknown goes with anything personal', () => {
    assert.equal(Groups.presetOf(['location']), 'location');
    assert.equal(Groups.presetOf(['text', 'trailing', 'dates', 'names', 'previews', 'location']), 'personal');
    assert.equal(Groups.presetOf(Groups.KEYS), null, 'no preset takes the color profile');
    assert.equal(Groups.presetOf(Groups.PRESETS.all), 'all');
    assert.equal(Groups.presetOf([]), null);
    for (const key of Groups.CONTENT) assert.equal(Groups.goes(['mixed'], [key]), true, key);
    assert.equal(Groups.goes(['mixed'], ['trailing', 'profile']), false);
    assert.equal(Groups.goes(['keep'], Groups.KEYS), false);
  });

  it('are known for entries of all four forms', () => {
    assert.deepEqual(Groups.exif('gps', 0x07, 24), ['location', 'dates']);
    assert.deepEqual(Groups.exif('exif', 0xbeef, 4), ['mixed']);
    assert.deepEqual(Groups.exif('ifd0', 0x0100, 4), ['keep']);
    assert.deepEqual(Groups.exif('ifd0', 0x0100, 4000), ['mixed'], 'too long for a width');
    assert.deepEqual(Groups.xmp('http://ns.adobe.com/exif/1.0/', 'any', 'GPSAltitude'), ['location']);
    assert.deepEqual(Groups.xmp(null, 'dc', 'creator'), NAMES);
    assert.equal(Groups.xmp('http://example.com/', 'dc', 'creator'), null, 'another space with a known prefix');
    assert.deepEqual(Groups.iptc('2:80'), NAMES);
    assert.deepEqual(Groups.iptc('7:1'), ['mixed']);
    assert.deepEqual(Groups.photoshop(0x0999), ['mixed']);
    assert.deepEqual([Groups.png('Author'), Groups.png('date:create'), Groups.png('parameters'), Groups.png('exif:Model')], [NAMES, ['dates'], ['text'], ['mixed']]);
  });
});

describe('a file taken apart', () => {
  it('has every byte in one part, and is the same when it is put together', async () => {
    // Apart from the list of more pictures, which is written anew.
    const all = [...X.KINDS.map((kind) => [kind, X.make(kind, { places: X.PLACES[kind].filter((place) => place !== 'pictures') })]), ...X.KINDS.map((kind) => [kind, X.plain[kind]()]), ['jpeg', files.jpeg()]];
    for (const [kind, bytes] of all) assert.deepEqual(PhotoParts.join(await PhotoParts.split(bytes, kind), kind), bytes, kind);
    let count = 0;
    for (const { name, data } of corpus()) {
      const kind = FileInfo.detectFormat(data);
      if (!PhotoParts.KINDS.includes(kind)) continue;
      const parts = await PhotoParts.split(data, kind).catch((error) => assert.equal(error.code, 'damaged', name));
      if (!parts) continue;
      count++;
      assert.deepEqual(PhotoParts.join(parts, kind), data, name);
    }
    assert.ok(count > 8, String(count));
  });

  it('says what is stored where, also in pictures inside of it', async () => {
    const { entries, pictures } = await Inventory.list(X.make('jpeg'), 'jpeg');
    const places = new Set(entries.map(({ place }) => place));
    for (const place of ['EXIF', 'EXIF, GPS', 'XMP', 'IPTC', 'Photoshop', 'Photoshop: XMP', 'Color profile', 'JPEG', 'EXIF: EXIF', 'Pictures in this file, number 2: XMP', 'After the end of the picture']) assert.ok(places.has(place), place);
    assert.deepEqual(entries.find(({ name }) => name === 'CameraOwnerName'), { place: 'EXIF', name: 'CameraOwnerName', value: X.NAME, groups: NAMES });
    assert.ok(entries.some(({ name, value }) => name === 'Data' && value.endsWith('by its first bytes: ZIP archive')));
    assert.deepEqual(pictures.map(({ place, name, mime }) => [place, name, mime]).slice(0, 2), [['EXIF', 'Small preview', 'image/jpeg'], ['EXIF', 'Small preview', 'image/jpeg']]);
    assert.ok(pictures.some(({ name }) => name === 'Unspecified image (often a depth or gain map)'));
  });

  it('of another format is described by what was read', async () => {
    for (const { name, data } of corpus().filter((file) => /^(?:tiff-large|tiff-iptc|heic-camera|avif-structural)/.test(file.name))) {
      const report = await FileInfo.analyze(Uint8Array.from(data).buffer, { keepsRaw: true });
      const groups = Inventory.groupsOf(Inventory.ofReport(report));
      if (name.startsWith('heic')) assert.deepEqual(groups, ['location', 'names', 'dates', 'camera', 'text']);
      if (name.startsWith('tiff-iptc')) assert.ok(groups.includes('names') && groups.includes('location'));
      assert.ok(Inventory.ofReport(report).length > 10, name);
    }
  });
});

describe('EXIF data without some entries', () => {
  it('is written anew, so nothing that was removed is left in it', () => {
    const block = X.exif(X.GROUPS, { thumbnail: X.smallJpeg([]) });
    const { bytes, isChanged } = ExifEdit.remove(block, NAMES);
    assert.equal(isChanged, true);
    const { ifd0, exif, gps, ifd1, thumbnail } = Tiff.parseTiff(bytes.slice().buffer, 0, bytes.length);
    assert.deepEqual([ifd0, exif, gps, ifd1].map(Boolean), [true, true, true, true]);
    assert.deepEqual(thumbnail.bytes, X.smallJpeg([]));
    assert.equal(Buffer.from(bytes).includes(X.SERIAL), false);
    assert.deepEqual(ExifEdit.list(bytes).map(({ name }) => name), ExifEdit.list(block).filter(({ groups }) => !Groups.goes(groups, NAMES)).map(({ name }) => name));
    assert.deepEqual(ExifEdit.remove(bytes, NAMES), { bytes, isChanged: false });
  });

  it('loses bytes that no entry uses, and entries that point to nowhere', () => {
    const hidden = I.concat(X.exif(['camera']), X.NAME);
    assert.ok(ExifEdit.list(hidden).some(({ name, value }) => name === 'Unused bytes' && value.startsWith('12 bytes')));
    assert.equal(Buffer.from(ExifEdit.remove(hidden, ['location']).bytes).includes(X.NAME), false);
    assert.equal(ExifEdit.remove(hidden, ['trailing']).isChanged, false);
    const lost = I.tiff({ ifd0: [{ tag: 0x10f, type: T.ASCII, value: 'Lumen' }, { tag: 0x13b, type: T.ASCII, value: X.NAME }, { tag: 0x131, type: T.ASCII, count: 50, offset: 9999 }] });
    assert.deepEqual(ExifEdit.list(ExifEdit.remove(lost, NAMES).bytes).map(({ name }) => name), ['Make']);
  });

  it('is refused where directories can’t be read, and where entries share their values', () => {
    for (const bad of [new Uint8Array(5), I.concat('XX', new Uint8Array(20)), I.tiff({ ifd0: [], ifd0Offset: 99999 })]) assert.throws(() => ExifEdit.remove(bad, NAMES), /damaged EXIF data/);
    const shared = I.tiff({ ifd0: [{ tag: 0x13b, type: T.ASCII, value: X.NAME }, ...Array.from({ length: 900 }, () => ({ tag: 0x10f, type: T.UNDEFINED, count: 60000, offset: 8 }))], imageData: new Uint8Array(60000) });
    assert.throws(() => ExifEdit.remove(shared, NAMES), /damaged EXIF data/);
  });

  it('keeps no more than the turn and the resolution when all goes', () => {
    const { bytes } = ExifEdit.remove(X.exif(X.GROUPS), Groups.PRESETS.all);
    assert.deepEqual(ExifEdit.list(bytes).map(({ name }) => name), ['Orientation', 'XResolution', 'YResolution', 'ResolutionUnit']);
    assert.equal(ExifEdit.orientation(bytes), 6);
    assert.equal(ExifEdit.remove(I.tiff({ ifd0: [{ tag: 0x112, type: T.SHORT, value: 1 }] }), Groups.PRESETS.all).bytes, null);
    assert.equal(ExifEdit.least({ orientation: 1 }), null);
    for (const isLittle of [true, false]) assert.equal(ExifEdit.orientation(ExifEdit.least({ orientation: 8, isLittle })), 8);
  });
});

describe('XMP data without some entries', () => {
  const RDF = 'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"';
  const packet = (attributes, inside = '') => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF ${RDF}><rdf:Description rdf:about="" ${attributes}>${inside}</rdf:Description></rdf:RDF></x:xmpmeta>`;
  const DC = 'xmlns:dc="http://purl.org/dc/elements/1.1/"';

  it('knows them by what the prefix stands for, not by the prefix', () => {
    const renamed = packet('xmlns:who="http://purl.org/dc/elements/1.1/" xmlns:dc="http://example.com/other" dc:title="kept?"', `<who:creator>${X.NAME}</who:creator><who:title>Pier</who:title>`);
    assert.deepEqual(XmpEdit.list(renamed).map(({ name, groups }) => [name, groups]), [['dc:title', ['mixed']], ['who:creator', NAMES], ['who:title', ['text']]]);
    const { xml } = XmpEdit.remove(renamed, NAMES);
    assert.equal(xml, packet('xmlns:who="http://purl.org/dc/elements/1.1/" xmlns:dc="http://example.com/other"', '<who:title>Pier</who:title>'));
  });

  it('takes out attributes, elements and single values deep inside, and touches nothing else', () => {
    const history = (when) => `<xmpMM:History><rdf:Seq><rdf:li stEvt:action="saved"${when}/></rdf:Seq></xmpMM:History>`;
    const all = packet(`${DC} dc:title='A > B' photoshop:City="Porto"`, `\n ${history(' stEvt:when="2026-06-21"')}\n <dc:creator><rdf:Seq><rdf:li>x</rdf:li><rdf:li>y</rdf:li></rdf:Seq></dc:creator>`);
    assert.equal(XmpEdit.remove(all, ['dates']).xml, packet(`${DC} dc:title='A > B' photoshop:City="Porto"`, `\n ${history('')}\n <dc:creator><rdf:Seq><rdf:li>x</rdf:li><rdf:li>y</rdf:li></rdf:Seq></dc:creator>`));
    assert.equal(XmpEdit.remove(all, ['location', 'names']).xml, packet(`${DC} dc:title='A > B'`, '\n \n '));
    assert.deepEqual(XmpEdit.list(all).filter(({ groups }) => groups.includes('names')).map(({ name, value }) => `${name}=${value}`), ['xmpMM:History/stEvt:action=saved', 'xmpMM:History/stEvt:when=2026-06-21', 'dc:creator[1]=x', 'dc:creator[2]=y']);
    assert.deepEqual(XmpEdit.remove(all, Groups.PRESETS.all), { xml: null, isChanged: true });
    assert.deepEqual(XmpEdit.remove(all, ['trailing']), { xml: all, isChanged: false });
  });

  it('reads text in every form, and finds what stands outside of the entries', () => {
    const odd = `<!-- by ${X.NAME} -->${packet(DC, `<dc:creator><![CDATA[Mira]]> &#83;olenne</dc:creator>${X.NAME}<dc:title>Pier</dc:title>`)}`;
    const entries = XmpEdit.list(odd);
    assert.equal(entries.find(({ name }) => name === 'dc:creator').value, X.NAME);
    assert.equal(entries.filter(({ name }) => name === 'Other text').length, 2);
    const { xml } = XmpEdit.remove(odd, NAMES);
    assert.equal(xml, packet(DC, '<dc:title>Pier</dc:title>'));
    assert.deepEqual(Xmp.parseXmp(xml).fields.map(({ key }) => key), ['dc:title']);
  });

  it('is refused when it is no sound XML', () => {
    for (const bad of ['<a><b></a></b>', '<a', '<a b>', '<a b="c>', '<!DOCTYPE x [<!ENTITY y "z">]><a/>', '<a></b>', '<!-- ', '<![CDATA[', `${'<a>'.repeat(70)}`, '<a>']) assert.throws(() => XmpEdit.list(bad), /damaged XMP data/, bad);
    const started = performance.now();
    for (const bad of ['<a>'.repeat(1e6), '<'.repeat(4e6), `<a ${'b="c" '.repeat(1e6)}`, `<a>${'<b/>'.repeat(1e6)}`]) assert.throws(() => XmpEdit.list(bad), /damaged XMP data/);
    assert.ok(performance.now() - started < 3000);
  });
});

describe('IPTC and Photoshop data without some entries', () => {
  const block = I.iim(I.IPTC_FIELDS);

  it('keeps the other fields byte for byte', () => {
    const { bytes } = IptcEdit.remove(block, NAMES);
    const kept = I.IPTC_FIELDS.filter(([record, number]) => !Groups.iptc(`${record}:${number}`).includes('names'));
    assert.deepEqual(bytes, I.iim(kept));
    assert.deepEqual(IptcEdit.remove(bytes, NAMES), { bytes, isChanged: false });
    assert.deepEqual(IptcEdit.remove(block, Groups.PRESETS.all), { bytes: null, isChanged: true });
    // Text of more than 32 KB has its length in another form.
    const long = I.iim([[2, 120, 'x'.repeat(40000)], [2, 80, 'Ann']]);
    assert.deepEqual(IptcEdit.remove(long, NAMES).bytes, I.iim([[2, 120, 'x'.repeat(40000)]]));
  });

  it('is refused when it is damaged', () => {
    assert.throws(() => IptcEdit.remove(block.subarray(0, block.length - 3), NAMES), /damaged/);
    assert.throws(() => IptcEdit.resources(I.bytes('8BIM and more')), /damaged/);
  });

  it('reads Photoshop resources, and writes them as they were', () => {
    const all = X.photoshop(X.GROUPS, X.smallJpeg([]));
    const found = IptcEdit.resources(all);
    assert.deepEqual(found.map(({ id }) => id), [0x3ed, 0x404, 0x425, 0x40c, 0x40b, 0x421, 0x424]);
    assert.deepEqual(IptcEdit.join(found.map(({ id, content }) => IptcEdit.resource(id, content))), all);
  });
});
