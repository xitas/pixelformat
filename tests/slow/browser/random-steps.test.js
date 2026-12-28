'use strict';

// Uses the real page at random, undoes everything and does it again.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const { createServer, listen } = require('../../../tools/serve.js');
const { png } = require('../../../tools/make-fixtures.js');
const { SEED, pick, rounds, whole } = require('../random-edits.js');

const NAMES = ['a.png', 'b.png', 'c.png'];
const SIZES = [[200, 150], [90, 210], [130, 130]];

test(`the page undoes and redoes everything (SEED=${SEED})`, { timeout: 100_000 }, async (t) => {
  const server = createServer();
  const url = await listen(server);
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const problems = [];
  page.on('pageerror', ({ message }) => problems.push(message));
  await rounds(t, 3, async () => {
    await page.goto(`${url}#resize`);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.locator('#files').setInputFiles(NAMES.map((name, i) => ({ name, mimeType: 'image/png', buffer: png({ width: SIZES[i][0], height: SIZES[i][1], at: (x, y) => [x, y, 0, 255] }) })));
    const tiles = page.locator('.thumb[aria-label]');
    const isOpen = () => expect(page.locator('.crop-line')).toHaveText(/^Crop/);
    const steps = (name) => page.locator('.crop-tools').getByRole('button', { name: new RegExp(`^${name}(:|$)`) });
    const frame = page.locator('.crop-frame');
    const label = (...names) => page.locator('.panel label').filter({ has: page.getByRole('radio', { name: names.length ? pick(names) : undefined, exact: true }) });
    await isOpen();
    await page.getByText('Exact frame').click();

    // What each image shows, read from the page.
    const seen = async () => {
      const all = [];
      for (let i = 0; i < await tiles.count(); i++) {
        await tiles.nth(i).click();
        await isOpen();
        all.push(await page.evaluate(() => JSON.stringify([
          document.getElementById('image-name').textContent, document.querySelector('.crop-line').textContent.split(' · ')[0],
          [...document.querySelectorAll('.panel input:not([type="radio"], [type="checkbox"])')].map(({ id, value }) => [id, value]),
          [...document.querySelectorAll('.panel input:checked')].map(({ value }) => value),
          document.querySelector('.common button').textContent,
        ])));
      }
      return all;
    };
    const actions = [
      () => page.getByRole('button', { name: pick(['Turn left', 'Turn right', 'Flip', 'Reset']), exact: true }).click(),
      () => label('Free', 'Original', '1:1', '16:9', '9:16').click(),
      () => label('Keep', 'Percent', 'Pixels', 'Longest side').click(),
      () => label('This image').click(),
      () => page.locator('.use label').last().click(),
      () => tiles.nth(whole(0, 2)).click(),
      async () => {
        await page.locator('.common button').click();
        await page.getByRole('option').nth(whole(0, 5)).click();
      },
      async () => {
        const { x, y, width, height } = await frame.boundingBox();
        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.down();
        await page.mouse.move(x + width / 2 + whole(-90, 90), y + height / 2 + whole(-90, 90), { steps: 3 });
        await page.mouse.up();
      },
      async () => {
        await frame.focus();
        await page.keyboard.press(pick(['Alt+Shift+ArrowLeft', 'Alt+Shift+ArrowUp', 'ArrowRight']));
      },
      async () => {
        const share = page.getByRole('button', { name: 'Use these for all images' });
        if (await share.isVisible()) await share.click();
      },
      async () => {
        await page.getByLabel('Straighten, in degrees').fill(String(whole(-450, 450) / 10));
        await page.getByLabel('Straighten, in degrees').press('Enter');
      },
    ];
    const first = await seen();
    for (let i = 0; i < 25; i++) {
      await pick(actions)();
      await isOpen();
    }
    await page.locator('#remove').click();
    await isOpen();
    const last = await seen();
    const all = async (name) => {
      while (await steps(name).getAttribute('aria-disabled') === 'false') {
        await steps(name).click();
        await isOpen();
      }
    };
    await all('Undo');
    assert.deepEqual(await seen(), first);
    await all('Redo');
    assert.deepEqual(await seen(), last);
    assert.deepEqual(problems, []);
  });
});
