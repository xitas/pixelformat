'use strict';

const { test, expect } = require('@playwright/test');
const { checkSizes, fixture, largePicture, parts, watch } = require('./parts.js');
const { loadScripts } = require('../unit/helpers.js');
const { readZip } = require('../read-images.js');
const { chunk, picture, png, riff, riffChunk, tiffOf } = require('../../tools/make-fixtures.js');

const { Formats, Metadata, TiffRead } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'TiffRead']);
const file = (name, bytes) => ({ name, mimeType: '', buffer: Buffer.from(bytes) });
const LARGE_TIFF = tiffOf({ width: 400, height: 300, bits: 8, photometric: 2, samples: 3, at: (x, y) => [x & 255, y & 255, (x * y) & 31] });
const ANIMATED_WEBP = riff(riffChunk('VP8X', Buffer.from([2, 0, 0, 0, 15, 0, 0, 7, 0, 0])), riffChunk('ANIM', Buffer.alloc(6)), riffChunk('ANMF', Buffer.alloc(24)));

test.use({ trace: 'off' }); // As in engine.spec.js.

test.beforeEach(({ page, baseURL }) => {
  page.problems = watch(page);
  page.context().on('request', (request) => {
    if (![baseURL, 'blob:'].some((start) => request.url().startsWith(start))) page.problems.push(request.url());
  });
});
test.afterEach(({ page }) => expect(page.problems).toEqual([]));

const quality = (page) => page.getByRole('slider', { name: 'Quality' });
const label = (page) => page.locator('.label-after');
const openTool = (page, name) => page.getByRole('navigation', { name: 'Tools' }).getByRole('link', { name }).click();
const chooseFile = (page, name) => page.locator(`#strip button[aria-label*="${name}"]`).click();

// A picture with a clear corner, saved by the browser with little loss.
async function photo(page, format) {
  const base64 = await page.evaluate(async (type) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 800, height: 600 });
    const context = canvas.getContext('2d');
    for (let i = 0; i < 3000; i++) {
      context.fillStyle = `hsl(${(i * 37) % 360} 60% ${30 + ((i * 7) % 50)}%)`;
      context.fillRect(100 + ((i * 131) % 700), (i * 71) % 600, 40, 25);
    }
    return canvas.toDataURL(`image/${type}`, 0.98).split(',')[1];
  }, format);
  return Buffer.from(base64, 'base64');
}

// { width, height, pixels } as the browser shows a file, with a checksum of the pixels.
const decode = (page, bytes) => page.evaluate(async (base64) => {
  const image = await Support.openImage(new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))]));
  const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, corner: data[3], pixels: Zip.crc32(data) };
}, Buffer.from(bytes).toString('base64'));

test('compresses each format in place: same format, same size, fewer bytes', async ({ page }) => {
  await page.goto('#compress');
  const { add, inState, download } = parts(page);
  const files = [file('a.jpeg', await photo(page, 'jpeg')), file('b.webp', await photo(page, 'webp')), { ...largePicture(), name: 'c.png' }, file('d.tiff', LARGE_TIFF)];
  await add(...files);
  await expect(quality(page)).toHaveValue('75');
  await expect(inState('done')).toHaveCount(4);
  const single = { 'a.jpeg': 'a-compressed.jpg', 'b.webp': 'b-compressed.webp', 'c.png': 'c-compressed.png', 'd.tiff': 'd-compressed.tif' };
  for (const { name, buffer } of files) {
    await chooseFile(page, name);
    await expect(page.locator('#image-name')).toHaveText(name);
    const { type } = Formats.detect(new Uint8Array(buffer));
    await expect(label(page)).toHaveText(new RegExp(`^${Formats.TYPES[type].name} · [\\d.]+ [KM]B · −\\d+%$`));
    await expect.poll(() => page.locator('.compare-after').evaluate(({ naturalWidth }) => naturalWidth), name).toBeGreaterThan(100);
    const result = await download('Download this image');
    expect([result.name, Formats.detect(result.bytes).type, Formats.dimensions(result.bytes, type)]).toEqual([single[name], type, Formats.dimensions(new Uint8Array(buffer), type)]);
    expect(result.bytes.length).toBeLessThan(buffer.length);
    if (type === 'png') expect(await decode(page, result.bytes)).toEqual(await decode(page, buffer));
    if (type === 'webp') expect((await decode(page, result.bytes)).corner).toBe(0);
    if (type === 'tiff') expect(TiffRead.read(result.bytes).data).toEqual(TiffRead.read(new Uint8Array(buffer)).data);
  }
  await expect(page.locator('.strip-side .totals')).toHaveText(/^4 images · [\d.]+ MB → [\d.]+ [KM]B · [\d.]+ MB saved$/);

  await chooseFile(page, 'a.jpeg');
  const before = await label(page).textContent();
  await quality(page).fill('20');
  await expect(label(page)).toHaveText(/^JPEG · /);
  await expect.poll(() => label(page).textContent()).not.toBe(before);
  await page.reload();
  await add(fixture('alpha.png'));
  await expect(quality(page)).toHaveValue('20');
});

