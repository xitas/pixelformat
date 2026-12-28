'use strict';

// The Resize & Crop tool: the frame by mouse, keyboard, fingers and numbers, and the
// pixels of what is saved.
const { test, expect } = require('@playwright/test');
const { checkSizes, fixture, parts, watch } = require('./parts.js');
const { loadScripts } = require('../unit/helpers.js');
const { readZip } = require('../read-images.js');
const { png } = require('../../tools/make-fixtures.js');

const { Cleaner, Formats, Metadata } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Zip', 'Cleaner']);

test.use({ trace: 'off' });
test.beforeEach(({ page }) => {
  page.problems = watch(page);
});
test.afterEach(({ page }) => expect(page.problems).toEqual([]));

// Each pixel says where it is: red is its x and green its y.
const [WIDTH, HEIGHT] = [200, 150];
const places = (name = 'places.png') => ({ name, mimeType: 'image/png', buffer: png({ width: WIDTH, height: HEIGHT, at: (x, y) => [x, y, 0, 255] }) });

const own = (page) => ({
  ...parts(page),
  frame: page.getByRole('application', { name: 'Crop frame' }),
  line: page.locator('.crop-line'),
  field: (name) => page.getByRole('spinbutton', { name, exact: true }),
  handle: (name) => page.locator(`[data-handle="${name}"]`),
});

async function start(page, ...files) {
  await page.goto('#resize');
  await own(page).add(...files);
  await expect(own(page).frame).toBeVisible();
  await expect(own(page).line).toHaveText(/ [KM]?B$| bytes$/); // It has a result.
}

const enter = async (page, values) => {
  for (const [name, value] of Object.entries(values)) {
    await own(page).field(name).fill(String(value));
    await own(page).field(name).press('Enter');
  }
};
const frameOf = async (page) => Promise.all(['X', 'Y', 'Crop width', 'Crop height'].map(async (name) => Number(await own(page).field(name).inputValue())));
const openExact = (page) => page.getByText('Exact frame', { exact: true }).click();

// { width, height, at(x, y) } of a file, decoded by the browser.
async function pixelsOf(page, bytes) {
  const { width, height, data } = await page.evaluate(async (base64) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))]));
    const context = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
    context.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, data: [...context.getImageData(0, 0, image.width, image.height).data] };
  }, Buffer.from(bytes).toString('base64'));
  return { width, height, at: (x, y) => data.slice((y * width + x) * 4, (y * width + x) * 4 + 4) };
}

// Every pixel is the one that `from` says, by its place in the original.
function expectPlaces({ width, height, at }, size, from) {
  expect([width, height]).toEqual(size);
  const wrong = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (String(at(x, y)) !== String([...from(x, y), 0, 255])) wrong.push([x, y, ...at(x, y)]);
  expect(wrong.slice(0, 5)).toEqual([]);
}

// Moves by real pixels of the picture.
async function drag(page, target, dx, dy) {
  const scale = (await page.locator('.crop-sheet').boundingBox()).width / WIDTH;
  const box = await target.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (dx * scale) / 2, y + (dy * scale) / 2);
  await page.mouse.move(x + dx * scale, y + dy * scale);
  await page.mouse.up();
}

