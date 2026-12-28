'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { checkSizes } = require('./parts.js');
const { loadScripts } = require('../unit/helpers.js');
const { readZip } = require('../read-images.js');

const FIXTURES = path.join(__dirname, '..', 'fixtures');
const { Formats } = loadScripts(['SvgFile', 'Formats']);
const photo = (name) => ({ name, mimeType: 'image/jpeg', buffer: fs.readFileSync(path.join(FIXTURES, 'photo.jpg')) });
const broken = { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('No image') };
const photos = (count) => Array.from({ length: count }, (_, i) => photo(`${i + 1}.jpg`));

// Firefox says this of any page that does something while it scrolls.
const SCROLL_NOTE = 'scroll-linked positioning effect';

test.use({ trace: 'off' }); // As in engine.spec.js.

test.beforeEach(async ({ page, baseURL }) => {
  page.problems = [];
  page.on('pageerror', (error) => page.problems.push(error.message));
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && !message.text().includes(SCROLL_NOTE) && page.problems.push(message.text()));
  page.context().on('request', (request) => {
    if (![baseURL, 'blob:'].some((start) => request.url().startsWith(start))) page.problems.push(request.url());
  });
  await page.goto('');
});

test.afterEach(({ page }) => expect(page.problems).toEqual([]));

const add = (page, files) => page.locator('#files').setInputFiles(files);
const tile = (page, name) => page.getByRole('list', { name: 'Images' }).getByRole('button', { name });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const progress = (page) => page.locator('#progress-text');
const chosen = (page) => page.locator('#image-name');
// Whether the browser would ask before leaving.
const asks = (page) => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

// Lets the engine finish only as many images as the test says.
const hold = (page, count) => page.evaluate((first) => {
  const convert = Engine.convert;
  let free = first;
  let waiting = [];
  window.release = (more = Infinity) => {
    free += more;
    for (const go of waiting.splice(0, free)) {
      free--;
      go();
    }
  };
  Engine.convert = async (file, format, options) => {
    if (free > 0) free--;
    else {
      await new Promise((resolve, reject) => {
        waiting.push(resolve);
        options.signal?.addEventListener('abort', () => {
          waiting = waiting.filter((each) => each !== resolve);
          reject(new Error('stopped'));
        });
      });
    }
    return convert(file, format, options);
  };
}, count);

async function download(page, name) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
  return { name: file.suggestedFilename(), files: readZip(new Uint8Array(fs.readFileSync(await file.path()))) };
}

test('cancels, continues and tries again, with one broken file', async ({ page }) => {
  await hold(page, 5);
  expect(await asks(page)).toBe(false);
  const files = photos(12);
  files[2] = broken;
  await add(page, files);
  await expect(progress(page)).toHaveText('5 of 12 done');
  const bar = page.getByRole('progressbar', { name: 'Images done' });
  await expect(bar).toHaveAttribute('aria-valuenow', '5');
  expect(await asks(page), 'while converting').toBe(true);

  await button(page, 'Cancel').click();
  await expect(progress(page)).toHaveText('Stopped. 5 of 12 done');
  await expect(button(page, 'Continue')).toBeFocused();
  await expect(page.locator('.thumb[data-state="working"]')).toHaveCount(0);
  await expect(page.locator('.thumb[data-state="done"]')).toHaveCount(4);
  await page.evaluate(() => release(1));
  // What is finished can be saved, and one more image can be asked for.
  await tile(page, /^9\.jpg/).click();
  await Promise.all([page.waitForEvent('download'), button(page, 'Download this image').click()]);
  await expect(progress(page)).toHaveText('Stopped. 6 of 12 done');
  const some = await download(page, 'Download all (.zip)');
  expect(some.files.map(({ name }) => name)).toEqual(['1.webp', '2.webp', '4.webp', '5.webp', '9.webp']);
  await expect(page.locator('#download-status')).toHaveText('5 images saved in a ZIP file. Left out: broken.png. Not done yet: 6.');
  expect(await asks(page), 'all that is finished is saved').toBe(false);

  await button(page, 'Continue').click();
  await expect(button(page, 'Cancel')).toBeFocused();
  await page.evaluate(() => release());
  await expect(progress(page)).toHaveText('1 image failed');
  await expect(page.locator('.thumb[data-state="done"]')).toHaveCount(11);
  expect(await asks(page), 'finished and not saved').toBe(true);

  // The file is whole the next time.
  await page.evaluate(async () => {
    const convert = Engine.convert;
    Engine.convert = (file, format, options) => (file.name === 'broken.png' && window.isWhole
      ? convert(new File([Uint8Array.from(atob(Support.SAMPLES.png), (char) => char.charCodeAt(0))], file.name), format, options)
      : convert(file, format, options));
  });
  await tile(page, /^broken\.png/).click();
  await button(page, 'Retry').click();
  await expect(page.locator('.compare-message')).toContainText('not an image of a known format');
  await expect(tile(page, /^broken\.png/)).toBeFocused();
  await page.evaluate(() => (window.isWhole = true));
  await button(page, 'Retry failed').click();
  await expect(page.locator('.thumb[data-state="done"]')).toHaveCount(12);
  await expect(page.locator('#progress')).toBeHidden();
});

