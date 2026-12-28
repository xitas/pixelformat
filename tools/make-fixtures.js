'use strict';

// Makes the images in tests/fixtures/, without the code of the app, so that a
// mistake there can't hide itself here. Only the lossy WebP comes from a browser.
// Usage: node tools/make-fixtures.js [--samples]
//   --samples prints the tiny images for SAMPLES in assets/js/support.js instead.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUTPUT = path.join(__dirname, '..', 'tests', 'fixtures');

// Most have the same picture: 32 by 16 pixels in four parts.
const [RED, GREEN, BLUE, YELLOW, CLEAR] = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255], [0, 0, 0, 0]];
const QUARTERS = [RED, GREEN, BLUE, YELLOW];
const picture = (width = 32, height = 16, [topLeft, topRight, bottomLeft, bottomRight] = QUARTERS) => ({
  width,
  height,
  at: (x, y) => (y < height / 2 ? (x < width / 2 ? topLeft : topRight) : x < width / 2 ? bottomLeft : bottomRight),
});
const pixels = ({ width, height, at }) => Array.from({ length: width * height }, (_, i) => at(i % width, Math.floor(i / width)));

const u8 = (...values) => Buffer.from(values);
const [le16, le32, be16, be32] = ['UInt16LE', 'UInt32LE', 'UInt16BE', 'UInt32BE'].map((kind) => (...values) => {
  const size = kind.includes('16') ? 2 : 4;
  const bytes = Buffer.alloc(values.length * size);
  values.forEach((value, i) => bytes[`write${kind}`](value, i * size));
  return bytes;
});
const text = (value) => Buffer.from(value, 'latin1');
const join = (...parts) => Buffer.concat(parts);

// ===== EXIF =====

const [ASCII, SHORT, LONG, RATIONAL, UNDEFINED] = [2, 3, 4, 5, 7];

// directories: { main, exif, gps } of [tag, type, values] in the order of tags.
// pixelData: the strips or tiles, one or a list.
function tiffFile({ main, exif, gps }, { isLittle = true, pixelData = null } = {}) {
  const [n16, n32] = isLittle ? [le16, le32] : [be16, be32];
  const encode = (type, values) => {
    if (type === ASCII) return text(`${values}\0`);
    if (type === UNDEFINED) return Buffer.from(values);
    if (type === RATIONAL) return n32(...values.flat());
    return (type === SHORT ? n16 : n32)(...values);
  };
  const lists = [main, exif, gps].map((list) => list && [...list]);
  if (exif) lists[0].push([0x8769, LONG, [0]]);
  if (gps) lists[0].push([0x8825, LONG, [0]]);
  const encoded = lists.map((list) => list?.map(([tag, type, values]) => ({ tag, type, count: type === ASCII ? values.length + 1 : values.length, data: encode(type, values) })));
  const sizes = encoded.map((list) => (list ? 6 + list.length * 12 + list.reduce((sum, { data }) => sum + (data.length > 4 ? data.length + (data.length % 2) : 0), 0) : 0));
  const starts = [8, 8 + sizes[0], 8 + sizes[0] + sizes[1]];
  const end = starts[2] + sizes[2];
  const point = (tag, offset) => {
    const entry = encoded[0].find((each) => each.tag === tag);
    if (entry) entry.data = n32(offset);
  };
  point(0x8769, starts[1]);
  point(0x8825, starts[2]);
  const blocks = pixelData ? [pixelData].flat() : [];
  if (blocks.length) {
    let next = end;
    const offsets = blocks.map(({ length }) => (next += length) - length);
    for (const entry of encoded[0]) if (entry.tag === 273 || entry.tag === 324) entry.data = n32(...offsets);
  }
  const written = encoded.flatMap((list, i) => {
    if (!list) return [];
    let free = starts[i] + 6 + list.length * 12;
    const extra = [];
    const entries = list.map(({ tag, type, count, data }) => {
      const isInside = data.length <= 4;
      const value = isInside ? join(data, Buffer.alloc(4 - data.length)) : n32(free);
      if (!isInside) {
        extra.push(data, Buffer.alloc(data.length % 2));
        free += data.length + (data.length % 2);
      }
      return join(n16(tag, type), n32(count), value);
    });
    return [n16(list.length), ...entries, n32(0), ...extra];
  });
  return join(text(isLittle ? 'II' : 'MM'), n16(42), n32(8), ...written, ...blocks);
}

