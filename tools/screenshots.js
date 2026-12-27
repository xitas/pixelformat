'use strict';

// Saves the page in both themes at desktop and phone size to screenshots/: empty,
// with images, during a batch, after cancelling it, and with the list of shortcuts.
// The images are drawn here.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { createServer, listen } = require('./serve.js');

const OUTPUT = path.join(__dirname, '..', 'screenshots');
const PHOTO = path.join(__dirname, '..', 'tests', 'fixtures', 'photo.jpg');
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
        await page.close();
      }),
    );
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