test('crops by mouse, and saves exactly these pixels', async ({ page }) => {
  const { button, choose, download, frame, handle, line } = own(page);
  await start(page, places());
  await expect(line).toHaveText(/^Crop 200 × 150, kept as it was · PNG · /);
  await openExact(page);
  await drag(page, handle('nw'), 60, 40);
  await drag(page, handle('e'), -50, 7);
  expect(await frameOf(page)).toEqual([60, 40, 90, 110]);
  await drag(page, frame, -20, -30);
  expect(await frameOf(page)).toEqual([40, 10, 90, 110]);
  await expect(line).toHaveText(/^Crop 90 × 110, saved as 90 × 110 · PNG · /);
  const { name, bytes } = await download('Download this image');
  expect(name).toBe('places-90x110.png');
  expectPlaces(await pixelsOf(page, bytes), [90, 110], (x, y) => [x + 40, y + 10]);

  // Never out of the picture, nor smaller than a pixel.
  await drag(page, frame, 95, 45);
  expect(await frameOf(page)).toEqual([110, 40, 90, 110]);
  await drag(page, handle('se'), -110, -125);
  expect(await frameOf(page)).toEqual([110, 40, 1, 1]);
  await button('Reset').click();
  await expect.poll(() => frameOf(page)).toEqual([0, 0, 200, 150]);

  // In a shape, and with the other window that makes no difference.
  await choose('1:1');
  expect(await frameOf(page)).toEqual([25, 0, 150, 150]);
  await drag(page, handle('nw'), 50, 50);
  expect(await frameOf(page)).toEqual([75, 50, 100, 100]);
  const widthNow = async () => (await page.locator('.crop-sheet').boundingBox()).width;
  const widthBefore = await widthNow();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect.poll(widthNow).toBeLessThan(widthBefore);
  await drag(page, handle('se'), -20, -20);
  expect(await frameOf(page)).toEqual([75, 50, 80, 80]);
  await choose('16:9');
  await expect.poll(async () => (await frameOf(page)).slice(2)).toEqual([107, 60]);
  await page.getByRole('button', { name: 'Swap wide and tall' }).click();
  await expect(page.getByRole('radio', { name: '9:16' })).toBeChecked();
  await expect.poll(async () => (await frameOf(page)).slice(2)).toEqual([60, 107]);
});

test('crops by keyboard and by numbers, without changing the image', async ({ page }) => {
  const { download, frame, line } = own(page);
  await start(page, places(), places('second.png'));
  await openExact(page);
  await enter(page, { 'Crop width': 100, 'Crop height': 80, X: 20, Y: 10 });
  expect(await frameOf(page)).toEqual([20, 10, 100, 80]);
  await frame.focus();
  for (const key of ['ArrowRight', 'ArrowDown', 'Shift+ArrowRight', 'Shift+ArrowUp', 'Alt+ArrowRight', 'Alt+ArrowUp', 'Alt+Shift+ArrowLeft']) await page.keyboard.press(key);
  expect(await frameOf(page)).toEqual([31, 1, 91, 79]);
  await expect(page.locator('#image-name')).toHaveText('places.png');
  await page.evaluate(() => {
    window.said = [];
    new MutationObserver(() => said.push(document.getElementById('announce').textContent)).observe(document.getElementById('announce'), { childList: true, subtree: true, characterData: true });
  });
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => page.evaluate(() => said)).toContain('Crop 91 by 79 pixels, 29 from the left and 1 from the top');
  await expect(line).toHaveText(/^Crop 91 × 79, saved as 91 × 79 · PNG/);
  expect(await page.evaluate(() => said.filter((text) => /30 from the left/.test(text)))).toEqual([]);
  expectPlaces(await pixelsOf(page, (await download('Download this image')).bytes), [91, 79], (x, y) => [x + 29, y + 1]);

  // Elsewhere the arrows change the image. Each has its own frame.
  await frame.evaluate((node) => node.blur());
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#image-name')).toHaveText('second.png');
  await expect.poll(() => frameOf(page)).toEqual([0, 0, 200, 150]);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => frameOf(page)).toEqual([29, 1, 91, 79]);
  // What makes no sense is put back.
  await enter(page, { X: '', 'Crop width': 0 });
  expect(await frameOf(page)).toEqual([29, 1, 1, 79]);
});