const PHOTO = {
  main: [[0x10f, ASCII, 'Fixture'], [0x110, ASCII, 'Camera 1'], [0x112, SHORT, [6]], [0x131, ASCII, 'make-fixtures'], [0x132, ASCII, '2024:01:01 00:00:00']],
  exif: [[0x9003, ASCII, '2023:06:07 08:09:10']],
  // 33°51'30" S, 151°12'36" E.
  gps: [[1, ASCII, 'S'], [2, RATIONAL, [[33, 1], [51, 1], [300, 10]]], [3, ASCII, 'E'], [4, RATIONAL, [[151, 1], [12, 1], [36, 1]]]],
};
const TURNED = { main: [[0x112, SHORT, [6]]] };

// Offsets that lead back to themselves or far outside, and impossible lengths.
function hostileExif() {
  const entry = (tag, type, count, value) => join(le16(tag, type), le32(count, value));
  return join(
    text('II'), le16(42), le32(8), le16(0xffff),
    entry(0x10f, ASCII, 0xffffffff, 8), entry(0x110, ASCII, 40, 0xfffffff0), entry(0x112, SHORT, 1, 600),
    entry(0x131, 99, 5, 5), entry(0x8769, LONG, 1, 8), entry(0x8825, LONG, 1, 86), le32(8),
    le16(3), entry(2, RATIONAL, 0x20000001, 8), entry(1, ASCII, 2, 0x4e), entry(0x8825, LONG, 1, 86), le32(86),
  );
}

// ===== PNG =====

function chunk(id, data) {
  const content = join(text(id), data);
  return join(be32(data.length), content, be32(zlib.crc32(content)));
}

// Stored without compression, so that every version of zlib writes the same.
function png(image, ...extra) {
  const all = pixels(image);
  const rows = Array.from({ length: image.height }, (_, y) => join(u8(0), ...all.slice(y * image.width, (y + 1) * image.width).map((pixel) => u8(...pixel))));
  return join(
    u8(0x89), text('PNG\r\n\x1a\n'), chunk('IHDR', join(be32(image.width, image.height), u8(8, 6, 0, 0, 0))), ...extra,
    chunk('IDAT', zlib.deflateSync(join(...rows), { level: 0 })), chunk('IEND', Buffer.alloc(0)),
  );
}

// ===== JPEG =====

class Bits {
  bytes = [];
  held = '';
  put(value, length) {
    if (length) this.held += value.toString(2).padStart(length, '0');
  }
  // With the filling that JPEG wants.
  jpeg() {
    const all = this.held.padEnd(Math.ceil(this.held.length / 8) * 8, '1');
    return Buffer.from(all.match(/.{8}/g).flatMap((byte) => (byte === '11111111' ? [255, 0] : [parseInt(byte, 2)])));
  }
  // The first bit is the lowest one, as in WebP and GIF.
  putLow(value, length) {
    for (let i = 0; i < length; i++) this.held += (value >>> i) & 1;
  }
  low() {
    const all = this.held.padEnd(Math.ceil(this.held.length / 8) * 8, '0');
    return Buffer.from(all.match(/.{8}/g).map((byte) => parseInt([...byte].reverse().join(''), 2)));
  }
}

