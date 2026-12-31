'use strict';

// Made-up photos with every kind of detail in every place that it can be stored in. All
// names, numbers and places are invented.
//
//   KINDS, PLACES[kind]                 what can be made
//   plain[kind]()                       the picture of it, without any details
//   make(kind, { groups, places, le })  the bytes, with the details of these groups in these
//                                       places. All of them without a choice
const I = require('./images.js');
const { readFixture } = require('../helpers.js');

const { T, J, P, W } = I;

const NAME = 'Mira Solenne';
const SERIAL = 'QX-7719-204';
// The IDs of the file, of what it was made from, and of the picture.
const IDS = { document: 'xmp.did:77c1-4e02', instance: 'xmp.iid:58d9-1b7a', original: 'xmp.did:03f6-9a41', from: 'xmp.iid:e2b8-7705', step: 'xmp.iid:91aa-60c3', picture: '5d0c7e11a94f4b0e8b6627f1c3d2a980', iptc: 'doc-6620-41ff' };
const TOWN = 'Vorrinhaven';
const NOTE = 'a quiet evening by the pier';
const CAMERA = 'Lumen X100';
const PROGRAM = 'Retoucher 9';
const PLACE = { latitude: 46.6032, longitude: 7.9087 };
const LATITUDE = [[46, 1], [36, 1], [1152, 100]];
const LONGITUDE = [[7, 1], [54, 1], [3132, 100]];
const GROUPS = ['location', 'names', 'previews', 'dates', 'camera', 'text', 'trailing', 'profile'];

const text = (tag, value) => ({ tag, type: T.ASCII, value });
const wide = (tag, value) => ({ tag, type: T.BYTE, value: Uint8Array.from(Buffer.from(`${value}\0`, 'utf16le')) });

// ===== What each group has in each place =====

const EXIF = {
  location: { gps: [{ tag: 0, type: T.BYTE, value: [2, 3, 0, 0] }, text(1, 'N'), { tag: 2, type: T.RATIONAL, value: LATITUDE }, text(3, 'E'), { tag: 4, type: T.RATIONAL, value: LONGITUDE }, { tag: 6, type: T.RATIONAL, value: [[568, 1]] }] },
  names: { ifd0: [text(0x13b, NAME), text(0x8298, `(c) ${NAME}`), wide(0x9c9d, NAME)], exif: [text(0xa430, NAME), text(0xa431, SERIAL), text(0xa435, SERIAL), text(0xa437, NAME), text(0xa420, IDS.picture)] },
  dates: { ifd0: [text(0x132, '2026:06:22 08:00:00')], exif: [text(0x9003, '2026:06:21 18:42:10'), text(0x9004, '2026:06:21 18:42:10'), text(0x9011, '+02:00'), text(0x9291, '123')] },
  camera: { ifd0: [text(0x10f, 'Lumen'), text(0x110, CAMERA), text(0x131, PROGRAM), text(0x13c, 'Workstation 3')], exif: [{ tag: 0x829a, type: T.RATIONAL, value: [[1, 250]] }, { tag: 0x829d, type: T.RATIONAL, value: [[56, 10]] }, { tag: 0x8827, type: T.SHORT, value: 200 }, text(0xa434, 'Lumen 23 mm F2')] },
  text: { ifd0: [text(0x10e, NOTE), wide(0x9c9c, NOTE), wide(0x9c9e, 'pier;evening')], exif: [{ tag: 0x9286, type: T.UNDEFINED, value: I.concat('ASCII\0\0\0', NOTE) }] },
};

