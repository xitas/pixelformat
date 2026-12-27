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

const [ASCII, SHORT, LONG, RATIONAL] = [2, 3, 4, 5];

// directories: { main, exif, gps } of [tag, type, values] in the order of tags.
function tiffFile({ main, exif, gps }, { isLittle = true, pixelData = null } = {}) {
  const [n16, n32] = isLittle ? [le16, le32] : [be16, be32];
  const encode = (type, values) => {
    if (type === ASCII) return text(`${values}\0`);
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
  if (pixelData) point(273, end);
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
  return join(text(isLittle ? 'II' : 'MM'), n16(42), n32(8), ...written, pixelData ?? Buffer.alloc(0));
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

module.exports = { makeAll, samples, tiffFile, chunk, png, jpeg, webpWithExif, riff, riffChunk, picture, PHOTO, ASCII, SHORT, LONG, RATIONAL };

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
