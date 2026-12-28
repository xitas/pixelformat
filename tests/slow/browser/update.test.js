'use strict';

// Updates a saved copy of version 1.0.0, which could only convert, to this version.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('@playwright/test');
const { createServer, listen } = require('../../../tools/serve.js');
const { grainyPicture } = require('../../browser/parts.js');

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

const files = filesOf('v1.0.0');

test('an installed copy of 1.0.0 updates, keeps its settings, and has both tools offline', { timeout: 60_000, skip: !files && 'The tag v1.0.0 is not in this copy of the repository' }, async (t) => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelstudio-update-'));
  for (const name of files) {
    fs.mkdirSync(path.dirname(path.join(site, name)), { recursive: true });
    fs.writeFileSync(path.join(site, name), git('show', `v1.0.0:${name}`));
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
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const add = () => page.locator('#files').setInputFiles(grainyPicture());
  const result = (start) => page.locator('.label-after').filter({ hasText: start }).waitFor();

  await page.goto(url);
  await page.locator('#pill-offline').waitFor();
  assert.match(await page.locator('#tools').textContent(), /Compress soon/);
  await add();
  await page.locator('label', { has: page.getByRole('radio', { name: 'JPEG' }) }).click();
  await page.getByRole('slider', { name: 'Quality' }).fill('42');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Light theme' }).click();
  await result(/^JPEG · /);

  for (const name of APP) fs.cpSync(path.join(ROOT, name), path.join(site, name), { recursive: true });
  await page.goto(url);
  await page.locator('#update-bar').waitFor();
  assert.match(await page.locator('#tools').textContent(), /Compress soon/, 'the old version runs until Reload');
  await page.getByRole('button', { name: 'Reload' }).click();
  await page.getByRole('link', { name: 'Compress' }).waitFor();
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
  await result(/^PNG · .* colors$/);
  // Closed and opened again.
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('about:blank');
  await page.goto(url);
  assert.equal(new URL(page.url()).hash, '#compress');
  await add();
  await result(/^PNG · .* colors$/);
  assert.deepEqual(problems, []);
});
