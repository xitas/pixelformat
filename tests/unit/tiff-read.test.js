'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { loadScripts } = require('./helpers.js');
const { makeTiffs, tiffOf, tiffFile, SHORT, LONG } = require('../../tools/make-fixtures.js');

const { Formats, Writers, TiffRead } = loadScripts(['SvgFile', 'Formats', 'Writers', 'TiffRead']);
const read = (buffer) => TiffRead.read(new Uint8Array(buffer));
const gray = { bits: 8, photometric: 1, samples: 1, at: (x, y) => [x + y] };
const messageFor = (buffer) => {
  try {
    read(buffer);
    return null;
  } catch (error) {
    assert.ok(error instanceof Formats.ImageError, error.stack);
    return error.message;
  }
};
const DAMAGED = 'This TIFF file is damaged and can’t be opened.';

// Writes over the value of a tag, or its count or type, in a file of the tool.
function change(buffer, tag, value, part = 'value') {
  const bytes = Buffer.from(buffer);
  const start = bytes.readUInt32LE(4);
  for (let at = start + 2; at < start + 2 + bytes.readUInt16LE(start) * 12; at += 12) {
    if (bytes.readUInt16LE(at) !== tag) continue;
    if (part === 'value') bytes.writeUInt32LE(value, at + 8);
    if (part === 'count') bytes.writeUInt32LE(value, at + 4);
    if (part === 'tag') bytes.writeUInt16LE(value, at);
    return bytes;
  }
  throw new Error(`There is no tag ${tag}`);
}

test('reads every kind of fixture as it was meant', () => {
  for (const [name, { bytes, width, height, at }] of Object.entries(makeTiffs())) {
    const image = read(bytes);
    assert.deepEqual([image.width, image.height, image.isDamaged], [width, height, false], name);
    const expected = Array.from({ length: width * height }, (_, i) => at(i % width, Math.floor(i / width))).flat();
    assert.deepEqual([...image.data], expected, name);
    assert.deepEqual([image.page, image.pages, image.orientation], [1, name === 'tiff-pages.tif' ? 5 : 1, name === 'tiff-turned.tif' ? 6 : 1], name);
  }
});

test('reads what this engine writes back exactly', () => {
  const image = { width: 61, height: 47, data: Uint8ClampedArray.from({ length: 61 * 47 * 4 }, (_, i) => (i * i * 31) >> 5) };
  for (const packed of [null, 1, 6, 9].map((level) => level && zlib.deflateSync(image.data, { level }))) {
    const { width, height, data } = TiffRead.read(Writers.tiff(image, packed));
    assert.deepEqual({ width, height, data }, image);
  }
});

test('unpacks every kind of Deflate data', () => {
  const [width, height] = [300, 200];
  let state = 7;
  const noise = Buffer.from(Array.from({ length: width * height }, () => (state = (state * 48271) % 2147483647) >> 8));
  const flat = Buffer.alloc(width * height, 9);
  const words = Buffer.from('a line of text that comes again, '.repeat(2000)).subarray(0, width * height);
  // Bytes of which some are very rare have codes longer than ten bits.
  const uneven = Buffer.from(noise.map((value, i) => (i % 500 === 0 ? value : 1 << (value % 4))));
  for (const content of [noise, flat, words, uneven]) {
    for (const options of [{ level: 0 }, { level: 1 }, { level: 9 }, { strategy: zlib.constants.Z_FIXED }, { strategy: zlib.constants.Z_HUFFMAN_ONLY }]) {
      const packed = zlib.deflateSync(content, options);
      const main = [[256, SHORT, [width]], [257, SHORT, [height]], [258, SHORT, [8]], [259, SHORT, [32946]], [262, SHORT, [1]], [273, LONG, [0]], [279, LONG, [packed.length]]];
      const { data, isDamaged } = read(tiffFile({ main }, { pixelData: packed }));
      assert.equal(isDamaged, false);
      assert.ok(content.equals(Buffer.from(data.filter((_, i) => i % 4 === 0))), JSON.stringify(options));
    }
  }
});

