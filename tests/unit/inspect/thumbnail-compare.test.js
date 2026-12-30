'use strict';

// Does an embedded thumbnail show the same picture as the image?
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('./images.js');
const R = require('./real.js');
const X = require('./reading.js').Previews;

const W = 300;
const H = 200;
const main = () => R.pixels(W, H);

// The signature of a small copy, as a thumbnail or as the image is compared.
const signatureOf = (picture, width = 160) => {
  const { data, width: w, height: h } = R.small(picture, width);
  return X.signature(data, w, h);
};

describe('thumbnail comparison', () => {
  it('a thumbnail of the image matches it', async () => {
    const r = X.compareSignatures(signatureOf(main(), 128), signatureOf(main()));
    assert.equal(r.same, true, `score ${r.score}`);
  });

  it('a letterboxed thumbnail (bars added to fit 160 × 120) still matches', async () => {
    const { data, width, height } = R.boxed(R.small(main(), 160), 160, 120);
    const r = X.compareSignatures(signatureOf(main(), 128), X.signature(data, width, height));
    assert.equal(r.same, true, `score ${r.score}`);
  });

  it('a picture whose every row is one color (a gradient sky and sea) has no bars, so its thumbnail matches', async () => {
    const mix = (from, to, part) => from.map((v, c) => v + (to[c] - v) * part);
    const scene = () => R.drawn(W, H, (x, y) => {
      if (Math.hypot((x - 0.67) * W, (y - 0.6) * H) < 22) return [255, 217, 138];
      return y < 0.63 ? mix([43, 63, 115], [246, 194, 107], y / 0.63) : mix([47, 93, 124], [16, 40, 59], (y - 0.63) / 0.37);
    });
    const big = signatureOf(scene(), 128);
    assert.ok(Math.abs(big.ratio - 1.5) < 0.02, `nothing trimmed: ${big.ratio}`);
    const r = X.compareSignatures(big, signatureOf(scene(), 160));
    assert.equal(r.same, true, `score ${r.score}`);
  });

  it('a thumbnail made before a crop does not match', async () => {
    const cropped = R.crop(main(), 0, 0, 150, 200);
    const r = X.compareSignatures(signatureOf(cropped, 128), signatureOf(main()));
    assert.equal(r.same, false, `score ${r.score}`);
  });

  it('a thumbnail made before an edit does not match', async () => {
    const edited = main();
    for (let y = 0; y < H; y++) edited.data.fill(20, y * W * 4, (y * W + 140) * 4);
    const r = X.compareSignatures(signatureOf(edited, 128), signatureOf(main()));
    assert.equal(r.same, false, `score ${r.score}`);
  });

  it('a completely different picture does not match', async () => {
    const other = R.drawn(W, H, (x, y) => [255 * y, 255 * (1 - x), 60 * ((x * 9 + y * 5) & 3)]);
    const r = X.compareSignatures(signatureOf(main(), 128), signatureOf(other));
    assert.equal(r.same, false, `score ${r.score}`);
  });

  it('compares flat images by brightness and shape', () => {
    const flat = (v, w, h) => X.signature(new Uint8ClampedArray(w * h * 4).fill(v), w, h);
    assert.equal(X.compareSignatures(flat(100, 30, 20), flat(104, 60, 40)).same, true);
    assert.equal(X.compareSignatures(flat(100, 30, 20), flat(200, 30, 20)).same, false);
    assert.equal(X.compareSignatures(flat(100, 30, 20), flat(100, 20, 30)).same, false);
  });

  it('finds the picture inside matching bars only', () => {
    const w = 20;
    const h = 10;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) for (let x = 5; x < 15; x++) data.fill(((x * 37) ^ (y * 11)) & 255, (y * w + x) * 4, (y * w + x) * 4 + 3);
    assert.deepEqual(X.pictureArea(data, w, h), { left: 5, top: 0, right: 15, bottom: 10 });
    data.fill(255, 0, w * 4 * 2); // a flat top only: not a bar
    assert.equal(X.pictureArea(data, w, h).top, 0);
  });

  it('compares through createImageBitmap where the worker can decode', async () => {
    const orientations = [];
    // createImageBitmap and a canvas, stood in for; images come out 64 pixels wide.
    const scope = {
      Blob,
      createImageBitmap: async (blob, options) => {
        orientations.push(options.imageOrientation);
        const [name] = new TextDecoder().decode(await blob.arrayBuffer()).split(' ');
        if (name !== 'picture') throw new Error('no image');
        return { ...R.small(main(), 64), close() {} };
      },
      OffscreenCanvas: class {
        getContext() {
          return { drawImage: (bitmap) => { this.bitmap = bitmap; }, getImageData: () => ({ data: this.bitmap.data }) };
        }
      },
    };
    const image = new Blob(['picture of the whole']);
    const thumbs = [{ source: 'EXIF', bytes: I.utf8('picture made small') }, { source: 'XMP', bytes: Uint8Array.of(1, 2, 3) }];
    const { compared: result, copy } = await X.lookAt(scope, image, thumbs);
    assert.equal(copy, null);
    assert.deepEqual([result[0].source, result[0].same], ['EXIF', true]);
    assert.deepEqual(result[1], { source: 'XMP', same: null, score: null }, 'bytes that are no image');
    assert.ok(orientations.length === 3 && orientations.every((o) => o === 'none'), 'thumbnails are stored unturned, so the image is decoded unturned');
  });
});
