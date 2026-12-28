'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { loadScripts, readFixture } = require('./helpers.js');
const { chunk, png } = require('../../tools/make-fixtures.js');
const { pixels, samples } = require('./png-reader.js');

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

const contentOf = (bytes, wanted) => Formats.parts(bytes, 'png').filter(({ id }) => id === wanted).map(({ start, end }) => Buffer.from(bytes.subarray(start, end)));

test('reads the pixels of every kind with up to 8 bits', async () => {
  const palette = chunk('PLTE', Buffer.from(Array.from({ length: 256 * 3 }, (_, i) => (i * 7) % 256)));
  for (const [color, depths] of Object.entries({ 0: [1, 2, 4, 8], 2: [8], 3: [1, 2, 4, 8], 4: [8], 6: [8] })) {
    for (const depth of depths) {
      const length = Math.ceil((40 * { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color] * depth) / 8);
      const clear = { 0: [0, 1], 2: [0, 3, 0, 4, 0, 5], 3: [0, 100, 255, 7] }[color];
      for (const more of clear ? [[], [chunk('tRNS', Buffer.from(clear))]] : [[]]) {
        const bytes = file({ depth, color: Number(color), data: filtered(length, 30), before: [...(color === '3' ? [palette] : []), ...more] });
        const image = await PngPack.read(bytes);
        assert.deepEqual([image.width, image.height, image.isGray], [40, 30, color === '0' || color === '4']);
        assert.deepEqual(Buffer.from(image.data), pixels(bytes).data, `${color} ${depth} ${more.length}`);
      }
    }
  }
});

test('reads interlaced images', async () => {
  for (const [width, height] of [[40, 30], [9, 5], [1, 1]]) {
    const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]].filter(([x, y]) => x < width && y < height);
    const data = Buffer.concat(passes.map(([x, y, dx, dy]) => filtered(Math.ceil((width - x) / dx) * 3, Math.ceil((height - y) / dy))));
    const bytes = file({ width, height, color: 2, interlaced: 1, data });
    assert.deepEqual(Buffer.from((await PngPack.read(bytes)).data), pixels(bytes).data, `${width} × ${height}`);
  }
});

test('reads no pixels where some would be lost, or the file makes no sense', async () => {
  const data = filtered(160, 30);
  const cases = {
    '16 bits': file({ depth: 16, color: 0, width: 80, data }),
    'an animation': file({ data, before: [chunk('acTL', Buffer.alloc(8))] }),
    'no palette': file({ color: 3, width: 160, data }),
    'too little data': file({ data: data.subarray(0, -1) }),
    'an unknown filter': file({ data: Buffer.from(data).fill(9, 0, 1) }),
    // Its rows have 18 MB, but its pixels would take 576 MB.
    'a huge area': file({ depth: 1, color: 0, width: 12_000, height: 12_000, data: Buffer.alloc(1501 * 12_000) }),
  };
  for (const [name, bytes] of Object.entries(cases)) assert.equal(await PngPack.read(bytes), null, name);
});

test('writes indexed images with as few bits as their colors need', async () => {
  const icc = chunk('iCCP', Buffer.from('x\0\0y'));
  const old = file({ color: 3, width: 160, data: filtered(160, 30), before: [icc, chunk('sBIT', Buffer.from([8, 8, 8])), chunk('PLTE', Buffer.alloc(9)), chunk('tRNS', Buffer.alloc(2)), chunk('bKGD', Buffer.alloc(1)), chunk('pHYs', Buffer.alloc(9, 1))] });
  for (const [count, depth] of [[1, 1], [2, 1], [3, 2], [4, 2], [5, 4], [16, 4], [17, 8], [256, 8]]) {
    const palette = Uint8Array.from({ length: count * 4 }, (_, i) => (i % 4 < 3 ? (i * 5) % 256 : i < count * 2 ? i % 250 : 255));
    const [width, height] = [13, 21];
    const indices = Uint8Array.from({ length: width * height }, (_, i) => i % count);
    const bytes = await PngPack.index(old, { width, height, palette, indices, isThorough: count % 2 === 0 });
    assert.deepEqual(Formats.parts(bytes, 'png').map(({ id }) => id).filter((id) => id !== 'tRNS'), ['IHDR', 'iCCP', 'pHYs', 'PLTE', 'IDAT', 'IEND']);
    assert.deepEqual([...contentOf(bytes, 'IHDR')[0].subarray(8)], [depth, 3, 0, 0, 0]);
    const image = pixels(bytes);
    assert.deepEqual([image.width, image.height], [width, height]);
    assert.deepEqual(image.data, Buffer.from([...indices].flatMap((index) => [...palette.subarray(index * 4, index * 4 + 4)])), `${count} colors`);
  }
});

test('says the opacity only up to the last color that has one', async () => {
  const make = (alphas) => PngPack.index(new Uint8Array(png({ width: 2, height: 1, at: () => [0, 0, 0, 255] })), { width: 2, height: 1, palette: Uint8Array.from(alphas.flatMap((alpha) => [1, 2, 3, alpha])), indices: Uint8Array.from([0, 1]) });
  assert.deepEqual(contentOf(await make([0, 9, 255, 255]), 'tRNS'), [Buffer.from([0, 9])]);
  assert.deepEqual(contentOf(await make([255, 255]), 'tRNS'), []);
});

test('estimates the size without loss from some of the rows', async () => {
  const [width, height] = [300, 900];
  const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 255 : (Math.imul(i, 2654435761) >>> 27) + ((i / 5000) | 0)));
  const old = new Uint8Array(png({ width: 5, height: 5, at: () => [1, 2, 3, 4] }));
  const really = (await PngPack.write(old, { width, height, data })).length;
  const expected = await PngPack.estimate({ width, height, data });
  assert.ok(Math.abs(expected / really - 1) < 0.25, `${expected} for ${really}`);
});

test('writes other pixels into a file, gray or in colors, with opacity or without', async () => {
  const old = new Uint8Array(png({ width: 5, height: 5, at: () => [1, 2, 3, 4] }, chunk('gAMA', Buffer.alloc(4, 1))));
  for (const [isGray, alpha, color] of [[true, 255, 0], [false, 255, 2], [true, 90, 4], [false, 90, 6]]) {
    const [width, height] = [31, 17];
    const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? alpha : isGray ? (i >> 2) % 256 : (i * 3) % 256));
    const bytes = await PngPack.write(old, { width, height, data, isGray });
    assert.equal(contentOf(bytes, 'IHDR')[0][9], color);
    assert.equal(contentOf(bytes, 'gAMA').length, 1);
    assert.deepEqual(pixels(bytes), { width, height, data: Buffer.from(data) });
  }
});
