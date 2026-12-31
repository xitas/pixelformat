'use strict';

// Looks for the made-up details of rich.js in the bytes of a file, without any reader of
// the app: as text in several encodings, as numbers, in compressed text and in digits.
const zlib = require('node:zlib');
const X = require('./rich.js');

const rational = (values, le) => {
  const bytes = Buffer.alloc(values.length * 8);
  values.flat().forEach((value, i) => (le ? bytes.writeUInt32LE(value, i * 4) : bytes.writeUInt32BE(value, i * 4)));
  return bytes;
};
const inEveryForm = (text) => [Buffer.from(text, 'utf8'), Buffer.from(text, 'utf16le'), Buffer.from(text, 'utf16le').swap16()];

const TRACES = {
  names: [X.NAME, X.SERIAL, 'mira@example.com', ...Object.values(X.IDS), 'DerivedFrom', 'xmpMM:History'].flatMap(inEveryForm),
  location: [
    ...[X.TOWN, '46,36.192', '7,54.522', '46/1, 36/1', '46.6032', '7.9087', 'Old pier'].flatMap(inEveryForm),
    ...[true, false].flatMap((le) => [rational(X.LATITUDE, le), rational(X.LONGITUDE, le)]),
  ],
  dates: ['2026:06:2', '2026-06-2', '20260621', '184210'].flatMap(inEveryForm),
  camera: [X.CAMERA, X.PROGRAM, 'Workstation 3'].flatMap(inEveryForm),
  text: [X.NOTE].flatMap(inEveryForm),
  trailing: [Buffer.from('something else')],
};

// The file, and all that is packed in it.
function layers(bytes) {
  const file = Buffer.from(bytes);
  const found = [file];
  if (file.toString('latin1', 1, 4) !== 'PNG') return found;
  for (let at = 8; at + 12 <= file.length; ) {
    const [size, id] = [file.readUInt32BE(at), file.toString('latin1', at + 4, at + 8)];
    const data = file.subarray(at + 8, at + 8 + size);
    if (id === 'zTXt') found.push(zlib.inflateSync(data.subarray(data.indexOf(0) + 2)));
    if (id === 'iTXt' && data[data.indexOf(0) + 1] === 1) found.push(zlib.inflateSync(data.subarray(data.indexOf(0, data.indexOf(0, data.indexOf(0) + 3) + 1) + 1)));
    const text = data.toString('latin1');
    if (id === 'tEXt' && text.startsWith('Raw profile')) found.push(Buffer.from(text.split('\n').slice(3).join(''), 'hex'));
    at += 12 + size;
  }
  return found;
}

// The groups that left something in these bytes.
function tracesIn(bytes) {
  const all = layers(bytes);
  return Object.keys(TRACES).filter((group) => TRACES[group].some((trace) => all.some((layer) => layer.includes(trace))));
}

module.exports = { tracesIn };