test('after Cancel, new settings are for the selected image, and never mix with older results', async ({ page }) => {
  await hold(page, 4);
  await add(page, photos(8));
  await expect(progress(page)).toHaveText('4 of 8 done');
  await button(page, 'Cancel').click();
  await page.getByRole('radio', { name: 'JPEG' }).check();
  await expect(progress(page)).toHaveText('Stopped. 0 of 8 done, 3 out of date');
  await expect(page.locator('.thumb[data-state="outdated"]')).toHaveCount(3);
  await expect(page.locator('.thumb[data-state="working"]')).toHaveCount(1);
  // Asked for while the selected image is still worked on.
  const [some] = await Promise.all([download(page, 'Download all (.zip)'), page.evaluate(() => release(1))]);
  expect(some.files.map(({ name }) => name)).toEqual(['1.jpg']);
  await expect(page.locator('#download-status')).toHaveText('1 image saved in a ZIP file. Not done yet: 7.');

  await tile(page, '2.jpg, out of date until you continue').click();
  await expect(page.locator('.compare-busy')).toHaveText('Out of date');
  await tile(page, '8.jpg, waiting').click();
  await expect(page.locator('.compare-busy')).toHaveText('Stopped');
  await expect(progress(page)).toHaveText('Stopped. 1 of 8 done, 3 out of date');
  await button(page, 'Continue').click();
  await page.evaluate(() => release());
  await expect(page.locator('.thumb[data-state="done"]')).toHaveCount(8);
  const all = await download(page, 'Download all (.zip)');
  expect(all.files.map(({ name }) => name)).toEqual(photos(8).map(({ name }) => name));
});

test('replaces a worker that crashes, and tries its image once more', async ({ page }) => {
  await page.evaluate(() => {
    // The worker ends without an answer, as when its memory runs out.
    const post = Worker.prototype.postMessage;
    window.crashes = { 'once.jpg': 1, 'always.jpg': Infinity };
    window.begun = [];
    Worker.prototype.postMessage = function (message, transfer) {
      const { name } = message.job.file;
      begun.push(name);
      if (crashes[name]-- > 0) this.dispatchEvent(new ErrorEvent('error', { cancelable: true }));
      else post.call(this, message, transfer);
    };
  });
  await add(page, [photo('once.jpg'), photo('always.jpg'), photo('a.jpg'), photo('b.jpg')]);
  await expect(progress(page)).toHaveText('1 image failed');
  await expect(tile(page, 'always.jpg: This image could not be worked on. It may be too large for this device')).toBeVisible();
  await expect(page.locator('.thumb[data-state="done"]')).toHaveCount(3);
  const begun = await page.evaluate(() => begun);
  expect(begun.filter((name) => name === 'once.jpg')).toHaveLength(2);
  expect(begun.filter((name) => name === 'always.jpg')).toHaveLength(2);
});

