'use strict';

// Picture and camera in words, and what would make a file smaller.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('./images.js');
const HF = require('./heif.js');
const { FileInfo, PhotoDetails } = require('./reading.js');

const { J, T, W } = I;
const analyze = (data) => FileInfo.analyze(Uint8Array.from(data).buffer);
const rows = async (data) => Object.fromEntries(PhotoDetails.rows(await analyze(data)).map(({ name, value }) => [name, value]));

describe('names and dates', () => {
  it('names the camera once, with the brand as people write it', () => {
    for (const [make, model, name] of [
      ['NIKON CORPORATION', 'NIKON D850', 'Nikon D850'], ['Canon', 'Canon EOS R5', 'Canon EOS R5'], ['SONY', 'ILCE-7M3', 'Sony ILCE-7M3'],
      ['OLYMPUS IMAGING CORP.', 'E-M5', 'Olympus E-M5'], ['EASTMAN KODAK COMPANY', 'KODAK EASYSHARE C613', 'Kodak EASYSHARE C613'], ['Apple', 'iPhone 15 Pro', 'Apple iPhone 15 Pro'],
      ['LEICA CAMERA AG', 'LEICA Q2', 'Leica Q2'], ['FUJIFILM', 'X-T5', 'Fujifilm X-T5'], ['PENTAX', 'PENTAX', 'Pentax'], ['Acme Optical Co., Ltd.', 'Z1', 'Acme Z1'],
      ['TestCam', 'TestCam Model 7', 'TestCam Model 7'], ['Canon', undefined, 'Canon'], [undefined, 'X100', 'X100'], [undefined, undefined, ''],
    ]) assert.equal(PhotoDetails.cameraName(make, model), name, `${make} + ${model}`);
  });

  it('writes dates as people do, and leaves alone what is none', () => {
    for (const [text, words] of [
      ['2026-06-21 18:42:10 (time zone unknown)', '21 June 2026, 18:42:10'], ['2026-06-21 18:42:10.123 (UTC+02:00)', '21 June 2026, 18:42:10 (UTC+02:00)'],
      ['2026-06-01', '1 June 2026'], ['2026-06-21T18:42Z', '21 June 2026, 18:42 (UTC)'], ['2026-06-21 18:42:10 UTC', '21 June 2026, 18:42:10 (UTC)'],
      ['2026-13-21', '2026-13-21'], ['summer', 'summer'],
    ]) assert.equal(PhotoDetails.dateInWords(text), words);
  });
});

describe('picture and camera', () => {
  it('has every value of a photo', async () => {
    assert.deepEqual(await rows(I.jpeg([J.exif(I.cameraExif({ orientation: 6 })), ...J.icc(I.icc(), 1), J.dqt(90), J.sof(0xc0, 4000, 3000)])), {
      Camera: 'TestCam Model 7', Lens: 'LensCo 24-70mm', Exposure: '1/250 s, f/2.8, −0.67 EV', 'Focal length': '50 mm (75 mm in 35 mm equiv.)', ISO: '400', Flash: 'Fired, auto mode',
      Taken: '6 May 2024, 07:08:09 (UTC+02:00)', 'Last changed': '6 May 2024, 07:08:09', Size: '3000 × 4000 pixels, 12.0 megapixels', 'Color profile': 'Example Test RGB',
      Bits: '24-bit (8 bits × 3 channels)', 'JPEG quality': 'About 90 of 100, estimated',
    });
  });

  it('leaves out what a file does not say', async () => {
    assert.deepEqual(await rows(I.jpeg([J.com('only a note')])), {});
    assert.deepEqual(await rows(W.riff([W.vp8l(17, 9, true)])), { Size: '17 × 9 pixels', Bits: '32-bit (8 bits × 4 channels, RGBA)', Transparency: 'Yes' });
    assert.equal((await rows(I.gif({ loop: 0, frames: [{ delay: 10 }, { delay: 20 }] }))).Animation, '2 pictures, 0.3 s, repeats without end');
  });

  it('gives the sides as the picture is shown', async () => {
    const sides = async (data) => PhotoDetails.sides(await analyze(data));
    const props = (...more) => HF.heif({ items: [{ id: 1, type: 'hvc1', data: HF.placeholder(), props: [HF.prop.ispe(40, 30), ...more] }] });
    assert.deepEqual(await sides(props()), { width: 40, height: 30 });
    assert.deepEqual(await sides(props(HF.prop.irot(1))), { width: 30, height: 40 });
    assert.deepEqual(await sides(props(HF.prop.irot(2))), { width: 40, height: 30 });
    assert.equal(await sides(I.jpeg([J.com('no frame')])), null);
  });
});

describe('what would help', () => {
  const parts = (picture, information = 0) => [{ id: 'picture', size: picture }, { id: 'previews', size: 0 }, { id: 'information', size: information }, { id: 'profile', size: 0 }, { id: 'other', size: 0 }];
  const tools = async (data, sizes) => PhotoDetails.advice(await analyze(data), sizes).map(({ tool }) => tool);
  const photo = (quality, width, height) => I.jpeg([J.dqt(quality), J.sof(0xc0, width, height)]);

  it('is about what the file really has', async () => {
    const [size, quality, information] = PhotoDetails.advice(await analyze(photo(92, 6000, 4000)), parts(8e6, 1.2e6));
    assert.deepEqual(size, { text: 'The picture has 6000 × 4000 pixels, which is more than most screens show. Fewer pixels make a smaller file.', tool: 'resize' });
    assert.deepEqual(quality, { text: 'Most of the file is the picture itself. A lower quality can make it smaller.', tool: 'compress' });
    assert.deepEqual(information, { text: 'Hidden information and small previews take 1.2 MB. Compress leaves them out.', tool: 'compress' });
  });

  it('is left out where it would not help', async () => {
    assert.deepEqual(await tools(photo(40, 800, 600), parts(1e5)), []);
    assert.deepEqual(await tools(photo(92, 800, 600), parts(1e5, 1e3)), ['compress']);
    assert.deepEqual(await tools(I.tiff({ ifd0: [{ tag: 0x100, type: T.SHORT, value: 4000 }, { tag: 0x101, type: T.SHORT, value: 3000 }] }), parts(3e7)), ['resize']);
    assert.deepEqual(await tools(I.gif(), parts(1e5)), []);
  });
});
