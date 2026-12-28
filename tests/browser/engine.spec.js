'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
const { readBmp, readTiff, readIco } = require('../read-images.js');
const { loadScripts } = require('../unit/helpers.js');
const { chunk, png, picture, tiffFile, ASCII, SHORT, LONG } = require('../../tools/make-fixtures.js');

const ROOT = path.join(__dirname, '..', '..');
const FILE_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const { Formats, Metadata } = loadScripts(['SvgFile', 'Formats', 'Metadata']);
const fixture = (name) => fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', name)).toString('base64');

const [RED, GREEN, BLUE, YELLOW, CLEAR, WHITE] = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255], [0, 0, 0, 0], [255, 255, 255, 255]];
const QUARTERS = [RED, GREEN, BLUE, YELLOW];

// For its traces, Playwright reads the blob: addresses of the page, which the policy
// blocks with an error.
test.use({ trace: 'off' });

// Helpers for the page itself. Nothing may leave the device or go wrong.
test.beforeEach(async ({ page, baseURL }) => {
  page.problems = [];
  page.on('pageerror', (error) => page.problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && page.problems.push(message.text()));
  page.context().on('request', (request) => {
    if (![baseURL, 'blob:', 'file:'].some((start) => request.url().startsWith(start))) page.problems.push(request.url());
  });
  await page.addInitScript(() => {
    window.fileOf = (base64, name = 'x') => new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name);
    window.base64Of = async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = '';
      for (let at = 0; at < bytes.length; at += 30_000) text += String.fromCharCode(...bytes.subarray(at, at + 30_000));
      return btoa(text);
    };
    // The colors in the middle of the four quarters.
    window.quartersOf = (image, width = image.width, height = image.height) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return [[1, 1], [3, 1], [1, 3], [3, 3]].map(([x, y]) => [...context.getImageData((x * width) / 4, (y * height) / 4, 1, 1).data]);
    };
    // Converts and returns what can be sent out of the page.
    window.convert = async (base64, format, options, name) => {
      try {
        const { blob, ...result } = await Engine.convert(fileOf(base64, name), format, options);
        let quarters = null;
        if (format !== 'tiff') quarters = quartersOf(await createImageBitmap(blob));
        return { ...result, type: blob.type, quarters, base64: await base64Of(blob) };
      } catch (error) {
        return { code: error.code, message: error.message };
      }
    };
  });
});

test.afterEach(({ page }) => expect(page.problems).toEqual([]));

const convert = (page, name, format, options) => page.evaluate((all) => convert(...all), [fixture(name), format, options, name]);

function expectColors(actual, expected, tolerance, message) {
  const isClose = actual.every((color, i) => color.every((value, part) => Math.abs(value - expected[i][part]) <= tolerance));
  expect(isClose, `${message}: ${JSON.stringify(actual)}`).toBe(true);
}