// Every block of 8 by 8 pixels has one color, so only its average is stored.
function jpeg(image, { isProgressive = false, exif = null } = {}) {
  const segment = (id, ...data) => {
    const content = join(...data);
    return join(u8(0xff, id), be16(content.length + 2), content);
  };
  const [across, down] = [image.width / 8, image.height / 8];
  const blocks = pixels({ width: across, height: down, at: (x, y) => image.at(x * 8, y * 8) }).map(([r, g, b]) =>
    [0.299 * r + 0.587 * g + 0.114 * b - 128, -0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b].map((value) => Math.max(-1024, Math.min(1016, Math.round(value * 8)))));
  const scan = new Bits();
  const last = [0, 0, 0];
  for (const block of blocks) {
    block.forEach((value, i) => {
      const difference = value - last[i];
      last[i] = value;
      const length = difference ? Math.floor(Math.log2(Math.abs(difference))) + 1 : 0;
      scan.put(length, 4);
      scan.put(difference < 0 ? difference + 2 ** length - 1 : difference, length);
      if (!isProgressive) scan.put(0, 1); // The end of the block.
    });
  }
  const rest = new Bits();
  for (let i = 0; i < blocks.length; i++) rest.put(0, 1);
  const lengths = (at, count) => Buffer.from(Array.from({ length: 16 }, (_, i) => (i === at - 1 ? count : 0)));
  const start = (components, ...range) => segment(0xda, u8(components.length, ...components.flatMap((id) => [id, 0]), ...range));
  return join(
    u8(0xff, 0xd8),
    ...(exif ? [segment(0xe1, text('Exif\0\0'), exif)] : [segment(0xe0, text('JFIF\0'), u8(1, 1, 0, 0, 1, 0, 1, 0, 0))]),
    segment(0xdb, u8(0), Buffer.alloc(64, 1)),
    segment(isProgressive ? 0xc2 : 0xc0, u8(8), be16(image.height, image.width), u8(3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0)),
    segment(0xc4, u8(0x00), lengths(4, 12), Buffer.from(Array.from({ length: 12 }, (_, i) => i))),
    segment(0xc4, u8(0x10), lengths(1, 1), u8(0)),
    ...(isProgressive ? [start([1, 2, 3], 0, 0, 0), scan.jpeg(), ...[1, 2, 3].flatMap((id) => [start([id], 1, 63, 0), rest.jpeg()])] : [start([1, 2, 3], 0, 63, 0), scan.jpeg()]),
    u8(0xff, 0xd9),
  );
}

// ===== WebP =====

const riff = (...chunks) => join(text('RIFF'), le32(4 + chunks.reduce((sum, { length }) => sum + length, 0)), text('WEBP'), ...chunks);
const riffChunk = (id, data) => join(text(id), le32(data.length), data, Buffer.alloc(data.length % 2));

// Each part of a color has to be 0 or 255, so one bit is enough for it.
function webpPixels(image) {
  const bits = new Bits();
  bits.putLow(0x2f, 8);
  bits.putLow(image.width - 1, 14);
  bits.putLow(image.height - 1, 14);
  bits.putLow(1, 1); // Has transparency.
  bits.putLow(0, 3 + 1 + 1 + 1); // Version, no transforms, no color cache, one set of codes.
  for (let i = 0; i < 4; i++) {
    bits.putLow(0b111, 3); // A simple code with two values of up to 8 bits.
    bits.putLow(0, 8);
    bits.putLow(255, 8);
  }
  bits.putLow(0b0001, 4); // Distances, which are not used.
  for (const [r, g, b, a] of pixels(image)) for (const part of [g, r, b, a]) bits.putLow(part ? 1 : 0, 1);
  return riffChunk('VP8L', bits.low());
}

const webp = (image) => riff(webpPixels(image));
const webpWithExif = (image, exif) => riff(riffChunk('VP8X', join(u8(0x18, 0, 0, 0), le32(image.width - 1).subarray(0, 3), le32(image.height - 1).subarray(0, 3))), webpPixels(image), riffChunk('EXIF', exif));

async function lossyWebp(image) {
  const { chromium } = require('@playwright/test');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const base64 = await page.evaluate(([width, height, data]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(data), width, height), 0, 0);
      return canvas.toDataURL('image/webp', 0.9).split(',')[1];
    }, [image.width, image.height, pixels(image).flat()]);
    return Buffer.from(base64, 'base64');
  } finally {
    await browser.close();
  }
}

// ===== GIF, BMP, ICO and TIFF =====