test('keeps a file that is small already: the same pixels, upright, and no location left', async ({ page }) => {
  await page.goto('#compress');
  const { add, inState, download } = parts(page);
  const original = fixture('photo.jpg');
  expect(Metadata.read(new Uint8Array(original.buffer), 'jpeg').hasLocation).toBe(true);
  await add(original, fixture('truncated.jpg'));
  await expect(inState('done')).toHaveCount(2);
  await expect(label(page)).toHaveText(/^Already small, kept as it was · \d+ bytes$/);
  await expect(page.getByText('Location, camera, date and software removed')).toBeVisible();
  await expect(page.locator('.strip-side .totals')).toContainText('kept as');
  for (const side of ['before', 'after']) await expect.poll(() => page.locator(`.compare-${side}`).evaluate((node) => [node.naturalWidth, node.naturalHeight])).toEqual([16, 32]);
  const { name, bytes } = await download('Download this image');
  expect(name).toBe('photo-compressed.jpg');
  expect(Metadata.kinds(Metadata.read(bytes, 'jpeg'))).toEqual(['exif']);
  expect(Metadata.read(bytes, 'jpeg')).toMatchObject({ orientation: 6, hasLocation: false, make: null, date: null });
  expect(Buffer.from(bytes).includes('Fixture')).toBe(false);
  const shown = await decode(page, bytes);
  expect(shown).toEqual(await decode(page, original.buffer));
  expect([shown.width, shown.height]).toEqual([16, 32]);
});

test('says when a kept TIFF still has its information', async ({ page }) => {
  await page.goto('#compress');
  const { add, inState } = parts(page);
  // Too small for the packing to be of use.
  const small = tiffOf({ width: 2, height: 2, bits: 8, photometric: 1, samples: 1, at: () => [7], more: [[0x8825, 4, [8]]] });
  await add(file('scan.tif', small), fixture('tiff-turned.tif', 'turned.tif'));
  await expect(inState('done')).toHaveCount(2);
  await expect(label(page)).toHaveText(/^Already small/);
  await expect(page.locator('#image-notes')).toHaveText('Hidden information can’t be removed from TIFF files that are kept. This one still has some.');
  await expect(page.locator('#compress-removed')).toContainText('This one still has some.');
  await chooseFile(page, 'turned.tif');
  for (const side of ['before', 'after']) await expect.poll(() => page.locator(`.compare-${side}`).evaluate((node) => [node.naturalWidth, node.naturalHeight])).toEqual([21, 35]);
});

