'use strict';

// Writes the formats that browsers can't: BMP, ICO and TIFF. Pixels are RGBA, one
// byte each, from the top left, with colors not multiplied by the opacity. Pure.
//
//   bmp(pixels, { hasAlpha })   the bytes of the file; pixels: { width, height, data }
//   ico([{ size, png }])        the same, of PNG files
//   tiff(pixels, deflated, { samples, isPredicted, orientation, icc, resolution })
//                               the same; `deflated` holds the packed pixels, or null.
//                               Those can have 1 to 4 `samples` for each pixel (gray or
//                               RGB, an even number with opacity) and be differences
const Writers = (function build() {
  const PER_METER = 2835; // 72 pixels per inch.

  // 24 bits per pixel, or 32 with `hasAlpha`. Rows go from the bottom up.
  function bmp({ width, height, data }, { hasAlpha = false } = {}) {
    const headerSize = 14 + (hasAlpha ? 108 : 40);
    const stride = hasAlpha ? width * 4 : Math.ceil((width * 3) / 4) * 4;
    const bytes = new Uint8Array(headerSize + stride * height);
    const view = new DataView(bytes.buffer);
    bytes.set([0x42, 0x4d]);
    view.setUint32(2, bytes.length, true);
    view.setUint32(10, headerSize, true);
    view.setUint32(14, headerSize - 14, true);
    view.setInt32(18, width, true);
    view.setInt32(22, height, true);
    view.setUint16(26, 1, true);
    view.setUint16(28, hasAlpha ? 32 : 24, true);
    view.setUint32(30, hasAlpha ? 3 : 0, true);
    view.setUint32(34, stride * height, true);
    view.setInt32(38, PER_METER, true);
    view.setInt32(42, PER_METER, true);
    if (hasAlpha) {
      // Which bits are red, green, blue and opacity, and that the colors are sRGB.
      [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000, 0x73524742].forEach((value, i) => view.setUint32(54 + i * 4, value, true));
    }
    let from = 0;
    for (let y = height - 1; y >= 0; y--) {
      let to = headerSize + y * stride;
      for (let x = 0; x < width; x++, from += 4) {
        bytes[to++] = data[from + 2];
        bytes[to++] = data[from + 1];
        bytes[to++] = data[from];
        if (hasAlpha) bytes[to++] = data[from + 3];
      }
    }
    return bytes;
  }

  // images: [{ size, png }], with PNG files as bytes, of 1 to 256 pixels a side.
  function ico(images) {
    const sorted = [...images].sort((a, b) => a.size - b.size);
    let offset = 6 + sorted.length * 16;
    const bytes = new Uint8Array(sorted.reduce((sum, { png }) => sum + png.length, offset));
    const view = new DataView(bytes.buffer);
    view.setUint16(2, 1, true);
    view.setUint16(4, sorted.length, true);
    sorted.forEach(({ size, png }, i) => {
      const at = 6 + i * 16;
      bytes[at] = bytes[at + 1] = size % 256; // 0 stands for 256.
      view.setUint16(at + 4, 1, true);
      view.setUint16(at + 6, 32, true);
      view.setUint32(at + 8, png.length, true);
      view.setUint32(at + 12, offset, true);
      bytes.set(png, offset);
      offset += png.length;
    });
    return bytes;
  }

  // Baseline TIFF. `deflated` has the pixels as a zlib stream.
  function tiff({ width, height, data }, deflated = null, { samples = 4, isPredicted = false, orientation = 1, icc = null, resolution = null } = {}) {
    const { x, y, isMetric } = resolution ?? { x: 72, y: 72, isMetric: false };
    const pixels = deflated ?? data;
    const [SHORT, LONG, RATIONAL, UNDEFINED] = [3, 4, 5, 7];
    const entries = [
      [256, LONG, 1, width],
      [257, LONG, 1, height],
      [258, SHORT, samples, samples > 2 ? 'bits' : samples === 2 ? 0x80008 : 8],
      [259, SHORT, 1, deflated ? 8 : 1],
      [262, SHORT, 1, samples > 2 ? 2 : 1], // RGB, or gray from black.
      [273, LONG, 1, 'pixels'],
      orientation !== 1 && [274, SHORT, 1, orientation],
      [277, SHORT, 1, samples],
      [278, LONG, 1, height],
      [279, LONG, 1, pixels.length],
      [282, RATIONAL, 1, 'across'],
      [283, RATIONAL, 1, 'down'],
      [284, SHORT, 1, 1],
      [296, SHORT, 1, isMetric ? 3 : 2], // Per centimeter or inch.
      isPredicted && [317, SHORT, 1, 2],
      samples % 2 === 0 && [338, SHORT, 1, 2], // The last sample is opacity, colors are as they are.
      icc && [34675, UNDEFINED, icc.length, 'icc'],
    ].filter(Boolean);
    const bits = 8 + 2 + entries.length * 12 + 4;
    const offsets = { bits, across: bits + 8, down: bits + 16, icc: bits + 24, pixels: bits + 24 + Math.ceil((icc?.length ?? 0) / 2) * 2 };
    const bytes = new Uint8Array(offsets.pixels + pixels.length);
    const view = new DataView(bytes.buffer);
    bytes.set([0x49, 0x49, 42]);
    view.setUint32(4, 8, true);
    view.setUint16(8, entries.length, true);
    entries.forEach(([tag, type, count, value], i) => {
      const at = 10 + i * 12;
      view.setUint16(at, tag, true);
      view.setUint16(at + 2, type, true);
      view.setUint32(at + 4, count, true);
      view.setUint32(at + 8, offsets[value] ?? value, true);
    });
    if (icc) bytes.set(icc, offsets.icc);
    for (let i = 0; i < 4; i++) view.setUint16(bits + i * 2, 8, true);
    for (const [at, value] of [[offsets.across, x], [offsets.down, y]]) {
      view.setUint32(at, Math.round(value * 1000), true);
      view.setUint32(at + 4, 1000, true);
    }
    bytes.set(pixels, offsets.pixels);
    return bytes;
  }

  return { bmp, ico, tiff, source: `const Writers = (${build})();` };
})();