test('turns, flips and straightens', async ({ page }) => {
  const { add, button, download, field, line, tiles } = own(page);
  await start(page, places());
  await openExact(page);
  await enter(page, { 'Crop width': 100, 'Crop height': 80, X: 20, Y: 10 });
  await button('Turn right').click();
  expect(await frameOf(page)).toEqual([60, 20, 80, 100]);
  expectPlaces(await pixelsOf(page, (await download('Download this image')).bytes), [80, 100], (x, y) => [20 + y, 10 + 79 - x]);
  await button('Flip').click();
  expect(await frameOf(page)).toEqual([10, 20, 80, 100]);
  expectPlaces(await pixelsOf(page, (await download('Download this image')).bytes), [80, 100], (x, y) => [20 + y, 10 + x]);
  await button('Turn left').click();
  expectPlaces(await pixelsOf(page, (await download('Download this image')).bytes), [100, 80], (x, y) => [20 + x, 10 + 79 - y]);

  await button('Reset').click();
  await enter(page, { 'Straighten, in degrees': 12.5 });
  await expect(page.getByRole('slider', { name: 'Straighten' })).toHaveValue('12.5');
  const [, , width, height] = await frameOf(page);
  expect(width).toBeLessThan(WIDTH);
  const straight = await pixelsOf(page, (await download('Download this image')).bytes);
  expect([straight.width, straight.height]).toEqual([width, height]);
  // Its own middle, turned to the right, and no empty corner.
  const turn = (12.5 * Math.PI) / 180;
  for (const [x, y] of [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1], [width >> 1, height >> 1], [width >> 2, height >> 1]]) {
    const [dx, dy] = [x + 0.5 - width / 2, y + 0.5 - height / 2];
    const [red, green, , alpha] = straight.at(x, y);
    expect(alpha).toBe(255);
    expect(Math.abs(red - (WIDTH / 2 + dx * Math.cos(turn) + dy * Math.sin(turn))), `${x} ${y}`).toBeLessThan(2.5);
    expect(Math.abs(green - (HEIGHT / 2 + dy * Math.cos(turn) - dx * Math.sin(turn))), `${x} ${y}`).toBeLessThan(2.5);
  }
  await page.getByRole('slider', { name: 'Straighten' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(field('Straighten, in degrees')).toHaveValue('12.4');

  // A photo that has to be turned: what is seen is what is cut.
  await add(fixture('photo.jpg'), fixture('alpha.png'));
  await tiles.nth(1).click();
  await expect(line).toHaveText(/^Crop 16 × 32, kept as it was · JPEG · /);
  await enter(page, { 'Crop width': 8, 'Crop height': 16, X: 8 });
  const photo = await download('Download this image');
  expect([photo.name, Metadata.kinds(Metadata.read(photo.bytes, 'jpeg')).filter((kind) => kind !== 'icc')]).toEqual(['photo-8x16.jpg', []]);
  const corner = await pixelsOf(page, photo.bytes);
  expect([corner.width, corner.height]).toEqual([8, 16]);
  const [red, green, blue] = corner.at(4, 8);
  expect(red > 240 && green < 15 && blue < 15).toBe(true); // Red is at the top right.

  // Transparent parts stay so.
  await tiles.nth(2).click();
  await expect(line).toHaveText(/^Crop 32 × 16, kept as it was/);
  await button('Turn right').click();
  await expect(line).toHaveText(/^Crop 16 × 32, saved as 16 × 32 · PNG/);
  const clear = await pixelsOf(page, (await download('Download this image')).bytes);
  expect([clear.at(4, 28)[3], clear.at(12, 28)[3]]).toEqual([0, 255]);
});

test('saves in pixels and in percent, and enlarges only when asked', async ({ page }) => {
  const { button, choose, download, field, line } = own(page);
  await start(page, places());
  await choose('Pixels');
  await field('Width').fill('100');
  await expect(field('Height')).toHaveValue('75');
  await expect(line).toHaveText(/^Crop 200 × 150, saved as 100 × 75 · PNG/);
  const half = await pixelsOf(page, (await download('Download this image')).bytes);
  expect([half.width, half.height]).toEqual([100, 75]);
  for (const [x, y] of [[10, 10], [90, 40], [50, 70]]) expect(Math.abs(half.at(x, y)[0] - (x * 2 + 0.5)) + Math.abs(half.at(x, y)[1] - (y * 2 + 0.5))).toBeLessThan(3);
  await field('Height').fill('60');
  await expect(field('Width')).toHaveValue('80');

  // Locked, the shape of the crop decides. Free, the size does.
  await choose('1:1');
  await expect(field('Width')).toHaveValue('60');
  await button('Keep the shape').click();
  await field('Width').fill('120');
  await expect(page.getByRole('radio', { name: 'Other' })).toBeChecked();
  await expect(field('Height')).toHaveValue('60');
  await expect(line).toHaveText(/^Crop 200 × 100, saved as 120 × 60 · PNG/);
  await button('Keep the shape').click();

  await field('Width').fill('400');
  await expect(page.getByText('The crop is smaller than 400 × 200, so it will be saved as 200 × 100.')).toBeVisible();
  await expect(line).toHaveText(/^Crop 200 × 100, saved as 200 × 100 · PNG/);
  await page.getByRole('checkbox', { name: 'Allow enlarging' }).check();
  await expect(line).toHaveText(/^Crop 200 × 100, saved as 400 × 200 · PNG/);
  expect(Formats.dimensions((await download('Download this image')).bytes, 'png')).toEqual({ width: 400, height: 200 });
  await choose('Longest side');
  await field('Longest side, in pixels').fill('60');
  await expect(line).toHaveText(/^Crop 200 × 100, saved as 60 × 30 · PNG/);
  await choose('Percent');
  await field('Percent').fill('25');
  await expect(line).toHaveText(/^Crop 200 × 100, saved as 50 × 25 · PNG/);

  // The result alone.
  await button('Preview').click();
  await expect(page.getByRole('img', { name: 'Result' })).toBeVisible();
  await expect(page.locator('.crop-frame')).toBeHidden();
  await expect.poll(async () => (await page.locator('.crop-result').boundingBox()).width).toBe(50);
  await button('Preview').click();
  await expect(page.locator('.crop-frame')).toBeVisible();

  // Settings are remembered, and frames are not.
  await enter(page, { 'Straighten, in degrees': 5 });
  await page.reload();
  await own(page).add(places());
  await expect(line).toHaveText(/^Crop 200 × 100, saved as 50 × 25/);
  await expect(field('Straighten, in degrees')).toHaveValue('0');
});

test('makes only the open image until all are downloaded, and shares them with the other tools', async ({ page }) => {
  await page.goto('#resize');
  await page.evaluate(() => {
    window.made = [];
    const { crop } = Engine;
    Engine.crop = (file, options) => (made.push(file.name), crop(file, options));
  });
  const { add, button, choose, download, inState, line, tiles } = own(page);
  await add(fixture('photo.jpg'), places(), fixture('animated.gif'));
  await expect(line).toHaveText(/^Crop 16 × 32, kept as it was · JPEG/);
  expect(await page.evaluate(() => made)).toEqual(['photo.jpg']);
  await expect(page.locator('.strip-side .totals')).toHaveText('3 images');
  // Untouched: the same picture data, without what was hidden.
  const same = await download('Download this image');
  expect(Buffer.from(same.bytes).equals(Buffer.from(Cleaner.clean(new Uint8Array(fixture('photo.jpg').buffer), 'jpeg')))).toBe(true);
  expect([same.name, Metadata.read(same.bytes, 'jpeg').hasLocation]).toEqual(['photo-16x32.jpg', false]);

  await tiles.nth(1).click();
  await button('Turn right').click();
  await expect(line).toHaveText(/^Crop 150 × 200, saved as 150 × 200 · PNG/);
  await page.getByRole('link', { name: 'Compress' }).click();
  await expect(page.locator('#compare')).toBeVisible();
  await expect(page.locator('.crop')).toHaveCount(0);
  await expect(inState('done')).toHaveCount(2);
  await page.getByRole('link', { name: 'Resize & Crop' }).click();
  await expect(line).toHaveText(/^Crop 150 × 200, saved as 150 × 200 · PNG/);
  await expect(page.locator('#compare')).toBeHidden();
  await button('Remove places.png').click();
  await button('Undo').click();
  await expect(line).toHaveText(/^Crop 150 × 200, saved as/);

  await choose('1:1');
  await expect(line).toHaveText(/^Crop 150 × 150, saved as 150 × 150 · PNG/);
  const files = readZip((await download('Download all (.zip)')).bytes);
  expect(files.map(({ name, bytes }) => [name, Object.values(Formats.dimensions(new Uint8Array(bytes), Formats.detect(new Uint8Array(bytes)).type))])).toEqual([['photo.jpg', [16, 16]], ['places.png', [150, 150]], ['animated.png', [16, 16]]]);
  await tiles.nth(2).click();
  await expect(page.locator('#image-notes')).toHaveText('This image is animated. Only its first picture was converted. Saved as PNG, as browsers can’t save GIF images.');

  // A file that is no image is told by the comparison.
  await add({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('No image') });
  await tiles.nth(3).click();
  await expect(page.locator('.compare-message p')).toHaveText('This file is not an image of a known format.');
  await tiles.first().click();
  await expect(own(page).frame).toBeVisible();
});

// The files of the ZIP file, by their name: { width, height, at }.
async function zipOf(page) {
  const files = readZip((await own(page).download('Download all (.zip)')).bytes);
  return Object.fromEntries(await Promise.all(files.map(async (file) => [file.name, await pixelsOf(page, file.bytes)])));
}

test('uses a shape and size for all images or for one, and saves them so', async ({ page }) => {
  const { button, choose, field, line, tiles } = own(page);
  await start(page, places('a.png'));
  const use = page.getByRole('group', { name: 'Use this for' });
  await expect(use).toBeHidden(); // With one image there is nothing to choose.
  await own(page).add(places('b.png'), places('c.png'));
  await expect(use.getByRole('radio', { name: 'All 3 images' })).toBeChecked();
  await choose('1:1');
  await openExact(page);
  await enter(page, { X: 50 });

  await tiles.nth(1).click();
  await choose('This image');
  await choose('Original');
  await choose('Longest side');
  await field('Longest side, in pixels').fill('100');
  await button('Turn right').click();
  await expect(line).toHaveText(/^Crop 150 × 200, saved as 75 × 100/);
  await expect(tiles.nth(1)).toHaveAccessibleName(/with its own shape and size$/);
  await expect(tiles.nth(1).locator('.thumb-badge svg')).toBeVisible();

  // What is shared goes past it, and each keeps its frame.
  await tiles.nth(2).click();
  await expect(use.getByRole('radio', { name: 'All 3 images' })).toBeChecked();
  await expect(use).toContainText('1 image has its own shape and size.');
  await choose('Free');
  await choose('4:3');
  await choose('1:1');
  await enter(page, { X: 10 });
  // Every image has a small picture of its result, also those that are not made yet.
  await expect(page.locator('.thumb-result')).toHaveCount(3);
  await expect.poll(() => page.locator('.thumb-result').evaluateAll((all) => all.map(({ width, height }) => Math.round((100 * width) / height)))).toEqual([100, 75, 100]);
  const files = await zipOf(page);
  expect(Object.keys(files)).toEqual(['a.png', 'b.png', 'c.png']);
  expectPlaces(files['a.png'], [150, 150], (x, y) => [x + 50, y]);
  expectPlaces(files['c.png'], [150, 150], (x, y) => [x + 10, y]);
  expect([files['b.png'].width, files['b.png'].height]).toEqual([75, 100]);
  for (const [x, y] of [[5, 5], [70, 20], [40, 90]]) {
    const [red, green] = files['b.png'].at(x, y);
    expect(Math.abs(red - (y * 2 + 0.5)) + Math.abs(green - (149 - x * 2 - 0.5))).toBeLessThan(4);
  }

  await tiles.nth(1).click();
  await expect(use.getByRole('radio', { name: 'This image' })).toBeChecked();
  await button('Use these for all images').click();
  await expect(use.getByRole('radio', { name: 'All 3 images' })).toBeChecked();
  await expect(use.getByRole('radio', { name: 'All 3 images' })).toBeFocused();
  await expect(page.locator('.thumb-badge svg')).toHaveCount(0);
  await tiles.first().click();
  await expect(line).toHaveText(/^Crop 150 × 113, saved as 100 × 75/); // Around the middle it had.
});

test('has a list of common sizes, also for the keyboard', async ({ page }) => {
  const { choose, field, line } = own(page);
  await start(page, places('a.png'), { name: 'large.png', mimeType: 'image/png', buffer: png({ width: 1300, height: 900, at: () => [9, 99, 199, 255] }) });
  const button = page.getByRole('button', { name: /^Common size/ });
  await button.focus();
  await page.keyboard.press('Enter');
  const options = page.getByRole('listbox', { name: 'Common sizes' }).getByRole('option');
  await expect(options).toHaveText(['Profile photo400 × 400', 'Square post1080 × 1080', 'Story1080 × 1920', 'Link preview1200 × 630', 'Full HD1920 × 1080', 'Emaillongest side 1600']);
  await expect(options.first()).toBeFocused();
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowDown', 'End', 'Home', 'ArrowDown', 'ArrowDown', 'ArrowDown']) await page.keyboard.press(key);
  await expect(options.nth(3)).toBeFocused();
  await expect(page.locator('#image-name')).toHaveText('a.png');
  await page.keyboard.press('Enter');
  await expect(button).toBeFocused();
  await expect(button).toHaveText('Common size: Link preview');
  await expect(page.getByText('1 of 2 images is smaller than this size, so it keeps the size of its crop.')).toBeVisible();
  await expect(line).toHaveText(/^Crop 200 × 105, saved as 200 × 105 · PNG/);
  await page.getByRole('checkbox', { name: 'Allow enlarging' }).check();
  await expect(line).toHaveText(/^Crop 200 × 105, saved as 1200 × 630 · PNG/);
  const files = readZip((await own(page).download('Download all (.zip)')).bytes);
  expect(files.map(({ bytes }) => Formats.dimensions(new Uint8Array(bytes), 'png'))).toEqual(Array(2).fill({ width: 1200, height: 630 }));
  await page.keyboard.press('Escape');
  await button.click();
  await expect(options.nth(3)).toHaveAttribute('aria-selected', 'true');
  await expect(options.nth(3)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(options.first()).toBeHidden();
  await expect(button).toBeFocused();
  await field('Width').fill('1100');
  await expect(button).toHaveText('Common sizes');
  await button.click();
  await options.last().click();
  await expect(button).toHaveText('Common size: Email');
  await choose('Free');
  await expect(button).toHaveText('Common sizes');
});

test('undoes and redoes in one order, across images', async ({ page }) => {
  const { button, choose, field, frame, handle, line, tiles } = own(page);
  const name = page.locator('#image-name');
  await start(page, places('a.png'), places('b.png'));
  await expect(button('Undo')).toHaveAttribute('aria-disabled', 'true');
  await openExact(page);
  await drag(page, handle('se'), -60, -50); // One step, in many moves.
  await tiles.nth(1).click();
  await expect(line).toHaveText(/^Crop 200 × 150/);
  await button('Turn right').click();
  await choose('Pixels');
  await field('Width').press('ControlOrMeta+a');
  await field('Width').pressSequentially('75'); // One step as well.
  await page.keyboard.press('ControlOrMeta+z'); // In a field that is that of the browser.
  await expect(button('Undo: Size: Pixels')).toHaveCount(0);
  await field('Width').fill('75');
  await field('Width').press('Tab');
  await expect(line).toHaveText(/^Crop 150 × 200, saved as 75 × 100/);
  await button('Remove a.png').or(button('Remove b.png')).click();
  await expect(name).toHaveText('a.png');
  await expect(page.locator('#undo-bar')).toBeVisible();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(name).toHaveText('b.png');
  await expect(page.locator('#undo-bar')).toBeHidden();
  await expect(button('Undo: Width 75')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(line).toHaveText(/^Crop 150 × 200, saved as 150 × 200/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('radio', { name: 'Keep' })).toBeChecked();
  await button('Undo: Turned right').click();
  await expect(line).toHaveText(/^Crop 200 × 150, kept as it was/);
  await button('Undo: Frame resized').click();
  await expect(name).toHaveText('a.png');
  await expect(page.locator('#toast')).toHaveText('Undone in a.png: Frame resized');
  await expect.poll(() => frameOf(page)).toEqual([0, 0, 200, 150]);
  await expect(button('Undo')).toBeFocused(); // Though there is nothing left.

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => frameOf(page)).toEqual([0, 0, 140, 100]);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+y');
  await expect(name).toHaveText('b.png');
  await expect(line).toHaveText(/^Crop 150 × 200, saved as 75 × 100/);
  await page.keyboard.press('Control+y');
  await expect(tiles).toHaveCount(1);
  // The message does the same as the button.
  await button('Undo').click();
  await expect(tiles).toHaveCount(2);
  await expect(button('Undo: Width 75')).toBeVisible();

  // Something new ends what could be done again. Keys on the frame are one step until a pause.
  await expect(frame).toBeVisible();
  await frame.focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(button('Redo')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(button('Undo: Width 75')).toBeVisible();

  // Without any image as well, and the focus is always somewhere.
  await page.locator('#clear').click();
  await expect(button('choose files')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('#strip :focus')).toHaveAccessibleName(/^b\.png/);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(button('choose files')).toBeFocused();
  await button('Undo').click();
  await expect(tiles).toHaveCount(2);
  // The other tools have no steps, but bring images back as ever.
  await button('Remove b.png').click();
  await page.getByRole('link', { name: 'Convert' }).click();
  await expect(page.locator('#compare')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(tiles).toHaveCount(1);
  await button('Undo').click();
  await expect(tiles).toHaveCount(2);
});

test('is still to come at any other address', async ({ page }) => {
  // The page of this server, as if it was on another one.
  await page.route('http://pixelstudio.example/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: new URL(pathname, test.info().project.use.baseURL).href }) });
  });
  await page.goto('http://pixelstudio.example/pixelstudio/#resize');
  await expect(page.getByRole('button', { name: /^Resize & Crop soon/ })).toBeVisible();
  await expect(page.locator('#toast')).toHaveText('Resize & Crop is not available yet. It comes in a later version.');
  await expect(page).toHaveURL(/#convert$/);
});

test('works on phones with fingers', async ({ browser, browserName, baseURL }) => {
  test.skip(browserName === 'firefox', 'It can’t play a phone');
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const problems = watch(page);
  const { button, frame, handle, line } = own(page);
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const tapRadio = (name) => page.locator('label', { has: page.getByRole('radio', { name, exact: true }) }).tap();
  const main = page.locator('main');
  await start(page, places());
  await expect(tab('Use for')).toBeHidden();
  await own(page).add(places('second.png'));
  await expect(page.getByRole('tab')).toHaveText(['Shape', 'Size', 'Use for']);
  const devtools = await context.newCDPSession(page);
  const swipe = async (target, dx, dy) => {
    const scale = (await page.locator('.crop-sheet').boundingBox()).width / WIDTH;
    const box = await target.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const touch = (type, touchPoints) => devtools.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [{ x, y }]);
    for (const part of [0.3, 0.7, 1]) await touch('touchMove', [{ x: x + dx * scale * part, y: y + dy * scale * part }]);
    await touch('touchEnd', []);
  };
  // All of each handle can be touched, also at the edge of the screen.
  const expectHandles = async () => {
    const area = await page.locator('.crop-area').boundingBox();
    for (const name of ['nw', 'ne', 'sw', 'se']) {
      const { x, y, width, height } = await handle(name).boundingBox();
      expect([width, height]).toEqual([44, 44]);
      expect(x >= area.x - 0.5 && y >= area.y - 0.5 && x + width <= area.x + area.width + 0.5 && y + height <= area.y + area.height + 0.5, name).toBe(true);
    }
  };
  await expectHandles();
  await swipe(handle('se'), -80, -50);
  await expect(line).toHaveText(/^Crop 120 × 100, saved as 120 × 100/);
  await swipe(frame, 30, 20);
  await expect(button('Undo: Frame moved')).toBeVisible();
  await swipe(frame, -90, -90); // Into the corner.
  await swipe(handle('se'), -105, -85);
  await expect(line).toHaveText(/^Crop 15 × 15/);
  await expectHandles();
  expect(await main.evaluate((node) => node.scrollTop)).toBe(0);
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: /^Undo: / }).tap();
  await openExact(page);
  expect(await frameOf(page)).toEqual([30, 20, 120, 100]);

  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 640 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(viewport);
    for (const [name, inside] of [['Shape', button('Swap wide and tall')], ['Size', page.getByRole('button', { name: /^Common size/ })], ['Use for', page.getByText('Each image keeps its own frame. Drag to move it.')]]) {
      await tab(name).tap();
      await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tabpanel', { name })).toBeVisible();
      await expect(page.getByRole('tabpanel')).toHaveCount(1);
      await inside.scrollIntoViewIfNeeded();
      // The picture and its buttons stay where they can be seen.
      for (const each of [frame, button('Turn right'), button('Preview'), button('Save all (.zip)')]) await expect(each).toBeInViewport({ ratio: 1 });
      await checkSizes(page);
      expect(await main.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    }
  }
  await tapRadio('This image');
  await tab('Size').tap();
  await page.getByRole('button', { name: /^Common size/ }).tap();
  await page.getByRole('option', { name: /Profile photo/ }).tap();
  await expect(line).toHaveText(/^Crop \d+ × \d+, saved as/);
  await expect(page.locator('.thumb-badge svg')).toHaveCount(1);
  await tapRadio('Percent');
  await checkSizes(page);
  // The other tools have their own layout.
  await page.getByRole('link', { name: 'Convert' }).tap();
  await expect(button('More settings')).toBeVisible();
  await expect(button('Save this image')).toBeHidden();
  expect(problems).toEqual([]);
  await context.close();
});
