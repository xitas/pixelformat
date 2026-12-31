'use strict';

// Takes the README's pictures in Playwright's Chromium:
//
//   media/hero-light.png, media/hero-dark.png     a picture beside its converted copy
//   media/batch-light.png, media/batch-dark.png   a batch while it works
//   media/compress-light.png, media/compress-dark.png   photos that fit a file size
//   media/resize-light.png, media/resize-dark.png   a photo with a frame to crop it
//   media/phone-light.png, media/phone-dark.png   Resize & Crop on a phone
//   media/inspect-light.png, media/inspect-dark.png   what a photo reveals
//   media/inspect-phone-light.png, media/inspect-phone-dark.png   the same on a phone
//   media/demo.gif   images are dropped → the divider is dragged → another format
//                    and quality are chosen → in Compress, all are made to fit a
//                    file size → in Resize & Crop, all get a shape and a size, and
//                    one its own frame → in Inspect, one shows what it reveals, and
//                    without all of that they are downloaded as a ZIP file
//
// The photos are drawn by tools/pictures.js. Their names, cameras and places are made up. The same on every run: reduced motion
// and no service worker. The pictures are for the README only; the app never loads
// them.
// Usage: node tools/make-readme-media.js
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const gif = require('./gif.js');
const png = require('./png.js');
const { drawPhotos } = require('./pictures.js');
const { createServer, listen } = require('./serve.js');
const { exif } = require('../tests/browser/inspect-files.js');
const { J, injectJpeg } = require('../tests/unit/inspect/images.js');

const OUTPUT = path.join(__dirname, '..', 'media');
const DEMO = { width: 1000, height: 660 }; // Not made smaller, so that its text can be read.
const NAMES = ['evening-lake.jpg', 'green-hills.jpg', 'sunset.png', 'meadow.jpg', 'night.png', 'first-light.jpg', 'valley.jpg', 'red-sky.png'];
const JPEGS = NAMES.map((name) => name.replace('.png', '.jpg'));

// Screenshots don't show the real pointer.
function addPointer() {
  addEventListener('DOMContentLoaded', () => {
    const make = (name, attributes) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', name);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      return node;
    };
    const pointer = make('svg', { id: 'pointer', width: 22, height: 30, viewBox: '0 0 22 30' });
    pointer.append(make('path', { d: 'M2 2v22l6-6 4 9 4-2-4-9h8z', fill: '#1f1f1f', stroke: '#fafafa', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    pointer.style.cssText = 'position:fixed;left:-40px;top:-40px;z-index:99;pointer-events:none';
    document.body.append(pointer);
    addEventListener(
      'mousemove',
      ({ clientX, clientY }) => {
        pointer.style.left = `${clientX - 2}px`;
        pointer.style.top = `${clientY - 2}px`;
      },
      true,
    );
  });
}

// As if files were dragged over the page, and let go of there.
function drag([type, files]) {
  const dataTransfer = new DataTransfer();
  for (const file of files) dataTransfer.items.add(file);
  document.dispatchEvent(new DragEvent(type, { dataTransfer, cancelable: true }));
}

// Converts only the first images, for as long as the page is open.
function holdAfter(count) {
  const { convert } = Engine;
  Engine.convert = (...all) => (count-- > 0 ? convert(...all) : new Promise(() => {}));
}

async function openPage(browser, url, options, scripts = []) {
  const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', locale: 'en-US', ...options });
  for (const script of scripts) await context.addInitScript(script);
  const page = await context.newPage();
  await page.goto(url);
  await page.locator('#can-open').filter({ hasText: 'PNG' }).waitFor();
  return page;
}

const draw = (page, count, { grain = 0, names = NAMES } = {}) => page.evaluateHandle(drawPhotos, { count, width: 1600, height: 1000, names, grain });

// The same files, some of them as a camera writes them: with a place, a name and a serial
// number, and a small preview from before the photo was cut.
async function withDetails(page, files, which) {
  const cut = await files.evaluate(async (all, chosen) => {
    const base64 = async (canvas, quality) => {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(blob);
      });
    };
    const draw = (image, width, height, from = 0) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      canvas.getContext('2d').drawImage(image, from, 0, image.width - from, image.height, 0, 0, width, height);
      return canvas;
    };
    return Promise.all(chosen.map(async (at) => {
      const image = await createImageBitmap(all[at]);
      return Promise.all([base64(draw(image, image.width - 300, image.height, 300), 0.9), base64(draw(image, 160, 100), 0.8)]);
    }));
  }, which);
  const bytes = (base64) => new Uint8Array(Buffer.from(base64, 'base64'));
  const made = cut.map(([picture, preview]) => Buffer.from(injectJpeg(bytes(picture), [J.exif(exif(bytes(preview)))])).toString('base64'));
  return files.evaluateHandle((all, [chosen, texts]) => all.map((file, i) => {
    const text = texts[chosen.indexOf(i)];
    return text ? new File([Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))], file.name, { type: file.type }) : file;
  }), [which, made]);
}

