'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts, readFixture } = require('./helpers.js');
const { chunk, jpeg, picture, png, riff, riffChunk, tiffFile, webpWithExif, PHOTO, SHORT } = require('../../tools/make-fixtures.js');

const { Cleaner, Formats, Metadata } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Zip', 'Cleaner']);
const SECRET = 'SECRET';
const join = (...pieces) => Buffer.concat(pieces.map((piece) => (typeof piece === 'string' ? Buffer.from(piece, 'latin1') : Buffer.from(piece))));
const segment = (id, content) => join([0xff, id, (content.length + 2) >> 8, (content.length + 2) & 255], content);
const photo = (orientation) => tiffFile({ ...PHOTO, main: [...PHOTO.main.filter(([tag]) => tag !== 0x112), ...(orientation ? [[0x112, SHORT, [orientation]]] : [])].sort(([a], [b]) => a - b) });
const has = (bytes, text) => Buffer.from(bytes).includes(text);
const clean = (bytes, type) => Cleaner.clean(new Uint8Array(bytes), type);

// All that is left has to be the picture, its colors and the orientation.
function check(bytes, type, { orientation = 1, icc = false } = {}) {
  const result = clean(bytes, type);
  assert.ok(result, 'was refused');
  assert.ok(result.length <= bytes.length, 'is larger');
  for (const text of [SECRET, 'Fixture', 'Camera 1', '2023', 'GPS']) assert.ok(!has(result, text), `still has ${text}`);
  const metadata = Metadata.read(result, type);
  assert.equal(metadata.orientation, orientation);
  assert.deepEqual(Metadata.kinds(metadata), [...(orientation === 1 ? [] : ['exif']), ...(icc ? ['icc'] : [])]);
  assert.deepEqual(Formats.dimensions(result, type), Formats.dimensions(new Uint8Array(bytes), type));
  assert.deepEqual(clean(result, type), result, 'nothing is left to do');
  return result;
}

// After the start of the file, which is that of the format.
const jpegWith = (...parts) => {
  const file = jpeg(picture());
  return join(file.subarray(0, 2), ...parts, file.subarray(2));
};
const extended = (flags) => riffChunk('VP8X', Buffer.from([flags, 0, 0, 0, 15, 0, 0, 7, 0, 0]));
const webpPixels = Buffer.from(readFixture('lossless.webp')).subarray(12);

test('removes every kind of information from a JPEG, and keeps its colors', () => {
  const kept = [segment(0xe2, 'ICC_PROFILE\0\x01\x01profile'), segment(0xee, 'Adobe\0\x64\0\0\0\0\x01')];
  const plain = jpegWith(...kept);
  const file = jpegWith(
    segment(0xe1, join('Exif\0\0', photo(1))), segment(0xe1, `http://ns.adobe.com/xap/1.0/\0<x exif:GPSLatitude="${SECRET}"/>`),
    segment(0xe1, `http://ns.adobe.com/xmp/extension/\0${SECRET}`), segment(0xed, `Photoshop 3.0\0${SECRET}`), segment(0xfe, SECRET),
    segment(0xe2, `MPF\0${SECRET}`), segment(0xe2, `FPXR\0${SECRET}`), segment(0xe0, `JFXX\0${SECRET}`), segment(0xeb, `JP${SECRET}`),
    kept[0], segment(0xe1, join('Exif\0\0', photo(3))), segment(0xef, SECRET), kept[1],
  );
  assert.deepEqual(Buffer.from(check(file, 'jpeg', { icc: true })), plain, 'the rest is the same byte for byte');
});

test('removes the preview in the first segment, and all that follows the picture', () => {
  const file = jpeg(picture());
  const start = file.indexOf('JFIF') - 4;
  const rest = file.subarray(start + 18);
  const withPreview = join(file.subarray(0, 2), segment(0xe0, join('JFIF\0\x01\x01\x01\x00\x48\x00\x48\x02\x01', SECRET)), rest);
  const result = check(join(withPreview, SECRET, jpeg(picture(), { exif: photo(1) })), 'jpeg');
  assert.deepEqual(Buffer.from(result), join(file.subarray(0, 2), segment(0xe0, 'JFIF\0\x01\x01\x01\x00\x48\x00\x48\0\0'), rest));
});

test('finds information between the scans of a progressive JPEG', () => {
  const file = readFixture('progressive.jpg');
  const second = Buffer.from(file).lastIndexOf(Buffer.from([0xff, 0xda]));
  const result = check(join(file.subarray(0, second), segment(0xfe, SECRET), segment(0xe1, join('Exif\0\0', photo(6))), file.subarray(second)), 'jpeg');
  assert.deepEqual(result, file);
});