const list = (kind, ...items) => `<rdf:${kind}>${items.map((item) => `<rdf:li>${item}</rdf:li>`).join('')}</rdf:${kind}>`;
const XMP = {
  location: { attributes: ['exif:GPSLatitude="46,36.192N"', `photoshop:City="${TOWN}"`], elements: ['<exif:GPSLongitude>7,54.522E</exif:GPSLongitude>', `<Iptc4xmpExt:LocationShown>${list('Bag', `<rdf:Description Iptc4xmpExt:City="${TOWN}"/>`)}</Iptc4xmpExt:LocationShown>`] },
  names: {
    attributes: [`aux:SerialNumber="${SERIAL}"`, `photoshop:Credit="${NAME}"`, `xmpMM:DocumentID="${IDS.document}"`, `exif:ImageUniqueID="${IDS.picture}"`],
    elements: [
      `<dc:creator>${list('Seq', NAME)}</dc:creator>`, `<dc:rights>${list('Alt', `(c) ${NAME}`)}</dc:rights>`, `<Iptc4xmpExt:PersonInImage>${list('Bag', NAME)}</Iptc4xmpExt:PersonInImage>`,
      `<mwg-rs:Regions rdf:parseType="Resource"><mwg-rs:RegionList>${list('Bag', `<rdf:Description mwg-rs:Name="${NAME}" mwg-rs:Type="Face"/>`)}</mwg-rs:RegionList></mwg-rs:Regions>`,
      `<xmpMM:InstanceID>${IDS.instance}</xmpMM:InstanceID>`, `<xmpMM:OriginalDocumentID>${IDS.original}</xmpMM:OriginalDocumentID>`, `<xmpMM:DerivedFrom stRef:instanceID="${IDS.from}" stRef:documentID="${IDS.original}"/>`,
      `<xmpMM:History><rdf:Seq><rdf:li stEvt:action="saved" stEvt:instanceID="${IDS.step}" stEvt:softwareAgent="${PROGRAM}"/></rdf:Seq></xmpMM:History>`,
    ],
  },
  previews: { attributes: [], elements: ['<xmp:Thumbnails><rdf:Alt><rdf:li rdf:parseType="Resource"><xmpGImg:format>JPEG</xmpGImg:format><xmpGImg:image>THUMBNAIL</xmpGImg:image></rdf:li></rdf:Alt></xmp:Thumbnails>'] },
  dates: { attributes: ['xmp:CreateDate="2026-06-21T18:42:10+02:00"', 'photoshop:DateCreated="2026-06-21"'], elements: ['<exif:DateTimeOriginal>2026-06-21T18:42:10</exif:DateTimeOriginal>'] },
  camera: { attributes: [`tiff:Make="Lumen"`, `xmp:CreatorTool="${PROGRAM}"`], elements: [`<tiff:Model>${CAMERA}</tiff:Model>`] },
  text: { attributes: [`photoshop:Headline="${NOTE}"`], elements: [`<dc:title>${list('Alt', NOTE)}</dc:title>`, `<dc:subject>${list('Bag', 'pier', 'evening')}</dc:subject>`, `<dc:description>${list('Alt', `<![CDATA[${NOTE}]]>`)}</dc:description>`] },
};

const IPTC = {
  location: [[2, 90, TOWN], [2, 92, 'Old pier'], [2, 101, 'Examplia'], [2, 100, 'EXA']],
  names: [[2, 80, NAME], [2, 110, NAME], [2, 116, `(c) ${NAME}`], [2, 118, 'mira@example.com'], [2, 187, IDS.iptc]],
  dates: [[2, 55, '20260621'], [2, 60, '184210+0200']],
  camera: [[2, 65, PROGRAM], [2, 70, '9.0']],
  text: [[2, 5, NOTE], [2, 25, 'pier'], [2, 120, NOTE]],
};

const PNG_TEXT = {
  location: [P.text('exif:GPSLatitude', '46/1, 36/1, 1152/100'), P.itxt('Location', TOWN)],
  names: [P.text('Author', NAME), P.ztxt('Copyright', `(c) ${NAME}`), P.text('exif:ImageUniqueID', IDS.picture)],
  dates: [P.time(), P.text('Creation Time', '2026-06-21'), P.text('date:create', '2026-06-21T18:42:10')],
  camera: [P.text('Software', PROGRAM)],
  text: [P.text('Comment', NOTE), P.ztxt('Description', NOTE), P.itxt('Title', NOTE, { compressed: true })],
};