const allDone = (page, count) => page.locator('.strip-side .totals').filter({ hasText: `${count} images · ` }).waitFor({ state: 'attached' });
const choose = (page, name) => page.locator('label', { has: page.getByRole('radio', { name, exact: true }) });

async function isReported(page, totals) {
  await page.locator('.strip-side .totals').filter({ hasText: totals }).waitFor({ state: 'attached' });
  await page.locator('.map-place').filter({ hasText: 'Switzerland' }).waitFor({ state: 'attached' });
  await page.locator('.report-picture img').waitFor();
}
const cropped = (page, text) => page.locator('.crop-line').filter({ hasText: text }).waitFor();
const smallOnes = (page, count) => page.waitForFunction((least) => document.querySelectorAll('.thumb-result').length >= least, count);
async function fill(page, name, value) {
  const field = page.getByRole('spinbutton', { name, exact: true });
  await field.fill(String(value));
  await field.press('Enter');
}

async function savePicture(browser, url, name, theme, options, steps) {
  const page = await openPage(browser, url, { colorScheme: theme, ...options });
  await steps(page);
  await page.mouse.move(0, 0);
  const file = path.join(OUTPUT, `${name}-${theme}.png`);
  await page.screenshot({ path: file, animations: 'disabled' });
  console.log(`media/${name}-${theme}.png: ${Math.round(fs.statSync(file).size / 1024)} KB`);
  await page.context().close();
}

function savePictures(browser, url) {
  const desktop = { viewport: { width: 1280, height: 800 } };
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true };
  return ['light', 'dark'].flatMap((theme) => [
    savePicture(browser, url, 'hero', theme, desktop, async (page) => {
      await page.evaluate(drag, ['drop', await draw(page, 8)]);
      await allDone(page, 8);
      await page.locator('.compare-after').waitFor();
    }),
    savePicture(browser, url, 'batch', theme, desktop, async (page) => {
      await page.evaluate(holdAfter, 5);
      await page.evaluate(drag, ['drop', await draw(page, 14)]);
      await page.locator('#progress-text').filter({ hasText: '5 of 14 done' }).waitFor();
      await page.locator('.thumb').nth(1).click();
      await page.locator('.compare-sheet').waitFor(); // The zoom keeps its middle.
      await choose(page, '200%').click();
      await page.locator('.compare-after').waitFor();
    }),
    savePicture(browser, `${url}#compress`, 'compress', theme, desktop, async (page) => {
      await page.evaluate(drag, ['drop', await draw(page, 8, { grain: 1, names: JPEGS })]);
      await allDone(page, 8);
      await choose(page, 'File size').click();
      await page.getByRole('spinbutton').fill('50');
      await page.locator('.label-after').filter({ hasText: /quality \d+$/ }).waitFor();
      await allDone(page, 8);
      await page.locator(':focus').blur();
      await page.locator('.compare-after').waitFor();
    }),
    savePicture(browser, `${url}#resize`, 'resize', theme, desktop, async (page) => {
      await page.evaluate(drag, ['drop', await draw(page, 8, { grain: 1, names: JPEGS })]);
      await choose(page, '3:2').click();
      await choose(page, 'Longest side').click();
      await fill(page, 'Longest side, in pixels', 1200);
      await page.locator('.thumb').nth(2).click();
      await cropped(page, /^Crop 1500 × 1000, saved as 1200 × 800 · JPEG · /);
      await choose(page, 'This image').click();
      await choose(page, '16:9').click();
      await fill(page, 'Straighten, in degrees', 3);
      await page.locator('.crop-frame').focus();
      for (let i = 0; i < 24; i++) await page.keyboard.press('Alt+Shift+ArrowLeft');
      for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowRight');
      await cropped(page, /^Crop .* · JPEG · /);
      await smallOnes(page, 8);
      await page.locator(':focus').blur();
      await page.locator('#tool-settings').evaluate((node) => (node.scrollTop = 0));
    }),
    savePicture(browser, `${url}#resize`, 'phone', theme, phone, async (page) => {
      await page.evaluate(drag, ['drop', await draw(page, 8, { grain: 1, names: JPEGS })]);
      await cropped(page, / · JPEG · /);
      await choose(page, '1:1').click();
      await cropped(page, /^Crop 1000 × 1000, saved as .* · JPEG · /);
      await smallOnes(page, 4);
    }),
    savePicture(browser, `${url}#inspect`, 'inspect', theme, desktop, async (page) => {
      await page.evaluate(drag, ['drop', await withDetails(page, await draw(page, 8, { names: JPEGS }), [0, 3, 5])]);
      await isReported(page, '8 images · 3 with a location');
    }),
    savePicture(browser, `${url}#inspect`, 'inspect-phone', theme, phone, async (page) => {
      await page.evaluate(drag, ['drop', await withDetails(page, await draw(page, 8, { names: JPEGS }), [0, 3, 5])]);
      await isReported(page, '8 images · 3 with a location');
    }),
  ]);
}

