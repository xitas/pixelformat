'use strict';

// Saves the page in both themes at desktop and phone size to screenshots/: empty,
// with images, during a batch, after cancelling it, with the list of shortcuts, with
// the offer to install and a new version, Compress, and Resize & Crop. Also the icon in several sizes. The
// images are drawn here.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { drawPhotos } = require('./pictures.js');
const { createServer, listen } = require('./serve.js');

const OUTPUT = path.join(__dirname, '..', 'screenshots');
const FIXTURES = path.join(__dirname, '..', 'tests', 'fixtures');
const PHOTO = path.join(FIXTURES, 'photo.jpg');
const SIZES = {
  desktop: { viewport: { width: 1280, height: 860 } },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

// Pictures large enough for their sizes to say something.
function drawPictures() {
  const landscape = (hue, isClear) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1600, height: 1000 });
    const context = canvas.getContext('2d');
    if (!isClear) {
      const sky = context.createLinearGradient(0, 0, 0, 1000);
      sky.addColorStop(0, `hsl(${hue} 60% 35%)`);
      sky.addColorStop(1, `hsl(${hue + 40} 80% 80%)`);
      context.fillStyle = sky;
      context.fillRect(0, 0, 1600, 1000);
    }
    context.fillStyle = `hsl(${hue + 60} 90% 85%)`;
    context.beginPath();
    context.arc(1100, 330, 130, 0, 7);
    context.fill();
    for (let layer = 0; layer < 4; layer++) {
      context.fillStyle = `hsl(${hue + layer * 12} 35% ${45 - layer * 9}%)`;
      context.beginPath();
      context.moveTo(0, 1000);
      for (let x = 0; x <= 1600; x += 8) context.lineTo(x, 560 + layer * 100 + 70 * Math.sin(x / (170 - layer * 25) + layer * 2) + 14 * Math.sin(x / 23 + layer));
      context.lineTo(1600, 1000);
      context.fill();
    }
    return canvas;
  };
  const save = (canvas, name) => new Promise((resolve) => canvas.toBlob((blob) => resolve(new File([blob], name)), 'image/png'));
  return Promise.all([save(landscape(200, false), 'mountains.png'), save(landscape(20, true), 'badge.png'), save(landscape(280, false), 'evening.png')]);
}

// Converts only the first images; the rest go on until release() or for as long as
// the page is open.
function holdAfter(count) {
  const convert = Engine.convert;
  window.release = () => (Engine.convert = convert);
  Engine.convert = (file, format, options) => (count-- > 0 ? convert(file, format, options) : new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('stopped')));
  }));
}

function drop(files) {
  const dataTransfer = new DataTransfer();
  for (const file of files) dataTransfer.items.add(file);
  document.dispatchEvent(new DragEvent('drop', { dataTransfer }));
}