test('takes in folders, and keeps them in the ZIP file', async ({ page }, info) => {
  const root = info.outputPath('trip');
  for (const [name, source] of [['b.jpg', 'photo.jpg'], ['day 1/a.png', 'alpha.png'], ['day 1/a.gif', 'animated.gif'], ['day 1/deep/a.png', 'alpha.png'], ['notes.txt'], ['day 1/list.csv'], ['.hidden']]) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    if (source) fs.copyFileSync(path.join(FIXTURES, source), path.join(root, name));
    else fs.writeFileSync(path.join(root, name), 'text');
  }
  await expect(page.locator('#empty').getByRole('button', { name: 'Add a folder' })).toBeVisible();
  await page.locator('#folder').setInputFiles(root);
  await expect(page.locator('#toast')).toHaveText('4 images added. 2 files skipped, as they are no images.');
  await expect(page.locator('.thumb[data-state="done"]')).toHaveCount(4);

  // Dropped folders come as entries, and these have names that Windows refuses.
  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const file = (name) => ({ name, isDirectory: false, file: (resolve) => resolve(new File([bytes], name)) });
    const folder = (name, ...content) => ({ name, isDirectory: true, createReader: () => ({ readEntries: (resolve) => resolve(content.splice(0)) }) });
    const entries = [folder('bad: name', folder('CON', file('x.jpg')), file('y.jpg'))];
    const items = entries.map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry }));
    const event = Object.defineProperty(new Event('drop', { cancelable: true, bubbles: true }), 'dataTransfer', { value: { types: ['Files'], items, files: [] } });
    document.body.dispatchEvent(event);
  }, photo('').buffer.toString('base64'));
  await expect(page.locator('#toast')).toHaveText('2 images added.');
  await expect(page.locator('.thumb[data-state="done"]')).toHaveCount(6);
  await tile(page, /^x\.jpg/).click();
  await expect(page.locator('#image-about')).toContainText('in bad: name/CON');

  const { files } = await download(page, 'Download all (.zip)');
  const names = files.map(({ name }) => name);
  expect(names.slice().sort()).toEqual(['bad_ name/_CON/x.webp', 'bad_ name/y.webp', 'trip/b.webp', 'trip/day 1/a (2).webp', 'trip/day 1/a.webp', 'trip/day 1/deep/a.webp']);
  for (const { bytes } of files) expect(Formats.detect(new Uint8Array(bytes)).type).toBe('webp');

  await test.step('in parts, when one file can’t hold everything', async () => {
    await page.evaluate(() => {
      const { parts } = Zip;
      Zip.parts = (all) => parts(all, { maxFiles: 4 });
    });
    await button(page, 'Download all (.zip)').click();
    await expect(page.locator('#parts')).toContainText('more than one ZIP file can hold. Save them in 2 parts:');
    const saved = [];
    for (const part of [1, 2]) {
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `Part ${part} of 2` }).click()]);
      expect(file.suggestedFilename()).toBe(`pixelstudio-images-${part}-of-2.zip`);
      saved.push(...readZip(new Uint8Array(fs.readFileSync(await file.path()))).map(({ name }) => name));
    }
    expect(saved).toEqual(names);
  });
});