function gif(...frames) {
  const palette = [RED, GREEN, BLUE, YELLOW];
  const [{ width, height }] = frames;
  const blocks = frames.map((image) => {
    const bits = new Bits();
    // Starts over after every second pixel, so codes stay 3 bits long.
    pixels(image).forEach((pixel, i) => {
      if (i % 2 === 0) bits.putLow(4, 3);
      bits.putLow(palette.indexOf(pixel), 3);
    });
    bits.putLow(5, 3);
    const data = bits.low();
    const pieces = [];
    for (let at = 0; at < data.length; at += 255) pieces.push(u8(Math.min(255, data.length - at)), data.subarray(at, at + 255));
    return join(u8(0x21, 0xf9, 4, 0), le16(20), u8(0, 0), u8(0x2c), le16(0, 0, width, height), u8(0, 2), ...pieces, u8(0));
  });
  return join(text('GIF89a'), le16(width, height), u8(0x91, 0, 0), ...palette.map((color) => u8(...color.slice(0, 3))), ...blocks, u8(0x3b));
}

function bmpRows(image, hasAlpha) {
  const padding = Buffer.alloc(hasAlpha ? 0 : (4 - ((image.width * 3) % 4)) % 4);
  return join(...Array.from({ length: image.height }, (_, i) => {
    const y = image.height - 1 - i;
    return join(...Array.from({ length: image.width }, (__, x) => {
      const [r, g, b, a] = image.at(x, y);
      return hasAlpha ? u8(b, g, r, a) : u8(b, g, r);
    }), padding);
  }));
}

function bmp(image, hasAlpha) {
  const rows = bmpRows(image, hasAlpha);
  const size = hasAlpha ? 108 : 40;
  const header = join(le32(size, image.width, image.height), le16(1, hasAlpha ? 32 : 24), le32(hasAlpha ? 3 : 0, rows.length, 2835, 2835, 0, 0));
  const masks = hasAlpha ? join(le32(0xff0000, 0xff00, 0xff, 0xff000000), text('BGRs'), Buffer.alloc(48)) : Buffer.alloc(0);
  return join(text('BM'), le32(14 + size + rows.length, 0, 14 + size), header, masks, rows);
}

// A bitmap inside an icon has twice the height, for a mask that is not used here.
function iconBitmap(image) {
  const mask = Buffer.alloc(Math.ceil(image.width / 32) * 4 * image.height);
  return join(le32(40, image.width, image.height * 2), le16(1, 32), le32(0, 0, 0, 0, 0, 0), bmpRows(image, true), mask);
}

function ico(...images) {
  let offset = 6 + images.length * 16;
  const entries = images.map(({ size, data }) => {
    offset += data.length;
    return join(u8(size, size, 0, 0), le16(1, 32), le32(data.length, offset - data.length));
  });
  return join(le16(0, 1, images.length), ...entries, ...images.map(({ data }) => data));
}

function tiff(image, isLittle) {
  const pixelData = join(...pixels(image).map((pixel) => u8(...pixel.slice(0, 3))));
  const main = [
    [256, SHORT, [image.width]], [257, SHORT, [image.height]], [258, SHORT, [8, 8, 8]], [259, SHORT, [1]], [262, SHORT, [2]],
    [273, LONG, [0]], [277, SHORT, [3]], [278, SHORT, [image.height]], [279, LONG, [pixelData.length]],
  ];
  return tiffFile({ main }, { isLittle, pixelData });
}

// ===== More kinds of TIFF =====

const chunksOf = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

function packBits(data) {
  const parts = [];
  for (let at = 0; at < data.length; ) {
    let same = 1;
    while (same < 128 && data[at + same] === data[at]) same++;
    if (same > 1) parts.push(u8(257 - same, data[at]));
    else {
      while (same < 128 && at + same < data.length && data[at + same] !== data[at + same - 1]) same++;
      parts.push(u8(same - 1), data.subarray(at, at + same));
    }
    at += same;
  }
  return join(...parts);
}

function lzw(data) {
  const bits = new Bits();
  let codes = new Map();
  let size = 9;
  let last = '';
  const codeOf = (part) => (part.length === 1 ? part.charCodeAt(0) : codes.get(part));
  bits.put(256, size);
  for (const char of data.toString('latin1')) {
    if (codeOf(last + char) !== undefined) {
      last += char;
      continue;
    }
    bits.put(codeOf(last), size);
    codes.set(last + char, 258 + codes.size);
    last = char;
    if (codes.size + 258 === 4094) {
      bits.put(256, size);
      codes = new Map();
      size = 9;
    } else if (codes.size + 258 >= 2 ** size) size++;
  }
  bits.put(codeOf(last), size);
  if (codes.size + 259 >= 2 ** size) size++;
  bits.put(257, size);
  return Buffer.from(bits.held.padEnd(Math.ceil(bits.held.length / 8) * 8, '0').match(/.{8}/g).map((byte) => parseInt(byte, 2)));
}

