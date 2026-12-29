'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { checkSizes } = require('./parts.js');
const { loadScripts } = require('../unit/helpers.js');
const { png } = require('../../tools/make-fixtures.js');

const { Formats, Metadata, Support } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Support']);
const fixture = (name) => ({ name, mimeType: '', buffer: fs.readFileSync(path.join(__dirname, '..', 'fixtures', name)) });
// Large enough to be zoomed, and with enough in it for the quality to matter.
const noise = (x, y) => (Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 16) & 63;
const LARGE = { name: 'large.png', mimeType: 'image/png', buffer: png({ width: 1600, height: 1000, at: (x, y) => [x >> 3, y >> 3, noise(x, y), 255] }) };
const TEXT = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('No image') };

test.use({ trace: 'off' }); // As in engine.spec.js.

test.beforeEach(({ page, baseURL }) => {
  page.problems = [];
  page.on('pageerror', (error) => page.problems.push(error.message));
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && page.problems.push(message.text()));
  page.context().on('request', (request) => {
    if (![baseURL, 'blob:'].some((start) => request.url().startsWith(start))) page.problems.push(request.url());
  });
});

test.afterEach(({ page }) => expect(page.problems).toEqual([]));

const add = (page, ...files) => page.locator('#files').setInputFiles(files);
const tiles = (page) => page.getByRole('list', { name: 'Images' }).getByRole('button');
const slider = (page) => page.getByRole('slider', { name: 'Divider between original and result' });
const resultLabel = (page) => page.locator('.label-after');
const format = (page, name) => page.getByRole('radio', { name, exact: true });
// The radio buttons themselves can't be seen; their labels are clicked.
const choose = (page, name) => page.locator('label', { has: format(page, name) }).click();
const naturalSize = (page, side) => page.locator(`.compare-${side}`).evaluate((node) => (node.complete ? [node.naturalWidth, node.naturalHeight] : null));
const allDone = (page, count) => expect(page.locator('.thumb[data-state="done"]')).toHaveCount(count);

// Gives files to the page as a drop or a paste does.
function transfer(page, kind, files) {
  return page.evaluate(([type, given]) => {
    const data = new DataTransfer();
    for (const { name, base64 } of given) data.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name));
    const options = { bubbles: true, cancelable: true };
    let event;
    if (type === 'paste') {
      // Firefox leaves files out of the clipboard of an event made here.
      event = Object.defineProperty(new Event('paste', options), 'clipboardData', { value: data });
    } else event = new DragEvent(type, { ...options, dataTransfer: data });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  }, [kind, files.map(({ name, buffer }) => ({ name, base64: buffer.toString('base64') }))]);
}

async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
  return { name: file.suggestedFilename(), bytes: new Uint8Array(fs.readFileSync(await file.path())) };
}

// The files of a ZIP file that only stores them.
function unzip(bytes) {
  const file = Buffer.from(bytes);
  const found = {};
  for (let at = 0; file.readUInt32LE(at) === 0x04034b50; ) {
    const [size, length] = [file.readUInt32LE(at + 18), file.readUInt16LE(at + 26)];
    const start = at + 30 + length;
    found[file.toString('utf8', at + 30, start)] = new Uint8Array(file.subarray(start, start + size));
    at = start + size;
  }
  return found;
}