test('draws only the tiles in view of 1,000 images, and takes no more', async ({ page }) => {
  await hold(page, 0);
  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const data = new DataTransfer();
    for (let i = 1; i <= 1001; i++) data.items.add(new File([bytes], `${i}.jpg`));
    const event = Object.defineProperty(new Event('drop', { cancelable: true, bubbles: true }), 'dataTransfer', { value: { types: ['Files'], items: [], files: data.files } });
    document.body.dispatchEvent(event);
  }, photo('').buffer.toString('base64'));
  await expect(page.locator('#toast')).toHaveText('1000 images added. There can be 1,000 images at a time. The others were left out.');
  const tiles = page.locator('#strip li');
  const drawn = async () => {
    const count = await tiles.count();
    return count > 10 && count < 40;
  };
  await expect.poll(drawn).toBe(true);
  await expect(tiles.first()).toHaveAttribute('aria-setsize', '1000');

  await tile(page, /^1\.jpg/).focus();
  await page.keyboard.press('End');
  await expect(tile(page, /^1000\.jpg/)).toBeFocused();
  await expect(tile(page, /^1000\.jpg/)).toBeInViewport({ ratio: 1 });
  await expect(chosen(page)).toHaveText('1000.jpg');
  await expect(tiles.last()).toHaveAttribute('aria-posinset', '1000');
  for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowLeft');
  await expect(tile(page, /^975\.jpg/)).toBeFocused();
  await expect(tile(page, /^975\.jpg/)).toBeInViewport({ ratio: 1 });

  // Scrolled away, the chosen tile is still there for the Tab key.
  await page.locator('#strip-scroll').evaluate((node) => (node.scrollLeft = 0));
  await expect(tile(page, /^1\.jpg/)).toBeInViewport({ ratio: 1 });
  await expect(tile(page, /^975\.jpg/)).toBeFocused();
  expect(await drawn()).toBe(true);
  const places = await tiles.evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute('aria-posinset'))));
  expect(places).toEqual([...places].sort((a, b) => a - b));
  await page.keyboard.press('Delete');
  await expect(tiles.first()).toHaveAttribute('aria-setsize', '999');
  await expect(tile(page, /^976\.jpg/)).toBeFocused();
});

test('has shortcuts, which leave other controls alone', async ({ page }) => {
  const opened = page.waitForEvent('filechooser');
  await expect(button(page, 'choose files')).toBeVisible(); // By now the browser reports file pickers.
  await page.keyboard.press('a');
  const chooser = await opened;
  await chooser.setFiles(photos(3));
  await expect(page.locator('.thumb[data-state="done"]')).toHaveCount(3);
  await page.keyboard.press('ArrowRight');
  await expect(chosen(page)).toHaveText('2.jpg');
  await page.keyboard.press('ArrowLeft');
  await expect(chosen(page)).toHaveText('1.jpg');
  await page.keyboard.press('2');
  await expect(page.getByRole('radio', { name: '200%' })).toBeChecked();
  expect((await page.locator('.compare-sheet').boundingBox()).width).toBe(32);
  await page.keyboard.press('0');
  await expect(page.getByRole('radio', { name: 'Fit' })).toBeChecked();
  const [one] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('d')]);
  const [all] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Shift+D')]);
  expect([one.suggestedFilename(), all.suggestedFilename()]).toEqual(['1.webp', 'pixelstudio-images.zip']);

  await page.getByRole('slider', { name: 'Quality' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('slider', { name: 'Quality' })).toHaveValue('79');
  await expect(chosen(page)).toHaveText('1.jpg');

  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await page.keyboard.press('?');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('row', { name: /^Remove this image/ })).toHaveText('Remove this imageDelete⌫');
  await page.keyboard.press('Delete');
  await dialog.getByRole('checkbox').uncheck();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#strip li'), 'Escape only closes, and nothing was removed').toHaveCount(3);
  await page.keyboard.press('?');
  await page.keyboard.press('2');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('radio', { name: 'Fit' })).toBeChecked();
  await button(page, 'More actions').click();
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await dialog.getByRole('checkbox').check();
  await button(page, 'Close').click();
  await expect(button(page, 'More actions')).toBeFocused();
  await page.locator('.compare-handle').focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('#undo-text')).toHaveText('1.jpg removed');
});

test('fits phones while it works, stopped, and with the list of shortcuts', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await hold(page, 3);
  await add(page, photos(9));
  await expect(progress(page)).toHaveText('3 of 9 done');
  await expect(button(page, 'Cancel')).toBeInViewport({ ratio: 1 });
  await checkSizes(page);
  await button(page, 'Cancel').click();
  await expect(button(page, 'Continue')).toBeInViewport({ ratio: 1 });
  await expect(button(page, 'Save all (.zip)')).toBeInViewport({ ratio: 1 });
  await checkSizes(page);
  await button(page, 'More actions').click();
  await checkSizes(page);
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInViewport({ ratio: 1 });
  await checkSizes(page);
});
