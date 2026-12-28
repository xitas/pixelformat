'use strict';

// Works on large batches of real photos in a browser, with nothing in its way.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const { createServer, listen } = require('../../../tools/serve.js');

async function open(t, address) {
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
  await page.goto(`${url}${address}`);
  return { page, problems, totals: page.locator('.strip .totals') };
}

test('converts 1,000 images and cancels a batch of large photos at once', { timeout: 120_000 }, async (t) => {
  const { page, problems, totals } = await open(t, '#convert');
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

test('compresses 1,000 images into a size, cancels, continues and tries again', { timeout: 120_000 }, async (t) => {
  const { page, problems, totals } = await open(t, '#compress');
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.evaluate(() => {
    localStorage.setItem('pixelstudio.compress.aim', '"size"');
    localStorage.setItem('pixelstudio.compress.size', '12');
  });
  await page.reload();
  // Two of them do not work at first, nor when they are tried again at the end.
  await page.evaluate(() => {
    const { compress } = Engine;
    const broken = ['20.jpg', '900.jpg', '20.jpg', '900.jpg'];
    Engine.compress = async (file, ...rest) => {
      const at = broken.indexOf(file.name);
      if (at >= 0) throw (broken.splice(at, 1), new Formats.ImageError('crashed', 'Did not work.'));
      return compress(file, ...rest);
    };
  });

  await page.evaluate(() => drop(1000, 320, 240));
  await page.locator('.thumb[data-state="done"]').first().waitFor();
  await button('Cancel').click();
  const stopped = page.getByText(/^Stopped\. \d+ of 1000 done$/);
  await stopped.waitFor();
  assert.equal(await page.locator('.thumb[data-state="working"]').count(), 0);
  const before = await stopped.textContent();
  await button('Continue').click();
  await button('Retry failed').click({ timeout: 90_000 });
  await totals.filter({ hasText: /^1000 images · [^f]*$/ }).waitFor({ timeout: 10_000 });
  assert.notEqual(before, 'Stopped. 1000 of 1000 done');
  assert.doesNotMatch(await totals.textContent(), /larger than asked/);
  const addresses = await page.evaluate(() => window.addresses.size);
  assert.ok(addresses < 40, `${addresses} addresses are in use`);
  await button('Clear all').click();

  await page.evaluate(() => drop(12, 6000, 4000));
  await page.getByRole('spinbutton').fill('100');
  await page.locator('.thumb[data-state="working"]').first().waitFor();
  await button('Cancel').click();
  await page.getByText(/^Stopped\. \d+ of 12 done$/).waitFor();
  assert.equal(await page.locator('.thumb[data-state="working"]').count(), 0);
  await button('Continue').click();
  await totals.filter({ hasText: /^12 images · / }).waitFor({ timeout: 60_000 });
  assert.deepEqual(problems, []);
});
