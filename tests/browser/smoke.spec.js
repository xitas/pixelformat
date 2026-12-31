'use strict';

// The main paths once, for WebKit, Safari's engine. Chromium and Firefox run the
// full suite instead.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, expect, devices } = require('@playwright/test');
const { checkSizes, fixture, grainyPicture, photos, largePicture, parts, watch } = require('./parts.js');
const { lake } = require('./inspect-files.js');
const { loadScripts } = require('../unit/helpers.js');
const { readZip } = require('../read-images.js');

const { Formats, Metadata, Support } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Support']);
const FILE_URL = pathToFileURL(path.join(__dirname, '..', '..', 'index.html')).href;

// Recording a trace fetches the blob: images from the page, which the policy blocks.
test.use({ trace: 'off' });

test.beforeEach(({ page }) => {
  page.problems = watch(page);
});
test.afterEach(({ page }) => expect(page.problems.filter((text) => !page.allowed?.test(text))).toEqual([]));

const naturalSize = (page, side) => page.locator(`.compare-${side}`).evaluate((node) => [node.naturalWidth, node.naturalHeight]);

test('adds images, and compares original and result', async ({ page }) => {
  await page.goto('');
  const { add, tiles, inState, result, choose } = parts(page);
  await expect(page.locator('#can-open')).toContainText('PNG, JPEG, WebP');
  await add(largePicture(), fixture('photo.jpg'), fixture('sized.svg'));
  await expect(inState('done')).toHaveCount(3);
  await expect(page.locator('#image-about')).toHaveText('1600 × 1000 pixels');
  await expect(result).toHaveText(/^\w+ · [\d.]+ [KM]B · −\d+%$/);
  const handle = page.getByRole('slider', { name: 'Divider between original and result' });
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + 22, box.y + 22);
  await page.mouse.down();
  await page.mouse.move(box.x + 122, box.y + 22, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Number(await handle.getAttribute('aria-valuenow'))).toBeGreaterThan(55);
  await page.keyboard.press('Home');
  await expect(handle).toHaveAttribute('aria-valuetext', 'Showing 0% original');
  await choose('200%');
  await expect.poll(async () => (await page.locator('.compare-sheet').boundingBox()).width).toBe(3200);
  await tiles.nth(1).click();
  for (const side of ['before', 'after']) await expect.poll(() => naturalSize(page, side), side).toEqual([16, 32]);
  await expect(page.getByText('Location, camera, date and software removed')).toBeVisible();
});

test('converts to every format it offers, with the chosen quality', async ({ page }) => {
  await page.goto('');
  const { add, button, format, choose, result, inState } = parts(page);
  await add(largePicture());
  await choose('JPEG');
  await expect(result).toHaveText(/^JPEG · /);
  const before = await result.textContent();
  await page.getByRole('slider', { name: 'Quality' }).fill('10');
  await expect(result).toHaveText(/^JPEG · .*%$/);
  await expect.poll(() => result.textContent()).not.toBe(before);
  await button('More').click();
  for (const name of ['WebP', 'PNG', 'BMP', 'ICO', 'TIFF', 'AVIF']) {
    if (!(await format(name).isEnabled())) continue;
    await choose(name);
    await expect(result).toHaveText(new RegExp(`^${name} · `));
    await expect(inState('done')).toHaveCount(1);
    await expect.poll(async () => (await naturalSize(page, 'after'))[0], name).toBe(name === 'ICO' ? 256 : 1600);
  }
});

