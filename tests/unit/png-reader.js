'use strict';

// Reads PNG files for the tests, on its own: slowly, by the rules of the format.
//
//   samples(bytes)   the bytes of all rows, without filters
//   pixels(bytes)    { width, height, data }: RGBA, for up to 8 bits
const zlib = require('node:zlib');
const { loadScripts } = require('./helpers.js');

const { Formats } = loadScripts(['SvgFile', 'Formats']);
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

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
  if (at !== data.length) throw new Error(`${data.length} bytes instead of ${at}`);
  return Buffer.concat(rows);
}

function pixels(bytes) {
  const part = (wanted) => {
    const found = Formats.parts(bytes, 'png').find(({ id }) => id === wanted);
    return found && Buffer.from(bytes.subarray(found.start, found.end));
  };
  const header = part('IHDR');
  const [width, height, depth, color, interlaced] = [header.readUInt32BE(0), header.readUInt32BE(4), header[8], header[9], header[12]];
  const [palette, clear, rows] = [part('PLTE'), part('tRNS'), samples(bytes)];
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  const data = Buffer.alloc(width * height * 4);
  let start = 0; // Of the row, in bits.
  for (const [left, top, dx, dy] of interlaced ? PASSES : [[0, 0, 1, 1]]) {
    for (let y = top; y < height && left < width; y += dy) {
      let at = start;
      for (let x = left; x < width; x += dx) {
        const values = Array.from({ length: channels }, () => {
          let value = 0;
          for (let i = 0; i < depth; i++, at++) value = value * 2 + ((rows[at >> 3] >> (7 - (at & 7))) & 1);
          return value;
        });
        const isClear = clear && color !== 3 && values.every((value, i) => value === clear.readUInt16BE(i * 2));
        const full = values.map((value) => (value * 255) / (2 ** depth - 1));
        const [r, g, b, a] = {
          0: () => [full[0], full[0], full[0], isClear ? 0 : 255],
          2: () => [...values, isClear ? 0 : 255],
          3: () => [...palette.subarray(values[0] * 3, values[0] * 3 + 3), clear?.[values[0]] ?? 255],
          4: () => [values[0], values[0], values[0], values[1]],
          6: () => values,
        }[color]();
        data.set([r, g, b, a], (y * width + x) * 4);
      }
      start = Math.ceil(at / 8) * 8;
    }
  }
  return { width, height, data };
}

module.exports = { samples, pixels };
