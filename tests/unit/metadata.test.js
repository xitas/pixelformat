'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { loadScripts, readFixture } = require('./helpers.js');
const { tiffFile, chunk, png, jpeg, webpWithExif, riff, riffChunk, picture, PHOTO, ASCII, SHORT, RATIONAL } = require('../../tools/make-fixtures.js');

const { Metadata } = loadScripts(['SvgFile', 'Formats', 'Metadata']);
const NOTHING = {
  isChecked: true, orientation: 1, make: null, model: null, date: null, software: null,
  hasLocation: false, position: null, hasExif: false, hasXmp: false, hasIcc: false, hasIptc: false, hasText: false,
};
const EXPECTED = {
  ...NOTHING, orientation: 6, make: 'Fixture', model: 'Camera 1', date: '2023-06-07 08:09:10', software: 'make-fixtures',
  hasLocation: true, position: { latitude: -(33 + 51 / 60 + 30 / 3600), longitude: 151 + 12 / 60 + 36 / 3600 }, hasExif: true,
};
const readExif = (directories, options) => Metadata.read(png(picture(2, 2), chunk('eXIf', tiffFile(directories, options))), 'png');

test('reads the same from every format, in both byte orders', () => {
  const photo = readFixture('photo.jpg');
  assert.deepEqual(Metadata.read(photo, 'jpeg'), EXPECTED);
  assert.deepEqual(Metadata.read(photo.subarray(0, photo.length - 150), 'jpeg'), EXPECTED, 'the pixels are not needed');
  assert.deepEqual(Metadata.read(readFixture('truncated.jpg'), 'jpeg'), EXPECTED);
  for (const isLittle of [true, false]) {
    const exif = tiffFile(PHOTO, { isLittle });
    assert.deepEqual(readExif(PHOTO, { isLittle }), EXPECTED);
    assert.deepEqual(Metadata.read(jpeg(picture(), { exif }), 'jpeg'), EXPECTED);
    assert.deepEqual(Metadata.read(webpWithExif(picture(), exif), 'webp'), EXPECTED);
    assert.deepEqual(Metadata.read(webpWithExif(picture(), Buffer.concat([Buffer.from('Exif\0\0'), exif])), 'webp'), EXPECTED);
    assert.deepEqual(Metadata.read(exif, 'tiff'), EXPECTED);
  }
  assert.deepEqual(Metadata.kinds(EXPECTED), ['location', 'camera', 'date', 'software', 'exif']);
});

test('finds nothing where there is nothing', () => {
  for (const [name, type] of [['alpha.png', 'png'], ['progressive.jpg', 'jpeg'], ['lossless.webp', 'webp'], ['picture.tif', 'tiff']]) {
    assert.deepEqual(Metadata.read(readFixture(name), type), NOTHING, name);
  }
  assert.deepEqual(Metadata.kinds(NOTHING), []);
  assert.equal(Metadata.read(readFixture('animated.gif'), 'gif').isChecked, false);
});

test('finds color profiles, XMP, IPTC and comments', () => {
  const segment = (id, text) => Buffer.concat([Buffer.from([0xff, id, 0, text.length + 2]), Buffer.from(text, 'latin1')]);
  const file = jpeg(picture());
  const withParts = (...parts) => Buffer.concat([file.subarray(0, 2), ...parts, file.subarray(2)]);
  const xmp = 'http://ns.adobe.com/xap/1.0/\0<x exif:GPSLatitude="51,30N" exif:GPSLongitude="0,30W" tiff:Make="Lumen" exif:DateTimeOriginal="2026-06-21T18:42:10"/>';
  const all = Metadata.read(withParts(segment(0xe1, xmp), segment(0xe2, 'ICC_PROFILE\0\x01\x01'), segment(0xed, 'Photoshop 3.0\0'), segment(0xfe, 'hi')), 'jpeg');
  assert.deepEqual(Metadata.kinds(all), ['location', 'camera', 'date', 'xmp', 'iptc', 'text', 'icc']);
  assert.equal(all.position, null);
  const chunks = [['iCCP', 'x'], ['iTXt', 'XML:com.adobe.xmp\0\0\0\0\0<x/>'], ['tEXt', 'Comment\0hi']].map(([id, text]) => chunk(id, Buffer.from(text)));
  assert.deepEqual(Metadata.kinds(Metadata.read(png(picture(2, 2), ...chunks), 'png')), ['xmp', 'text', 'icc']);
  assert.deepEqual(Metadata.kinds(Metadata.read(riff(riffChunk('ICCP', Buffer.from('x')), riffChunk('XMP ', Buffer.from('<x/>'))), 'webp')), ['xmp', 'icc']);
});

test('finds a location only where it makes sense', () => {
  const at = (latitude, longitude, north = 'N', east = 'W') => readExif({ main: [], gps: [[1, ASCII, north], [2, RATIONAL, latitude], [3, ASCII, east], [4, RATIONAL, longitude]] });
  assert.deepEqual(at([[51, 1], [303, 10], [0, 1]], [[1, 2], [0, 1], [0, 1]]).position, { latitude: 51.505, longitude: -0.5 });
  assert.deepEqual(at([[0, 1]], [[0, 1]]).position, { latitude: 0, longitude: 0 });
  for (const bad of [at([[91, 1]], [[0, 1]]), at([[1, 0]], [[0, 1]]), at([[1, 1]], [[181, 1]]), at([[1, 1], [0, 0], [0, 0]], [[1, 1]])]) {
    assert.deepEqual([bad.hasLocation, bad.position, bad.hasExif], [false, null, true]);
  }
});