async function main() {
  const server = createServer();
  const url = await listen(server);
  let browser;
  try {
    browser = await chromium.launch();
    await Promise.all(
      Object.entries(SIZES).map(async ([size, options]) => {
        const page = await browser.newPage(options);
        const shoot = async (name, prepare) => {
          for (const theme of ['Light', 'Dark']) {
            await page.getByRole('button', { name: 'More actions' }).click();
            await page.getByRole('button', { name: `${theme} theme` }).click();
            await page.keyboard.press('Escape');
            await page.locator(':focus').blur();
            await prepare?.();
            const file = path.join(OUTPUT, `${size}-${name}-${theme.toLowerCase()}.png`);
            await page.screenshot({ path: file, animations: 'disabled' });
            console.log(file);
            if (prepare) await page.keyboard.press('Escape');
          }
        };
        await page.goto(url);
        await page.locator('#can-save').filter({ hasText: 'PNG' }).waitFor();
        await shoot('empty');
        const pictures = await page.evaluateHandle(drawPictures);
        await page.evaluate(drop, pictures);
        await page.locator('#files').setInputFiles([{ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: fs.readFileSync(PHOTO) }, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('No image') }]);
        await page.locator('.thumb[data-state="failed"]').waitFor();
        await page.locator('.compare-after').waitFor();
        await shoot('images');
        if (size === 'phone') {
          await page.getByRole('button', { name: 'More settings' }).click();
          await shoot('sheet');
        }
        await page.reload();
        await page.locator('#can-save').filter({ hasText: 'PNG' }).waitFor();
        await page.evaluate(holdAfter, 7);
        const many = await page.evaluateHandle(
          (files) => Array.from({ length: 50 }, (_, i) => new File([files[i % 3]], `${i + 1}-${files[i % 3].name}`)),
          await page.evaluateHandle(drawPictures),
        );
        await page.evaluate(drop, many);
        await page.locator('#progress-text').filter({ hasText: '7 of 50 done' }).waitFor();
        await page.locator('.compare-after').waitFor();
        await shoot('running');
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        await shoot('cancelled');
        await page.evaluate(() => release());
        await page.getByRole('radio', { name: 'JPEG' }).check();
        await page.locator('.thumb[data-state="outdated"]').first().waitFor();
        await page.locator('.compare-after').waitFor();
        await shoot('outdated');
        await shoot('shortcuts', () => page.keyboard.press('?'));
        await page.reload();
        await page.locator('#can-save').filter({ hasText: 'PNG' }).waitFor();
        await page.locator('#privacy-pill[title$="Works offline."]').waitFor({ state: 'attached' });
        // Only a browser can offer these, so they are shown here by hand.
        await page.evaluate(() => {
          for (const id of ['install-offer', 'menu-install', 'menu-sharing', 'update-bar']) document.getElementById(id).hidden = false;
        });
        await shoot('install-update');
        if (size === 'phone') await shoot('install-menu', () => page.getByRole('button', { name: 'More actions' }).click());
        // Compress, with a photo that gets smaller, one that is kept, and one left out.
        await page.goto(`${url}#compress`);
        await page.reload();
        await page.locator('#can-open').filter({ hasText: 'PNG' }).waitFor();
        await shoot('compress-empty');
        const drawn = await page.evaluateHandle(drawPhotos, { count: 2, width: 2400, height: 1800, names: ['evening.jpg', 'meadow.jpg'] });
        await page.evaluate(drop, await page.evaluateHandle(async ([first, second]) => [first, new File([(await Engine.compress(second, { quality: 0.6 })).blob], second.name)], drawn));
        await page.locator('#files').setInputFiles(path.join(FIXTURES, 'animated.gif'));
        await page.locator('.thumb[data-state="left-out"]').waitFor();
        await page.locator('.thumb[data-state="done"]').nth(1).waitFor();
        await page.locator('.compare-after').waitFor();
        await shoot('compress');
        await page.locator('#zoom-real').click();
        await shoot('compress-100');
        await page.getByRole('radio', { name: 'Fit' }).check();
        if (size === 'phone') {
          await page.getByRole('button', { name: 'More settings' }).click();
          await shoot('compress-sheet');
          await page.getByRole('button', { name: 'Fewer settings' }).click();
        }
        for (const [at, name] of [[1, 'compress-kept'], [2, 'compress-left-out']]) {
          await page.locator('.thumb[data-state]').nth(at).click();
          await page.locator(at === 1 ? '.compare-after' : '#retry').waitFor();
          await shoot(name);
        }
        // With a target: met, not met, met with fewer pixels. And a PNG with fewer colors.
        await page.locator('#files').setInputFiles({ name: 'screenshot.png', mimeType: 'image/png', buffer: await page.screenshot() });
        const [amount, after] = [page.getByLabel('At most, for each image'), page.locator('.label-after')];
        const shootDone = async (name) => {
          await page.locator('.thumb:is([data-state="working"], [data-state="waiting"])').first().waitFor({ state: 'detached' });
          await page.locator('#progress').waitFor({ state: 'hidden' });
          await shoot(name);
        };
        const pick = (radio) => page.locator('label', { has: page.getByRole('radio', { name: radio, exact: true }) }).click();
        await page.locator('.thumb[data-state]').first().click();
        await pick('File size');
        await after.filter({ hasText: /quality \d+$/ }).waitFor();
        await shootDone('compress-target');
        await amount.fill('30');
        await after.filter({ hasText: 'Smallest possible' }).waitFor();
        await shootDone('compress-target-over');
        await page.getByRole('checkbox', { name: /smaller in pixels/ }).check();
        await after.filter({ hasText: '×' }).waitFor();
        await shootDone('compress-target-smaller');
        await page.getByRole('checkbox', { name: /smaller in pixels/ }).uncheck();
        await page.locator('.thumb[data-state]').nth(3).click();
        await amount.fill('5');
        await after.filter({ hasText: 'Smallest possible' }).waitFor();
        await shootDone('compress-target-png');
        await pick('Quality');
        await after.filter({ hasText: /^PNG/ }).waitFor();
        if (size === 'phone') await page.getByRole('button', { name: 'More settings' }).click();
        await shootDone('compress-png');
        // Resize & Crop: whole, in a shape, straightened with all settings, and the result.
        await page.goto(`${url}#resize`);
        await page.reload();
        await page.locator('#can-open').filter({ hasText: 'PNG' }).waitFor();
        await shoot('resize-empty');
        await page.evaluate(drop, await page.evaluateHandle(drawPhotos, { count: 3, width: 2400, height: 1800, names: ['evening.jpg', 'meadow.jpg', 'dusk.jpg'] }));
        const isMade = () => page.locator('.crop-line').filter({ hasText: / [KM]B$/ }).waitFor();
        await isMade();
        await shoot('resize');
        await pick('1:1');
        await isMade();
        await shoot('resize-square');
        const openTab = async (name) => size === 'phone' && page.getByRole('tab', { name, exact: true }).click();
        await page.getByText('Exact frame', { exact: true }).click();
        await page.getByLabel('Straighten, in degrees').fill('-6.5');
        await openTab('Size');
        await page.getByRole('button', { name: 'Common sizes' }).click();
        await page.getByRole('option', { name: /^Story/ }).click();
        await isMade();
        await shoot('resize-settings');
        await page.getByRole('button', { name: /^Common size/ }).click();
        await shoot('resize-common-sizes');
        await page.keyboard.press('Escape');
        await openTab('Use for');
        await pick('This image');
        await shoot('resize-this-image');
        await shoot('resize-straightened');
        await page.getByRole('button', { name: 'Preview' }).click();
        await shoot('resize-preview');
        await page.close();
      }),
    );
    const icons = await browser.newPage({ viewport: { width: 860, height: 560 } });
    await icons.goto(url);
    await icons.evaluate(async (sizes) => {
      const images = sizes.map(([file, size]) => Dom.make('img', { src: `assets/icons/${file}`, width: size, height: size, alt: '' }));
      document.body.replaceChildren(...images);
      // Between dark and light, as either could be behind an icon.
      Object.assign(document.body.style, { display: 'flex', gap: '24px', alignItems: 'end', padding: '24px', background: '#808080' });
      await Promise.all(images.map((image) => image.decode()));
    }, [['favicon.svg', 16], ['favicon-32.png', 32], ['apple-touch-icon.png', 180], ['icon-512.png', 512]]);
    const file = path.join(OUTPUT, 'icons.png');
    await icons.screenshot({ path: file });
    console.log(file);
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
