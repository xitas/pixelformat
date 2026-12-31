'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
const { checkSizes } = require('./parts.js');
const { lake } = require('./inspect-files.js');
const { createServer, listen } = require('../../tools/serve.js');
const { compute, write } = require('../../tools/sw-version.js');
const { readZip } = require('../read-images.js');

const ROOT = path.join(__dirname, '..', '..');
const PHOTO = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'photo.jpg'));
const PRIVACY = 'The app never uploads your images.';
const photo = (name) => ({ name, mimeType: 'image/jpeg', buffer: PHOTO });

// Recording a trace fetches the blob: images from the page, which the policy blocks.
test.use({ trace: 'off' });

const pill = (page) => page.locator('#privacy-pill');
const updateBar = (page) => page.locator('#update-bar');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const tiles = (page) => page.locator('#strip .thumb');
const doneTiles = (page) => page.locator('#strip .thumb[data-state="done"]');
const cacheNames = (page) => page.evaluate(async () => (await caches.keys()).sort());

function watch(page) {
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  return problems;
}

async function openSaved(page, url) {
  await page.goto(url);
  await expect(pill(page)).toHaveAttribute('title', `${PRIVACY} Works offline.`);
  await expect(page.locator('#pill-offline')).toBeVisible();
}

async function download(page, name) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
  return { name: file.suggestedFilename(), bytes: new Uint8Array(fs.readFileSync(await file.path())) };
}

// A copy of the app on a server of its own, to publish new versions of and to cut
// the connection to. Knows every request.
async function publish(context, use) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelstudio-site-'));
  for (const name of ['index.html', 'manifest.webmanifest', 'sw.js', 'assets']) fs.cpSync(path.join(ROOT, name), path.join(root, name), { recursive: true });
  const server = createServer(root);
  const requests = [];
  server.on('request', ({ method, url }) => requests.push(`${method} ${url}`));
  const url = await listen(server);
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  const connect = async (isOnline) => {
    await context.setOffline(!isOnline);
    // The setting does not reach every request of a service worker.
    if (isOnline) await new Promise((resolve) => server.listen(new URL(url).port, '127.0.0.1', resolve));
    else close();
  };
  try {
    await use({ root, url, requests, connect });
  } finally {
    close();
    fs.rmSync(root, { recursive: true });
  }
}

const CHROMIUM_ONLY = 'Playwright can control service workers only in Chromium';