test('compresses, keeps what is small already, and leaves out the rest', async ({ page }) => {
  await page.goto('#compress');
  const { add, choose, tiles, inState, result, button, download } = parts(page);
  await add(grainyPicture(), fixture('photo.jpg'), fixture('picture.tif'), fixture('animated.gif'));
  await expect(inState('done')).toHaveCount(3);
  await expect(result).toHaveText(/^PNG · [\d.]+ [KM]B · −\d+% · \d+ colors$/);
  await expect.poll(() => naturalSize(page, 'after')).toEqual([800, 600]);
  await choose('File size');
  await page.getByRole('spinbutton', { name: 'At most, for each image' }).fill('30');
  await page.getByRole('checkbox', { name: /smaller in pixels/ }).check();
  await expect(result).toHaveText(/^PNG · \d+ KB · \d+ colors · \d+ × \d+$/);
  await choose('Quality');
  await tiles.nth(1).click();
  await expect(result).toHaveText(/^Already small, kept as it was/);
  for (const side of ['before', 'after']) await expect.poll(() => naturalSize(page, side), side).toEqual([16, 32]);
  const { name, bytes } = await download('Download this image');
  expect([name, Metadata.read(bytes, 'jpeg').hasLocation, Metadata.read(bytes, 'jpeg').orientation]).toEqual(['photo-compressed.jpg', false, 6]);
  const zip = await download('Download all (.zip)');
  expect(readZip(zip.bytes).map((file) => file.name)).toEqual(['grainy.png', 'photo.jpg', 'picture.tif']);
  await tiles.nth(3).click();
  await button('Open in Convert').click();
  await expect(page).toHaveURL(/#convert$/);
  await expect(inState('done')).toHaveCount(4);
});

test('crops, turns, straightens and resizes', async ({ page }) => {
  await page.goto('#resize');
  const { add, button, choose, download, tiles } = parts(page);
  const line = page.locator('.crop-line');
  await add(grainyPicture(), fixture('photo.jpg'), fixture('animated.gif'));
  await expect(line).toHaveText(/^Crop 800 × 600, kept as it was · PNG · /);
  const frame = page.getByRole('application', { name: 'Crop frame' });
  const corner = await page.locator('[data-handle="se"]').boundingBox();
  const { width } = await frame.boundingBox();
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(corner.x + corner.width / 2 - width / 2, corner.y + corner.height / 2 - width / 4, { steps: 4 });
  await page.mouse.up();
  await expect(line).toHaveText(/^Crop (399|40\d) × (399|40\d), saved as .* · PNG · /);
  const wide = parseInt((await line.textContent()).slice(5), 10);
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(line).toHaveText(new RegExp(`^Crop ${wide + 1} × \\d+, saved as ${wide + 1} × .* · PNG · `));
  await button('Turn right').click();
  await page.getByRole('slider', { name: 'Straighten' }).fill('10');
  await choose('1:1');
  await choose('Pixels');
  await page.getByRole('spinbutton', { name: 'Width', exact: true }).fill('100');
  await expect(line).toHaveText(/^Crop \d+ × \d+, saved as 100 × 100 · PNG · /);
  const { name, bytes } = await download('Download this image');
  expect([name, Formats.dimensions(bytes, 'png')]).toEqual(['grainy-100x100.png', { width: 100, height: 100 }]);
  await button('Preview').click();
  await expect.poll(async () => (await page.locator('.crop-result').boundingBox()).width).toBe(100);
  await button('Preview').click();
  await tiles.nth(1).click();
  await expect(line).toHaveText(/^Crop 16 × 16, saved as 16 × 16 · JPEG · /);
  await button('Common sizes').click();
  await page.getByRole('option', { name: /^Full HD/ }).click();
  await expect(line).toHaveText(/^Crop 16 × 9, saved as 16 × 9 · JPEG · /);
  const zip = await download('Download all (.zip)');
  expect(readZip(zip.bytes).map((file) => file.name)).toEqual(['grainy.png', 'photo.jpg', 'animated.png']);
});

test('opens TIFF files', async ({ page }) => {
  await page.goto('');
  const { add, tiles, inState } = parts(page);
  await add(fixture('tiff-pages.tif'), fixture('tiff-turned.tif'), fixture('tiff-rgba-deflate.tif'));
  await expect(inState('done')).toHaveCount(3);
  await expect(page.locator('#image-notes')).toHaveText('Page 1 of 5. The other pages were not converted.');
  for (const side of ['before', 'after']) await expect.poll(() => naturalSize(page, side), side).toEqual([35, 21]);
  await tiles.nth(1).click();
  await expect(page.locator('#image-about')).toHaveText('21 × 35 pixels');
});

test('cancels a batch and goes on with it', async ({ page }) => {
  await page.goto('');
  const { add, hold, button, progress, inState } = parts(page);
  await hold(3);
  await add(...photos(9));
  await expect(progress).toHaveText('3 of 9 done');
  await button('Cancel').click();
  await expect(progress).toHaveText('Stopped. 3 of 9 done');
  await expect(inState('working')).toHaveCount(0);
  await page.evaluate(() => release());
  await button('Continue').click();
  await expect(inState('done')).toHaveCount(9);
  await expect(page.locator('#progress')).toBeHidden();
});

test('downloads one image, and all as a ZIP file', async ({ page }) => {
  await page.goto('');
  const { add, choose, inState, download } = parts(page);
  await add(fixture('photo.jpg', 'a.jpg'), fixture('alpha.png', 'a.png'));
  await choose('JPEG');
  await expect(inState('done')).toHaveCount(2);
  const one = await download('Download this image');
  expect([one.name, Formats.dimensions(one.bytes, 'jpeg')]).toEqual(['a.jpg', { width: 16, height: 32 }]);
  const all = await download('Download all (.zip)');
  expect(all.name).toBe('pixelstudio-images.zip');
  const files = readZip(all.bytes);
  expect(files.map(({ name }) => name)).toEqual(['a.jpg', 'a (2).jpg']);
  for (const { bytes } of files) expect(Formats.detect(new Uint8Array(bytes)).type).toBe('jpeg');
});

test('remembers the settings', async ({ page }) => {
  await page.goto('');
  const { add, choose, format, button } = parts(page);
  await add(fixture('alpha.png'));
  await choose('JPEG');
  await page.getByRole('slider', { name: 'Quality' }).fill('42');
  await button('More actions').click();
  await button('Light theme').click();
  // Safari gives a clicked button no focus, and Escape closes the menu anyway.
  await page.keyboard.press('Escape');
  await expect(page.locator('#more-menu')).toBeHidden();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await add(fixture('alpha.png'));
  await expect(format('JPEG')).toBeChecked();
  await expect(page.getByRole('slider', { name: 'Quality' })).toHaveValue('42');
});

test('says why a file can’t be opened, also a HEIC photo', async ({ page }) => {
  await page.goto('');
  const { add, tiles, inState } = parts(page);
  await add({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('No image') }, { name: 'IMG_1.HEIC', mimeType: 'image/heic', buffer: Buffer.from(Support.SAMPLES.heic, 'base64') });
  await expect(page.locator('.compare-message p')).toHaveText('This file is not an image of a known format.');
  await tiles.nth(1).click();
  // Safari on Apple's systems opens them.
  if (await page.evaluate(() => Support.canOpen('heic'))) await expect(inState('done')).toHaveCount(1);
  else await expect(page.locator('.compare-message p')).toHaveText(/^This browser can’t open HEIC photos\. Open this page in Safari 17 or later, or export the photo as JPEG first\./);
});

test('removes images and brings them back, by the keyboard', async ({ page }) => {
  await page.goto('');
  const { add, tiles, inState, button } = parts(page);
  await add(...photos(3));
  await expect(inState('done')).toHaveCount(3);
  await tiles.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#image-name')).toHaveText('2.jpg');
  await page.keyboard.press('Delete');
  await expect(tiles).toHaveCount(2);
  await button('Undo').click();
  await expect(tiles).toHaveCount(3);
  await expect(page.locator('#image-name')).toHaveText('2.jpg');
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden();
});

// The screen, touch and user agent; the project already picks the browser.
const { defaultBrowserType: _, ...iphone } = devices['iPhone 13'];

test.describe('on an iPhone', () => {
  test.use(iphone);

  test('has the phone layout', async ({ page }) => {
    await page.goto('');
    const { add, button, inState } = parts(page);
    await expect(button('Choose images')).toBeVisible();
    await checkSizes(page);
    await add(largePicture(), ...photos(8));
    await expect(inState('done')).toHaveCount(9);
    await checkSizes(page);
    await expect(button('Save all (.zip)')).toBeInViewport({ ratio: 1 });
    await expect(button('Save this image')).toBeHidden();
    await button('More settings').tap();
    await expect(button('Save this image')).toBeInViewport({ ratio: 1 });
    await checkSizes(page);
    await button('Fewer settings').tap();
    await button('More actions').tap();
    await button('Clear all images').tap();
    await expect(button('Choose images')).toBeVisible();
  });
});

test('shows what a photo reveals', async ({ page }) => {
  await page.goto('#inspect');
  const { add, button } = parts(page);
  await add(await lake(page), fixture('picture.tif'));
  await expect(page.locator('.report-counts')).toHaveText('3 High, 2 Medium');
  await expect(page.locator('.map-place')).toHaveText(/^Switzerland/);
  await expect.poll(() => page.locator('.report-picture img').evaluate(({ naturalWidth }) => naturalWidth)).toBe(1500);
  await button('Show the older version beside the picture').click();
  await expect(page.locator('.pair img')).toHaveCount(2);
  await expect(parts(page).inState('read')).toHaveCount(2);
  const one = await parts(page).download('Download this image');
  expect([one.name, one.bytes.includes('Sam Sample')]).toEqual(['mountain-lake-clean.jpg', false]);
  const zip = await parts(page).download('Download all (.zip)');
  const [clean, ...others] = readZip(zip.bytes);
  expect([clean.name, others.length, Buffer.from(clean.bytes).includes('Sam Sample'), Buffer.from(clean.bytes).includes('Lumen')]).toEqual(['mountain-lake.jpg', 0, false, true]);
  await expect(page.locator('#download-status')).toHaveText('1 image saved in a ZIP file. Left out: picture.tif.');
  await page.setViewportSize({ width: 320, height: 640 });
  for (const name of ['Details', 'Remove', 'Report']) {
    await page.getByRole('tab', { name }).click();
    await checkSizes(page);
  }
});

test('works opened from disk', async ({ page }) => {
  // On a page opened from a file, WebKit lets no worker read a Blob. Each worker finds
  // that out by trying once, which WebKit logs, and the page does the work instead.
  page.allowed = /^Cannot load blob:null\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.$/;
  await page.goto(FILE_URL);
  await expect(page).toHaveURL(/#convert$/);
  const { add, inState, choose, download, result } = parts(page);
  await add(fixture('photo.jpg'), fixture('picture.tif'));
  await choose('PNG');
  await expect(inState('done')).toHaveCount(2);
  await expect.poll(() => naturalSize(page, 'before')).toEqual([16, 32]);
  await expect.poll(() => naturalSize(page, 'after')).toEqual([16, 32]);
  await expect.poll(() => page.locator('.thumb img').evaluateAll((all) => all.map(({ naturalWidth }) => naturalWidth > 0))).toEqual([true, true]);
  const { name, bytes } = await download('Download this image');
  expect([name, Formats.detect(bytes).type]).toEqual(['photo.png', 'png']);
  const zip = await download('Download all (.zip)');
  expect(readZip(zip.bytes).map((file) => file.name)).toEqual(['photo.png', 'picture.png']);
  // One for each worker that was tried, and none for the images.
  expect(page.problems.length).toBeLessThanOrEqual(3);
  await page.reload();
  await add(fixture('alpha.png'), grainyPicture());
  await expect(parts(page).format('PNG')).toBeChecked();

  await page.getByRole('link', { name: 'Compress' }).click();
  await expect(inState('done')).toHaveCount(2);
  await page.locator('#strip button[aria-label*="grainy.png"]').click();
  await expect(result).toHaveText(/^PNG · .* · −\d+% · \d+ colors$/);
  await expect.poll(() => naturalSize(page, 'after')).toEqual([800, 600]);
  await choose('File size');
  await page.getByRole('spinbutton', { name: 'At most, for each image' }).fill('130');
  await expect(result).toHaveText(/^PNG · \d+ KB · \d+ colors$/);
  const small = await download('Download this image');
  expect([small.name, Formats.detect(small.bytes).type, small.bytes[25]]).toEqual(['grainy-compressed.png', 'png', 3]);
  expect(small.bytes.length).toBeLessThanOrEqual(130_000);

  await page.getByRole('link', { name: 'Inspect' }).click();
  await add(await lake(page));
  await page.locator('#strip .thumb').last().click();
  await expect(page.locator('.findings')).toContainText('In Switzerland.');
  expect((await download('Download this image')).name).toBe('mountain-lake-clean.jpg');
});
