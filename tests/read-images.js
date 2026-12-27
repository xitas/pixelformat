'use strict';

// Small readers of what the app writes, made without its code. They read only
// those forms, and fail for anything else.
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

const bufferOf = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

// Each returns { width, height, at(x, y) } with at() giving [r, g, b, a].
function readBmp(bytes) {
  const file = bufferOf(bytes);
  assert.equal(file.toString('latin1', 0, 2), 'BM');
  assert.equal(file.readUInt32LE(2), file.length);
  const [start, headerSize, width, height] = [file.readUInt32LE(10), file.readUInt32LE(14), file.readInt32LE(18), file.readInt32LE(22)];
  const depth = file.readUInt16LE(28);
  assert.deepEqual([start, file.readUInt16LE(26)], [14 + headerSize, 1]);
  if (depth === 32) {
    assert.deepEqual([headerSize, file.readUInt32LE(30)], [108, 3]);
    assert.deepEqual([54, 58, 62, 66].map((at) => file.readUInt32LE(at)), [0xff0000, 0xff00, 0xff, 0xff000000]);
  } else assert.deepEqual([depth, headerSize, file.readUInt32LE(30)], [24, 40, 0]);
  const stride = Math.ceil((width * depth) / 32) * 4;
  assert.equal(file.length, start + stride * height);
  return {
    width,
    height,
    depth,
    at(x, y) {
      const [b, g, r, a = 255] = file.subarray(start + (height - 1 - y) * stride + (x * depth) / 8).subarray(0, depth / 8);
      return [r, g, b, a];
    },
  };
}

function readTiff(bytes) {
  const file = bufferOf(bytes);
  assert.deepEqual([...file.subarray(0, 4)], [0x49, 0x49, 42, 0]);
  const start = file.readUInt32LE(4);
  const tags = new Map();
  for (let i = 0; i < file.readUInt16LE(start); i++) {
    const at = start + 2 + i * 12;
    const [tag, type, count] = [file.readUInt16LE(at), file.readUInt16LE(at + 2), file.readUInt32LE(at + 4)];
    const size = { 3: 2, 4: 4, 5: 8 }[type];
    const from = size * count <= 4 ? at + 8 : file.readUInt32LE(at + 8);
    assert.equal(from % 2, 0);
    if (tags.size) assert.ok(tag > [...tags.keys()].at(-1), 'tags are in order');
    tags.set(tag, Array.from({ length: count }, (_, n) => (size === 2 ? file.readUInt16LE(from + n * 2) : file.readUInt32LE(from + n * size))));
  }
  const get = (tag) => tags.get(tag)[0];
  assert.deepEqual([tags.get(258), get(262), get(277), get(338)], [[8, 8, 8, 8], 2, 4, 2]);
  const [width, height, compression] = [get(256), get(257), get(259)];
  let pixels = file.subarray(get(273), get(273) + get(279));
  if (compression === 8) pixels = zlib.inflateSync(pixels);
  else assert.equal(compression, 1);
  assert.equal(pixels.length, width * height * 4);
  return { width, height, compression, at: (x, y) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)] };
}

// The images as [{ size, bytes }].
function readIco(bytes) {
  const file = bufferOf(bytes);
  assert.deepEqual([file.readUInt16LE(0), file.readUInt16LE(2)], [0, 1]);
  const count = file.readUInt16LE(4);
  let next = 6 + count * 16;
  const images = Array.from({ length: count }, (_, i) => {
    const entry = file.subarray(6 + i * 16, 22 + i * 16);
    assert.deepEqual([entry[0], entry.readUInt16LE(4), entry.readUInt16LE(6)], [entry[1], 1, 32]);
    const [length, start] = [entry.readUInt32LE(8), entry.readUInt32LE(12)];
    assert.equal(start, next);
    next += length;
    return { size: entry[0] || 256, bytes: file.subarray(start, start + length) };
  });
  assert.equal(next, file.length);
  return images;
}

// The files as [{ name, bytes, date }], from the list at the end, with every
// header and checksum compared.
function readZip(bytes) {
  const file = bufferOf(bytes);
  const end = file.length - 22;
  assert.equal(file.readUInt32LE(end), 0x06054b50);
  const count = file.readUInt16LE(end + 10);
  let at = file.readUInt32LE(end + 16);
  assert.equal(at + file.readUInt32LE(end + 12), end);
  let next = 0;
  const files = Array.from({ length: count }, () => {
    assert.equal(file.readUInt32LE(at), 0x02014b50);
    const [flags, method, time, day, crc] = [file.readUInt16LE(at + 8), file.readUInt16LE(at + 10), file.readUInt16LE(at + 12), file.readUInt16LE(at + 14), file.readUInt32LE(at + 16)];
    const [size, nameLength, start] = [file.readUInt32LE(at + 24), file.readUInt16LE(at + 28), file.readUInt32LE(at + 42)];
    assert.deepEqual([flags, method, file.readUInt32LE(at + 20), start], [0x800, 0, size, next]);
    const name = file.toString('utf8', at + 46, at + 46 + nameLength);
    assert.equal(file.readUInt32LE(start), 0x04034b50);
    assert.ok(file.subarray(start + 4, start + 30).equals(file.subarray(at + 6, at + 32)), 'both headers say the same');
    const from = start + 30 + nameLength;
    assert.equal(file.toString('utf8', start + 30, from), name);
    const content = file.subarray(from, from + size);
    assert.equal(zlib.crc32(content), crc);
    next = from + size;
    at += 46 + nameLength;
    return { name, bytes: content, date: new Date((day >> 9) + 1980, ((day >> 5) & 15) - 1, day & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2) };
  });
  assert.equal(at, end);
  return files;
}

module.exports = { readBmp, readTiff, readIco, readZip };