test('adds images by picker, drop and paste, and compares them', async ({ page }) => {
  await page.goto('');
  await expect(page.locator('#can-open')).toContainText('PNG, JPEG, WebP');
  await expect(page.locator('#can-open')).toContainText('TIFF');
  await expect(page.locator('#can-save')).toContainText('PNG, JPEG');

  await test.step('three ways in', async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'choose files' }).click()]);
    await chooser.setFiles([LARGE]);
    await expect(tiles(page)).toHaveCount(1);
    expect(await transfer(page, 'dragover', [fixture('photo.jpg')])).toBe(true);
    await expect(page.getByText('Drop images to add them')).toBeVisible();
    expect(await transfer(page, 'drop', [fixture('photo.jpg')])).toBe(true);
    await expect(page.getByText('Drop images to add them')).toBeHidden();
    await expect(tiles(page)).toHaveCount(2);
    expect(await transfer(page, 'paste', [fixture('alpha.png')])).toBe(true);
    await allDone(page, 3);
  });

  await test.step('says what the image is and what became of it', async () => {
    await expect(page.getByRole('heading', { name: 'large.png' })).toBeVisible();
    await expect(page.locator('#image-about')).toHaveText('1600 × 1000 pixels');
    await expect(page.locator('.label-before')).toHaveText(/^Original · PNG · [\d.]+ MB$/);
    await expect(resultLabel(page)).toHaveText(/^WebP · [\d.]+ KB · −\d+%$/);
    await expect(page.locator('.strip .totals')).toHaveText(/^3 images · [\d.]+ MB → [\d.]+ KB$/);
    await tiles(page).nth(1).click();
    await expect(page.locator('#image-about')).toHaveText('16 × 32 pixels · has location');
    await expect(page.getByText('Location, camera, date and software removed')).toBeVisible();
    await tiles(page).nth(2).click();
    await expect(page.locator('#image-about')).toHaveText('32 × 16 pixels · transparent background');
    await expect(page.locator('.compare-sheet')).toHaveClass(/is-clear/);
    await tiles(page).nth(0).click();
  });

  const handle = slider(page);
  const clip = (side) => page.locator(`.compare-${side}`).evaluate((node) => node.style.clipPath);
  await test.step('the divider by mouse and keyboard', async () => {
    await expect(handle).toHaveAttribute('aria-valuetext', 'Showing 50% original');
    const box = await handle.boundingBox();
    const area = await page.locator('.compare').boundingBox();
    expect([box.width, box.height]).toEqual([44, 44]);
    await page.mouse.move(box.x + 22, box.y + 22);
    await page.mouse.down();
    await page.mouse.move(box.x + 22 - area.width / 4, box.y + 60, { steps: 4 });
    await page.mouse.up();
    await expect(handle).toHaveAttribute('aria-valuenow', '25');
    await expect(handle).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(handle).toHaveAttribute('aria-valuetext', 'Showing 27% original');
    await page.keyboard.press('End');
    await expect(handle).toHaveAttribute('aria-valuenow', '100');
    await page.keyboard.press('Home');
    await expect(handle).toHaveAttribute('aria-valuenow', '0');
    expect(await clip('after')).toMatch(/^inset\(0(?:px)? 0(?:px)? 0(?:px)? 0(?:px)?\)$|^inset\(0(?:px)?\)$/);
    const end = await handle.boundingBox();
    expect(end.x).toBeGreaterThanOrEqual(area.x); // Still whole.
  });

  await test.step('zoomed, both halves move together', async () => {
    for (let i = 0; i < 5; i++) await page.keyboard.press('PageUp');
    await page.locator('#zoom label', { hasText: '200%' }).click();
    const place = () => page.evaluate(() => {
      const box = (name) => document.querySelector(name).getBoundingClientRect();
      const [before, after, view] = ['.compare-before', '.compare-after', '.compare-scroll'].map(box);
      const cut = parseFloat(document.querySelector('.compare-after').style.clipPath.match(/([\d.]+)px\)$/)[1]);
      return { width: before.width, isSame: before.x === after.x && before.y === after.y, x: before.x, cutAt: Math.round(before.x + cut - view.x), middle: Math.round(document.querySelector('.compare-scroll').clientWidth / 2) };
    });
    const start = await place();
    expect(start).toMatchObject({ width: 3200, isSame: true, cutAt: start.middle });
    const area = await page.locator('.compare').boundingBox();
    await page.mouse.move(area.x + 200, area.y + 150);
    await page.mouse.down();
    await page.mouse.move(area.x + 80, area.y + 100, { steps: 3 });
    await page.mouse.up();
    await expect.poll(async () => (await place()).x).toBe(start.x - 120);
    await expect.poll(place).toMatchObject({ isSame: true, cutAt: start.middle });
    await page.locator('#zoom label', { hasText: 'Fit' }).click();
  });

  await test.step('arrow keys in the row, removing one and all', async () => {
    await tiles(page).nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tiles(page).nth(1)).toBeFocused();
    await expect(tiles(page).nth(1)).toHaveAttribute('aria-current', 'true');
    await expect(page.getByRole('heading', { name: 'photo.jpg' })).toBeVisible();
    await page.keyboard.press('Delete');
    await expect(tiles(page)).toHaveCount(2);
    await expect(page.getByRole('heading', { name: 'alpha.png' })).toBeVisible();
    await expect(tiles(page).nth(1)).toBeFocused();
    await page.getByRole('button', { name: 'Remove alpha.png' }).click();
    await expect(tiles(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(page.getByRole('button', { name: 'choose files' })).toBeFocused();
    await expect(page.locator('#workspace')).toBeHidden();
    await expect(page.locator('#undo-text')).toHaveText('1 image cleared');
  });
});

