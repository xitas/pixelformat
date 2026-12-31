'use strict';

// Updates saved copies of the versions before, which had fewer tools, to this version.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('@playwright/test');
const { createServer, listen } = require('../../../tools/serve.js');
const { grainyPicture } = require('../../browser/parts.js');
const { lake } = require('../../browser/inspect-files.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const APP = ['index.html', 'manifest.webmanifest', 'sw.js', 'assets'];
const git = (...options) => execFileSync('git', options, { cwd: ROOT, maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] });

function filesOf(tag) {
  try {
    return git('ls-tree', '-r', '--name-only', tag, '--', ...APP).toString().trim().split('\n');
  } catch {
    return null;
  }
}

for (const [version, missing] of [['1.0.0', 'Compress'], ['1.1.0', 'Resize & Crop'], ['1.2.0', 'Inspect']]) {
  const files = filesOf(`v${version}`);
  const skip = !files && `The tag v${version} is not in this copy of the repository`;
  test(`an installed copy of ${version} updates, keeps its settings, and has all four tools offline`, { timeout: 60_000, skip }, (t) => update(t, version, missing, files));
}

async function update(t, version, missing, files) {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelstudio-update-'));
  for (const name of files) {
    fs.mkdirSync(path.dirname(path.join(site, name)), { recursive: true });
    fs.writeFileSync(path.join(site, name), git('show', `v${version}:${name}`));
  }
  const server = createServer(site);
  const url = await listen(server);
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
    server.closeAllConnections();
    fs.rmSync(site, { recursive: true });
  });
  const context = await browser.newContext();
  // As in a window of the installed app.
  await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  const page = await context.newPage();
  const photo = await lake(page); // Drawn by the browser.
  page.setDefaultTimeout(10_000);
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const add = () => page.locator('#files').setInputFiles(grainyPicture());
  const result = (start) => page.locator('.label-after').filter({ hasText: start }).waitFor();

  await page.goto(url);
  await page.locator('#pill-offline').waitFor();
  const isMissing = async () => (await page.locator('#tools').textContent()).includes(`${missing} soon`);
  assert.ok(await isMissing());
  await add();
  await page.locator('label', { has: page.getByRole('radio', { name: 'JPEG' }) }).click();
  await page.getByRole('slider', { name: 'Quality' }).fill('42');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Light theme' }).click();
  await result(/^JPEG · /);
  const hasCompress = missing !== 'Compress';
  if (hasCompress) {
    await page.getByRole('link', { name: 'Compress' }).click();
    await page.locator('label', { has: page.getByRole('radio', { name: 'Lossless' }) }).click();
    await result(/^(PNG|Already small)(?!.*colors)/);
    await page.getByRole('link', { name: 'Convert' }).click();
  }
  const hasResize = hasCompress && missing !== 'Resize & Crop';
  const square = page.locator('label', { has: page.getByRole('radio', { name: '1:1' }) });
  const line = page.locator('.crop-line');
  if (hasResize) {
    await page.getByRole('link', { name: 'Resize & Crop' }).click();
    await square.click();
    await line.filter({ hasText: /^Crop (\d+) × \1,/ }).waitFor();
    await page.getByRole('link', { name: 'Convert' }).click();
  }

  for (const name of APP) fs.cpSync(path.join(ROOT, name), path.join(site, name), { recursive: true });
  await page.goto(url);
  await page.locator('#update-bar').waitFor();
  assert.ok(await isMissing(), 'the old version runs until Reload');
  await page.getByRole('button', { name: 'Reload' }).click();
  await page.getByRole('link', { name: 'Inspect' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#convert');

  await page.waitForFunction(async () => (await caches.keys()).length === 1);
  await context.setOffline(true);
  server.close();
  server.closeAllConnections();
  await page.goto(url);
  await add();
  await result(/^JPEG · /);
  assert.equal(await page.getByRole('slider', { name: 'Quality' }).inputValue(), '42');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.getByRole('link', { name: 'Compress' }).click();
  await result(hasCompress ? /^(PNG|Already small)(?!.*colors)/ : /^PNG · .* colors$/);
  await page.getByRole('link', { name: 'Resize & Crop' }).click();
  if (!hasResize) await square.click();
  await line.filter({ hasText: /^Crop (\d+) × \1, saved as .* PNG · .*KB/ }).waitFor();
  // Closed and opened again.
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('about:blank');
  await page.goto(url);
  assert.equal(new URL(page.url()).hash, '#resize');
  await add();
  await line.filter({ hasText: / PNG · / }).waitFor();
  // Its code, its style and the map were never loaded before.
  await page.getByRole('link', { name: 'Inspect' }).click();
  await page.locator('#files').setInputFiles(photo);
  await page.locator('#strip .thumb').last().click();
  await page.locator('.map-place').filter({ hasText: /^Switzerland/ }).waitFor();
  assert.ok(await page.locator('.map-picture path').count() > 100, 'the countries are drawn');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download this image' }).click()]);
  assert.equal(file.suggestedFilename(), 'mountain-lake-clean.jpg');
  await page.goto('about:blank');
  await page.goto(url);
  assert.equal(new URL(page.url()).hash, '#inspect');
  assert.deepEqual(problems, []);
}
