'use strict';

// The Inspect tool: the report of what a photo reveals.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
const { asPublicSite, checkSizes, fixture, parts, watch } = require('./parts.js');
const { heic, lake, plain } = require('./inspect-files.js');

const FILE_URL = pathToFileURL(path.join(__dirname, '..', '..', 'index.html')).href;

// The service worker would answer in the place of the server.
test.use({ trace: 'off', serviceWorkers: 'block' });

const own = (page) => ({
  ...parts(page),
  name: page.locator('#image-name'),
  counts: page.locator('.report-counts'),
  findings: page.getByRole('list').filter({ has: page.locator('[data-finding], .nothing') }).getByRole('listitem'),
  map: page.getByRole('region', { name: 'Where it was taken' }),
  picture: page.locator('.report-picture'),
  totals: page.locator('.strip-side .totals'),
  tool: (name) => page.locator('#tools').getByRole('link', { name }),
  open: (title) => page.locator('summary', { hasText: title }).click(),
});

// Everything that is read out, in order.
const listen = (page) => page.evaluate(() => {
  window.said = [];
  const region = document.getElementById('announce');
  new MutationObserver(() => said.push(region.textContent)).observe(region, { childList: true, characterData: true, subtree: true });
});

test('shows all that a photo reveals: picture, map, findings and details', async ({ page, context, browserName }) => {
  const problems = watch(page);
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('#inspect');
  await expect(page.locator('#can-open')).toHaveText('PNG, JPEG, WebP, AVIF, GIF, TIFF and HEIC');
  await listen(page);
  const { add, button, tiles, counts, findings, map, picture, totals, name, tool, open } = own(page);
  const photo = await lake(page);
  await add(photo, plain());

  await test.step('findings, High first', async () => {
    await expect(name).toHaveText('mountain-lake.jpg');
    await expect(page.locator('#image-about')).toHaveText(/^JPEG · 1500 × 1000 pixels · \d+ KB$/);
    await expect(page.getByRole('heading', { name: 'What this photo reveals' })).toBeVisible();
    await expect(counts).toHaveText('3 High, 2 Medium');
    await expect(findings.locator('strong')).toHaveText([/^Location$/, 'Names and serial numbers', 'An older version of the picture', 'Date and time', 'Camera and software', ...(browserName === 'chromium' ? ['Color profile'] : [])]);
    await expect(findings.first()).toHaveText('HighLocationIn Switzerland. Anyone with the file can find the exact spot.');
    await expect(findings.nth(1)).toContainText('Owner “Sam Sample”, camera LX-000000');
    await expect(findings.nth(4)).toContainText('Lumen X100, saved with Example Editor 1.0');
    await expect(totals).toHaveText('2 images · 1 with a location');
    await expect(tiles.first()).toHaveAccessibleName('mountain-lake.jpg, 3 high, 2 medium findings');
    await expect(tiles.first().locator('.thumb-badge svg')).toBeVisible();
    await expect(tiles.nth(1).locator('.thumb-badge svg')).toHaveCount(0);
    // Once, and only of the chosen image.
    expect(await page.evaluate(() => said)).toEqual(['2 images added.', '3 high, 2 medium findings']);
    // Nothing that belongs to other tools, or to a later step.
    for (const label of ['Download all (.zip)', 'Download this image', 'Export']) await expect(button(label)).toBeHidden();
  });

  await test.step('the picture and the map', async () => {
    await expect.poll(() => picture.locator('img').evaluate((node) => [node.naturalWidth, node.naturalHeight])).toEqual([1500, 1000]);
    await expect(map.locator('.map-place')).toHaveText('Switzerland, by the map in this app. The camera pointed southeast (120°).');
    const drawing = map.getByRole('img', { name: /^Map of where/ });
    const zoom = () => drawing.getAttribute('data-zoom');
    await button('Zoom in').click();
    expect(await zoom()).toBe('close');
    await expect(button('Zoom in')).toBeDisabled(); // The end, but it keeps the focus.
    await drawing.focus();
    for (const [key, level] of [['-', 'region'], ['-', 'world'], ['-', 'world'], ['+', 'region'], ['0', 'world']]) {
      await page.keyboard.press(key);
      expect(await zoom(), key).toBe(level);
    }
    await button('Copy the coordinates 46.600000, 7.900000').click();
    await expect(page.locator('#toast')).toHaveText('Copied: 46.600000, 7.900000');
    if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('46.600000, 7.900000');
    const link = map.getByRole('link', { name: 'Open in OpenStreetMap' });
    await expect(link).toHaveAccessibleDescription(/Opening it sends these coordinates there\.$/);
    expect(await link.evaluate(({ href, target, rel }) => [href, target, rel])).toEqual(['https://www.openstreetmap.org/?mlat=46.6&mlon=7.9#map=15/46.6/7.9', '_blank', 'noopener noreferrer']);
  });

  await test.step('the older preview beside the picture', async () => {
    const show = button('Show the older version beside the picture');
    await show.click();
    await expect.poll(() => page.locator('.pair img').evaluateAll((all) => all.map(({ naturalWidth, naturalHeight }) => [naturalWidth, naturalHeight]))).toEqual([[160, 140], [1500, 1000]]);
    await button('Hide the older version beside the picture').click();
    await expect(page.locator('.pair')).toBeHidden();
  });

  await test.step('details, closed at first, and what would help', async () => {
    await expect(page.locator('.values')).toBeHidden();
    await open('Picture and camera');
    await expect(page.locator('.values')).toContainText('Lumen 23 mm F2');
    await button('Copy Exposure: 1/250 s, f/5.6').click();
    await expect(page.locator('#toast')).toHaveText('Copied: 1/250 s, f/5.6');
    await open(/^Why \d+ KB\?$/);
    const numbers = (await page.locator('.part-size').allTextContents()).map((words) => Number(words.replace(/\D/g, '')));
    expect(numbers.pop()).toBe(photo.buffer.length);
    expect(numbers.reduce((sum, each) => sum + each)).toBe(photo.buffer.length);
    await page.getByRole('listitem').filter({ hasText: 'Most of the file is the picture itself' }).getByRole('button', { name: 'Open in Compress' }).click();
    await expect(tool('Compress')).toHaveAttribute('aria-current', 'page');
    await expect(name).toHaveText('mountain-lake.jpg');
    await expect(button('Download this image')).toBeVisible();
    await tool('Inspect').click();
    await expect(counts).toHaveText('3 High, 2 Medium');
    await expect(button('Download this image')).toBeHidden();
  });

  await test.step('the open parts are remembered, and nothing of the images', async () => {
    await page.reload();
    await add(plain());
    await expect(page.locator('details[open]')).toHaveCount(2);
    const saved = await page.evaluate(() => Object.entries(localStorage));
    expect(saved.filter(([key]) => key.startsWith('pixelstudio.inspect'))).toEqual([['pixelstudio.inspect.open', '["camera","size"]']]);
    expect(JSON.stringify(saved)).not.toMatch(/Sample|Lumen|46\.6|lake/);
  });
  expect(problems).toEqual([]);
});