test('works offline and updates only when asked', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  const problems = watch(page);
  await publish(context, async ({ root, url, requests, connect }) => {
    const shellCache = `pixelstudio-shell-${compute().version}`;
    await openSaved(page, url);
    await expect.poll(() => cacheNames(page)).toEqual([shellCache]);

    await test.step('offline, images are converted, cropped, inspected and downloaded', async () => {
      await connect(false);
      const before = requests.length;
      await page.reload();
      await expect(pill(page)).toHaveAttribute('title', `${PRIVACY} Works offline.`);
      await page.locator('#files').setInputFiles([photo('1.jpg'), photo('2.jpg')]);
      await expect(doneTiles(page)).toHaveCount(2);
      const { name, bytes } = await download(page, 'Download all (.zip)');
      expect(name).toBe('pixelstudio-images.zip');
      expect(readZip(bytes).map((file) => file.name)).toEqual(['1.webp', '2.webp']);
      await page.getByRole('link', { name: 'Resize & Crop' }).click();
      await page.locator('label', { has: page.getByRole('radio', { name: '1:1' }) }).click();
      await expect(page.locator('.crop-line')).toHaveText(/^Crop 16 × 16, saved as 16 × 16 · JPEG/);
      expect(readZip((await download(page, 'Download all (.zip)')).bytes).map((file) => file.name)).toEqual(['1.jpg', '2.jpg']);
      // Its code was never needed before.
      await page.getByRole('link', { name: 'Inspect' }).click();
      await page.locator('#files').setInputFiles(await lake(page));
      await page.locator('#strip .thumb').last().click();
      await expect(page.locator('.map-place')).toHaveText(/^Switzerland/);
      expect((await download(page, 'Download this image')).name).toBe('mountain-lake-clean.jpg');
      await button(page, 'Remove mountain-lake.jpg').click();
      await page.getByRole('link', { name: 'Convert' }).click();
      expect(requests.length).toBe(before);
      await connect(true);
    });

    await test.step('saves only its own files', async () => {
      const saved = await page.evaluate(async (name) => (await (await caches.open(name)).keys()).map((request) => request.url), shellCache);
      expect(saved.sort()).toEqual(compute().shell.map((name) => url + name).sort());
    });

    await test.step('a new version waits for the images', async () => {
      await page.evaluate(async () => {
        await (await caches.open('other-app-v1')).put('/other-app/data', new Response('keep'));
        await caches.open('pixelstudio-shell-old');
      });
      for (const [name, before, after] of [
        ['index.html', '<h1 class="site-title">PixelStudio', '<h1 class="site-title">PixelStudio 2'],
        ['assets/js/app.js', "'use strict';", "'use strict';\nwindow.newVersion = true;"],
      ]) {
        const file = path.join(root, name);
        fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(before, after));
      }
      write(root);
      // An image that takes until release().
      await page.evaluate(() => {
        const { convert } = Engine;
        const released = new Promise((resolve) => (window.release = resolve));
        Engine.convert = async (...options) => {
          await released;
          return convert(...options);
        };
      });
      await page.locator('#files').setInputFiles(photo('3.jpg'));
      await expect(tiles(page)).toHaveCount(3);
      await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
      await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))).toBe(true);
      await expect(updateBar(page)).toBeHidden();
      await page.evaluate(() => window.release());
      await expect(doneTiles(page)).toHaveCount(3);
      await expect(updateBar(page)).toBeHidden(); // The third is not downloaded.
      await download(page, 'Download all (.zip)');
      await expect(updateBar(page)).toHaveText(/A new version is ready\s*·\s*Reload\s*This takes the images off the page\./);
      await page.getByRole('radio', { name: 'JPEG' }).check();
      await expect(updateBar(page)).toBeHidden();
      await expect(doneTiles(page)).toHaveCount(3);
      await download(page, 'Download all (.zip)');
      await expect(updateBar(page)).toBeVisible();
    });

    await test.step('a new page never runs with old scripts', async () => {
      await page.reload();
      await expect(page.locator('.site-title')).toHaveText('PixelStudio');
      await expect(updateBar(page)).toHaveText(/Reload\s*$/);
      expect(await page.evaluate(() => window.newVersion)).toBeUndefined();
      await page.setViewportSize({ width: 320, height: 640 });
      await checkSizes(page);
      await page.setViewportSize({ width: 1280, height: 720 });
    });

    await test.step('Reload brings it, and other apps keep their caches', async () => {
      await button(page, 'Reload').click();
      await expect(page.locator('.site-title')).toHaveText('PixelStudio 2');
      await expect.poll(() => page.evaluate(() => window.newVersion)).toBe(true);
      await expect(updateBar(page)).toBeHidden();
      await expect.poll(() => cacheNames(page)).toEqual(['other-app-v1', `pixelstudio-shell-${compute(root).version}`]);
      expect(await page.evaluate(async () => (await (await caches.open('other-app-v1')).match('/other-app/data')).text())).toBe('keep');
    });
    // Loading while offline is not an error of the page.
    expect(problems.filter((problem) => !problem.includes('ERR_INTERNET_DISCONNECTED'))).toEqual([]);
  });
});