test('keeps the orientation, and nothing else of EXIF', () => {
  for (let orientation = 1; orientation <= 8; orientation++) {
    check(jpeg(picture(), { exif: photo(orientation) }), 'jpeg', { orientation });
    check(png(picture(2, 2), chunk('eXIf', photo(orientation))), 'png', { orientation });
    check(webpWithExif(picture(), photo(orientation)), 'webp', { orientation });
    check(webpWithExif(picture(), join('Exif\0\0', photo(orientation))), 'webp', { orientation });
  }
  assert.equal(Metadata.read(clean(readFixture('photo.jpg'), 'jpeg'), 'jpeg').hasLocation, false);
  check(readFixture('photo.jpg'), 'jpeg', { orientation: 6 });
  // The smallest EXIF data with an orientation gets no larger.
  const least = join('MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0');
  check(png(picture(2, 2), chunk('eXIf', least)), 'png', { orientation: 6 });
});

test('removes every kind of information from a PNG', () => {
  const kept = [chunk('gAMA', Buffer.from([0, 0, 177, 143])), chunk('pHYs', Buffer.from([0, 0, 11, 19, 0, 0, 11, 19, 1])), chunk('iCCP', Buffer.from('x\0\0profile'))];
  const file = png(picture(2, 2), kept[0], chunk('eXIf', photo(1)), chunk('iTXt', Buffer.from(`XML:com.adobe.xmp\0\0\0\0\0${SECRET}`)), chunk('tEXt', Buffer.from(`Comment\0${SECRET}`)),
    chunk('zTXt', Buffer.from(`Raw profile type iptc\0\0${SECRET}`)), kept[1], chunk('tIME', Buffer.from([7, 231, 6, 7, 8, 9, 10])), chunk('caBX', Buffer.from(SECRET)), kept[2]);
  assert.deepEqual(Buffer.from(check(join(file, SECRET), 'png', { icc: true })), png(picture(2, 2), ...kept));
});

test('removes every kind of information from a WebP, and says so at its start', () => {
  const icc = riffChunk('ICCP', Buffer.from('profile'));
  const secrets = [riffChunk('EXIF', photo(1)), riffChunk('XMP ', Buffer.from(SECRET)), riffChunk('abcd', Buffer.from(SECRET))];
  const file = riff(extended(0x3c), icc, webpPixels, ...secrets);
  assert.deepEqual(Buffer.from(check(join(file, SECRET), 'webp', { icc: true })), riff(extended(0x30), icc, webpPixels));
  assert.deepEqual(Buffer.from(check(riff(webpPixels, ...secrets), 'webp')), riff(webpPixels));
  // Each picture of an animation can hold more as well.
  const frame = (...chunks) => riffChunk('ANMF', join(Buffer.alloc(16, 1), ...chunks));
  const anim = riffChunk('ANIM', Buffer.alloc(6));
  const moving = riff(extended(0x1e), anim, frame(webpPixels, secrets[1]), frame(webpPixels), ...secrets);
  assert.deepEqual(Buffer.from(check(moving, 'webp')), riff(extended(0x12), anim, frame(webpPixels), frame(webpPixels)));
});

test('refuses files that make no sense instead of writing them', () => {
  const file = jpeg(picture());
  const alpha = png(picture(2, 2));
  const bad = {
    jpeg: [readFixture('truncated.jpg'), file.subarray(0, -2), file.subarray(0, 40), join(file.subarray(0, 2), 'junk', file.subarray(2)), jpegWith([0xff, 0xfe, 0, 1]), jpegWith([0xff, 0xfe, 0xff, 0xff]), jpegWith([0xff, 0xd8]), jpegWith([0xff, 0x02, 0, 4, 0, 0]), join([0xff, 0xd8, 0xff, 0xd9])],
    png: [alpha.subarray(0, -1), alpha.subarray(0, -12), png(picture(2, 2), chunk('NEED', Buffer.alloc(3))), join(alpha.subarray(0, 8), alpha.subarray(33)), join(alpha.subarray(0, 33), chunk('IEND', Buffer.alloc(0))), join(alpha.subarray(0, 33), [255, 255, 255, 255], 'tEXt', alpha.subarray(33))],
    webp: [Buffer.from(readFixture('lossless.webp')).subarray(0, -4), riff(extended(0x10)), riff(webpPixels, extended(0)), riff(riffChunk('VP8X', Buffer.alloc(4)), webpPixels), riff(webpPixels, Buffer.from('EXIF\xff\xff\xff\xff', 'latin1')), riff(extended(2), riffChunk('ANMF', Buffer.alloc(4))), join('RIFF\0\0\0\0WEBP')],
  };
  for (const [type, files] of Object.entries(bad)) files.forEach((bytes, i) => assert.equal(clean(bytes, type), null, `${type} ${i}`));
  for (const [name, type] of [['picture.tif', 'tiff'], ['animated.gif', 'gif']]) assert.equal(clean(readFixture(name), type), null);
  assert.equal(clean(file, 'png'), null, 'another format than said');
});
