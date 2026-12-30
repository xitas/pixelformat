'use strict';

// Everything about one file in one go, as the worker and the page do it.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('./images.js');
const HF = require('./heif.js');
const R = require('./real.js');
const { corpus } = require('./corpus.js');
const { FileInfo, FileParts, Formats, PartReader, PhotoReader } = require('./reading.js');

const { J } = I;
const SMALL = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9);

// createImageBitmap and a canvas, stood in for. The canvas tells how it was drawn on.
function fakeScope() {
  const seen = { decoded: 0, closed: 0, copies: [] };
  return {
    seen, Blob,
    createImageBitmap: async (blob) => {
      seen.decoded++;
      return { ...R.small(R.pixels(300, 200), 64), close: () => void seen.closed++, blob };
    },
    OffscreenCanvas: class {
      constructor(width, height) { Object.assign(this, { width, height }); }
      getContext() {
        return { drawImage: (bitmap) => { this.bitmap = bitmap; }, getImageData: () => ({ data: this.bitmap.data }), setTransform: (...turn) => { this.turn = turn; } };
      }
      async convertToBlob() {
        seen.copies.push([this.width, this.height, this.turn.slice(0, 4).join(' ')]);
        return new Blob(['copy']);
      }
    },
  };
}

describe('reading one file', () => {
  it('gives the report, the hidden data, the parts and the previews', async () => {
    const file = new Blob([I.jpeg([J.exif(I.cameraExif({ thumbnail: SMALL })), J.sof(0xc0, 300, 200)]), 'after the end']);
    const { report, hidden, parts, previews, thumbnail, bytesRead } = await PhotoReader.readHere(file);
    assert.equal(report.exif.fields.make, 'TestCam');
    assert.deepEqual(report.thumbnails, [{ source: 'EXIF' }], 'without the bytes');
    assert.equal(hidden.trailing.size, 13);
    assert.deepEqual(parts.map(({ id }) => id), FileParts.KINDS);
    assert.deepEqual(previews.map(({ source, same, blob }) => [source, same, blob.size, blob.type]), [['EXIF', null, 4, 'image/jpeg']]);
    assert.equal(thumbnail, null);
    assert.ok(bytesRead <= file.size);
    structuredClone({ report, hidden, parts, previews }); // As from a worker.
  });

  it('opens the picture once, and only when something needs it', async () => {
    const photo = new Blob([I.jpeg([J.exif(I.cameraExif({ thumbnail: SMALL })), J.sof(0xc0, 300, 200)])]);
    const scope = fakeScope();
    const { previews, thumbnail } = await PhotoReader.readHere(photo, { scope, side: 32 });
    assert.equal(previews[0].same, true);
    assert.equal(await thumbnail.text(), 'copy');
    assert.deepEqual([scope.seen.decoded, scope.seen.closed], [2, 2], 'the picture and its preview');
    const plain = fakeScope();
    await PhotoReader.readHere(new Blob([I.png()]), { scope: plain });
    assert.equal(plain.seen.decoded, 0);
  });

  it('makes an upright small copy', async () => {
    const copy = async (orientation, file = I.jpeg([J.exif(I.cameraExif({ orientation })), J.sof()])) => {
      const scope = fakeScope();
      await PhotoReader.readHere(new Blob([file]), { scope, side: 32 });
      return scope.seen.copies[0];
    };
    assert.deepEqual(await copy(1), [32, 22, '1 0 0 1']);
    assert.deepEqual(await copy(3), [32, 22, '-1 0 0 -1']);
    assert.deepEqual(await copy(6), [22, 32, '0 1 -1 0']);
    assert.deepEqual(await copy(8), [22, 32, '0 -1 1 0']);
    assert.deepEqual(await copy(0, HF.cameraHeic({ exif: I.cameraExif({ orientation: 6 }) })), [32, 22, '1 0 0 1'], 'these are turned as they are opened');
  });

  it('refuses in plain words what is empty, too large or no image', async () => {
    await assert.rejects(PhotoReader.readHere(new Blob([])), { code: 'empty', message: 'This file is empty.' });
    await assert.rejects(PhotoReader.readHere({ size: PartReader.MAX_FILE_SIZE + 1 }), { code: 'too-large' });
    await assert.rejects(PhotoReader.readHere(new Blob(['just some text here'])), { code: 'unknown' });
  });

  it('says the same as reading the whole file at once', async () => {
    for (const { name, data } of corpus()) {
      let whole;
      try {
        whole = await FileInfo.analyze(Uint8Array.from(data).buffer);
      } catch {
        continue;
      }
      const { report } = await PhotoReader.readHere(new Blob([data]));
      assert.deepEqual([report.width, report.height, report.gps, report.exif, report.xmp, report.iptc, report.icc], [whole.width, whole.height, whole.gps, whole.exif, whole.xmp, whole.iptc, whole.icc], name);
    }
  });

  it('can be stopped between its steps', async () => {
    let steps = 0;
    const pause = async () => {
      if (++steps > 1) throw new Formats.ImageError('stopped', 'Stopped.');
    };
    await assert.rejects(PhotoReader.readHere(new Blob([I.png()]), { pause }), { code: 'stopped' });
  });

  it('has a worker that holds all it needs, and no way to the network', async () => {
    const answers = [];
    const scope = { postMessage: (answer) => answers.push(answer), fetch() {}, Blob };
    new Function('self', 'createImageBitmap', 'OffscreenCanvas', PhotoReader.workerCode())(scope, async () => { throw new Error(); }, fakeScope().OffscreenCanvas);
    assert.equal('fetch' in scope, false);
    await scope.onmessage({ data: { id: 1, job: { file: new Blob([I.jpeg([J.exif(I.cameraExif()), J.sof()])]), side: 0 } } });
    await scope.onmessage({ data: { id: 2, job: { file: new Blob([]), side: 0 } } });
    assert.equal(answers.find(({ id }) => id === 1).result.report.gps.latitude, 48.8583);
    assert.deepEqual(answers.find(({ id }) => id === 2).error, { code: 'empty', message: 'This file is empty.', isKnown: true });
  });
});
