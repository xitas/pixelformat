'use strict';

// Records every request of a session that uses everything, with content that tries
// to load something from elsewhere or to become part of the page.
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { fixture, parts } = require('./parts.js');
const { exif, file, lake } = require('./inspect-files.js');
const I = require('../unit/inspect/images.js');
const rich = require('../unit/inspect/rich.js');
const { chunk, png, picture } = require('../../tools/make-fixtures.js');

const OUTSIDE = 'https://outside.example';
const MARKUP = `<img src=${OUTSIDE.replace('https://', 'x')} onerror=ran=1>`;
const SVG = `<?xml version="1.0"?><?xml-stylesheet href="${OUTSIDE}/a.css"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "${OUTSIDE}/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="200" height="100" onload="ran=1;fetch('${OUTSIDE}/onload')">
  <style>@import "${OUTSIDE}/b.css"; @font-face { font-family: x; src: url(${OUTSIDE}/x.woff2) } .a { fill: url(${OUTSIDE}/c.svg#g); font-family: x }</style>
  <script href="${OUTSIDE}/d.js"/><script>ran=1;fetch('${OUTSIDE}/script')</script>
  <image href="${OUTSIDE}/e.png" width="9" height="9"/><image xlink:href="${OUTSIDE}/f.png" width="9" height="9"/><use href="${OUTSIDE}/g.svg#a"/>
  <rect class="a" width="50" height="40" style="filter:url(${OUTSIDE}/i.svg#f)"/><text x="5" y="80">k</text></svg>`;

test.use({ trace: 'off' });