test('takes shared images, keeps nothing of them and sends nothing', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  await publish(context, async ({ root, url, requests }) => {
    // Sends the same request as a phone's Share menu, which a test can't open.
    fs.writeFileSync(path.join(root, 'phone.html'), '<form action="share" method="post" enctype="multipart/form-data"><input type="file" name="images" multiple><button>Share</button></form>');
    const share = async (files, tool = 'convert') => {
      await page.goto(`${url}phone.html`);
      await page.locator('input').setInputFiles(files);
      await button(page, 'Share').click();
      await expect(page).toHaveURL(`${url}#${tool}`);
    };
    const shellCache = `pixelstudio-shell-${compute().version}`;
    const toast = page.locator('#toast');
    await openSaved(page, url);
    const problems = watch(page);

    await share([photo('Ferien 1.jpg'), photo('2.jpg')]);
    await expect(doneTiles(page)).toHaveCount(2);
    await expect(page.locator('#image-name')).toHaveText('Ferien 1.jpg');
    expect(await cacheNames(page)).toEqual([shellCache]);
    const { bytes } = await download(page, 'Download all (.zip)');
    expect(readZip(bytes).map(({ name }) => name)).toEqual(['Ferien 1.webp', '2.webp']);
    await page.reload();
    await expect(page.locator('#choose')).toBeVisible();
    await expect(tiles(page)).toHaveCount(0);

    await share(Array.from({ length: 102 }, (_, i) => photo(`${i}.jpg`)));
    await expect(toast).toHaveText('100 images added. Up to 100 images with 500 MB in total can be shared at a time. 2 were left out.');
    expect(await cacheNames(page)).toEqual([shellCache]);
    // The images are still there after their cache is deleted.
    await expect(page.locator('.strip-side .totals')).toHaveText(/^100 images · [^·]*$/);
    await download(page, 'Download all (.zip)');

    // They go to the tool used last.
    await page.goto(`${url}phone.html`);
    await page.goto(`${url}#compress`);
    await page.locator('#files').setInputFiles(photo('4.jpg'));
    await expect(doneTiles(page)).toHaveCount(1);
    await download(page, 'Download all (.zip)');
    await share([photo('5.jpg')], 'compress');
    await expect(page.locator('.label-after')).toHaveText(/^Already small/);
    await download(page, 'Download all (.zip)');
    await page.getByRole('link', { name: 'Resize & Crop' }).click();
    await expect(page.locator('#tools [aria-current]')).toHaveText('Resize & Crop');
    await share([photo('6.jpg'), photo('7.jpg')], 'resize');
    await expect(page.locator('.crop-line')).toHaveText(/^Crop 16 × 32, kept as it was · JPEG/);
    await expect(tiles(page)).toHaveCount(2);
    await download(page, 'Download all (.zip)');
    await page.getByRole('link', { name: 'Inspect' }).click();
    await expect(page.locator('.report-counts')).toBeVisible();
    await share([await lake(page)], 'inspect');
    await expect(page.locator('.map-place')).toHaveText(/^Switzerland/);
    await expect(tiles(page)).toHaveCount(1);
    await download(page, 'Download this image');

    // What a page that was closed too early has left behind.
    await page.evaluate(async () => (await caches.open(SharedImages.CACHE)).put('shared/old/0', new Response('old')));
    await page.goto(`${url}phone.html`);
    await page.goto(`${url}#share=gone`);
    await expect(toast).toContainText('The shared images did not arrive.');
    await expect.poll(() => cacheNames(page)).toEqual([shellCache]);

    expect(requests.filter((request) => !request.startsWith('GET ') || /share[^/]*$/.test(request.replace('shared-images.js', '')))).toEqual([]);
    expect(problems).toEqual([]);
  });
});

test('brings a deleted service worker back at the next start, and only then offers sharing', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'Android' } }));
  await page.setViewportSize({ width: 320, height: 640 });
  await publish(context, async ({ url }) => {
    const isActive = () => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active));
    await page.goto(url);
    await expect.poll(isActive).toBe(true);
    // As when a person clears the site's data.
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.getRegistration()).unregister();
      for (const name of await caches.keys()) await caches.delete(name);
    });
    await page.reload();
    await expect.poll(isActive).toBe(true);
    await expect.poll(() => cacheNames(page)).toEqual([`pixelstudio-shell-${compute().version}`]);
    await button(page, 'More actions').click();
    await expect(page.locator('#menu-sharing')).toContainText('open the app once before you share again');
    await checkSizes(page);
  });
});

test('goes on working once a service worker controls it', async ({ page, baseURL }) => {
  const problems = watch(page);
  await page.goto(baseURL);
  test.skip(!(await page.evaluate(() => 'serviceWorker' in navigator)), 'This browser has no service workers here');
  await openSaved(page, baseURL);
  await page.reload();
  await page.locator('#files').setInputFiles(photo('1.jpg'));
  await expect(doneTiles(page)).toHaveCount(1);
  expect(problems).toEqual([]);
});

// A browser offers to install only when a person can answer.
const offerInstall = (page) => page.evaluate(() => {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  event.prompt = () => (window.prompted = (window.prompted ?? 0) + 1);
  window.dispatchEvent(event);
});

