'use strict';

// What some browsers refuse, refused in every browser here: workers and pictures from
// blob: addresses, and workers that start but can't read files, as in WebKit on a page
// opened from a file. Images still have to be converted and seen.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { fixture, largePicture, parts, watch } = require('./parts.js');
const { lake } = require('./inspect-files.js');
const { loadScripts } = require('../unit/helpers.js');
const { readZip } = require('../read-images.js');

const { Formats } = loadScripts(['SvgFile', 'Formats']);
const HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');

// The service worker would answer with the page as it is.
test.use({ trace: 'off', serviceWorkers: 'block' });

// Notes how each file was converted.
const noteWork = () => document.addEventListener('DOMContentLoaded', () => {
  const { convert } = Engine;
  window.places = [];
  Engine.convert = async (...all) => {
    const result = await convert(...all);
    window.places.push(result.isInWorker);
    return result;
  };
});
const places = (page) => page.evaluate(() => [...new Set(window.places)]);

test('converts on the page and draws on canvases where blob: addresses are refused', async ({ page }) => {
  const problems = watch(page);
  // The browser itself refuses them, by a stricter policy.
  await page.route('**/pixelstudio/', (route) => {
    const body = HTML.replace("img-src 'self' blob:", "img-src 'self'").replace("worker-src 'self' blob:", "worker-src 'self'");
    expect(body.length).toBe(HTML.length - 12);
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body });
  });
  await page.addInitScript(noteWork);
  await page.goto('');
  const { add, inState, choose, tiles, result, download } = parts(page);
  await expect(page.locator('#can-open')).toContainText('PNG, JPEG');
  await expect(page.locator('#can-open')).not.toContainText('SVG');
  await add(fixture('photo.jpg'), fixture('picture.tif'), largePicture(), fixture('sized.svg'));
  await choose('PNG');
  await expect(inState('done')).toHaveCount(3);
  await expect(inState('failed')).toHaveCount(1);
  expect(await places(page)).toEqual([false]);

  // The colors in the middle of the four quarters, to see that it is upright.
  const quarters = (side) => page.locator(`canvas.compare-${side}`).evaluate((canvas) => {
    const { width, height } = canvas;
    const context = canvas.getContext('2d');
    return [width, height, ...[[1, 1], [3, 1], [1, 3], [3, 3]].map(([x, y]) => [...context.getImageData((x * width) / 4, (y * height) / 4, 1, 1).data.subarray(0, 3)].map((value) => (value > 127 ? 1 : 0)).join(''))];
  });
  for (const side of ['before', 'after']) {
    await expect(page.locator(`.compare-${side}`)).toBeVisible();
    await expect.poll(() => quarters(side), side).toEqual([16, 32, '001', '100', '110', '010']);
  }
  await expect(page.getByRole('img', { name: 'Original' })).toBeVisible();
  await expect(page.locator('.thumb canvas')).toHaveCount(3);

  // Another image takes its place, and the divider cuts it.
  await tiles.nth(2).click();
  await expect.poll(() => page.locator('.compare-after').evaluate(({ width }) => width)).toBe(1600);
  const [before, after] = await page.evaluate(() => ['before', 'after'].map((side) => document.querySelector(`.compare-${side}`)).map((node) => [node.localName, node.style.clipPath]));
  expect([before[0], after[0]]).toEqual(['canvas', 'canvas']);
  expect(before[1]).toMatch(/^inset\(0(?:px)? [1-9]/);
  await expect(page.locator('.compare-sheet > *')).toHaveCount(2);

  await tiles.nth(3).click();
  await expect(page.locator('.compare-message')).toContainText('This browser can’t open SVG images on this page.');
  await tiles.first().click();
  await expect(result).toHaveText(/^PNG · /);
  const one = await download('Download this image');
  expect([one.name, Formats.detect(one.bytes).type]).toEqual(['photo.png', 'png']);
  const zip = await download('Download all (.zip)');
  expect(readZip(zip.bytes).map(({ name }) => name)).toEqual(['photo.png', 'picture.png', 'large.png']);

  await page.getByRole('link', { name: 'Inspect' }).click();
  await add(await lake(page));
  await tiles.last().click();
  await expect(page.locator('.report-counts')).toHaveText('3 High, 2 Medium');
  await expect(page.locator('.map-place')).toHaveText(/^Switzerland/);
  await page.getByRole('button', { name: /^Show the older/ }).click();
  await expect.poll(() => page.locator('.pair canvas').evaluateAll((all) => all.map(({ width, height }) => [width, height]))).toEqual([[160, 140], [1500, 1000]]);
  const clean = await download('Download this image');
  expect([clean.name, Buffer.from(clean.bytes).includes('Sam Sample'), Buffer.from(clean.bytes).includes('Lumen')]).toEqual(['mountain-lake-clean.jpg', false, true]);
  // Only what the stricter policy refused.
  expect(problems.filter((text) => !/Content[- ]Security[- ]Policy/i.test(text))).toEqual([]);
});

for (const [name, isBroken] of [['from the start', true], ['later', false]]) {
  test(`converts on the page when workers can’t read files ${name}`, async ({ page }) => {
    const problems = watch(page);
    await page.addInitScript((isAtOnce) => {
      const { createObjectURL } = URL;
      URL.createObjectURL = (blob) => {
        if (blob.type !== 'text/javascript') return createObjectURL.call(URL, blob);
        // A worker tries one byte of its own first.
        const code = `{ const read = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = function () { return this.size > ${isAtOnce ? 0 : 1} ? Promise.reject(new DOMException('The I/O read operation failed.', 'NotReadableError')) : read.call(this); }; }\n`;
        return createObjectURL.call(URL, new Blob([code, blob], { type: blob.type }));
      };
    }, isBroken);
    await page.addInitScript(noteWork);
    await page.goto('');
    const { add, inState } = parts(page);
    await add(fixture('photo.jpg'), fixture('picture.tif'), fixture('sized.svg'));
    await expect(inState('done')).toHaveCount(3);
    expect(await places(page)).toEqual([false]);
    await expect(page.locator('img.compare-after')).toBeVisible();
    expect(problems).toEqual([]);
  });
}
