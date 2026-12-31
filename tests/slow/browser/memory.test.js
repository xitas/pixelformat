'use strict';

// Memory: reads, cleans and removes the same large photos again and again. What is kept
// afterwards must not grow.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { chromium } = require('@playwright/test');
const { createServer, listen } = require('../../../tools/serve.js');
const { drawn, exif } = require('../../browser/inspect-files.js');
const I = require('../../unit/inspect/images.js');

// The servers have little time, and what is kept shows after a few rounds too.
const [PHOTOS, ROUNDS] = process.env.CI ? [30, 3] : [50, 10];
const PHOTO_MB = 6;
const MB = 1024 * 1024;

// What all processes of the browser use of their own, in MB. Not what they share: there
// Chromium keeps the last pictures it drew, up to 512 MB, and lets go of them by itself.
function memoryOf(pids) {
  if (process.platform === 'linux') return pids.flatMap((pid) => [...fs.readFileSync(`/proc/${pid}/status`, 'utf8').matchAll(/^RssAnon:\s+(\d+)/gm)]).reduce((sum, [, kb]) => sum + Number(kb), 0) / 1024;
  if (process.platform !== 'win32') return null;
  const out = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Sum).Sum`], { encoding: 'utf8' });
  return Number(out) / MB;
}

test(`reads, cleans and removes ${PHOTOS} large photos ${ROUNDS} times without keeping them`, { timeout: 150_000 }, async (t) => {
  const server = createServer();
  const url = await listen(server);
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.addInitScript(() => {
    // What is kept for a while, as for "Undo", goes sooner.
    const later = window.setTimeout;
    window.setTimeout = (action, ms, ...rest) => later(action, ms >= 9000 ? ms / 40 : ms, ...rest);
    window.addresses = new Set();
    const [create, revoke] = [URL.createObjectURL, URL.revokeObjectURL];
    URL.createObjectURL = (blob) => {
      const address = create.call(URL, blob);
      addresses.add(address);
      return address;
    };
    URL.revokeObjectURL = (address) => {
      addresses.delete(address);
      revoke.call(URL, address);
    };
  });
  await page.goto(`${url}#inspect`);
  // 24 megapixels, and as many bytes as a photo of a phone has.
  const picture = await drawn(page, 6000, 4000);
  const filler = Array.from({ length: Math.max(0, Math.ceil((PHOTO_MB * MB - picture.length) / 65000)) }, () => I.jpegSeg(0xe9, new Uint8Array(65000).fill(7)));
  const photo = Buffer.from(I.injectJpeg(picture, [I.J.exif(exif(await drawn(page, 160, 107))), ...filler]));
  await page.evaluate((base64) => { window.photo = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)); }, photo.toString('base64'));

  const client = await page.context().newCDPSession(page);
  const whole = await browser.newBrowserCDPSession();
  const totals = page.locator('.strip-side .totals');
  const seen = [];
  for (let round = 1; round <= ROUNDS; round++) {
    await page.evaluate((count) => {
      const dataTransfer = new DataTransfer();
      for (let i = 1; i <= count; i++) dataTransfer.items.add(new File([photo], `${i}.jpg`));
      document.dispatchEvent(new DragEvent('drop', { dataTransfer }));
    }, PHOTOS);
    await totals.filter({ hasText: new RegExp(`^${PHOTOS} images · ${PHOTOS} with a location$`) }).waitFor();
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByRole('button', { name: 'Download all (.zip)' }).click()]);
    assert.match(download.suggestedFilename(), /\.zip$/);
    await page.locator('#download-status', { hasText: `${PHOTOS} images saved in a ZIP file.` }).waitFor();
    await page.getByRole('button', { name: 'Clear all' }).click();
    await download.delete();
    await page.locator('#undo-bar').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => addresses.size === 0);
    for (let i = 0; i < 3; i++) await client.send('HeapProfiler.collectGarbage');
    const heap = await client.send('Runtime.getHeapUsage');
    const { processInfo } = await whole.send('SystemInfo.getProcessInfo');
    seen.push({
      heap: (heap.usedSize + (heap.embedderHeapUsedSize ?? 0) + (heap.backingStorageSize ?? 0)) / MB,
      nodes: await page.evaluate(() => document.querySelectorAll('*').length),
      all: memoryOf(processInfo.map(({ id }) => id)),
    });
  }
  t.diagnostic(seen.map(({ heap, nodes, all }) => `${heap.toFixed(1)}/${nodes}/${all?.toFixed(0)}`).join(' '));
  // The first round also loads what is used again later.
  const [early, late] = [seen[0], seen.at(-1)];
  assert.ok(late.heap < early.heap + 3, `the page kept ${(late.heap - early.heap).toFixed(1)} MB`);
  assert.equal(late.nodes, early.nodes);
  if (early.all !== null) assert.ok(late.all < early.all + PHOTOS * PHOTO_MB, `the browser kept ${Math.round(late.all - early.all)} MB`);
  assert.deepEqual(problems, []);
});