test('opens every fixture, upright, in the worker', async ({ page, browserName }) => {
  await page.goto('');
  const readable = await page.evaluate(() => Support.readable());
  const writable = await page.evaluate(() => Support.writable());
  test.info().annotations.push({ type: 'support', description: JSON.stringify({ readable, writable }) });
  if (process.env.SHOW_SUPPORT) console.log(browserName, JSON.stringify({ readable, writable }));
  expect(readable).toMatchObject({ webp: true, avif: true });
  expect(writable).toMatchObject({ webp: true });

  const turned = [BLUE, RED, YELLOW, GREEN];
  const withClear = [RED, GREEN, BLUE, CLEAR];
  for (const [name, size, colors] of [
    ['alpha.png', [32, 16], withClear], ['photo.jpg', [16, 32], turned], ['progressive.jpg', [32, 16], QUARTERS], ['hostile-exif.jpg', [32, 16], QUARTERS],
    ['animated.gif', [32, 16], QUARTERS], ['lossy.webp', [32, 16], QUARTERS], ['lossless.webp', [32, 16], withClear], ['24-bit.bmp', [32, 16], QUARTERS],
    ['32-bit.bmp', [32, 16], withClear], ['sizes.ico', [48, 48], QUARTERS], ['sized.svg', [32, 16], QUARTERS], ['unsized.svg', [1024, 512], QUARTERS],
  ]) {
    const result = await convert(page, name, 'png');
    expect(result, name).toMatchObject({ width: size[0], height: size[1], type: 'image/png', isInWorker: true, name: name.replace(/\.\w+$/, '.png') });
    expectColors(result.quarters, colors, 4, name);
    expect(result.notes.map(({ code }) => code), name).toEqual(name === 'animated.gif' ? ['animated'] : []);
  }

  // Its name can't be read, so it may have other colors.
  const other = await page.evaluate((base64) => convert(base64, 'webp'), png(picture(), chunk('iCCP', Buffer.from('Display P3\0\0damaged'))).toString('base64'));
  expect(other.notes?.map(({ code }) => code)).toEqual(['color-profile']);

  const tiff = await convert(page, 'picture.tif', 'png');
  expectColors(tiff.quarters, QUARTERS, 0, 'TIFF');
  expect(tiff).toMatchObject({ isInWorker: true, notes: [], original: { type: 'tiff', width: 32, height: 16, hasTransparency: false } });
  const pages = await convert(page, 'tiff-pages.tif', 'png');
  expect(pages.notes).toEqual([{ code: 'pages', text: 'Page 1 of 5. The other pages were not converted.' }]);
  expect(await convert(page, 'tiff-turned.tif', 'png')).toMatchObject({ width: 21, height: 35, notes: [], isInWorker: true });
  expect(await convert(page, 'tiff-rgba-deflate.tif', 'png')).toMatchObject({ original: { hasTransparency: true } });
  const main = [[256, SHORT, [1]], [257, SHORT, [1]], [258, SHORT, [8]], [262, SHORT, [1]], [273, LONG, [0]], [279, LONG, [1]], [0x8773, ASCII, 'Some colors']];
  const profiled = await page.evaluate((base64) => convert(base64, 'png'), tiffFile({ main }, { pixelData: Buffer.from([90]) }).toString('base64'));
  expect(profiled.notes).toEqual([{ code: 'color-profile', text: 'This image had a color profile, which can’t be used yet. Its colors may look different.' }]);
  const cut = await convert(page, 'truncated.jpg', 'png');
  if (cut.code) expect(cut).toEqual({ code: 'damaged', message: 'This JPEG file is damaged and can’t be opened.' });
  else expect(cut.notes.map(({ code }) => code)).toEqual(['cut-off']);
  // The first three are wide and say that they have to be turned. Browsers don't do
  // that for WebP.
  for (const [type, size] of [['jpeg', [8, 16]], ['png', [1, 2]], ['webp', [1, 2]], ['avif', [2, 2]], ...(readable.jxl ? [['jxl', [2, 2]]] : [])]) {
    const { width, height, notes, metadata } = await page.evaluate((name) => convert(Support.SAMPLES[name], 'png'), type);
    expect([width, height], type).toEqual(size);
    expect(notes.map(({ code }) => code), type).toEqual(type === 'webp' ? ['orientation'] : []);
    if (type === 'webp') expect(metadata.orientation).toBe(6);
  }
});

test('opens HEIC where the browser can, and says what to do elsewhere', async ({ page }) => {
  await page.goto('');
  const convertSample = () => page.evaluate(() => convert(Support.SAMPLES.heic, 'png', {}, 'IMG_1.HEIC'));
  const opened = { type: 'image/png', name: 'IMG_1.png', width: 64, height: 64, original: { type: 'heic' }, notes: [] };
  if (await page.evaluate(() => Support.canOpen('heic'))) {
    expect(await convertSample()).toMatchObject(opened);
    return;
  }
  expect(await convertSample()).toEqual({
    code: 'unsupported',
    message: 'This browser can’t open HEIC photos. Open this page in Safari 17 or later, or export the photo as JPEG first. On an iPhone, Settings > Camera > Formats > Most Compatible makes new photos JPEG.',
  });
  await expect(page.locator('#can-open')).toContainText('PNG');
  await expect(page.locator('#can-open')).not.toContainText('HEIC');

  // As in a browser that can, but only on the page and with an <img>.
  await page.addInitScript(() => {
    const picture = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
    const png = new Blob([Uint8Array.from(atob(picture.toDataURL().split(',')[1]), (char) => char.charCodeAt(0))], { type: 'image/png' });
    const create = URL.createObjectURL;
    URL.createObjectURL = (blob) => create.call(URL, blob.type === 'image/heic' ? png : blob);
  });
  await page.reload();
  await expect(page.locator('#can-open')).toContainText('HEIC');
  expect(await convertSample()).toMatchObject({ ...opened, isInWorker: false });
});

