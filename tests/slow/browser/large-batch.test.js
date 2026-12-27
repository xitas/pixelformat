'use strict';

// Converts a large batch of real photos in a browser, with nothing in its way.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const { createServer, listen } = require('../../../tools/serve.js');

test('converts 1,000 images and cancels a batch of large photos at once', { timeout: 120_000 }, async (t) => {
  const server = createServer();
  const url = await listen(server);
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()));
  await page.addInitScript(() => {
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
    window.drop = async (count, width, height) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const context = canvas.getContext('2d');
      for (let i = 0; i < 300; i++) {
        context.fillStyle = `hsl(${i * 7} 70% 50%)`;
        context.fillRect((i * 971) % width, (i * 613) % height, width / 9, height / 9);
      }
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg'));
      const dataTransfer = new DataTransfer();
      for (let i = 1; i <= count; i++) dataTransfer.items.add(new File([blob], `${i}.jpg`));
      document.dispatchEvent(new DragEvent('drop', { dataTransfer }));
    };
  });
  await page.goto(url);
  const totals = page.locator('.strip .totals');

  await page.evaluate(() => drop(1000, 320, 240));
  await totals.filter({ hasText: /^1000 images · / }).waitFor({ timeout: 90_000 });
  const addresses = await page.evaluate(() => window.addresses.size);
  assert.ok(addresses < 40, `${addresses} addresses are in use`);
  await page.getByRole('button', { name: 'Clear all' }).click();

  await page.evaluate(() => drop(12, 6000, 4000));
  await page.locator('.thumb[data-state="done"]').first().waitFor();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByText(/^Stopped\. \d+ of 12 done$/).waitFor();
  assert.equal(await page.locator('.thumb[data-state="working"]').count(), 0);
  await page.getByRole('button', { name: 'Continue' }).click();
  await totals.filter({ hasText: /^12 images · / }).waitFor({ timeout: 60_000 });
  assert.deepEqual(problems, []);
});
