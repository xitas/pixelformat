'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
const { checkSizes } = require('./parts.js');

// Recording a trace fetches the blob: images from the page. The policy blocks that,
// which would count as an error of the page.
test.use({ trace: 'off' });

const FILE_URL = pathToFileURL(path.join(__dirname, '..', '..', 'index.html')).href;
const DARK = 'rgb(28, 28, 28)';
const LIGHT = 'rgb(242, 242, 242)';
const DARK_SELECTED = 'rgb(232, 232, 232)';

async function checkPage(context, url, networkUrl) {
  const requests = [];
  const problems = [];
  context.on('request', (request) => requests.push(request.url()));
  context.on('weberror', (error) => problems.push(error.error().message));
  context.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });

  const page = await context.newPage();
  const body = page.locator('body');
  const button = (name) => page.locator(`[data-theme-choice="${name.toLowerCase()}"]`);
  const choose = async (name) => {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name }).click();
    await page.keyboard.press('Escape');
    await expect(button(name)).toBeHidden();
  };
  const expectActive = async (active) => {
    for (const name of ['System', 'Light', 'Dark']) {
      await expect(button(name)).toHaveAttribute('aria-pressed', String(name === active));
    }
  };

  await test.step('loads and follows the system theme', async () => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(url);
    await expect(page.getByRole('heading', { name: 'PixelStudio' })).toBeVisible();
    await expect(page.getByText('Images are converted on this device. The app never uploads them.')).toBeVisible();
    await expect(page.locator('#privacy-pill', { hasText: 'Stays on this device' })).toBeVisible();
    await expectActive('System');
    await expect(body).toHaveCSS('background-color', DARK);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(body).toHaveCSS('background-color', LIGHT);
  });

  await test.step('switches theme and remembers it', async () => {
    await choose('Dark');
    await expectActive('Dark');
    await expect(body).toHaveCSS('background-color', DARK);
    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(button('Dark')).toHaveCSS('background-color', DARK_SELECTED);
    await page.reload();
    await expectActive('Dark');
    await expect(body).toHaveCSS('background-color', DARK);

    await page.emulateMedia({ colorScheme: 'dark' });
    await choose('Light');
    await page.reload();
    await expectActive('Light');
    await expect(body).toHaveCSS('background-color', LIGHT);

    await choose('System');
    await page.reload();
    await expectActive('System');
    await expect(body).toHaveCSS('background-color', DARK);
  });

  await test.step('makes no outside request and has no errors', async () => {
    // From the page itself: browsers may change the case of a drive letter.
    const home = new URL('.', page.url()).href;
    // Firefox does not report file: loads, only network requests.
    if (url === networkUrl) expect(requests).toContain(`${home}assets/js/app.js`);
    // A blob: address is a file in the page's own memory.
    expect(requests.filter((request) => !request.startsWith(home) && !request.startsWith('blob:'))).toEqual([]);
    expect(problems).toEqual([]);
  });

  await test.step('the policy blocks requests from scripts', async () => {
    // Aimed at the local test server, so nothing leaves even if this fails. Not
    // a file: address, which Firefox exempts from the policy.
    const blocked = await page.evaluate(
      (target) =>
        new Promise((resolve) => {
          document.addEventListener('securitypolicyviolation', (event) => resolve(event.effectiveDirective));
          fetch(target, { mode: 'no-cors' }).then(() => resolve('not blocked'), () => {});
        }),
      networkUrl,
    );
    expect(blocked).toBe('connect-src');
  });
}

test('works served and from disk, and keeps everything on the device', async ({ browser, baseURL }) => {
  for (const url of [baseURL, FILE_URL]) {
    await test.step(new URL(url).protocol, async () => {
      const context = await browser.newContext();
      await checkPage(context, url, baseURL);
      await context.close();
    });
  }
});

test('fits a small phone, with targets large enough to touch', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('');
  await checkSizes(page);
  await page.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByText('The app never uploads your images.')).toBeVisible();
  await checkSizes(page);
});

test('does not run inside another page', async ({ page, baseURL }) => {
  await page.setContent(`<!DOCTYPE html><iframe src="${baseURL}#x" width="800" height="400" title="Embedded"></iframe>`);
  const frame = page.frameLocator('iframe');
  await expect(frame.getByText('PixelStudio can’t run inside another page.')).toBeVisible();
  const link = frame.getByRole('link', { name: 'Open PixelStudio in its own tab' });
  await expect(link).toHaveAttribute('href', baseURL);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener');
  await expect(frame.getByRole('button')).toHaveCount(0);
});