test('adding, converting, compressing, cropping, inspecting and downloading never load anything outside the app, and nothing from a file becomes markup', async ({ page, context, baseURL }) => {
  const requests = [];
  // Of every page and of the service worker.
  context.on('request', (request) => requests.push(request));
  await page.goto('');
  const { add, choose, button, inState, tiles, download } = parts(page);
  const text = Buffer.concat([Buffer.from('Software\0'), Buffer.from(MARKUP)]);
  await add(
    { name: `${MARKUP}.png`, mimeType: 'image/png', buffer: png(picture(), chunk('tEXt', text)) },
    { name: 'hostile.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) },
    fixture('hostile-exif.jpg'), fixture('picture.tif'), fixture('animated.gif'),
    { name: `${MARKUP}.txt`, mimeType: 'text/html', buffer: Buffer.from(`<script>ran=1</script>${MARKUP}`) },
  );
  await expect(inState('done')).toHaveCount(5);
  await expect(page.locator('#image-name')).toHaveText(`${MARKUP}.png`);
  for (let i = 5; i >= 0; i--) await tiles.nth(i).click();
  await button('More').click();
  for (const name of ['PNG', 'JPEG', 'BMP', 'ICO', 'TIFF']) {
    await choose(name);
    await expect(inState('done')).toHaveCount(5);
  }
  await choose('PNG');
  await expect(inState('done')).toHaveCount(5);
  await download('Download this image');
  await download('Download all (.zip)');
  await expect(page.locator('#download-status')).toContainText(`Left out: ${MARKUP}.txt.`);
  await button(`Remove ${MARKUP}.png`).click();
  await expect(page.locator('#undo-text')).toHaveText(`${MARKUP}.png removed`);
  await button('Undo').click();
  await expect(tiles).toHaveCount(6);
  await page.getByRole('link', { name: 'Compress' }).click();
  await expect(inState('done')).toHaveCount(3);
  await page.getByRole('slider', { name: 'Quality' }).fill('30');
  await expect(inState('done')).toHaveCount(3);
  await choose('File size');
  await page.getByRole('spinbutton', { name: 'At most, for each image' }).fill('1');
  await page.getByRole('checkbox', { name: /smaller in pixels/ }).check();
  await expect(inState('done')).toHaveCount(3);
  await expect(inState('left-out')).toHaveCount(2);
  await tiles.first().click();
  await download('Download this image');
  await download('Download all (.zip)');
  await tiles.nth(1).click();
  await button('Open in Convert').click();
  await expect(page).toHaveURL(/#convert$/);
  await page.getByRole('link', { name: 'Resize & Crop' }).click();
  await expect(page.locator('.crop-line')).toHaveText(/^Crop .* · /);
  for (const name of ['Turn right', 'Preview', 'Preview']) await button(name).click();
  await choose('This image');
  await button('Common sizes').click();
  await page.getByRole('option', { name: /^Square post/ }).click();
  await page.getByRole('slider', { name: 'Straighten' }).fill('5');
  for (const name of [/^Undo: Straightened/, /^Redo: Straightened/]) await page.getByRole('button', { name }).click();
  await expect(page.locator('.crop-line')).toHaveText(/saved as .* · PNG · /);
  await download('Download this image');
  await download('Download all (.zip)');
  await page.getByRole('link', { name: 'Inspect' }).click();
  await add(await lake(page));
  await expect(page.locator('.strip-side .totals')).toHaveText(/^7 images · .* · \d with a location$/);
  await tiles.first().click();
  await expect(page.locator('[data-finding="text"]')).toContainText(`Software “${MARKUP}”`);
  await tiles.last().click();
  await expect(page.locator('.map-place')).toHaveText(/^Switzerland/);
  for (const summary of await page.locator('summary').all()) await summary.click();
  await page.getByRole('button', { name: /^Show the older/ }).click();
  await button('Zoom in').click();
  await page.getByRole('searchbox').fill('sample');
  await download('Download this image');
  await button('Compare with…').click();
  await page.getByRole('dialog').getByRole('button').nth(1).click();
  await expect(page.locator('.comparison')).toContainText(MARKUP); // As text.
  await button('Back to the report').click();
  await button('Export').click();
  await Promise.all([page.waitForEvent('download'), page.getByRole('dialog').getByRole('button', { name: /^CSV/ }).click()]);
  await button('More actions').click();
  await button('Keyboard shortcuts').or(page.locator('#menu-shortcuts')).first().click();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('#can-open')).toContainText('PNG');

  expect(await page.evaluate(() => [typeof ran, document.querySelectorAll('img[onerror], [src^="x"]').length])).toEqual(['undefined', 0]);
  const own = requests.filter((request) => !request.url().startsWith('blob:'));
  expect(own.length).toBeGreaterThan(40);
  for (const request of own) {
    const { origin, pathname, search } = new URL(request.url());
    expect(origin + pathname).toContain(baseURL);
    // Nothing is added to an address or sent along.
    expect([search, request.method(), request.postData()]).toEqual(['', 'GET', null]);
  }
});

test('markup, letters that can’t be seen and very long texts in names and tags are shown as text, and nothing leaves until the link of the map is clicked', async ({ page, context, baseURL }) => {
  const outside = [];
  context.on('request', (request) => !request.url().startsWith('blob:') && !request.url().startsWith(baseURL) && outside.push(request));
  // Answered here, so that nothing is asked of the real one.
  await context.route('https://www.openstreetmap.org/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Map</title>' }));
  await page.goto('#inspect');
  const { add, button, download, tiles } = parts(page);
  const long = 'Long'.repeat(5000);
  const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:a="${OUTSIDE}/">
    <dc:creator><rdf:Seq><rdf:li>Mira \u202egnp.exe</rdf:li><rdf:li>${long}</rdf:li></rdf:Seq></dc:creator><dc:title>&lt;script&gt;ran=1&lt;/script&gt;\u200b\u2060${long}</dc:title><a:${long}>javascript:ran=1</a:${long}></rdf:Description></rdf:RDF></x:xmpmeta>`;
  const plain = rich.plain.png();
  const texts = [I.P.itxt('XML:com.adobe.xmp', xmp), I.P.text(MARKUP.slice(0, 79), MARKUP), I.P.text('Comment', `=HYPERLINK("${OUTSIDE}")`), I.P.text('Author', '"><svg onload=ran=1>')];
  await add(
    file(`a\u202e${MARKUP}${'w'.repeat(150)}.png`, I.concat(plain.subarray(0, 33), ...texts, plain.subarray(33))),
    file('place.jpg', I.injectJpeg(rich.plain.jpeg(), [I.J.exif(exif()), I.J.com(MARKUP)])),
  );
  await expect(page.locator('#image-name')).toHaveText(new RegExp(`^a_<img .*${'w'.repeat(150)}\\.png$`));
  await expect(page.locator('[data-finding="names"]')).toContainText('Mira [U+202E]gnp.exe');
  for (const summary of await page.locator('summary').all()) await summary.click();
  const rows = page.locator('.entries .values > div');
  await page.getByRole('searchbox').fill('ran=1');
  await expect(rows).not.toHaveCount(0);
  await expect(rows.filter({ hasText: '<script>ran=1</script>[2 invisible letters]Long' })).toHaveCount(1);
  await page.getByRole('searchbox').fill('');
  const isWide = () => page.evaluate(() => ['main', '.panel', 'body'].filter((name) => [...document.querySelectorAll(name)].some((node) => node.scrollWidth > node.clientWidth + 1)));
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    if (width < 1000) await page.getByRole('tab', { name: 'Details' }).click();
    expect(await isWide(), String(width)).toEqual([]);
    if (width < 1000) await page.getByRole('tab', { name: 'Report' }).click();
    expect(await isWide(), String(width)).toEqual([]);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await button('Compare with…').click();
  await page.getByRole('dialog').getByRole('button', { name: 'place.jpg' }).click();
  await expect(page.locator('.comparison')).toContainText('Mira [U+202E]gnp.exe');
  expect(await isWide()).toEqual([]);
  await button('Back to the report').click();
  const saved = {};
  for (const kind of ['JSON', 'CSV']) {
    await button('Export').click();
    const [each] = await Promise.all([page.waitForEvent('download'), page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${kind}`) }).click()]);
    expect(each.suggestedFilename()).not.toMatch(/[\u202e<>]/);
    saved[kind] = fs.readFileSync(await each.path(), 'utf8');
    expect(saved[kind]).not.toMatch(/[\u202e\u200b\u2060]/);
  }
  expect(JSON.stringify(JSON.parse(saved.JSON))).toContain('Mira \u202egnp.exe'); // It means the same.
  const clean = await download('Download this image');
  expect(clean.name).not.toMatch(/[\u202e<>]/);
  for (const word of ['ran=1', 'Mira', 'LongLong', 'outside.example']) expect(clean.bytes.includes(word), word).toBe(false);

  await tiles.nth(1).click();
  const link = page.getByRole('link', { name: 'Open in OpenStreetMap' });
  await link.hover();
  await link.focus();
  expect(outside.map((request) => request.url())).toEqual([]);
  const [map] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  await expect(map).toHaveTitle('Map');
  expect(await map.evaluate(() => [window.opener, document.referrer])).toEqual([null, '']);
  expect(outside.map((request) => [request.url(), request.method(), request.headers().referer])).toEqual([['https://www.openstreetmap.org/?mlat=46.6&mlon=7.9', 'GET', undefined]]);
  expect(await page.evaluate(() => [typeof ran, document.querySelectorAll('img[onerror], svg[onload], main script').length])).toEqual(['undefined', 0]);
});