test('leaves out what can’t be compressed, and offers to open it in Convert', async ({ page }) => {
  await page.goto('#compress');
  const { add, inState, button, download, tiles } = parts(page);
  await add(fixture('photo.jpg', 'a.jpg'), fixture('animated.gif', 'b.gif'), fixture('sized.svg', 'c.svg'), file('d.webp', ANIMATED_WEBP), fixture('sizes.ico', 'e.ico'), fixture('24-bit.bmp', 'f.bmp'), fixture('tiff-pages.tif', 'g.tif'));
  await expect(inState('left-out')).toHaveCount(6);
  await expect(inState('done')).toHaveCount(1);
  await expect(page.locator('#progress')).toBeHidden(); // Nothing failed, so there is nothing to try again.
  await expect(page.locator('.strip-side .totals')).toContainText('6 left out');
  const reasons = { 'c.svg': /^SVG images are made of shapes/, 'd.webp': /^This WebP image is animated/, 'e.ico': /^ICO files/, 'f.bmp': /^BMP images/, 'g.tif': /has 5 pages/, 'b.gif': /^GIF images can’t be compressed without losing/ };
  for (const [name, reason] of Object.entries(reasons)) {
    await chooseFile(page, name);
    await expect(page.locator('.compare-message p'), name).toHaveText(reason);
    await expect(button('Open in Convert')).toBeVisible();
    await expect(button('Download this image')).toBeDisabled();
  }
  const { bytes } = await download('Download all (.zip)');
  expect(readZip(bytes).map(({ name }) => name)).toEqual(['a.jpg']);
  await expect(page.locator('#download-status')).toHaveText('1 image saved in a ZIP file. Left out: b.gif, c.svg, d.webp, e.ico, f.bmp and 1 more.');

  await button('Open in Convert').click();
  await expect(page).toHaveURL(/#convert$/);
  await expect(page.locator('#image-name')).toHaveText('b.gif');
  await expect(label(page)).toHaveText(/^WebP · /);
  await expect(page.locator('#strip :focus')).toHaveAccessibleName(/^b\.gif/);
  await expect(tiles).toHaveCount(7);
});

test('shares the images with Convert, and each tool keeps its results', async ({ page }) => {
  await page.goto('');
  const { add, inState, format, choose } = parts(page);
  await add(largePicture(), fixture('photo.jpg'));
  await expect(inState('done')).toHaveCount(2);
  await expect(label(page)).toHaveText(/^WebP · /);
  await expect(format('100%')).toHaveCount(1);
  const converted = await label(page).textContent();
  await page.evaluate(() => {
    window.calls = [];
    for (const name of ['convert', 'compress']) {
      const work = Engine[name];
      Engine[name] = (...all) => (calls.push(name), work(...all));
    }
  });
  await openTool(page, 'Compress');
  await expect(page).toHaveURL(/#compress$/);
  await expect(label(page)).toHaveText(/^PNG · /);
  await expect(inState('done')).toHaveCount(2);
  await choose('100% · check quality');
  await expect.poll(async () => (await page.locator('.compare-sheet').boundingBox()).width).toBe(1600);
  await openTool(page, 'Convert');
  await expect(label(page)).toHaveText(converted);
  await expect(format('100%')).toBeChecked();
  await openTool(page, 'Compress');
  await expect(label(page)).toHaveText(/^PNG · /);
  // A PNG is not worked on again for another quality, the photo is.
  await quality(page).fill('60');
  await expect.poll(() => page.evaluate(() => calls)).toEqual(['compress', 'compress', 'compress']);
  await expect(inState('done')).toHaveCount(2);
});

test('the ZIP file has the original names, folders and all', async ({ page }) => {
  await page.goto('#compress');
  const { inState, download } = parts(page);
  await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const data = new DataTransfer();
    for (const name of ['Beach.JPEG', 'Beach.JPEG', 'v1.2.jpg']) data.items.add(new File([bytes], name));
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: data }));
  }, fixture('photo.jpg').buffer.toString('base64'));
  await expect(inState('done')).toHaveCount(3);
  const { name, bytes } = await download('Download all (.zip)');
  expect([name, readZip(bytes).map((each) => each.name)]).toEqual(['pixelstudio-images.zip', ['Beach.JPEG', 'Beach (2).JPEG', 'v1.2.jpg']]);
});

test('an animated PNG keeps moving', async ({ page }) => {
  await page.goto('#compress');
  const { add, inState, download } = parts(page);
  const frame = chunk('fcTL', Buffer.from([0, 0, 0, 0, 0, 0, 0, 16, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 2, 0, 0]));
  await add(file('move.png', png(picture(16, 8), chunk('acTL', Buffer.from([0, 0, 0, 1, 0, 0, 0, 0])), frame)));
  await expect(inState('done')).toHaveCount(1);
  await expect(page.locator('#image-notes')).toHaveText('This image is animated. All its pictures are kept.');
  const { bytes } = await download('Download this image');
  expect(Formats.isAnimated(bytes, 'png')).toBe(true);
});

test('has the phone layout', async ({ browser, browserName, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, ...(browserName === 'chromium' && { isMobile: true }) });
  const page = await context.newPage();
  const problems = watch(page);
  await page.goto('#compress');
  const { add, inState, button } = parts(page);
  await add(largePicture(), fixture('photo.jpg'), fixture('animated.gif'));
  await expect(inState('done')).toHaveCount(2);
  await expect(page.getByText('Better picture')).toBeVisible();
  await checkSizes(page);
  await expect(page.getByText('Hidden information such as location')).toBeHidden();
  await button('More settings').click();
  await expect(page.getByText('Hidden information such as location')).toBeVisible();
  await expect(page.locator('.panel-foot .totals')).toContainText('saved');
  await expect(button('Save this image')).toBeInViewport({ ratio: 1 });
  await checkSizes(page);
  await button('Fewer settings').click();
  await chooseFile(page, 'animated.gif');
  await expect(button('Open in Convert')).toBeInViewport({ ratio: 1 });
  await checkSizes(page);
  expect(problems).toEqual([]);
  await context.close();
});