test('brings removed images back for a while, and then lets go of them', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    window.addresses = new Set();
    const [create, revoke] = [URL.createObjectURL, URL.revokeObjectURL];
    URL.createObjectURL = (blob) => {
      const url = create.call(URL, blob);
      addresses.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      addresses.delete(url);
      revoke.call(URL, url);
    };
  });
  await page.goto('');
  await page.evaluate(() => {
    const convert = Engine.convert;
    window.conversions = 0;
    Engine.convert = (...all) => {
      conversions++;
      return convert(...all);
    };
  });
  await add(page, fixture('photo.jpg'), fixture('alpha.png'), fixture('lossy.webp'));
  await allDone(page, 3);
  const undo = page.getByRole('button', { name: 'Undo' });
  const text = page.locator('#undo-text');

  await test.step('one image, with its place, choice and result', async () => {
    await tiles(page).nth(1).click();
    await page.getByRole('button', { name: 'Remove alpha.png' }).click();
    await expect(text).toHaveText('alpha.png removed');
    await expect(tiles(page)).toHaveCount(2);
    await undo.click();
    await expect(undo).toBeHidden();
    await expect(tiles(page)).toHaveCount(3);
    await expect(tiles(page).nth(1)).toHaveAccessibleName(/^alpha\.png converted/);
    await expect(tiles(page).nth(1)).toBeFocused();
    await expect(page.getByRole('heading', { name: 'alpha.png' })).toBeVisible();
    await expect(resultLabel(page)).toHaveText(/^WebP · /);
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('heading', { name: 'lossy.webp' })).toBeVisible();
    await page.keyboard.press('ArrowLeft');
  });

  await test.step('all of them, as long as the message has the focus', async () => {
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(text).toHaveText('3 images cleared');
    await expect(page.getByRole('button', { name: 'choose files' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(undo).toBeFocused();
    await page.clock.fastForward(60_000);
    await expect(undo).toBeVisible();
    await page.keyboard.press('Enter');
    await allDone(page, 3);
    await expect(page.getByRole('heading', { name: 'alpha.png' })).toBeVisible();
    expect(await page.evaluate(() => conversions), 'nothing is converted again').toBe(3);
  });

  await test.step('until the time is up, or there are new images', async () => {
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(undo).toBeVisible();
    await page.clock.fastForward(11_000);
    await expect(undo).toBeHidden();
    await expect.poll(() => page.evaluate(() => addresses.size)).toBe(0);
    await add(page, fixture('photo.jpg'));
    await allDone(page, 1);
    await page.getByRole('button', { name: 'Remove photo.jpg' }).click();
    await expect(undo).toBeVisible();
    await add(page, fixture('alpha.png'));
    await expect(undo).toBeHidden();
    await expect(tiles(page)).toHaveCount(1);
  });
});

test('converts again with other settings, and remembers them', async ({ page }) => {
  await page.goto('');
  const writable = await page.evaluate(() => Support.writable());
  await add(page, LARGE, fixture('alpha.png'));
  await allDone(page, 2);
  const sizeOf = async () => {
    await expect(resultLabel(page)).toHaveText(/%$|same size$/);
    return resultLabel(page).textContent();
  };

  await test.step('quality', async () => {
    const before = await sizeOf();
    await page.getByRole('slider', { name: 'Quality' }).fill('10');
    await expect(page.locator('output')).toHaveText('10');
    await expect.poll(sizeOf).not.toBe(before);
    await allDone(page, 2);
    if (writable.webpLossless) {
      await page.getByRole('checkbox', { name: 'Lossless' }).check();
      await expect(page.getByRole('slider', { name: 'Quality' })).toBeHidden();
      await allDone(page, 2);
      await page.getByRole('checkbox', { name: 'Lossless' }).uncheck();
    }
  });

  await test.step('format and background', async () => {
    await tiles(page).nth(1).click();
    await choose(page, 'JPEG');
    await expect(resultLabel(page)).toHaveText(/^JPEG · /);
    await page.getByLabel('Background color').fill('#00ff00');
    // The clear part of the fixture is its last quarter.
    const corner = () => page.locator('.compare-after').evaluate((node) => {
      if (!node.naturalWidth) return null;
      const context = Object.assign(document.createElement('canvas'), { width: 32, height: 16 }).getContext('2d');
      context.drawImage(node, 0, 0);
      return [...context.getImageData(28, 13, 1, 1).data].map((value) => Math.round(value / 64));
    });
    await expect.poll(corner).toEqual([0, 4, 0, 4]);
  });

  await test.step('formats that can’t be saved say why', async () => {
    await page.getByRole('button', { name: 'More', exact: true }).click();
    if (writable.avif) await expect(format(page, 'AVIF')).toBeEnabled();
    else {
      await expect(format(page, 'AVIF')).toBeDisabled();
      await expect(page.getByText('This browser can’t save AVIF images.')).toBeVisible();
      await expect(format(page, 'AVIF')).toHaveAccessibleDescription('This browser can’t save AVIF images.');
    }
  });

  await test.step('formats that browsers show badly or not at all', async () => {
    await choose(page, 'TIFF');
    await expect(resultLabel(page)).toHaveText(/^TIFF · /);
    await expect.poll(() => naturalSize(page, 'after')).toEqual([32, 16]);
    await choose(page, 'ICO');
    await expect(resultLabel(page)).toHaveText(/^ICO · /);
    await expect.poll(() => naturalSize(page, 'after')).toEqual([256, 256]);
    await page.getByRole('checkbox', { name: '256' }).uncheck();
    await expect.poll(() => naturalSize(page, 'after')).toEqual([48, 48]);
    for (const size of ['16', '32']) await page.getByRole('checkbox', { name: size }).uncheck();
    await page.getByRole('checkbox', { name: '48' }).click();
    await expect(page.getByRole('checkbox', { name: '48' })).toBeChecked();
    await expect(page.getByText('An icon needs at least one size.')).toBeVisible();
  });

  await test.step('after a reload', async () => {
    await page.reload();
    await add(page, fixture('photo.jpg'));
    await expect(format(page, 'ICO')).toBeChecked();
    await expect(page.getByRole('checkbox', { name: '48' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: '16' })).not.toBeChecked();
    await choose(page, 'JPEG');
    await expect(page.getByRole('slider', { name: 'Quality' })).toHaveValue('10');
    await expect(page.getByLabel('Background color')).toHaveValue('#00ff00');
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => !key.startsWith('pixelstudio.convert.')))).toEqual(['pixelstudio.tool']);
  });
});

