'use strict';

// Pictures as encoders write them: the fixtures, and pixels to compare.
const fs = require('node:fs');
const path = require('node:path');
const { readFixture } = require('../helpers.js');

// RGBA pixels with detail in them: gradients, a block and noise, so a crop shows.
function pixels(width, height, seed = 1) {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      const isBlock = x > width * 0.6 && y < height * 0.4;
      data.set([isBlock ? 240 : (x * 255) / width, isBlock ? 40 : (y * 255) / height, ((x + y) * 2 + (s >>> 28)) & 255, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

// A picture of at(x, y) => [red, green, blue], with x and y from 0 to 1.
function drawn(width, height, at) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...at(x / width, y / height), 255], (y * width + x) * 4);
  return { data, width, height };
}

// A smaller copy, each pixel the mean of those it stands for, a little off as in a
// JPEG file of low quality.
function small({ data, width, height }, to) {
  const h = Math.round((height * to) / width);
  const out = new Uint8ClampedArray(to * h * 4).fill(255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < to; x++) {
      const [x0, x1, y0, y1] = [[x, to, width], [x + 1, to, width], [y, h, height], [y + 1, h, height]].map(([n, of, size]) => Math.floor((n * size) / of));
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) sum += data[(v * width + u) * 4 + c];
        out[(y * to + x) * 4 + c] = sum / ((x1 - x0) * (y1 - y0)) + ((x * 7 + y * 13 + c) % 7) - 3;
      }
    }
  }
  return { data: out, width: to, height: h };
}

function crop({ data, width }, left, top, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(data.subarray(((top + y) * width + left) * 4, ((top + y) * width + left + w) * 4), y * w * 4);
  return { data: out, width: w, height: h };
}

// In the middle of black bars.
function boxed(picture, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const [left, top] = [(w - picture.width) >> 1, (h - picture.height) >> 1];
  for (let y = 0; y < picture.height; y++) out.set(picture.data.subarray(y * picture.width * 4, (y + 1) * picture.width * 4), ((top + y) * w + left) * 4);
  return { data: out, width: w, height: h };
}

const files = {
  jpeg: () => readFixture('photo.jpg'),
  progressive: () => readFixture('progressive.jpg'),
  png: () => readFixture('alpha.png'),
  webp: () => readFixture('lossy.webp'),
  gif: () => readFixture('animated.gif'),
  tiff: () => readFixture('picture.tif'),
  // 48 by 32 pixels, with opacity, a P3 color profile, and the camera "SharpCam",
  // the artist "Ann" and the title "Real AVIF". Made by sharp 0.35.6.
  avif: () => new Uint8Array(fs.readFileSync(path.join(__dirname, 'photo.avif'))),
};

module.exports = { pixels, drawn, small, crop, boxed, files };