test('leaves out values that make no sense', () => {
  const { orientation, make, date } = readExif({ main: [[0x10f, ASCII, ' A\nB\x07  '], [0x112, SHORT, [9]], [0x132, ASCII, '0000:00:00 00:00:00']] });
  assert.deepEqual([orientation, make, date], [1, 'A B', null]);
  assert.equal(readExif({ main: [[0x10f, ASCII, 'x'.repeat(5000)]] }).make.length, 200);
  assert.equal(readExif({ main: [[0x10f, ASCII, 'Caf\xe9']] }).make, 'Café', 'in Latin-1');
  assert.equal(readExif({ main: [[0x132, ASCII, '2026:06:21']] }).date, '2026-06-21', 'without a time');
});

test('survives offsets that loop or lead outside', () => {
  const result = Metadata.read(readFixture('hostile-exif.jpg'), 'jpeg');
  assert.deepEqual(result, { ...NOTHING, hasExif: true });
});

test('survives a file cut off anywhere, and any single wrong byte', () => {
  const exif = tiffFile(PHOTO);
  for (const [type, file] of [['jpeg', jpeg(picture(8, 8), { exif })], ['png', png(picture(2, 2), chunk('eXIf', exif))], ['webp', webpWithExif(picture(2, 2), exif)], ['tiff', exif]]) {
    for (let at = 0; at < file.length; at++) {
      Metadata.read(new Uint8Array(file.subarray(0, at)), type);
      for (const value of [0, 0x7f, 0xff]) {
        const changed = new Uint8Array(file);
        changed[at] = value;
        assert.equal(Metadata.read(changed, type).isChecked, true);
      }
    }
  }
});

// A color profile with nothing but a name, in the older or the newer form.
function profile(name, { isNew = false, space = 'RGB ' } = {}) {
  const be32 = (...values) => Buffer.concat(values.map((value) => Buffer.from([value >>> 24, value >>> 16, value >>> 8, value])));
  const tag = isNew
    ? Buffer.concat([Buffer.from('mluc'), be32(0, 1, 12), Buffer.from('enUS'), be32(name.length * 2, 28), Buffer.from(name, 'utf16le').swap16()])
    : Buffer.concat([Buffer.from('desc'), be32(0, name.length + 1), Buffer.from(`${name}\0`)]);
  const header = Buffer.alloc(128);
  header.write(space, 16, 'latin1');
  return Buffer.concat([header, be32(1), Buffer.from('desc'), be32(144, tag.length), tag]);
}

test('knows sRGB color profiles, in every format', async () => {
  const lossy = readFixture('lossy.webp');
  assert.equal(Metadata.read(lossy, 'webp').hasIcc, true, 'Chromium adds one to what it saves');
  assert.equal(await Metadata.hasSrgbProfile(lossy, 'webp'), true);
  assert.equal(await Metadata.hasSrgbProfile(readFixture('photo.jpg'), 'jpeg'), false, 'has none');

  const pieces = (icc) => [icc.subarray(100), icc.subarray(0, 100)].map((piece, i) => Buffer.concat([Buffer.from([0xff, 0xe2, 0, piece.length + 16]), Buffer.from('ICC_PROFILE\0'), Buffer.from([2 - i, 2]), piece]));
  const file = jpeg(picture());
  const all = (icc) => [
    ['webp', riff(riffChunk('ICCP', icc))],
    ['png', png(picture(2, 2), chunk('iCCP', Buffer.concat([Buffer.from('ICC Profile\0\0'), zlib.deflateSync(icc)])))],
    ['jpeg', Buffer.concat([file.subarray(0, 2), ...pieces(icc), file.subarray(2)])],
    ['tiff', tiffFile({ main: [[0x8773, ASCII, icc.toString('latin1')]] })],
  ];
  for (const isNew of [false, true]) {
    for (const [name, expected] of [['sRGB IEC61966-2.1', true], ['c2', true], ['Display P3', false], ['Adobe RGB (1998)', false], ['sRGB Linear', false], ['scRGB', false]]) {
      for (const [type, bytes] of all(profile(name, { isNew }))) assert.equal(await Metadata.hasSrgbProfile(bytes, type), expected, `${name}, ${type}`);
    }
  }
  assert.equal(await Metadata.hasSrgbProfile(riff(riffChunk('ICCP', profile('sRGB', { space: 'CMYK' }))), 'webp'), false);
});

test('survives damaged color profiles and those that unpack to a huge size', async () => {
  const good = profile('sRGB', { isNew: true });
  for (let at = 0; at < good.length; at++) {
    await Metadata.hasSrgbProfile(riff(riffChunk('ICCP', good.subarray(0, at))), 'webp');
    const changed = Buffer.from(good);
    changed[at] = 0xff;
    await Metadata.hasSrgbProfile(riff(riffChunk('ICCP', changed)), 'webp');
  }
  const packed = (content) => png(picture(2, 2), chunk('iCCP', Buffer.concat([Buffer.from('x\0\0'), content])));
  assert.equal(await Metadata.hasSrgbProfile(packed(zlib.deflateSync(Buffer.concat([good, Buffer.alloc(20_000_000)]))), 'png'), false);
  assert.equal(await Metadata.hasSrgbProfile(packed(Buffer.from('damaged')), 'png'), false);
});
