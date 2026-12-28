'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { loadScripts, readFixture } = require('./helpers.js');
const { chunk } = require('../../tools/make-fixtures.js');

const { PngPack, Formats } = loadScripts(['SvgFile', 'Formats', 'Zip', 'PngPack', 'Encode']);
const SIGNATURE = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');

// A file with this data, unpacked, as it is.
function file({ width = 40, height = 30, depth = 8, color = 6, interlaced = 0, data, before = [], after = [], pieces = 1 }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([depth, color, 0, 0, interlaced], 8);
  const packed = zlib.deflateSync(data, { level: 0 });
  const size = Math.ceil(packed.length / pieces);
  const idat = Array.from({ length: pieces }, (_, i) => chunk('IDAT', packed.subarray(i * size, (i + 1) * size)));
  return new Uint8Array(Buffer.concat([SIGNATURE, chunk('IHDR', header), ...before, ...idat, ...after, chunk('IEND', Buffer.alloc(0))]));
}

const paeth = (a, b, c) => [a, b, c].reduce((best, value) => (Math.abs(a + b - c - value) < Math.abs(a + b - c - best) ? value : best));

// What the data stands for, by the rules of the format, slowly.
function samples(bytes) {
  const parts = Formats.parts(bytes, 'png');
  const header = Buffer.from(bytes.subarray(parts[0].start, parts[0].end));
  const [width, height, depth, color, interlaced] = [header.readUInt32BE(0), header.readUInt32BE(4), header[8], header[9], header[12]];
  const data = zlib.inflateSync(Buffer.concat(parts.filter(({ id }) => id === 'IDAT').map(({ start, end }) => bytes.subarray(start, end))));
  const bits = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color] * depth;
  const step = Math.max(1, bits / 8);
  const passes = interlaced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const rows = [];
  let at = 0;
  for (const [x, y, dx, dy] of passes) {
    const length = Math.ceil((Math.ceil((width - x) / dx) * bits) / 8);
    let above = Buffer.alloc(length);
    for (let row = y; row < height && x < width; row += dy) {
      const [filter, line] = [data[at], Buffer.from(data.subarray(at + 1, at + 1 + length))];
      for (let i = 0; i < length; i++) {
        const [a, b, c] = [line[i - step] ?? 0, above[i], above[i - step] ?? 0];
        line[i] += [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter];
      }
      rows.push(line);
      above = line;
      at += length + 1;
    }
  }
  assert.equal(at, data.length);
  return Buffer.concat(rows);
}

// A smooth picture with every filter in it, as other programs write them.
function filtered(length, count) {
  return Buffer.concat(Array.from({ length: count }, (_, y) => Buffer.from([y % 5, ...Array.from({ length }, (__, x) => (x < 4 ? y * 3 : (x + y) % 7))])));
}

test('packs every kind of PNG again, with the same samples', async () => {
  for (const [color, depths] of Object.entries({ 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] })) {
    for (const depth of depths) {
      const length = Math.ceil((40 * { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color] * depth) / 8);
      const before = file({ depth, color: Number(color), data: filtered(length, 30), pieces: 3 });
      const after = await PngPack.pack(before);
      if (after) assert.ok(after.length < before.length);
      assert.ok(after || depth < 8, `${color} ${depth}`);
      if (after) assert.deepEqual(samples(after), samples(before), `${color} ${depth}`);
    }
  }
});

test('packs interlaced images, also very small ones', async () => {
  for (const [width, height] of [[40, 30], [9, 5], [3, 1]]) {
    const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]].filter(([x, y]) => x < width && y < height);
    const data = Buffer.concat(passes.map(([x, y, dx, dy]) => filtered(Math.ceil((width - x) / dx) * 3, Math.ceil((height - y) / dy))));
    const before = file({ width, height, color: 2, interlaced: 1, data, pieces: 12 });
    const after = await PngPack.pack(before);
    assert.deepEqual(samples(after), samples(before), `${width} × ${height}`);
  }
});

test('leaves everything else as it is, also the other pictures of an animation', async () => {
  const before = [chunk('iCCP', Buffer.from('x\0\0y')), chunk('acTL', Buffer.alloc(8, 1)), chunk('fcTL', Buffer.alloc(26, 1))];
  const after = [chunk('fcTL', Buffer.alloc(26, 2)), chunk('fdAT', Buffer.alloc(40, 3))];
  const result = await PngPack.pack(file({ data: filtered(160, 30), before, after }));
  const others = (bytes) => Formats.parts(bytes, 'png').filter(({ id }) => id !== 'IDAT').map(({ id, start, end }) => [id, Buffer.from(bytes.subarray(start, end + 4)).toString('hex')]);
  assert.deepEqual(others(result), others(file({ data: filtered(160, 30), before, after })));
  assert.equal(Formats.parts(result, 'png').filter(({ id }) => id === 'IDAT').length, 1);
});

test('gives nothing when there is nothing to gain, or when the file is damaged', async () => {
  const good = { data: filtered(160, 30) };
  const small = await PngPack.pack(file(good));
  assert.ok(small);
  assert.equal(await PngPack.pack(small), null);
  const cases = {
    'too little data': file({ data: good.data.subarray(0, -1) }),
    'too much data': file({ data: Buffer.concat([good.data, Buffer.from('x')]) }),
    'an unknown filter': file({ data: Buffer.from(good.data).fill(9, 0, 1) }),
    'an impossible depth': file({ ...good, depth: 3 }),
    'a huge size': file({ ...good, width: 2 ** 31 - 1, height: 2 ** 31 - 1 }),
    'no pixels at all': file({ ...good, width: 0 }),
    'the end missing': file(good).subarray(0, -12),
    'pixels in two places': file({ ...good, after: [chunk('pHYs', Buffer.alloc(9)), chunk('IDAT', Buffer.from('x'))] }),
    'another format': readFixture('photo.jpg'),
  };
  for (const [name, bytes] of Object.entries(cases)) assert.equal(await PngPack.pack(bytes), null, name);
});