// All that 1.1.0 could save, by the names it had there.
const SAVED = {
  theme: 'light', tool: 'compress', shortcuts: false, installDismissed: true,
  'convert.format': 'jpeg', 'convert.quality': 42, 'convert.lossless': true, 'convert.background': '#123456', 'convert.iconSizes': [16, 256],
  'compress.aim': 'size', 'compress.quality': 61, 'compress.size': 1.5, 'compress.unit': 'MB', 'compress.mayShrink': true, 'compress.colors': 'lossless', 'compress.isDithered': false,
};

test('keeps the settings of 1.1.0, and works with damaged ones', async ({ page }) => {
  const save = (all) => page.evaluate((entries) => {
    localStorage.clear();
    for (const [key, value] of entries) localStorage.setItem(`pixelstudio.${key}`, value);
  }, Object.entries(all));
  const visit = async (hash) => {
    await page.goto('about:blank');
    await page.goto(hash);
    await expect(page.locator('#can-open')).toContainText('PNG');
  };
  const tool = (name) => page.getByRole('link', { name }).click();
  const values = () => page.evaluate(() => [...document.querySelectorAll('.panel input')].map((input) => (['radio', 'checkbox'].includes(input.type) ? input.checked && input.value : input.value)).filter((value) => value !== false));
  await visit('');
  await save(Object.fromEntries(Object.entries(SAVED).map(([key, value]) => [key, JSON.stringify(value)])));
  await visit('');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(values).toEqual(['jpeg', '42', 'on', '#123456', '16', '256']);
  await tool('Resize & Crop');
  await expect(page.getByRole('radio', { name: 'Free', includeHidden: true })).toBeChecked();
  await tool('Compress');
  await expect.poll(values).toEqual(['size', '61', '1.5', 'MB', 'on', 'lossless']);
  await page.keyboard.press('a'); // Turned off.
  expect(await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((key) => [key.replace('pixelstudio.', ''), JSON.parse(localStorage[key])])))).toEqual(SAVED);

  // Each of them damaged, in several ways.
  for (const bad of ['{oops', 'null', '[]', '{"a":1}', '-1', '1e999', '"constructor"', '']) {
    await save(Object.fromEntries([...Object.keys(SAVED), 'resize.shape', 'resize.side', 'resize.common', 'resize.isSwapped'].map((key) => [key, bad])));
    await visit('');
    await expect.poll(values).toEqual(expect.arrayContaining(['webp', '80']));
    await tool('Compress');
    await expect.poll(values).toEqual(expect.arrayContaining(['quality', '75']));
    await tool('Resize & Crop');
    await expect.poll(values).toEqual(expect.arrayContaining(['free', 'keep']));
  }
  await add(page, fixture('photo.jpg'));
  await expect(page.locator('.crop-line')).toHaveText(/^Crop 16 × 32, kept as it was/);
});

