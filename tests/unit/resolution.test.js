'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts, readFixture } = require('./helpers.js');
const { chunk, jpeg, picture, png, riff, riffChunk, tiffFile, tiffOf, webpWithExif, PHOTO, ASCII, SHORT, RATIONAL } = require('../../tools/make-fixtures.js');

const { Cleaner, Formats, Metadata, Resolution, Writers } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Zip', 'Cleaner', 'Writers']);
const entries = (x, y, unit) => [[0x11a, RATIONAL, [x]], [0x11b, RATIONAL, [y]], ...(unit ? [[0x128, SHORT, [unit]]] : [])];
const exifWith = (x, y, unit, rest = {}) => tiffFile({ ...rest, main: [[0x10f, ASCII, 'SECRET'], ...entries(x, y, unit)] });
const read = (bytes, type) => Resolution.read(new Uint8Array(bytes), type);
const dots = (x, y = x, isMetric = false, isExif = true) => ({ x, y, isMetric, isExif });
// A JPEG file with these numbers in its first segment.
function withDensity(unit, x, y) {
  const bytes = new Uint8Array(jpeg(picture()));
  bytes.set([unit, x >> 8, x & 255, y >> 8, y & 255], 13);
  return bytes;
}

test('reads the resolution from every place it can be in', () => {
  assert.deepEqual(read(withDensity(1, 300, 200), 'jpeg'), dots(300, 200, false, false));
  assert.deepEqual(read(withDensity(2, 118, 118), 'jpeg'), dots(118, 118, true, false));
  const exif = exifWith([600, 2], [2362, 10], 3);
  for (const [type, bytes] of [['jpeg', jpeg(picture(), { exif })], ['png', png(picture(2, 2), chunk('eXIf', exif))], ['webp', webpWithExif(picture(), exif)], ['tiff', exif]]) {
    assert.deepEqual(read(bytes, type), dots(300, 236.2, true), type);
  }
  assert.deepEqual(read(exifWith([300, 1], [300, 1]), 'tiff'), dots(300), 'inches when no unit is said');
});

test('takes only sensible numbers, rounded, and not the 72 that says nothing', () => {
  const cases = [[[72, 1], [72, 1], 2, null], [[300, 0], [300, 1], 2, null], [[0, 1], [300, 1], 2, null], [[4e9, 1], [4e9, 1], 2, null], [[300, 1], [300, 1], 1, null], [[72, 1], [72, 1], 3, dots(72, 72, true)],
    // No room for a serial number in the decimals.
    [[1234567891, 4000000], [300, 1], 2, dots(308.642, 300)]];
  for (const [x, y, unit, expected] of cases) assert.deepEqual(read(exifWith(x, y, unit), 'tiff'), expected, `${x} ${y} ${unit}`);
  for (const [name, type] of [['photo.jpg', 'jpeg'], ['truncated.jpg', 'jpeg'], ['lossy.webp', 'webp'], ['alpha.png', 'png'], ['hostile-exif.jpg', 'jpeg']]) assert.equal(read(readFixture(name), type), null, name);
});

test('is added to JPEG and WebP files, and nothing else is', () => {
  const plain = new Uint8Array(jpeg(picture()));
  const photo = Resolution.add(plain, 'jpeg', dots(300, 150));
  assert.equal(photo.length, plain.length);
  assert.deepEqual(read(photo, 'jpeg'), dots(300, 150, false, false));
  assert.deepEqual(photo.subarray(20), plain.subarray(20));
  // Whole numbers per inch, as that is what other programs show.
  assert.deepEqual(read(Resolution.add(plain, 'jpeg', dots(118.11, 118.11, true)), 'jpeg'), dots(300, 300, false, false));
  const bare = new Uint8Array(Buffer.concat([plain.subarray(0, 2), plain.subarray(20)]));
  assert.deepEqual(read(Resolution.add(bare, 'jpeg', dots(300)), 'jpeg'), dots(300, 300, false, false));

  for (const name of ['lossy.webp', 'lossless.webp']) {
    const before = readFixture(name);
    const after = Resolution.add(before, 'webp', dots(300));
    assert.deepEqual(read(after, 'webp'), dots(300), name);
    assert.deepEqual(Formats.dimensions(after, 'webp'), Formats.dimensions(before, 'webp'));
    assert.deepEqual(Metadata.kinds(Metadata.read(after, 'webp')).filter((kind) => kind !== 'icc'), []);
    assert.deepEqual(Cleaner.clean(after, 'webp'), after, 'a valid file with nothing to remove');
    assert.equal(after.length - before.length < 110, true);
  }
  assert.equal(Resolution.add(plain, 'jpeg', null), plain);
});