const [NONE, LZW, DEFLATE, PACKBITS] = [1, 5, 8, 32773];
const PACK = { [NONE]: (data) => data, [LZW]: lzw, [DEFLATE]: (data) => zlib.deflateSync(data, { level: 0 }), [PACKBITS]: packBits };

// at(x, y) gives the channels as they are stored. `tile` is the side of the tiles;
// without it there are strips of `rows` rows. `more` has other entries for the end.
function tiffOf({ width, height, at, bits, photometric, samples, compression = NONE, isPredicted = false, isPlanar = false, tile = 0, rows = 8, isLittle = true, extra = null, palette = null, orientation = 1, more = [] }) {
  const [across, down] = tile ? [tile, tile] : [width, rows];
  const step = isPlanar ? 1 : samples;
  const limit = 2 ** bits;
  const block = (left, top, plane) => {
    const count = tile ? tile : Math.min(rows, height - top);
    return PACK[compression](join(...Array.from({ length: count }, (_, y) => {
      const row = Array.from({ length: across }, (__, x) => {
        const all = left + x < width && top + y < height ? at(left + x, top + y) : Array(samples).fill(0);
        return isPlanar ? [all[plane]] : all;
      }).flat();
      const values = isPredicted ? row.map((value, i) => (i < step ? value : (value - row[i - step] + limit) % limit)) : row;
      if (bits === 16) return (isLittle ? le16 : be16)(...values);
      if (bits === 8) return u8(...values);
      const digits = values.map((value) => value.toString(2).padStart(bits, '0')).join('');
      return u8(...digits.padEnd(Math.ceil(digits.length / 8) * 8, '0').match(/.{8}/g).map((byte) => parseInt(byte, 2)));
    })));
  };
  const blocks = [];
  for (let plane = 0; plane < (isPlanar ? samples : 1); plane++) for (let y = 0; y < height; y += down) for (let x = 0; x < width; x += across) blocks.push(block(x, y, plane));
  const none = blocks.map(() => 0);
  const counts = blocks.map(({ length }) => length);
  const main = [
    [256, SHORT, [width]], [257, SHORT, [height]], [258, SHORT, Array(samples).fill(bits)], [259, SHORT, [compression]], [262, SHORT, [photometric]],
    !tile && [273, LONG, none], [274, SHORT, [orientation]], [277, SHORT, [samples]], !tile && [278, SHORT, [rows]], !tile && [279, LONG, counts],
    [284, SHORT, [isPlanar ? 2 : 1]], isPredicted && [317, SHORT, [2]], palette && [320, SHORT, palette],
    tile && [322, SHORT, [tile]], tile && [323, SHORT, [tile]], tile && [324, LONG, none], tile && [325, LONG, counts], extra !== null && [338, SHORT, [extra]], ...more,
  ].filter(Boolean);
  return tiffFile({ main }, { isLittle, pixelData: blocks });
}

// The same page again and again, for a file that begins with "II". A smaller copy
// comes last, which is no page.
function withPages(file, count) {
  const first = file.readUInt32LE(4);
  const size = 2 + file.readUInt16LE(first) * 12;
  const page = file.subarray(first + 2, first + size);
  const pages = Array.from({ length: count }, (_, i) => join(file.subarray(first, first + 2), page, le32(file.length + (i + 1) * (size + 4))));
  const copy = join(le16(2), le16(254, LONG), le32(1, 1), le16(256, SHORT), le32(1, 1), le32(0));
  const all = join(file, ...pages, copy);
  all.writeUInt32LE(file.length, 4);
  return all;
}

