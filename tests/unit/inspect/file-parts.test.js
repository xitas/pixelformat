'use strict';

// What takes how much of a file. The parts add up to its size, whatever is in it.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('./images.js');
const HF = require('./heif.js');
const R = require('./real.js');
const { corpus } = require('./corpus.js');
const { FileInfo, FileParts, Formats, HiddenData, PartReader } = require('./reading.js');

const { J, P, T, W } = I;
const SEED = Number(process.env.SEED ?? Date.now() % 1e9);
const SMALL_JPEG = I.concat([0xff, 0xd8, 0xff, 0xdb], new Uint8Array(993), [0xff, 0xd9]);

// As the worker reads a file: only its needed parts.
async function partsOf(data) {
  const blob = new Blob([I.bytes(data)]);
  const { buffer } = await PartReader.readForAnalysis(blob);
  const report = await FileInfo.analyze(buffer);
  const parts = await FileParts.measure(blob, { buffer, report, hidden: await HiddenData.scanHidden(blob) });
  assert.deepEqual(parts.map(({ id }) => id), FileParts.KINDS);
  for (const { size } of parts) assert.ok(Number.isInteger(size) && size >= 0);
  assert.equal(parts.reduce((sum, { size }) => sum + size, 0), blob.size);
  return Object.fromEntries(parts.map(({ id, size }) => [id, size]));
}

const files = () => [...corpus(), ...Object.entries(R.files).map(([name, get]) => ({ name, data: get() }))];

describe('the parts of a file', () => {
  it('add up to its size, for every kind of file', async () => {
    for (const { name, data } of files()) {
      try {
        const parts = await partsOf(data);
        if (R.files[name]) assert.ok(parts.picture > 100 && parts.other < parts.picture, `${name}: ${JSON.stringify(parts)}`);
      } catch (error) {
        if (!(error instanceof Formats.ImageError)) throw new Error(name, { cause: error });
      }
    }
  });

  it(`add up to its size in damaged files too (SEED=${SEED})`, async () => {
    for (const { name, data } of files().filter((file) => file.data.length && file.data.length < 1e5)) {
      for (let i = 1; i <= 8; i++) {
        const damaged = I.mutate(data, SEED + i * 7919 + data.length);
        await partsOf(damaged).catch((error) => {
          if (!(error instanceof Formats.ImageError)) throw new Error(`${name} #${i}`, { cause: error });
        });
      }
    }
  });

  it('JPEG: information without its preview, profile, unknown parts and what follows the end', async () => {
    const exif = J.exif(I.cameraExif({ thumbnail: SMALL_JPEG }));
    const profile = I.concat(...J.icc(I.icc(), 2));
    const unknown = I.jpegSeg(0xe4, new Uint8Array(50));
    const file = I.concat(I.injectJpeg(R.files.jpeg(), [exif, profile, J.com('A note'), unknown]), new Uint8Array(3000).fill(7));
    const plain = await partsOf(R.files.jpeg());
    const parts = await partsOf(file);
    assert.equal(parts.previews, SMALL_JPEG.length);
    assert.equal(parts.information, plain.information + exif.length + J.com('A note').length - SMALL_JPEG.length);
    assert.equal(parts.profile, plain.profile + profile.length);
    assert.equal(parts.other, plain.other + unknown.length + 3000);
    assert.equal(parts.picture, plain.picture);
  });

  it('PNG and WebP: chunk by chunk', async () => {
    const [exif, profile, text] = [P.exif(I.cameraExif()), P.iccp('p', I.icc()), P.text('Comment', 'hi')];
    const png = await partsOf(I.png({ before: [exif, profile, text, I.pngChunk('prVt', new Uint8Array(20))] }));
    assert.deepEqual(png, { picture: I.png().length, previews: 0, information: exif.length + text.length, profile: profile.length, other: 32 });

    const chunk = W.chunk('EXIF', I.cameraExif());
    const webp = await partsOf(W.riff([W.vp8x({ width: 4, height: 4, exif: true }), W.vp8(4, 4), chunk]));
    assert.equal(webp.information, chunk.length);
    assert.equal(webp.other, 0);
  });

  it('GIF, TIFF and HEIC', async () => {
    const [plain, noted] = [await partsOf(I.gif()), await partsOf(I.gif({ comment: 'A note' }))];
    assert.deepEqual([plain.information, noted.information, noted.picture], [0, 10, plain.picture]);

    const profile = I.icc();
    const tiff = await partsOf(I.tiff({
      ifd0: [{ tag: 0x100, type: T.SHORT, value: 10 }, { tag: 0x101, type: T.SHORT, value: 10 }, { tag: 0x10f, type: T.ASCII, value: 'Lumen Works' }, { tag: 0x117, type: T.LONG, value: 300 }, { tag: 0x8773, type: T.UNDEFINED, value: profile }],
      imageData: new Uint8Array(300),
    }));
    assert.equal(tiff.picture, 300);
    assert.equal(tiff.profile, profile.length);
    assert.equal(tiff.information, 12 + 12);

    const [exif, xmp] = [I.cameraExif(), I.xmp()];
    const heic = await partsOf(HF.cameraHeic({ exif, xmp }));
    assert.equal(heic.information, HF.exifItem(exif).length + I.utf8(xmp).length);
    assert.ok(heic.previews > 0 && heic.picture > 0);
  });

  it('stops when it is told to', async () => {
    const png = I.png({ before: Array.from({ length: 3000 }, () => P.text('a', 'b')) });
    const blob = new Blob([png]);
    const { buffer } = await PartReader.readForAnalysis(blob);
    const report = await FileInfo.analyze(buffer);
    const pause = async () => { throw new Formats.ImageError('stopped', 'Stopped.'); };
    await assert.rejects(FileParts.measure(blob, { buffer, report, hidden: {}, pause }), { code: 'stopped' });
  });
});