const SPACES = {
  xmp: 'http://ns.adobe.com/xap/1.0/', dc: 'http://purl.org/dc/elements/1.1/', tiff: 'http://ns.adobe.com/tiff/1.0/', exif: 'http://ns.adobe.com/exif/1.0/', aux: 'http://ns.adobe.com/exif/1.0/aux/',
  photoshop: 'http://ns.adobe.com/photoshop/1.0/', xmpMM: 'http://ns.adobe.com/xap/1.0/mm/', stEvt: 'http://ns.adobe.com/xap/1.0/sType/ResourceEvent#', stRef: 'http://ns.adobe.com/xap/1.0/sType/ResourceRef#', Iptc4xmpExt: 'http://iptc.org/std/Iptc4xmpExt/2008-02-29/',
  'mwg-rs': 'http://www.metadataworkinggroup.com/schemas/regions/', xmpGImg: 'http://ns.adobe.com/xap/1.0/g/img/', xmpNote: 'http://ns.adobe.com/xmp/note/',
};
const XMP_ORDER = ['location', 'names', 'previews', 'dates', 'camera', 'text'];

// ===== The places =====

const pick = (from, groups, key) => groups.flatMap((group) => from[group]?.[key] ?? []);

function exif(groups, { le = true, thumbnail = null, notes = true } = {}) {
  const details = pick(EXIF, groups, 'exif');
  // The notes of a camera, where only its maker knows what is what.
  if (notes && groups.includes('names')) details.push({ tag: 0x927c, type: T.UNDEFINED, value: I.concat('LUMEN\0', SERIAL, new Uint8Array(30).fill(7)) });
  const gps = pick(EXIF, groups, 'gps');
  if (gps.length && groups.includes('dates')) gps.push({ tag: 7, type: T.RATIONAL, value: [[16, 1], [42, 1], [10, 1]] }, text(0x1d, '2026:06:21'));
  return I.tiff({
    le, thumbnail, gps: gps.length ? gps : null, exif: details.length ? [...details, { tag: 0x9000, type: T.UNDEFINED, value: '0232' }, { tag: 0xa001, type: T.SHORT, value: 1 }] : null,
    ifd0: [...pick(EXIF, groups, 'ifd0'), { tag: 0x112, type: T.SHORT, value: 6 }, { tag: 0x11a, type: T.RATIONAL, value: [[300, 1]] }, { tag: 0x11b, type: T.RATIONAL, value: [[300, 1]] }, { tag: 0x128, type: T.SHORT, value: 2 }],
  });
}