test('offers to install, and opens files as an app', async ({ page }) => {
  // Stands in for the installed app, which a test can't start.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (consumer) => (window.launch = consumer) } });
  });
  await page.goto('');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', 'manifest.webmanifest');
  const [header, inMenu] = [page.locator('#install-header'), page.locator('#menu-install')];
  const openMenu = () => button(page, 'More actions').click();

  await expect(header).toBeHidden();
  await offerInstall(page);
  await header.click();
  expect(await page.evaluate(() => window.prompted)).toBe(1);
  await expect(header).toBeHidden();
  await offerInstall(page);
  await button(page, 'Don’t offer to install again').click();
  await expect(header).toBeHidden();
  await expect(button(page, 'More actions')).toBeFocused();
  await page.reload();
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await offerInstall(page);
  await expect(header).toBeHidden();
  await openMenu();
  await inMenu.click();
  expect(await page.evaluate(() => window.prompted)).toBe(1);
  await openMenu();
  await expect(inMenu).toBeHidden();
  await page.keyboard.press('Escape');

  await page.evaluate(() => localStorage.removeItem('pixelstudio.installDismissed'));
  await offerInstall(page);
  // Nothing is pushed out of the header at any width.
  for (const width of [1280, 960, 959, 700, 641, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(header).toBeVisible({ visible: width >= 960 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.querySelector('.site-header').getBoundingClientRect().height < 64), String(width)).toBe(true);
  }
  await openMenu();
  await expect(inMenu).toBeVisible();
  await expect(page.locator('#menu-sharing')).toBeHidden(); // Not on this system.
  await checkSizes(page);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 720 });

  const launch = (names, address = '') => page.evaluate(([files, bytes, end]) => window.launch({
    targetURL: new URL(end, document.baseURI).href,
    files: files.map((name) => ({ getFile: async () => {
      if (name === 'gone.jpg') throw new DOMException('Gone', 'NotFoundError');
      return new File([new Uint8Array(bytes)], name);
    } })),
  }), [names, [...PHOTO], address]);
  await page.locator('#files').setInputFiles(photo('1.jpg'));
  await expect(doneTiles(page)).toHaveCount(1);
  await launch(['2.jpg', 'gone.jpg', '3.jpg']);
  await expect(doneTiles(page)).toHaveCount(3);
  await expect(page.locator('#image-name')).toHaveText('1.jpg');
  const toast = page.locator('#toast');
  await expect(toast).toHaveText('2 images added. 1 file could not be read.');
  // Into the tool that is open.
  await page.getByRole('link', { name: 'Resize & Crop' }).click();
  await launch(['4.jpg', 'gone.jpg', '5.jpg']);
  await expect(tiles(page)).toHaveCount(5);
  await expect(page).toHaveURL(/#resize$/);
  await page.getByRole('link', { name: 'Inspect' }).click();
  await launch(['6.jpg']);
  await expect(page.locator('#strip .thumb[data-state="read"]')).toHaveCount(6);
  await expect(page).toHaveURL(/#inspect$/);
  await launch([]); // The app was only started.
  await expect(toast).toHaveText('2 images added. 1 file could not be read.');
  await launch([], 'share');
  await expect(toast).toContainText('Images can’t be shared with PixelStudio while it is open.');
});

test('the installed app begins with the tool used last, a tab with Convert', async ({ page, context }) => {
  const problems = watch(page);
  const app = await context.newPage();
  await app.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  const begins = async (where, hash, tool) => {
    await where.goto('about:blank');
    await where.goto(hash);
    await expect(where).toHaveURL(new RegExp(`#${tool}$`));
    await expect(where.locator('#tools [aria-current]')).toHaveText(new RegExp(`^${tool}`, 'i'));
  };
  await begins(app, '', 'convert');
  await app.getByRole('link', { name: 'Compress' }).click();
  await expect(app.locator('#can-open')).toHaveText(/^PNG, JPEG.* TIFF/);
  await expect(app.locator('#can-save')).toBeHidden();
  await expect(app.locator('#intro-note')).toHaveText(/^Images get smaller on this device/);
  await begins(app, '', 'compress');
  await begins(app, '#nothing', 'compress');
  await begins(app, '#convert', 'convert');
  // Only looking at it there, or in a tab, is no use of it.
  await begins(page, '', 'convert');
  await expect(page.locator('#intro-note')).toHaveText('Images are converted on this device. The app never uploads them.');
  await begins(app, '', 'compress');
  await app.getByRole('link', { name: 'Resize & Crop' }).click();
  await expect(app.locator('#intro-note')).toHaveText(/^Images are cut and resized on this device/);
  await begins(app, '', 'resize');
  await app.getByRole('link', { name: 'Inspect' }).click();
  await expect(app.locator('#can-open')).toHaveText(/HEIC$/);
  await begins(app, '', 'inspect');
  await app.locator('#files').setInputFiles(await lake(app));
  await expect(app.locator('.map-place')).toHaveText(/^Switzerland/);
  app.on('dialog', (dialog) => dialog.accept());
  await begins(page, '', 'convert');
  await page.locator('#files').setInputFiles(photo('1.jpg'));
  await expect(doneTiles(page)).toHaveCount(1);
  await begins(app, '', 'convert');
  expect(problems).toEqual([]);
});

test('from disk there is no service worker and no manifest', async ({ page }) => {
  const problems = watch(page);
  await page.goto(pathToFileURL(path.join(ROOT, 'index.html')).href);
  await page.locator('#files').setInputFiles(photo('1.jpg'));
  await expect(doneTiles(page)).toHaveCount(1);
  await expect(pill(page)).toHaveAttribute('title', PRIVACY);
  await expect(page.locator('#pill-offline')).toBeHidden();
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
  expect(problems).toEqual([]);
});