test('saves one image or all, and leaves out what fails', async ({ page }) => {
  await page.goto('');
  await page.evaluate(() => {
    const convert = Engine.convert;
    const gate = new Promise((resolve) => (window.openGate = resolve));
    Engine.convert = async (...all) => {
      await gate;
      return convert(...all);
    };
  });
  await add(page, fixture('photo.jpg'), { ...fixture('alpha.png'), name: 'photo.png' }, TEXT);
  await expect(page.getByText('Converting…')).toBeVisible();
  await expect(page.locator('.thumb-type')).toHaveText(['JPEG', 'PNG', 'TXT']);
  await expect(page.locator('.compare-before')).toBeVisible();

  const zip = download(page, 'Download all (.zip)');
  await expect(page.locator('#download-status')).toHaveText('Finishing 3 images…');
  await page.evaluate(() => openGate());
  const { name, bytes } = await zip;
  expect(name).toBe('pixelstudio-images.zip');
  const files = unzip(bytes);
  expect(Object.keys(files)).toEqual(['photo.webp', 'photo (2).webp']);
  for (const content of Object.values(files)) expect(Formats.detect(content).type).toBe('webp');
  expect(Formats.dimensions(files['photo.webp'], 'webp')).toEqual({ width: 16, height: 32 });
  expect(Metadata.kinds(Metadata.read(files['photo.webp'], 'webp')).filter((kind) => kind !== 'icc')).toEqual([]);
  await expect(page.locator('#download-status')).toHaveText('2 images saved in a ZIP file. Left out: notes.txt.');

  await choose(page, 'PNG');
  const one = await download(page, 'Download this image');
  expect([one.name, Formats.detect(one.bytes).type, Formats.dimensions(one.bytes, 'png')]).toEqual(['photo.png', 'png', { width: 16, height: 32 }]);

  await allDone(page, 2);
  const failed = tiles(page).nth(2);
  await expect(failed).toHaveAccessibleName('notes.txt: This file is not an image of a known format, TXT');
  await failed.hover();
  await expect(page.locator('#tip')).toHaveText('notes.txt: This file is not an image of a known format.');
  await failed.click();
  await expect(page.locator('.compare-message p')).toHaveText('This file is not an image of a known format.');
  await expect(slider(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Download this image' })).toBeDisabled();
});

test('shows originals as they are converted, and says what was special', async ({ page }) => {
  await page.goto('');
  await page.evaluate(() => {
    window.said = [];
    new MutationObserver(() => said.push(document.getElementById('announce').textContent)).observe(document.getElementById('announce'), { childList: true, characterData: true, subtree: true });
  });
  // Browsers show this one on its side.
  await add(page, { name: 'turned.webp', mimeType: '', buffer: Buffer.from(Support.SAMPLES.webp, 'base64') }, fixture('animated.gif'), fixture('truncated.jpg'), fixture('unsized.svg'), fixture('sizes.ico'), fixture('tiff-pages.tif'));
  await expect(page.locator('#image-notes')).toHaveText(/orientation tag/);
  for (const side of ['before', 'after']) await expect.poll(() => naturalSize(page, side), side).toEqual([1, 2]);
  await tiles(page).nth(1).click();
  await expect(page.locator('#image-notes')).toHaveText(/animated/);
  // A still picture, and not the file, which would play.
  const still = await page.evaluate(async () => (await Views.original({ type: 'gif', facts: { isAnimated: true }, file: new File([Uint8Array.from(atob(Support.SAMPLES.png), (char) => char.charCodeAt(0))], 'x') })).type);
  expect(still).toBe('image/png');
  await tiles(page).nth(3).click();
  await expect(page.locator('#image-about')).toContainText(/^1024 × 512 pixels/);
  await tiles(page).nth(4).click();
  await expect.poll(() => naturalSize(page, 'before')).toEqual([48, 48]);
  await tiles(page).nth(5).click();
  await expect(page.locator('#image-notes')).toHaveText('Page 1 of 5. The other pages were not converted.');
  for (const side of ['before', 'after']) await expect.poll(() => naturalSize(page, side), side).toEqual([35, 21]);
  await expect.poll(() => page.evaluate(() => said.some((text) => /^turned\.webp converted, \d+ bytes, /.test(text)))).toBe(true);
});

test('has an address for each tool, and room for new ones', async ({ page }) => {
  await page.goto('#inspect');
  await expect(page).toHaveURL(/#convert$/);
  await expect(page.locator('#toast')).toHaveText(/^Inspect is not available yet/);
  const row = page.getByRole('navigation', { name: 'Tools' });
  await expect(row.getByRole('link', { name: 'Convert' })).toHaveAttribute('aria-current', 'page');
  const soon = row.getByRole('button', { name: /^Inspect soon\. Inspect is not available yet/ });
  await row.getByRole('link', { name: 'Convert' }).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  await expect(soon).toBeFocused();
  await expect(page.locator('#tip')).toHaveText(/^Inspect is not available yet/);
  await page.evaluate(() => (window.location.hash = '#nothing'));
  await expect(page).toHaveURL(/#convert$/);

  await add(page, fixture('photo.jpg'), fixture('alpha.png'));
  await allDone(page, 2);
  await page.evaluate(() => Tools.register({
    id: 'echo',
    name: 'Echo',
    settingsPanel: (host) => {
      const node = Dom.make('button', { type: 'button' }, 'Twice');
      node.addEventListener('click', () => host.change({ times: 2 }));
      return { node, settings: { times: 1 } };
    },
    process: async ({ file, name }, { times }) => ({ blob: new Blob(Array(times).fill(file), { type: file.type }), name: `echo-${name}` }),
    describeResult: ({ name }, { blob }) => ({ label: `Echo of ${blob.size} bytes`, spoken: `${name} echoed` }),
  }));
  await row.getByRole('link', { name: 'Echo' }).click();
  await expect(page).toHaveURL(/#echo$/);
  await expect(resultLabel(page)).toHaveText('Echo of 491 bytes');
  await expect(tiles(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Twice' }).click();
  await expect(resultLabel(page)).toHaveText('Echo of 982 bytes');
  await allDone(page, 2);
  expect(Object.keys(unzip((await download(page, 'Download all (.zip)')).bytes))).toEqual(['echo-photo.jpg', 'echo-alpha.png']);
  await page.goBack();
  await expect(page).toHaveURL(/#convert$/);
  await expect(resultLabel(page)).toHaveText(/^WebP · /);
});

test('has a sheet of settings on phones', async ({ browser, browserName, baseURL }) => {
  const isChromium = browserName === 'chromium';
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, ...(isChromium && { isMobile: true }) });
  const page = await context.newPage();
  await page.goto('');
  await expect(page.getByRole('button', { name: 'Choose images' })).toBeVisible();
  await checkSizes(page);
  await add(page, LARGE, ...Array.from({ length: 8 }, (_, i) => ({ ...fixture('photo.jpg'), name: `${i}.jpg` })));
  await allDone(page, 9);
  await checkSizes(page);
  await expect(page.getByRole('navigation', { name: 'Tools' }).getByRole('button')).toHaveCount(0);

  const area = await page.locator('.compare').boundingBox();
  expect(Math.abs(area.height / 844 - 0.45)).toBeLessThan(0.02);
  const list = page.locator('#strip-scroll');
  expect(await list.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  expect(await tiles(page).first().evaluate((node) => [node.offsetWidth, node.offsetHeight])).toEqual([56, 56]);

  const handle = slider(page);
  await expect(handle).toHaveCSS('touch-action', 'none');
  if (isChromium) {
    const [x, y] = [area.x + area.width / 2, area.y + area.height / 2];
    const session = await context.newCDPSession(page);
    const touch = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', { x, y });
    await touch('touchMove', { x: x + 39, y });
    await touch('touchMove', { x: x + 78, y: y + 5 });
    await touch('touchEnd');
    await expect(handle).toHaveAttribute('aria-valuenow', '70');
  }

  await expect(page.getByRole('button', { name: 'Save all (.zip)' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Save this image' })).toBeHidden();
  await page.getByRole('button', { name: 'More settings' }).click();
  await expect(page.getByRole('button', { name: 'Save this image' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('Hidden information such as location')).toBeVisible();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await choose(page, 'ICO');
  await checkSizes(page);
  await choose(page, 'JPEG');
  await checkSizes(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await checkSizes(page);
  await page.getByRole('button', { name: 'Fewer settings' }).click();
  await checkSizes(page);
  await expect(page.getByRole('button', { name: 'Save all (.zip)' })).toBeInViewport({ ratio: 1 });
  await context.close();
});