// Each with { bytes, width, height, at(x, y) }, where at() gives the color that is
// meant as [r, g, b, a]. No two pixels beside each other are the same.
function makeTiffs() {
  const [width, height] = [35, 21];
  const made = {};
  const add = (name, options, meaning) => (made[`tiff-${name}.tif`] = { bytes: tiffOf({ width, height, ...options }), width, height, at: meaning });
  const color = (x, y) => [x * 7, y * 12, (x * y * 5) % 256];
  const gray = (x, y) => (x * 7 + y * 3) % 256;
  const opacity = (x, y) => (x * 7 + y) % 256;
  const same = (value, a = 255) => [value, value, value, a];
  const wide = (value) => value * 257;

  // Black and white, and gray.
  const isDark = (x, y) => (x * y) % 3 === 0;
  add('1-bit-white-is-0', { bits: 1, photometric: 0, samples: 1, at: (x, y) => [isDark(x, y) ? 1 : 0] }, (x, y) => same(isDark(x, y) ? 0 : 255));
  add('1-bit-packbits', { bits: 1, photometric: 1, samples: 1, compression: PACKBITS, at: (x, y) => [isDark(x, y) ? 0 : 1] }, (x, y) => same(isDark(x, y) ? 0 : 255));
  add('gray-4-bit-deflate', { bits: 4, photometric: 1, samples: 1, compression: DEFLATE, at: (x, y) => [(x + y) % 16] }, (x, y) => same(((x + y) % 16) * 17));
  add('gray-8-bit-white-is-0', { bits: 8, photometric: 0, samples: 1, compression: PACKBITS, at: (x, y) => [gray(x, y)] }, (x, y) => same(255 - gray(x, y)));
  add('gray-16-bit-lzw-predictor', { bits: 16, photometric: 1, samples: 1, compression: LZW, isPredicted: true, isLittle: false, at: (x, y) => [wide(gray(x, y)) - (gray(x, y) ? 100 : 0)] }, (x, y) => same(gray(x, y)));
  add('gray-opacity', { bits: 8, photometric: 1, samples: 2, extra: 2, at: (x, y) => [gray(x, y), opacity(x, y)] }, (x, y) => same(gray(x, y), opacity(x, y)));

  // Colors by number.
  const paletteOf = (size) => [0, 1, 2].flatMap((part) => Array.from({ length: size }, (_, i) => wide([i * (255 / (size - 1)), 255 - i * (255 / (size - 1)), (i * 85) % 256][part])));
  const colored = (size, i) => [...[0, 1, 2].map((part) => paletteOf(size)[part * size + i] / 257), 255];
  add('palette-1-bit', { bits: 1, photometric: 3, samples: 1, palette: paletteOf(2), at: (x, y) => [(x + y) % 2] }, (x, y) => colored(2, (x + y) % 2));
  add('palette-4-bit-packbits', { bits: 4, photometric: 3, samples: 1, compression: PACKBITS, palette: paletteOf(16), at: (x, y) => [(x + y) % 16] }, (x, y) => colored(16, (x + y) % 16));
  add('palette-8-bit-lzw-tiles', { bits: 8, photometric: 3, samples: 1, compression: LZW, tile: 16, palette: paletteOf(256), at: (x, y) => [gray(x, y)] }, (x, y) => colored(256, gray(x, y)));

  // Red, green and blue.
  const rgb = { bits: 8, photometric: 2, samples: 3, at: color };
  const opaque = (x, y) => [...color(x, y), 255];
  add('rgb', rgb, opaque);
  add('rgb-lzw-predictor', { ...rgb, compression: LZW, isPredicted: true }, opaque);
  add('rgb-lzw', { ...rgb, compression: LZW, rows: height }, opaque);
  add('rgb-deflate-predictor-tiles', { ...rgb, compression: DEFLATE, isPredicted: true, tile: 16, isLittle: false }, opaque);
  add('rgb-planar-packbits', { ...rgb, compression: PACKBITS, isPlanar: true }, opaque);
  const rgb16 = { ...rgb, bits: 16, at: (x, y) => color(x, y).map(wide) };
  add('rgb-16-bit', { ...rgb16, isLittle: false }, opaque);
  add('rgb-16-bit-deflate-predictor', { ...rgb16, compression: DEFLATE, isPredicted: true }, opaque);
  add('rgb-16-bit-planar-lzw-predictor-tiles', { ...rgb16, compression: LZW, isPredicted: true, isPlanar: true, tile: 16, isLittle: false }, opaque);

  // With opacity. Where it is multiplied into the colors, some of them is lost.
  const clear = (x, y) => [...color(x, y), opacity(x, y)];
  const multiplied = (x, y) => [...color(x, y).map((value) => Math.round((value * opacity(x, y)) / 255)), opacity(x, y)];
  const divided = (x, y) => multiplied(x, y).map((value, i) => (i < 3 && opacity(x, y) ? Math.min(255, Math.round((value * 255) / opacity(x, y))) : value));
  add('rgba-deflate', { ...rgb, samples: 4, extra: 2, compression: DEFLATE, at: clear }, clear);
  add('rgba-multiplied-lzw', { ...rgb, samples: 4, extra: 1, compression: LZW, at: multiplied }, divided);
  add('rgba-16-bit-multiplied', { ...rgb16, samples: 4, extra: 1, at: (x, y) => multiplied(x, y).map(wide) }, divided);
  add('rgbx', { ...rgb, samples: 4, extra: 0, at: clear }, opaque);

  add('turned', { ...rgb, orientation: 6 }, opaque);
  add('pages', { ...rgb, compression: PACKBITS }, opaque);
  made['tiff-pages.tif'].bytes = withPages(made['tiff-pages.tif'].bytes, 5);
  return made;
}