async function saveDemo(browser, url) {
  const page = await openPage(browser, url, { viewport: DEMO, colorScheme: 'light' }, [addPointer]);
  const files = await withDetails(page, await draw(page, 6, { names: JPEGS }), [0, 3]);
  const frames = [];
  const shoot = async (delay) => {
    // The page draws at the next frame what the pointer did.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    frames.push({ pixels: png.decode(await page.screenshot()), delay });
  };
  let at = [980, 600];
  // Moves the pointer in a few pictures, also with a button held down.
  const goTo = async ([x, y], steps = 6) => {
    const [fromX, fromY] = at;
    at = [x, y];
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(fromX + ((x - fromX) * i) / steps, fromY + ((y - fromY) * i) / steps);
      await shoot(60);
    }
  };
  const middleOf = async (target) => {
    const { x, y, width, height } = await target.boundingBox();
    return [x + width / 2, y + height / 2];
  };
  const click = async (target, wait = async () => {}, delay = 900) => {
    await goTo(await middleOf(target));
    await page.mouse.down();
    await page.mouse.up();
    await wait();
    await shoot(delay);
  };

  await page.mouse.move(...at);
  await shoot(900);
  await page.evaluate(drag, ['dragover', files]);
  await goTo([400, 300], 5);
  await shoot(400);
  await page.evaluate(drag, ['drop', files]);
  await allDone(page, 6);
  await page.locator('.compare-after').waitFor();
  await shoot(1300);

  // The divider, to one side and to the other.
  const handle = page.locator('.compare-handle');
  const [x, y] = await middleOf(handle);
  await goTo([x, y]);
  await page.mouse.down();
  await goTo([x - 170, y], 5);
  await goTo([x + 170, y], 8);
  await goTo([x, y], 4);
  await page.mouse.up();
  await shoot(700);

  const result = (start) => () => page.locator('.label-after').filter({ hasText: start }).waitFor();
  await click(choose(page, 'JPEG'), async () => {
    await result(/^JPEG · /)();
    await allDone(page, 6);
  }, 1100);
  const slider = page.getByRole('slider', { name: 'Quality' });
  const box = await slider.boundingBox();
  const place = (quality) => [box.x + 8 + ((box.width - 16) * quality) / 100, box.y + box.height / 2];
  await goTo(place(80));
  await page.mouse.down();
  await goTo(place(35), 6);
  await page.mouse.up();
  await allDone(page, 6);
  await shoot(1400);

  await click(page.getByRole('link', { name: 'Compress' }), async () => {
    await result(/^Already small|^JPEG · /)();
    await allDone(page, 6);
  }, 1300);
  await click(choose(page, 'File size'), () => allDone(page, 6), 700);
  await goTo(await middleOf(page.getByRole('spinbutton')), 3);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('40');
  await result(/ · quality \d+$/)();
  await allDone(page, 6);
  await shoot(1900);

  await click(page.getByRole('link', { name: 'Resize & Crop' }), () => cropped(page, / · JPEG · /), 1100);
  await click(choose(page, '1:1'), async () => {
    await cropped(page, /^Crop 1000 × 1000, .* · JPEG · /);
    await smallOnes(page, 6);
  }, 1300);
  const [frameX, frameY] = await middleOf(page.locator('.crop-frame'));
  await goTo([frameX, frameY]);
  await page.mouse.down();
  await goTo([frameX + 70, frameY], 7);
  await page.mouse.up();
  await cropped(page, / · JPEG · /);
  await shoot(1000);
  const common = page.getByRole('button', { name: /^Common size/ });
  await common.scrollIntoViewIfNeeded();
  await click(common, async () => {}, 900);
  await click(page.getByRole('option', { name: /^Profile photo/ }), () => cropped(page, /saved as 400 × 400 · JPEG · /), 1700);

  await click(page.getByRole('link', { name: 'Inspect' }), () => isReported(page, '6 images · 2 with a location'), 2600);
  await click(page.getByRole('button', { name: 'Zoom in' }), async () => {}, 1000);
  await click(choose(page, 'All'), async () => {
    await page.locator('.remove-after').filter({ hasText: /^After this: (?:nothing|color profile)/ }).waitFor();
  }, 1300);

  const download = page.waitForEvent('download');
  await click(page.locator('#download-all'), async () => {
    await download;
    await page.locator('#download-status').filter({ hasText: /\S/ }).waitFor();
  }, 2600);
  await page.context().close();

  const image = gif.encode(frames);
  fs.writeFileSync(path.join(OUTPUT, 'demo.gif'), image);
  console.log(`media/demo.gif: ${frames.length} frames, ${(image.length / 1024 / 1024).toFixed(2)} MB`);
}

async function main() {
  fs.mkdirSync(OUTPUT, { recursive: true });
  const server = createServer();
  const url = await listen(server);
  const browser = await chromium.launch({ args: ['--force-color-profile=srgb'] });
  try {
    await Promise.all([saveDemo(browser, url), ...savePictures(browser, url)]);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