test('PNG files say it for each meter, in a chunk of their own', () => {
  const plain = new Uint8Array(png(picture(2, 2)));
  const said = (unit) => png(picture(2, 2), chunk('pHYs', Buffer.from([0, 0, 0x2e, 0x23, 0, 0, 0x17, 0x12, unit])), chunk('eXIf', exifWith([600, 1], [600, 1], 2)));
  assert.deepEqual(read(said(1), 'png'), dots(118.11, 59.06, true, false));
  assert.deepEqual(read(said(0), 'png'), dots(600), 'only a ratio');
  for (const [given, expected] of [[dots(300, 150), dots(118.11, 59.06, true, false)], [dots(118.11, 40, true), dots(118.11, 40, true, false)]]) {
    const bytes = Resolution.add(plain, 'png', given);
    assert.deepEqual(read(bytes, 'png'), expected);
    assert.deepEqual(Cleaner.clean(bytes, 'png'), bytes, 'a valid file with nothing to remove');
    assert.equal(Resolution.add(bytes, 'png', dots(72)), bytes);
  }
  // As a JPEG file it is a whole number again.
  assert.deepEqual(read(Resolution.add(new Uint8Array(jpeg(picture())), 'jpeg', read(said(1), 'png')), 'jpeg'), dots(300, 150, false, false));
});

test('what is written here is no hidden information, but anything beside it is', () => {
  const inWebp = (exif) => Metadata.read(new Uint8Array(webpWithExif(picture(), Buffer.from(exif))), 'webp');
  for (const orientation of [1, 6]) {
    for (const resolution of [null, dots(300), dots(118.11, 236.22, true)]) {
      if (orientation === 1 && !resolution) continue;
      const exif = Resolution.exif({ orientation, resolution });
      assert.deepEqual([Metadata.kinds(inWebp(exif)), inWebp(exif).orientation], [[], orientation]);
      assert.deepEqual(Metadata.kinds(inWebp(Buffer.concat([exif, Buffer.from('SECRET')]))), ['exif'], 'more bytes');
      for (let at = 0; at < exif.length; at++) {
        const found = inWebp(exif.subarray(0, at));
        // All is said without the last four bytes, which say that nothing follows.
        assert.equal(found.hasExif, Boolean(resolution) || at !== exif.length - 4, `cut off at ${at}`);
      }
      // Where a value has room to spare, the next directory, and a tag of a camera.
      const count = exif[9];
      const last = 10 + (count - 1) * 12;
      for (const [at, value] of [[last + 10, 1], [last + 11, 1], [10 + count * 12 + 3, 8], [11, 0x0f], [last + 7, 2]]) {
        const changed = exif.slice();
        changed[at] = value;
        assert.equal(inWebp(changed).hasExif, true, `${value} at ${at}`);
      }
    }
  }
  // A second one that nothing shows.
  const twice = riff(riffChunk('EXIF', Buffer.from(Resolution.exif({ resolution: dots(300) }))), riffChunk('EXIF', tiffFile({ main: [[0x10f, ASCII, 'SECRET']] })));
  assert.equal(Metadata.read(new Uint8Array(twice), 'webp').hasExif, true);
  // Files of others with a camera or a place.
  assert.equal(inWebp(exifWith([300, 1], [300, 1], 2)).hasExif, true);
});

test('TIFF files get it as it was', () => {
  for (const resolution of [dots(300), dots(118.11, 236.22, true)]) {
    const bytes = Writers.tiff({ width: 1, height: 1, data: new Uint8Array(4) }, null, { resolution });
    assert.deepEqual(read(bytes, 'tiff'), resolution);
  }
  assert.equal(read(Writers.tiff({ width: 1, height: 1, data: new Uint8Array(4) }), 'tiff'), null);
});

test('stays when hidden information is removed, and brings none of it back', () => {
  const secrets = { exif: PHOTO.exif, gps: PHOTO.gps };
  for (const orientation of [1, 6]) {
    const main = [[0x10f, ASCII, 'SECRET'], ...(orientation === 1 ? [] : [[0x112, SHORT, [orientation]]]), ...entries([300, 1], [300, 1], 2)];
    const exif = tiffFile({ ...secrets, main });
    for (const [type, bytes] of [['jpeg', jpeg(picture(), { exif })], ['png', png(picture(2, 2), chunk('eXIf', exif))], ['webp', webpWithExif(picture(), exif)]]) {
      const cleaned = Cleaner.clean(new Uint8Array(bytes), type);
      const metadata = Metadata.read(cleaned, type);
      assert.deepEqual([read(cleaned, type), metadata.orientation, Metadata.kinds(metadata)], [dots(300), orientation, []], type);
      assert.ok(!Buffer.from(cleaned).includes('SECRET') && cleaned.length < bytes.length);
      assert.deepEqual(Cleaner.clean(cleaned, type), cleaned);
    }
  }
  // Where the format says it itself, EXIF data has nothing to add.
  const own = png(picture(2, 2), chunk('pHYs', Buffer.from([0, 0, 11, 19, 0, 0, 11, 19, 1])), chunk('eXIf', exifWith([300, 1], [300, 1], 2)));
  assert.equal(Metadata.read(Cleaner.clean(new Uint8Array(own), 'png'), 'png').hasExif, false);
});