test('saves every format, without hidden information', async ({ page }) => {
  await page.goto('');
  const writable = await page.evaluate(() => Support.writable());
  const flat = [RED, GREEN, BLUE, WHITE];
  const clear = [RED, GREEN, BLUE, CLEAR];
  const decode = (result) => new Uint8Array(Buffer.from(result.base64, 'base64'));
  const quarters = ({ at }) => [at(8, 4), at(24, 4), at(8, 12), at(24, 12)];

  for (const [format, options, colors, tolerance] of [
    ['png', {}, clear, 0], ['jpeg', { quality: 0.95 }, flat, 12], ['jpeg', { background: '#0f0' }, [RED, GREEN, BLUE, GREEN], 12], ['webp', {}, clear, 25],
    ['webp', { lossless: true }, clear, 0], ['avif', {}, clear, 25], ['bmp', {}, flat, 0], ['bmp', { hasAlpha: true }, clear, 0],
    ['tiff', {}, clear, 0], ['tiff', { compress: false }, clear, 0],
  ]) {
    const name = `${format} ${JSON.stringify(options)}`;
    const result = await convert(page, 'alpha.png', format, options);
    if (!writable[format] || (options.lossless && !writable.webpLossless)) {
      expect(result.code, name).toBe('unsupported');
      continue;
    }
    expect(result, name).toMatchObject({ width: 32, height: 16, type: Formats.TYPES[format].mime });
    if (format === 'bmp') result.quarters = quarters(readBmp(decode(result)));
    if (format === 'tiff') result.quarters = quarters(readTiff(decode(result)));
    expectColors(result.quarters, colors, tolerance, name);

    const photo = await convert(page, 'photo.jpg', format, options);
    expect([result.original.hasTransparency, photo.original.hasTransparency], name).toEqual([true, false]);
    expect(photo.removed, name).toEqual(['location', 'camera', 'date', 'software', 'exif']);
    const bytes = decode(photo);
    expect(Formats.detect(bytes).type).toBe(format);
    // Some browsers say that the colors are sRGB.
    expect(Metadata.kinds(Metadata.read(bytes, format)).filter((kind) => kind !== 'icc'), name).toEqual([]);
    expect(Buffer.from(bytes).toString('latin1')).not.toMatch(/Fixture|Camera 1|2023:06/);
  }

  const icon = await convert(page, 'alpha.png', 'ico', { sizes: [32, 16, 256] });
  expect([icon.width, icon.height]).toEqual([256, 256]);
  const images = readIco(decode(icon));
  expect(images.map(({ size, bytes }) => [size, Formats.dimensions(bytes, 'png')])).toEqual([16, 32, 256].map((size) => [size, { width: size, height: size }]));
  // The picture is wide, so there is nothing above and below it.
  const corner = await page.evaluate(async (base64) => quartersOf(await createImageBitmap(fileOf(base64)), 4, 4), images[1].bytes.toString('base64'));
  expect(corner).toEqual([CLEAR, CLEAR, CLEAR, CLEAR]);
});