// ===== SVG =====

const svg = (attributes) => `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>
  <path fill="#f00" d="M0 0h16v8H0z"/><path fill="#0f0" d="M16 0h16v8H16z"/>
  <path fill="#00f" d="M0 8h16v8H0z"/><path fill="#ff0" d="M16 8h16v8H16z"/>
</svg>
`;

// All but the lossy WebP, by name.
function makeAll() {
  const image = picture();
  const photo = jpeg(image, { exif: tiffFile(PHOTO) });
  const all = (color) => picture(32, 16, [color, color, color, color]);
  return {
    'alpha.png': png(picture(32, 16, [RED, GREEN, BLUE, CLEAR])),
    'photo.jpg': photo,
    'progressive.jpg': jpeg(image, { isProgressive: true }),
    'truncated.jpg': photo.subarray(0, photo.length - 12),
    'hostile-exif.jpg': jpeg(image, { exif: hostileExif() }),
    'animated.gif': gif(image, all(BLUE)),
    'lossless.webp': webp(picture(32, 16, [RED, GREEN, BLUE, CLEAR])),
    '24-bit.bmp': bmp(image, false),
    '32-bit.bmp': bmp(picture(32, 16, [RED, GREEN, BLUE, CLEAR]), true),
    'sizes.ico': ico(
      { size: 16, data: iconBitmap(picture(16, 16, [BLUE, BLUE, BLUE, BLUE])) },
      { size: 48, data: png(picture(48, 48)) },
      { size: 32, data: iconBitmap(picture(32, 32, [GREEN, GREEN, GREEN, GREEN])) },
    ),
    'picture.tif': tiff(image, false),
    ...Object.fromEntries(Object.entries(makeTiffs()).map(([name, { bytes }]) => [name, bytes])),
    'sized.svg': Buffer.from(svg('width="32" height="16"')),
    'unsized.svg': Buffer.from(svg('viewBox="0 0 32 16"')),
  };
}

function samples() {
  const small = picture(2, 1);
  return {
    jpeg: jpeg(picture(16, 8), { exif: tiffFile(TURNED) }),
    png: png(small, chunk('eXIf', tiffFile(TURNED))),
    webp: webpWithExif(small, tiffFile(TURNED)),
    tiff: tiff(small, true),
  };
}

module.exports = { makeAll, makeTiffs, tiffOf, samples, tiffFile, chunk, png, jpeg, webpWithExif, riff, riffChunk, picture, PHOTO, ASCII, SHORT, LONG, RATIONAL };

async function main() {
  if (process.argv.includes('--samples')) {
    for (const [type, bytes] of Object.entries(samples())) console.log(`    ${type}: '${bytes.toString('base64')}',`);
    return;
  }
  fs.mkdirSync(OUTPUT, { recursive: true });
  const files = { ...makeAll(), 'lossy.webp': await lossyWebp(picture()) };
  for (const [name, bytes] of Object.entries(files)) {
    fs.writeFileSync(path.join(OUTPUT, name), bytes);
    console.log(`${name}: ${bytes.length} bytes`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