test('loads its code only when it is opened, the map only for a location, and nothing from elsewhere', async ({ page, baseURL }) => {
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  const lazy = () => requests.filter((url) => /inspect\//.test(url) || url.endsWith('inspect.css')).map((url) => url.replace(/.*\//, ''));
  const problems = watch(page);
  await page.goto('');
  const { add, inState, tool, findings, map, picture, counts, tiles } = own(page);
  await add(fixture('photo.jpg'), plain(), fixture('picture.tif'));
  await expect(inState('done')).toHaveCount(3);
  for (const id of ['Compress', 'Resize & Crop']) {
    await tool(id).click();
    await expect(tool(id)).toHaveAttribute('aria-current', 'page');
    await expect(id === 'Compress' ? inState('done').first() : page.locator('.crop-line')).not.toHaveText('?');
  }
  await expect(page.locator('.crop-line')).toHaveText(/^Crop /);
  expect(lazy()).toEqual([]);

  await tiles.nth(1).click();
  await tool('Inspect').click();
  await expect(findings).toHaveText([/^No personal details found in the usual placesThis is no guarantee\./]);
  await expect(counts).toHaveText('');
  await expect(map).toBeHidden();
  await expect(picture.locator('img')).toBeVisible();
  await tiles.nth(2).click();
  await expect.poll(() => picture.locator('img').evaluate(({ naturalWidth }) => naturalWidth)).toBe(32); // Browsers can't show TIFF.
  expect(lazy()).toContain('findings.js');

  await tiles.nth(0).click();
  await expect(map.locator('.map-place')).toHaveText(/, by the map in this app\./);
  expect(lazy()).toContain('world.js');
  for (const url of requests) expect(url.startsWith('blob:') ? url : `${new URL(url).origin}/pixelstudio/`).toMatch(new RegExp(`^(?:blob:|${baseURL}$)`));
  expect(problems).toEqual([]);
});

test('reports on files that the browser can’t show, and on damaged ones', async ({ page, browserName }) => {
  await page.goto('#inspect');
  const { add, counts, findings, picture, map, tiles, button } = own(page);
  test.skip(await page.evaluate(async () => (await Support.readable()).heic), 'This browser shows HEIC');
  const photo = await lake(page);
  await add(heic(), { ...photo, name: 'cut.jpg', buffer: photo.buffer.subarray(0, 6000) }, { name: 'notes.txt', mimeType: '', buffer: Buffer.from('Not an image') }, { name: 'old.bmp', mimeType: '', buffer: Buffer.concat([Buffer.from('BM'), Buffer.alloc(60)]) });
  await expect(counts).toHaveText(/^2 High/);
  await expect(picture).toHaveText('This browser can’t show HEIC pictures. The report is complete without it.');
  await expect(findings.first()).toContainText('In Switzerland.');
  await expect(map).toBeVisible();
  await page.locator('summary', { hasText: 'Why' }).click();
  await expect(page.locator('.file-parts')).toBeVisible();
  await expect(page.locator('.advice')).toHaveCount(0); // The other tools can't open it either.
  await tiles.nth(1).click();
  await expect(findings.first()).toContainText('In Switzerland.');
  await tiles.nth(2).click();
  await expect(page.locator('.compare-message p')).toHaveText(/^This file is not an image that can be read\./);
  await expect(page.locator('.report')).toBeHidden();
  await tiles.nth(3).click();
  await expect(page.locator('.compare-message p')).toHaveText(/^The hidden information of BMP files can’t be read\./);
  await expect(button('Retry')).toBeHidden();
  expect(browserName).toBeTruthy();
});

test('reads the chosen image first when images change quickly, and stops the others for it', async ({ page }) => {
  await page.goto('#inspect');
  const { add, name, counts, tiles, totals } = own(page);
  await add(plain('first.png'));
  await expect(page.locator('.nothing')).toBeVisible();
  // From now on nothing is finished until it is let go of.
  await page.evaluate(() => {
    const { read } = PhotoReader;
    window.log = [];
    let isOpen = false;
    const held = [];
    window.release = () => {
      isOpen = true;
      for (const goOn of held) goOn();
    };
    PhotoReader.read = (file, options) => {
      log.push(`read ${file.name}`);
      options.signal.addEventListener('abort', () => log.push(`stop ${file.name}`));
      return isOpen ? read(file, options) : new Promise((resolve, reject) => held.push(() => (options.signal.aborted ? reject(new Error('stopped')) : read(file, options).then(resolve, reject))));
    };
  });
  const photo = await lake(page, { width: 300, height: 200 });
  await add(...Array.from({ length: 12 }, (_, i) => plain(`${i}.png`)), { ...photo, name: 'last.jpg' });
  await expect.poll(() => page.evaluate(() => log.length)).toBeGreaterThan(0);
  await tiles.first().focus();
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('End');
  await expect(name).toHaveText('last.jpg');
  const log = await page.evaluate(() => window.log);
  expect(log.filter((line) => line.startsWith('read')).at(-1)).toBe('read last.jpg');
  expect(log.filter((line) => line.startsWith('stop')).length).toBeGreaterThan(5);
  await page.evaluate(() => release());
  await expect(counts).toHaveText('3 High, 2 Medium');
  await expect(totals).toHaveText('14 images · 1 with a location'); // The stopped ones as well.
});

test('says what could not be loaded, and tries again', async ({ page }) => {
  await page.goto('');
  const { add, tool, findings, map, button } = own(page);
  const photo = await lake(page);
  let isOnline = false;
  await page.route(/iptc\.js|world\.js/, (route) => (isOnline ? route.continue() : route.abort()));
  await tool('Inspect').click();
  const message = page.locator('#load-text');
  await expect(message).toHaveText('Inspect couldn’t be loaded. Check the connection, then try again.');
  await expect(page.locator('#announce')).toHaveText(/^Inspect couldn’t be loaded\./);
  await tool('Convert').click(); // The others go on.
  await expect(page.locator('#choose')).toBeVisible();
  await tool('Inspect').click();
  await button('Try again').click();
  await expect(message).toHaveText(/^Inspect couldn’t be loaded\./);
  isOnline = true;
  await button('Try again').click();
  await expect(page.locator('#choose')).toBeVisible();
  isOnline = false;
  await add(photo);
  await expect(findings.first()).toContainText('At 46.600000, 7.900000.');
  await expect(map).toContainText('The map couldn’t be loaded.');
  isOnline = true;
  await button('Try again').click();
  await expect(findings.first()).toContainText('In Switzerland.');
  await expect(map.locator('.map-place')).toHaveText(/^Switzerland/);
});

test('works opened from a file on disk, and is still to come at any other address', async ({ page, baseURL }) => {
  const problems = watch(page);
  await page.goto(`${FILE_URL}#inspect`);
  const { add, counts, map, findings } = own(page);
  await add(await lake(page));
  await expect(counts).toHaveText('3 High, 2 Medium');
  await expect(findings.first()).toContainText('In Switzerland.');
  await expect(map).toBeVisible();
  expect(problems).toEqual([]);

  await page.goto(`${await asPublicSite(page, baseURL)}#inspect`);
  const soon = page.getByRole('button', { name: /^Inspect soon\. Inspect is not available yet/ });
  await expect(soon).toBeVisible();
  await expect(page.locator('#toast')).toHaveText('Inspect is not available yet. It comes in a later version.');
  await expect(page).toHaveURL(/#convert$/);
  await page.locator('#tools a').last().focus();
  await page.keyboard.press('Tab');
  await expect(soon).toBeFocused();
  await expect(page.locator('#tip')).toHaveText(/^Inspect is not available yet/);
});

test('fits phones, with picture and map on top', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('#inspect');
  const { add, counts, picture, map, findings, open } = own(page);
  await add(await lake(page), plain());
  await expect(counts).toHaveText('3 High, 2 Medium');
  await expect(picture.locator('img')).toBeVisible();
  const top = async (node) => (await node.boundingBox()).y;
  const order = [await top(picture), await top(map), await top(findings.first())];
  expect(order).toEqual([...order].sort((a, b) => a - b));
  await open('Picture and camera');
  await open('Why');
  await page.getByRole('button', { name: /^Show the older/ }).click();
  await checkSizes(page);
  await page.locator('main').evaluate((node) => node.scrollTo(0, node.scrollHeight));
  // The row of images is still there.
  await expect.poll(async () => { const { y, height } = await page.locator('.strip').boundingBox(); return Math.round(y + height); }).toBe(640);
  await page.setViewportSize({ width: 390, height: 844 });
  await checkSizes(page);
});