test('turns, shrinks and limits images', async ({ page }) => {
  await page.goto('');

  await test.step('turns by itself as the browser does', async () => {
    // The second file has the same pixels and says nothing about turning.
    const results = await page.evaluate(async ([photo, plain]) => {
      const bytes = new Uint8Array(await fileOf(photo).arrayBuffer());
      const at = bytes.findIndex((_, i) => bytes[i] === 0x12 && bytes[i + 1] === 1 && bytes[i + 2] === 3 && bytes[i + 3] === 0) + 8;
      const unturned = await createImageBitmap(fileOf(plain));
      const all = [];
      for (let orientation = 2; orientation <= 8; orientation++) {
        bytes[at] = orientation;
        const { image, width, height } = await Decode.open(new Blob([bytes]), bytes, 'jpeg', orientation);
        all.push({ orientation, size: [width, height], own: quartersOf(Decode.turn(unturned, 32, 16, orientation)), browser: quartersOf(image) });
      }
      return all;
    }, [fixture('photo.jpg'), fixture('progressive.jpg')]);
    for (const { orientation, size, own, browser } of results) {
      expect(size).toEqual(orientation >= 5 ? [16, 32] : [32, 16]);
      expectColors(own, browser, 4, `orientation ${orientation}`);
    }
  });

  await test.step('every pixel counts when shrinking', async () => {
    const results = await page.evaluate(async () => {
      // Fine stripes, which have to become an even gray.
      const canvas = Support.makeCanvas(640, 64);
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 640, 64);
      context.fillStyle = '#000';
      for (let x = 0; x < 640; x += 2) context.fillRect(x, 0, 1, 64);
      const source = { image: canvas, width: 640, height: 64 };
      const result = {};
      for (const kind of ['draw', 'halve']) {
        const target = Support.makeCanvas(47, 5).getContext('2d');
        await Resize[kind](target, source, 47, 5);
        const { data } = target.getImageData(1, 2, 45, 1);
        const values = Array.from({ length: 45 }, (_, i) => data[i * 4]);
        result[kind] = [Math.min(...values), Math.max(...values)];
      }
      return result;
    });
    for (const [low, high] of Object.values(results)) {
      expect(low).toBeGreaterThan(100);
      expect(high).toBeLessThan(156);
    }
    const small = await convert(page, 'unsized.svg', 'png', { resize: { width: 100, height: 100 } });
    const thumbnail = await page.evaluate(async (base64) => {
      const { thumbnail: blob } = await Engine.convert(fileOf(base64), 'jpeg', { thumbnail: 8 });
      const { width, height } = await createImageBitmap(blob);
      return [blob.type, width, height];
    }, fixture('photo.jpg'));
    expect(thumbnail).toEqual(['image/png', 4, 8]);
    expect([small.width, small.height]).toEqual([100, 50]);
    expectColors(small.quarters, QUARTERS, 2, 'small');
  });

  await test.step('says what is too large, instead of saving nothing', async () => {
    expect(await convert(page, 'alpha.png', 'png', { resize: { width: 200_000, upscale: true } })).toMatchObject({ code: 'too-many-pixels', message: expect.stringContaining('200000 × 100000 pixels is too large for this browser, which allows') });
    const huge = await page.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      new DataView(bytes.buffer).setUint32(16, 60_000);
      new DataView(bytes.buffer).setUint32(20, 60_000);
      return Engine.convert(new File([bytes], 'x'), 'png').catch(({ code }) => code);
    }, fixture('alpha.png'));
    expect(huge).toBe('too-many-pixels');
  });
});

test('SVG files run nothing and load nothing', async ({ page }) => {
  await page.goto('');
  const outside = 'https://outside.example';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="32" height="16" onload="document.title='run'">
    <style>@import "${outside}/a.css"; @font-face { font-family: x; src: url(${outside}/x.woff2) } text { font-family: x }</style>
    <script>top.document.title = 'run'; fetch('${outside}/script')</script><script href="${outside}/b.js"/>
    <image href="${outside}/c.png" width="9" height="9"/><image xlink:href="${outside}/d.png" width="9" height="9"/><use href="${outside}/e.svg#a"/>
    <path fill="#f00" d="M0 0h32v16H0z"/><text>x</text></svg>`;
  const result = await page.evaluate((text) => convert(btoa(text), 'png'), svg);
  expectColors(result.quarters.slice(1), [RED, RED, RED], 0, 'SVG');
  expect(await page.title()).toBe('PixelStudio');
  const web = await page.evaluate((text) => convert(btoa(text), 'png'), '<svg width="8" height="8"><foreignObject width="8" height="8"><p xmlns="http://www.w3.org/1999/xhtml">x</p></foreignObject></svg>');
  if (web.code) expect(web.message).toContain('parts of a web page');
});

test('works from a file, on the page without a worker, and with no network in it', async ({ page }) => {
  await page.goto(FILE_URL);
  const fromFile = await convert(page, 'photo.jpg', 'webp');
  expect(fromFile).toMatchObject({ isInWorker: true, width: 16, height: 32, type: 'image/webp' });

  const reachable = await page.evaluate(() => {
    const check = `;postMessage({ names: ['fetch', 'importScripts', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'Worker', 'caches', 'indexedDB'].filter((name) => name in self) });`;
    const worker = new Worker(URL.createObjectURL(new Blob([Engine.workerCode() + check])));
    return new Promise((resolve) => (worker.onmessage = ({ data }) => data.names && resolve(data.names)));
  });
  expect(reachable).toEqual([]);

  await page.addInitScript(() => delete window.Worker);
  await page.reload();
  const onPage = await convert(page, 'photo.jpg', 'jpeg', { quality: 1 });
  expect(onPage).toMatchObject({ isInWorker: false, width: 16, height: 32 });
  expectColors(onPage.quarters, [BLUE, RED, YELLOW, GREEN], 6, 'on the page');
});