function xmp(groups, { thumbnail, more = '' } = {}) {
  const chosen = XMP_ORDER.filter((group) => groups.includes(group) && (group !== 'previews' || thumbnail));
  const elements = pick(XMP, chosen, 'elements').join('\n').replace('THUMBNAIL', () => Buffer.from(thumbnail).toString('base64'));
  return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" ${Object.entries(SPACES).map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`).join(' ')} tiff:Orientation="6" ${[...pick(XMP, chosen, 'attributes'), more].join(' ')}>
${elements}</rdf:Description></rdf:RDF></x:xmpmeta>
${' '.repeat(100)}
<?xpacket end="w"?>`;
}

const iptc = (groups) => I.iim([[2, 0, [0, 4]], ...groups.flatMap((group) => IPTC[group] ?? [])]);
const RESOLUTION = I.psResource(0x3ed, I.concat(I.be32(300 << 16), [0, 1, 0, 1], I.be32(300 << 16), [0, 1, 0, 1]));
const previewResource = (thumbnail) => I.psResource(0x40c, I.concat(I.be32(1), I.be32(16), I.be32(8), I.be32(48), I.be32(384), I.be32(thumbnail.length), I.be16(24), I.be16(1), thumbnail));
const photoshop = (groups, thumbnail) => I.concat(
  RESOLUTION, I.psResource(0x404, iptc(groups)), I.psResource(0x425, new Uint8Array(16).fill(0xab)), groups.includes('previews') ? previewResource(thumbnail) : null,
  groups.includes('names') ? I.psResource(0x40b, 'https://example.com/mira-solenne') : null, groups.includes('camera') ? I.psResource(0x421, `\0\0\0\x01\x01${PROGRAM}`) : null,
  I.psResource(0x424, I.utf8(xmp(groups))),
);

// A small JPEG picture, with details of its own.
function smallJpeg(groups) {
  const inside = groups.filter((group) => group !== 'previews');
  return I.jpeg([J.jfif(), ...(inside.length ? [J.exif(exif(inside, { notes: false })), J.xmp(xmp(inside)), ...(inside.includes('text') ? [J.com(NOTE)] : [])] : []), J.dqt(), J.sof(0xc0, 16, 8), I.jpegSeg(0xda, [1, 1, 0, 0, 63, 0]), [0x12, 0x34, 0xff, 0x00, 0x56]]);
}

// After the end: an archive.
const TRAILING = I.concat('PK\x03\x04', new Uint8Array(40), 'something else');

// ===== The files =====

const PLACES = {
  jpeg: ['exif', 'second-exif', 'xmp', 'extended-xmp', 'photoshop', 'comment', 'unknown', 'pictures', 'jfif'],
  png: ['exif', 'xmp', 'raw-exif', 'raw-xmp', 'raw-iptc', 'raw-8bim', 'text', 'unknown'],
  webp: ['exif', 'xmp', 'unknown'],
  gif: ['xmp', 'comment', 'unknown'],
};
const KINDS = Object.keys(PLACES);
// Real pictures without any details.
const plain = {
  jpeg: () => readFixture('progressive.jpg'),
  png: () => readFixture('alpha.png'),
  webp: () => {
    const all = readFixture('lossy.webp');
    const header = all.slice(12, 30);
    header[8] = 0;
    return W.riff([header, all.subarray(Buffer.from(all).indexOf('VP8 '))]);
  },
  gif: () => readFixture('animated.gif'),
};
const isPersonal = (groups) => groups.some((group) => !['trailing', 'profile', 'previews'].includes(group));

function makeJpeg({ groups, places, le }) {
  const has = (place) => places.includes(place);
  const small = smallJpeg(groups);
  const hasPreview = groups.includes('previews');
  const packet = has('extended-xmp') ? xmp(groups, { thumbnail: hasPreview ? small : null, more: 'xmpNote:HasExtendedXMP="0123456789ABCDEF0123456789ABCDEF"' }) : xmp(groups, { thumbnail: hasPreview ? small : null });
  const all = (at) => [
    has('jfif') && hasPreview ? I.jpegSeg(0xe0, I.concat('JFXX\0', 0x10, small)) : null,
    has('exif') ? J.exif(exif(groups, { le, thumbnail: hasPreview ? small : null })) : null,
    has('second-exif') ? J.exif(exif(groups, { le: !le, thumbnail: hasPreview ? small : null })) : null,
    has('xmp') ? J.xmp(packet) : null,
    has('extended-xmp') && isPersonal(groups) ? I.jpegSeg(0xe1, I.concat('http://ns.adobe.com/xmp/extension/\0', '0123456789ABCDEF0123456789ABCDEF', I.be32(5000), I.be32(0), I.utf8(xmp(groups)))) : null,
    ...(groups.includes('profile') ? J.icc(I.icc(), 2) : []),
    has('photoshop') ? I.jpegSeg(0xed, I.concat('Photoshop 3.0\0', photoshop(groups, small))) : null,
    has('comment') && groups.includes('text') ? J.com(NOTE) : null,
    has('unknown') && isPersonal(groups) ? I.jpegSeg(0xe9, `Secret\0${NAME}, ${SERIAL}`) : null,
    has('pictures') && hasPreview ? J.mpfIndex([[0x030000, 0, 0], [0x000000, small.length, at], [0x010001, small.length, at + small.length]], le) : null,
  ];
  let file = I.injectJpeg(plain.jpeg(), all(0));
  const index = Buffer.from(file).indexOf('MPF\0') + 4;
  if (has('pictures') && hasPreview) file = I.concat(I.injectJpeg(plain.jpeg(), all(file.length - index)), small, small);
  return I.concat(file, groups.includes('trailing') ? TRAILING : null);
}

function makePng({ groups, places, le }) {
  const has = (place) => places.includes(place);
  const small = smallJpeg(groups);
  const thumbnail = groups.includes('previews') ? small : null;
  const real = plain.png();
  const chunks = [
    groups.includes('profile') ? P.iccp('Test profile', I.icc()) : null,
    has('exif') ? P.exif(exif(groups, { le, thumbnail })) : null,
    has('raw-exif') ? P.rawProfile('exif', I.concat('Exif\0\0', exif(groups, { le }))) : null,
    has('raw-xmp') ? P.rawProfile('xmp', I.utf8(xmp(groups))) : null,
    has('raw-iptc') ? P.rawProfile('iptc', iptc(groups)) : null,
    has('raw-8bim') ? P.rawProfile('8bim', photoshop(groups, small)) : null,
    has('xmp') ? P.itxt('XML:com.adobe.xmp', xmp(groups, { thumbnail }), { compressed: true, lang: '' }) : null,
    ...(has('text') ? groups.flatMap((group) => PNG_TEXT[group] ?? []) : []),
    has('unknown') && isPersonal(groups) ? I.pngChunk('prVt', `${NAME}, ${SERIAL}`) : null,
  ];
  return I.concat(real.subarray(0, 33), chunks, real.subarray(33), groups.includes('trailing') ? TRAILING : null);
}

function makeWebp({ groups, places, le }) {
  const has = (place) => places.includes(place);
  const thumbnail = groups.includes('previews') ? smallJpeg(groups) : null;
  const inner = W.chunksOf(plain.webp());
  const header = inner.slice(0, 18);
  header[8] |= (groups.includes('profile') ? 0x20 : 0) | (has('exif') ? 0x08 : 0) | (has('xmp') ? 0x04 : 0);
  return I.concat(W.riff([
    header, groups.includes('profile') ? W.chunk('ICCP', I.icc()) : null, inner.subarray(18),
    has('exif') ? W.chunk('EXIF', exif(groups, { le, thumbnail })) : null, has('xmp') ? W.chunk('XMP ', I.utf8(xmp(groups, { thumbnail }))) : null,
    has('unknown') && isPersonal(groups) ? W.chunk('ODD!', `${NAME}, ${SERIAL}`) : null,
  ]), groups.includes('trailing') ? TRAILING : null);
}

const blocks = (data) => {
  const bytes = I.bytes(data);
  const out = [];
  for (let at = 0; at < bytes.length; at += 255) out.push([Math.min(255, bytes.length - at)], bytes.subarray(at, at + 255));
  return I.concat(out, 0);
};
const GIF_END = [1, ...Array.from({ length: 256 }, (_, i) => 255 - i), 0];

function makeGif({ groups, places }) {
  const has = (place) => places.includes(place);
  const real = plain.gif();
  const at = 13 + (real[10] & 0x80 ? 3 << ((real[10] & 7) + 1) : 0);
  return I.concat(
    real.subarray(0, at),
    has('comment') && groups.includes('text') ? I.concat([0x21, 0xfe], blocks(NOTE)) : null,
    has('xmp') ? I.concat([0x21, 0xff, 11], 'XMP DataXMP', I.utf8(xmp(groups, { thumbnail: groups.includes('previews') ? smallJpeg(groups) : null })), GIF_END) : null,
    has('unknown') && isPersonal(groups) ? I.concat([0x21, 0xff, 11], 'SECRETAPP10', blocks(`${NAME}, ${SERIAL}`)) : null,
    groups.includes('profile') ? I.concat([0x21, 0xff, 11], 'ICCRGBG1012', blocks(I.icc())) : null,
    real.subarray(at), groups.includes('trailing') ? TRAILING : null,
  );
}

const MAKE = { jpeg: makeJpeg, png: makePng, webp: makeWebp, gif: makeGif };
const make = (kind, { groups = GROUPS, places = PLACES[kind], le = true } = {}) => MAKE[kind]({ groups, places, le });

module.exports = { NAME, SERIAL, IDS, TOWN, NOTE, CAMERA, PROGRAM, PLACE, LATITUDE, LONGITUDE, GROUPS, KINDS, PLACES, TRAILING, plain, make, exif, xmp, iptc, photoshop, smallJpeg };