test('says what a file has that is not supported', () => {
  const file = tiffOf({ width: 4, height: 4, ...gray });
  const cases = [
    [change(file, 259, 7), 'JPEG compression, which is'], [change(file, 259, 4), 'fax compression, which is'], [change(file, 259, 50000), 'Zstandard compression, which is'],
    [change(file, 259, 999), 'an unknown kind of compression (999), which is'], [change(file, 262, 5), 'CMYK colors, which are'], [change(file, 262, 8), 'Lab colors, which are'],
    [change(file, 262, 6), 'YCbCr colors, which are'], [change(file, 262, 32803), 'raw camera pixels, which are'], [change(file, 258, 32), '32 bits per channel, which is'],
    [change(change(file, 274, 3), 274, 339, 'tag'), 'floating-point pixels, which are'], [change(change(file, 274, 2), 274, 339, 'tag'), 'signed or complex pixels, which are'],
    [change(change(file, 274, 2), 274, 266, 'tag'), 'a reversed bit order, which is'],
    [Buffer.from('49492b000800000010000000', 'hex'), 'the BigTIFF format, which is'],
    [tiffFile({ main: [[254, LONG, [1]], [256, SHORT, [4]], [257, SHORT, [4]], [330, LONG, [8]]] }), 'raw camera pixels, which are'],
  ];
  for (const [bytes, what] of cases) assert.equal(messageFor(bytes), `This TIFF file can’t be opened, as it has ${what} not supported.`);
});

test('shows what is left of a file that was cut off', () => {
  const file = tiffOf({ width: 20, height: 40, ...gray, at: () => [200] });
  const { data, isDamaged, height } = read(file.subarray(0, file.length - 20 * 16));
  assert.deepEqual([isDamaged, height, data[0], data[23 * 80], data[24 * 80], data[24 * 80 + 3]], [true, 40, 200, 200, 0, 255]);
  assert.equal(messageFor(file.subarray(0, file.length - 20 * 40)), DAMAGED, 'nothing is left');
  for (const compression of [5, 8, 32773]) {
    const packed = tiffOf({ width: 35, height: 21, bits: 8, photometric: 1, samples: 1, compression, rows: 21, at: (x, y) => [(x * 7 + y * 3) % 256] });
    const part = read(packed.subarray(0, packed.length - 300));
    assert.deepEqual([part.isDamaged, part.data[4], part.data.at(-4)], [true, 7, 0]);
  }
});

test('refuses impossible files at once', () => {
  const file = tiffOf({ width: 20, height: 40, ...gray, rows: 40 });
  const tiled = tiffOf({ width: 20, height: 20, ...gray, tile: 16 });
  const start = performance.now();
  assert.match(messageFor(change(change(file, 256, 60000), 257, 60000)), /60000 × 60000 pixels, which is too large/);
  const cases = {
    'more pixels than its bytes can hold': change(change(file, 256, 16000), 257, 16000), 'no width': change(file, 256, 0), 'no rows in a strip': change(file, 278, 0),
    'an offset outside the file': change(file, 273, 2 ** 32 - 1), 'an offset into the header': change(file, 273, 4), 'no strips': change(file, 273, 999, 'tag'),
    'huge tiles': change(change(tiled, 322, 2 ** 32 - 1), 323, 2 ** 32 - 1), 'tiles without a height': change(tiled, 323, 0),
    'thousands of channels': change(file, 277, 65535), 'an impossible order of channels': change(file, 284, 3), 'fewer channels than colors': change(file, 262, 2),
    'a palette that is not there': change(file, 262, 3), 'no directory': Buffer.from('49492a00ffffffff', 'hex'), 'an empty directory': Buffer.from('49492a00080000000000', 'hex'), 'only a header': Buffer.from('4949', 'hex'),
  };
  for (const [name, bytes] of Object.entries(cases)) assert.equal(messageFor(bytes), DAMAGED, name);
  assert.ok(performance.now() - start < 500);
});

test('a smaller copy that comes first is not the page that is read', () => {
  const { bytes, at } = makeTiffs()['tiff-pages.tif'];
  const file = Buffer.from(bytes);
  const copy = file.length - 30;
  file.writeUInt32LE(file.readUInt32LE(4), copy + 26);
  file.writeUInt32LE(copy, 4);
  const { width, pages, data } = read(file);
  assert.deepEqual([width, pages, [...data.subarray(8, 12)]], [35, 5, at(2, 0)]);
});

test('visits no directory twice', () => {
  const file = Buffer.from(tiffOf({ width: 4, height: 4, ...gray }));
  const start = file.readUInt32LE(4);
  file.writeUInt32LE(start, start + 2 + file.readUInt16LE(start) * 12);
  assert.equal(read(file).pages, 1);
});

test('lists that go on past the end of the file are only read as far as it goes', () => {
  const file = tiffOf({ width: 20, height: 40, ...gray });
  for (const tag of [273, 279, 258]) {
    const message = messageFor(change(change(file, tag, file.length - 6), tag, 2 ** 32 - 1, 'count'));
    assert.ok(message === null || message === DAMAGED || /not supported/.test(message), message);
  }
});
