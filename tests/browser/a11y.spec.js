'use strict';

// Accessibility: axe on every screen, menu, dialog and message in both themes, a
// walk with only the keyboard, the focus after dialogs, and 200% zoom.
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { fixture, grainyPicture, photos, largePicture, parts } = require('./parts.js');
const { heic, lake, plain } = require('./inspect-files.js');
const { readZip } = require('../read-images.js');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 860 };
const TEXT = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('No image') };

test.use({ trace: 'off' });

// Reports the serious and critical problems on the page as it is now.
async function audit(page, where, problems, rules = {}) {
  // The bar of a running batch moves without an end.
  await page.waitForFunction(() => document.getAnimations().every(({ playState, effect }) => playState !== 'running' || effect.getTiming().iterations === Infinity));
  // Not as a script of the page, whose policy would rightly refuse it.
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(AXE);
  const found = await page.evaluate(async (which) => {
    const { violations } = await window.axe.run(document, { resultTypes: ['violations'], rules: which });
    return violations.map(({ id, impact, nodes }) => ({ id, impact, nodes: nodes.map(({ target }) => target.join(' ')) }));
  }, rules);
  for (const { id, impact, nodes } of found) {
    if (impact === 'serious' || impact === 'critical') problems.push(`${where}: ${id} (${impact}) ${nodes.slice(0, 3).join(', ')}`);
  }
}

// Shows what depends on the browser, the system or a new version.
const showBars = (page) => page.evaluate(() => {
  for (const id of ['install-offer', 'menu-install', 'menu-sharing', 'update-bar']) document.getElementById(id).hidden = false;
  document.getElementById('update-note').textContent = 'This takes the images off the page.';
});

const dialog = (page) => page.getByRole('dialog', { name: 'Keyboard shortcuts' });
const openMenu = (page) => parts(page).button('More actions').click();
async function openShortcuts(page) {
  await openMenu(page);
  await page.locator('#menu-shortcuts').click();
  await expect(dialog(page)).toBeVisible();
}

// What is chosen and looks the same as something that is not.
const lookAlike = (page) => page.evaluate(() => [['.tool', '[aria-current]'], ['.tab', '[aria-selected="true"]'], ['.segmented input', ':checked'], ['.crop-word', '[aria-pressed="true"]']].flatMap(([all, chosen]) => {
  const look = (node) => {
    const { backgroundColor, borderBottomColor, outlineColor } = getComputedStyle(node.matches('input') ? node.nextElementSibling : node);
    return [backgroundColor, borderBottomColor, outlineColor].join();
  };
  const seen = [...document.querySelectorAll(all)].filter((node) => (node.matches('input') ? node.parentElement : node).checkVisibility() && !node.disabled);
  const others = new Set(seen.filter((node) => !node.matches(chosen)).map(look));
  return seen.filter((node) => node.matches(chosen) && others.has(look(node))).map((node) => node.textContent || node.value);
}));

// Every screen, each as `check` should see it. Starts on the empty page.
async function eachScreen(page, check, { isPhone }) {
  const { add, button, choose, inState, tiles, format, hold, progress } = parts(page);
  await expect(page.locator('#can-save')).toContainText('PNG');
  await check('empty page');
  await showBars(page);
  await check('install and update bars');
  await openMenu(page);
  await check('menu');
  await page.keyboard.press('Escape');
  await openShortcuts(page);
  await check('shortcuts');
  await page.keyboard.press('Escape');

  await add(largePicture(), fixture('alpha.png'), fixture('animated.gif'), fixture('truncated.jpg'), TEXT);
  await expect(inState('failed')).toHaveCount(1);
  await expect(progress).toHaveText('1 image failed');
  await expect(inState('done')).toHaveCount(4);
  await check('images');
  if (isPhone) {
    await button('More settings').click();
    await check('sheet');
  } else {
    await tiles.nth(2).hover();
    await expect(page.locator('#tip')).toBeVisible();
    await check('tip');
  }
  await choose('JPEG');
  await expect(page.getByLabel('Background color')).toBeVisible();
  await check('JPEG');
  await button('More').click();
  await check('more formats');
  if (await format('AVIF').isDisabled()) await expect(page.getByText('This browser can’t save AVIF images.')).toBeVisible();
  await choose('ICO');
  for (const size of ['256', '32', '16']) await page.getByRole('checkbox', { name: size }).uncheck();
  await page.getByRole('checkbox', { name: '48' }).click();
  await expect(page.getByText('An icon needs at least one size.')).toBeVisible();
  await check('icon sizes');
  await choose('TIFF');
  await expect(inState('done')).toHaveCount(4);
  if (isPhone) await button('Fewer settings').click();
  await choose('200%');
  await check('zoomed');
  await choose('Fit');
  await tiles.nth(4).click();
  await expect(page.locator('.compare-message')).toBeVisible();
  await check('failed image');
  await tiles.first().click();
  await page.locator('#remove').click();
  await expect(button('Undo')).toBeVisible();
  await check('undo');

  await hold(1);
  await add(...photos(12));
  await expect(progress).toHaveText('5 of 16 done');
  await check('running');
  await button('Cancel').click();
  await expect(button('Continue')).toBeVisible();
  await check('stopped');
  await choose('PNG');
  await expect(inState('outdated')).not.toHaveCount(0);
  await check('out of date');
  await page.evaluate(() => {
    release();
    const { parts: cut } = Zip;
    Zip.parts = (all) => cut(all, { maxFiles: 9 });
  });
  await button('Continue').click();
  await expect(progress).toHaveText('1 image failed');
  await button(isPhone ? 'Save all (.zip)' : 'Download all (.zip)').click();
  await expect(page.locator('#parts')).toBeVisible();
  await check('ZIP file in parts');
}

// Those of Compress that Convert doesn't have.
async function compressScreens(page, check, { isPhone }) {
  const { add, button, choose, hold, inState, progress, tiles } = parts(page);
  await expect(page.locator('#can-open')).toContainText('PNG');
  await check('empty page of Compress');
  await add(grainyPicture(), fixture('photo.jpg'), fixture('animated.gif'), TEXT);
  await expect(inState('done')).toHaveCount(2);
  await expect(inState('left-out')).toHaveCount(1);
  await check('Compress');
  await choose('100% · check quality');
  await check('Compress at 100%');
  if (isPhone) {
    await button('More settings').click();
    await check('sheet of Compress');
    await button('Fewer settings').click();
  }
  await choose('File size');
  await page.getByRole('spinbutton', { name: 'At most, for each image' }).fill('1');
  await expect(page.getByText(/^Smallest possible/).last()).toBeVisible();
  await check('a file size that can’t be met');
  if (isPhone) await button('More settings').click();
  await page.getByRole('spinbutton', { name: 'At most, for each image' }).fill('0');
  await expect(page.getByText(/^Enter a size/)).toBeVisible();
  await check('a file size that makes no sense');
  if (isPhone) await button('Fewer settings').click();
  await choose('Quality');
  await tiles.nth(1).click();
  await expect(page.locator('.label-after')).toHaveText(/^Already small/);
  await check('a kept image');
  await tiles.nth(2).click();
  await expect(button('Open in Convert')).toBeVisible();
  await check('an image that is left out');

  await hold(1, 'compress');
  await add(...photos(6));
  await expect(progress).toHaveText('5 of 10 done');
  await check('compressing');
  await button('Cancel').click();
  await expect(button('Continue')).toBeVisible();
  await check('compressing stopped');
  await page.getByRole('slider', { name: 'Quality' }).fill('30');
  await expect(inState('outdated')).not.toHaveCount(0);
  await check('compressed images out of date');
}

// Those of Resize & Crop that the others don't have.
async function resizeScreens(page, check, { isPhone }) {
  const { add, button, choose, hold, inState, progress } = parts(page);
  const field = (name) => page.getByRole('spinbutton', { name, exact: true });
  await expect(page.locator('#can-open')).toContainText('PNG');
  await check('empty page of Resize & Crop');
  await add(grainyPicture(), fixture('alpha.png'), fixture('photo.jpg'));
  await expect(inState('done')).toHaveCount(1);
  await check('Resize & Crop');
  await button('Flip').click();
  await page.getByRole('button', { name: 'Undo: Flipped' }).click();
  await check('a step undone');
  await choose('Other');
  const openTab = async (name) => isPhone && page.getByRole('tab', { name, exact: true }).click();
  await page.getByText('Exact frame', { exact: true }).click();
  await check('exact numbers');
  await openTab('Size');
  await choose('Pixels');
  await field('Width').fill('2000');
  await expect(page.getByText('3 of 3 images are smaller than this size, so they keep the size of their crop.')).toBeVisible();
  await check('all settings, and a size that is too large');
  await field('Width').fill('0');
  await expect(field('Width')).toHaveAttribute('aria-invalid', 'true');
  await check('a size that makes no sense');
  await choose('Percent');
  await button('Common sizes').click();
  await page.getByRole('option', { name: /^Square post/ }).click();
  await page.getByRole('button', { name: /^Common size/ }).click();
  await check('list of common sizes');
  await page.keyboard.press('Escape');
  await openTab('Use for');
  await choose('This image');
  await expect(page.locator('.thumb-badge svg')).toHaveCount(1);
  await check('an image with its own settings');
  await openTab('Shape');
  await field('Straighten, in degrees').fill('-9');
  await button('Turn right').click();
  await check('straightened');
  await button('Preview').click();
  await expect(page.getByRole('img', { name: 'Result' })).toBeVisible();
  await check('preview');
  await button('Preview').click();
  await expect(page.locator('.crop-line')).toHaveText(/ · PNG · /); // Nothing is about to be made.
  await hold(1, 'crop');
  await button(isPhone ? 'Save all (.zip)' : 'Download all (.zip)').click();
  await expect(progress).toHaveText('2 of 3 done');
  await check('making the others');
  await button('Cancel').click();
  await expect(button('Continue')).toBeVisible();
  await check('stopped while making the others');
}

async function inspectScreens(page, check, { isPhone = false } = {}) {
  const { add, tiles, button } = parts(page);
  await expect(page.locator('#can-open')).toContainText('HEIC');
  await check('empty page');
  await add(await lake(page), plain(), heic(), TEXT);
  await expect(page.locator('.report-counts')).toHaveText('3 High, 2 Medium');
  await expect(page.locator('.map-place')).toHaveText(/^Switzerland/);
  await check('a report');
  const tab = (name) => isPhone && page.getByRole('tab', { name }).click();
  if (isPhone) await button('More about the place').click();
  await tab('Details');
  for (const part of ['camera', 'size', 'everything']) {
    const summary = page.locator(`details[data-part="${part}"] summary`);
    await summary.click();
    await expect(page.locator(`details[data-part="${part}"]`)).toHaveAttribute('open');
    if (part === 'everything') await expect(page.locator('.entries .values').first()).toBeVisible();
    await check(`only ${part}`);
    if (part !== 'everything') await summary.click();
  }
  await page.getByRole('searchbox').fill('sample');
  await expect(page.locator('.entries .values > div')).toHaveCount(1);
  await check('a search');
  await page.getByRole('searchbox').fill('nothing like that');
  await expect(page.locator('.entries .values > div')).toHaveCount(0);
  await check('a search that finds nothing');
  await page.getByRole('searchbox').fill('');
  for (const part of ['camera', 'size']) await page.locator(`details[data-part="${part}"] summary`).click();
  await button('Export').click();
  await check('saving the details');
  await page.keyboard.press('Escape');
  await button('Compare with…').click();
  await check('choosing what to compare with');
  await page.getByRole('dialog').getByRole('button', { name: 'plain.png' }).click();
  await expect(page.locator('.comparison-picture img')).toHaveCount(2);
  await page.getByRole('checkbox', { name: 'Show all details' }).check();
  await check('a comparison');
  await button('Back to the report').click();
  await tab('Remove');
  await page.locator('label', { has: page.getByRole('radio', { name: 'All', exact: true }) }).click();
  await check('what is removed');
  await tab('Report');
  await button('Show the older version beside the picture').click();
  await expect(page.locator('.report .pair img')).toHaveCount(2);
  await check('everything open');
  const go = (at) => (isPhone ? button('Next image') : tiles.nth(at)).click();
  await go(1);
  await expect(page.locator('.nothing')).toBeVisible();
  await check('nothing found');
  await go(2);
  await expect(page.locator('.report-picture')).toHaveText(/^This browser can’t show HEIC/);
  await tab('Remove');
  await expect(page.locator('.remove-trouble')).toBeVisible();
  await check('a format that can’t be cleaned');
  await tab('Report');
  await check('without a picture');
  await go(3);
  await expect(page.locator('.compare-message')).toBeVisible();
  await check('a file that is no image');
  await page.evaluate(() => {
    document.getElementById('load').hidden = document.getElementById('load-again').hidden = false;
    document.getElementById('load-text').textContent = 'Inspect couldn’t be loaded.';
  });
  await check('code that could not be loaded');
}

for (const theme of ['dark', 'light']) {
  for (const [name, size] of [['on a computer', DESKTOP], ['on a phone', PHONE]]) {
    test(`axe: every screen ${name}, ${theme}`, async ({ page }) => {
      const problems = [];
      await page.addInitScript((choice) => localStorage.setItem('pixelstudio.theme', JSON.stringify(choice)), theme);
      await page.setViewportSize(size);
      await page.goto('');
      await page.evaluate(() => Dom.toast('100 images added.', 60_000)); // With a message.
      await expect(page.locator('#toast')).toBeVisible();
      await eachScreen(page, (where) => audit(page, where, problems), { isPhone: size === PHONE });
      expect(problems).toEqual([]);
    });

    test(`axe: Compress ${name}, ${theme}`, async ({ page }) => {
      const problems = [];
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize(size);
      await page.goto('#compress');
      await compressScreens(page, (where) => audit(page, where, problems), { isPhone: size === PHONE });
      expect(problems).toEqual([]);
    });
  }

  for (const [name, size] of [['on a computer', DESKTOP], ['on a phone', PHONE]]) {
    test(`axe: Resize & Crop ${name}, ${theme}`, async ({ page }) => {
      const problems = [];
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize(size);
      await page.goto('#resize');
      await resizeScreens(page, (where) => audit(page, where, problems), { isPhone: size === PHONE });
      expect(problems).toEqual([]);
    });
  }

  for (const [name, size] of [['on a computer', DESKTOP], ['on a phone', PHONE]]) {
    test(`axe: Inspect ${name}, ${theme}`, async ({ page }) => {
      const problems = [];
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize(size);
      await page.goto('#inspect');
      await inspectScreens(page, (where) => audit(page, where, problems), { isPhone: size === PHONE });
      expect(problems).toEqual([]);
    });
  }

  test(`axe: inside another page, ${theme}`, async ({ page, baseURL }) => {
    const problems = [];
    await page.emulateMedia({ colorScheme: theme });
    await page.setContent(`<!DOCTYPE html><html lang="en"><title>Other</title><main><h1>Other</h1><iframe src="${baseURL}" width="800" height="400" title="Embedded"></iframe></main>`);
    const frame = page.frames()[1];
    await expect(page.frameLocator('iframe').getByRole('link')).toBeVisible();
    await audit(frame, 'refused', problems);
    expect(problems).toEqual([]);
  });
}

for (const [name, size] of [['on a computer', DESKTOP], ['on a phone', PHONE]]) test(`axe: Resize & Crop in high contrast, and with less motion, ${name}`, async ({ page }) => {
  const problems = [];
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await page.setViewportSize(size);
  await page.goto('#resize');
  await resizeScreens(page, async (where) => {
    // The colors are those of the system, and axe looks at the ones they replace.
    await audit(page, where, problems, { 'color-contrast': { enabled: false } });
    expect(await page.evaluate(() => document.getAnimations().length), where).toBe(0);
    expect(await lookAlike(page), where).toEqual([]);
  }, { isPhone: size === PHONE });
  expect(problems).toEqual([]);
});

for (const [name, size] of [['on a computer', DESKTOP], ['on a phone', PHONE]]) test(`axe: Inspect in high contrast, and with less motion, ${name}`, async ({ page }) => {
  const problems = [];
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await page.setViewportSize(size);
  await page.goto('#inspect');
  await inspectScreens(page, async (where) => {
    await audit(page, where, problems, { 'color-contrast': { enabled: false } });
    expect(await page.evaluate(() => document.getAnimations().length), where).toBe(0);
    expect(await lookAlike(page), where).toEqual([]);
  }, { isPhone: size === PHONE });
  expect(problems).toEqual([]);
});

test('Inspect has headings, lists and names for all that it shows, in the order of the keys', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('pixelstudio.inspect.open', '["camera","size"]'));
  await page.setViewportSize(DESKTOP);
  await page.goto('#inspect');
  const { add, button } = parts(page);
  await add(await lake(page));
  await expect(page.locator('.map-place')).toHaveText(/^Switzerland/);
  expect(await page.getByRole('heading').allTextContents()).toEqual(['PixelStudio', 'mountain-lake.jpg', 'What this photo reveals', 'Picture and camera', expect.stringMatching(/^Why /), 'What would help', 'Everything']);
  await expect(page.locator('ul.findings')).toHaveRole('list');
  const tabTo = tabber(page);
  await tabTo(button('Remove mountain-lake.jpg'));
  for (const target of [page.getByRole('region', { name: 'Report' }), page.locator('.map-picture'), button('Zoom in'), button('Zoom out'), button('Copy the coordinates 46.600000, 7.900000'), page.getByRole('link', { name: 'Open in OpenStreetMap' }), button('Show the older version beside the picture')]) {
    await page.keyboard.press('Tab');
    await expect(target).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(page.locator('.report .pair')).toBeVisible();
  await tabTo(page.locator('summary').first());
  await page.keyboard.press('Enter');
  await expect(page.locator('details').first()).not.toHaveAttribute('open');
  await tabTo(page.getByRole('checkbox', { name: 'Camera and software' }));
  await page.keyboard.press('Space');
  await expect(page.getByRole('radio', { name: 'All', exact: true })).toBeChecked();
  await tabTo(button('Export'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Export the details' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button('Export')).toBeFocused();
});

// Presses Tab until something has the focus.
const tabber = (page) => async (target, key = 'Tab') => {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press(key);
    if (await target.evaluateAll((nodes) => nodes.includes(document.activeElement))) return;
  }
  throw new Error(`Tab does not reach ${target}`);
};

test('works with only the keyboard: add, compare, change the format, cancel, continue and download', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  page.on('filechooser', () => {}); // Asks for them now, as a key is faster than that.
  await page.goto('');
  const { button, format, hold, inState, progress, result } = parts(page);
  await expect(page.locator('#can-save')).toContainText('PNG');
  const tabTo = tabber(page);
  const pickBy = async (key, files) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press(key)]);
    await chooser.setFiles(files);
  };

  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await tabTo(button('choose files'));
  await pickBy('Enter', [largePicture()]);
  await expect(result).toHaveText(/^WebP · /);

  const handle = page.getByRole('slider', { name: 'Divider between original and result' });
  await tabTo(handle);
  await page.keyboard.press('ArrowLeft');
  await expect(handle).toHaveAttribute('aria-valuetext', 'Showing 48% original');
  await tabTo(page.locator('#zoom input'), 'Shift+Tab');
  await page.keyboard.press('ArrowRight');
  await expect(format('100%')).toBeChecked();

  await tabTo(format('WebP'));
  await page.keyboard.press('ArrowRight');
  await expect(format('JPEG')).toBeChecked();
  await expect(result).toHaveText(/^JPEG · /);
  await tabTo(page.getByRole('slider', { name: 'Quality' }));
  await page.keyboard.press('Home');
  await expect(page.locator('output')).toHaveText('1');

  await hold(2);
  await tabTo(button('Add images'), 'Shift+Tab');
  await pickBy('Enter', photos(5));
  await expect(progress).toHaveText('3 of 6 done');
  await tabTo(button('Cancel'));
  await page.keyboard.press('Enter');
  await expect(button('Continue')).toBeFocused();
  await expect(progress).toHaveText('Stopped. 3 of 6 done');
  await page.evaluate(() => release());
  await page.keyboard.press('Enter');
  await expect(inState('done')).toHaveCount(6);
  // The button that was pressed is gone.
  await expect(button('Download all (.zip)')).toBeFocused();
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(readZip(new Uint8Array(fs.readFileSync(await file.path()))).map(({ name }) => name)).toEqual(['large.jpg', '1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg']);
});

test('works with only the keyboard: compress into a file size, open the rest in Convert', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  page.on('filechooser', () => {});
  await page.goto('');
  const { button, format, inState, result } = parts(page);
  await expect(page.locator('#can-save')).toContainText('PNG');
  const tabTo = tabber(page);
  await tabTo(page.getByRole('link', { name: 'Compress' }));
  await page.keyboard.press('Enter');
  await expect(page.locator('#can-open')).toHaveText(/^PNG, JPEG/);
  await tabTo(button('choose files'));
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
  await chooser.setFiles([grainyPicture(), fixture('animated.gif')]);
  await expect(result).toHaveText(/^PNG · .* colors$/);

  await tabTo(format('Quality'));
  await page.keyboard.press('ArrowRight');
  await expect(format('File size')).toBeChecked();
  await tabTo(page.getByRole('spinbutton', { name: 'At most, for each image' }));
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('130');
  await expect(result).toHaveText(/^PNG · 1[0-3]\d KB · \d+ colors$/);
  await tabTo(format('KB'));
  await page.keyboard.press('ArrowRight');
  await expect(format('MB')).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await tabTo(page.getByRole('checkbox', { name: /smaller in pixels/ }));
  await page.keyboard.press('Space');
  await tabTo(format('Reduce colors'));
  await page.keyboard.press('ArrowRight');
  await expect(result).toHaveText(/^PNG · 1[0-3]\d KB · \d+ × \d+$/);
  await page.keyboard.press('ArrowLeft');
  await tabTo(page.getByRole('checkbox', { name: 'Dithering, for smooth slopes' }));
  await page.keyboard.press('Space');
  await expect(page.getByRole('checkbox', { name: 'Dithering, for smooth slopes' })).not.toBeChecked();
  await expect(inState('done')).toHaveCount(1);
  await tabTo(button('Download this image'));
  await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);

  await page.keyboard.press('Shift+Tab');
  await tabTo(page.locator('#strip button').first(), 'Shift+Tab');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#image-name')).toHaveText('animated.gif');
  await tabTo(button('Open in Convert'), 'Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#convert$/);
  await expect(page.locator('#strip :focus')).toHaveAccessibleName(/^animated\.gif/);
});

test('works with only the keyboard: crop, turn, straighten, resize and download', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  page.on('filechooser', () => {});
  await page.goto('');
  const { button, format } = parts(page);
  const line = page.locator('.crop-line');
  const field = (name) => page.getByRole('spinbutton', { name, exact: true });
  await expect(page.locator('#can-save')).toContainText('PNG');
  const tabTo = tabber(page);
  await tabTo(page.getByRole('link', { name: 'Resize & Crop' }));
  await page.keyboard.press('Enter');
  await tabTo(button('choose files'));
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
  await chooser.setFiles([grainyPicture(), fixture('photo.jpg')]);
  await expect(line).toHaveText(/^Crop 800 × 600, kept as it was · PNG/);
  const frame = page.getByRole('application', { name: 'Crop frame' });
  await tabTo(button('Turn right'));
  await page.keyboard.press('Enter');
  await expect(line).toHaveText(/^Crop 600 × 800, saved as 600 × 800/);
  await tabTo(frame);
  await expect(frame).toHaveAccessibleDescription(/^Arrow keys move it by 1 pixel/);
  for (const key of ['Alt+Shift+ArrowLeft', 'Alt+ArrowUp', 'ArrowRight']) await page.keyboard.press(key);
  await expect(line).toHaveText(/^Crop 590 × 799, saved as 590 × 799 · PNG/);
  await tabTo(format('Free'));
  await page.keyboard.press('ArrowRight');
  await expect(format('Original')).toBeChecked();
  await tabTo(button('Swap wide and tall'));
  await page.keyboard.press('Enter');
  await tabTo(field('Straighten, in degrees'));
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('3.5');
  await tabTo(page.getByRole('slider', { name: 'Straighten' }));
  await page.keyboard.press('ArrowRight');
  await expect(field('Straighten, in degrees')).toHaveValue('3.6');
  await tabTo(page.getByText('Exact frame', { exact: true }));
  await page.keyboard.press('Enter');
  await tabTo(field('X'));
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('100');
  await tabTo(format('Keep'));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await tabTo(field('Width'));
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('200');
  await expect(line).toHaveText(/saved as 200 × 150 · PNG/);
  await tabTo(format('All 2 images'));
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.thumb-badge svg')).toHaveCount(1);
  await tabTo(button('Download this image'));
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(file.suggestedFilename()).toBe('grainy-200x150.png');
});

test('works with only the keyboard and a screen reader: from adding a photo to the cleaned file', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  page.on('filechooser', () => {});
  await page.goto('');
  const { button } = parts(page);
  await expect(page.locator('#can-save')).toContainText('PNG');
  const tabTo = tabber(page);
  // All that is read out without asking, in order.
  await page.evaluate(() => {
    window.said = [];
    for (const region of document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')) {
      new MutationObserver(() => region.checkVisibility() && region.textContent.trim() && said.push(region.textContent.trim())).observe(region, { childList: true, characterData: true, subtree: true });
    }
  });
  const said = () => page.evaluate(() => said.splice(0));
  await tabTo(page.getByRole('link', { name: 'Inspect' }));
  await page.keyboard.press('Enter');
  await expect(page.locator('#can-open')).toContainText('HEIC');
  await tabTo(button('choose files'));
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
  await chooser.setFiles([await lake(page)]);
  await expect(page.locator('.report-counts')).toHaveText('3 High, 2 Medium');
  await expect(page.locator('.map-place')).toHaveText(/^Switzerland/);
  expect((await said()).join(' ')).toMatch(/1 image added\..*3 high, 2 medium findings/);
  // A finding is read as one line, with how much it reveals first.
  await expect(page.locator('[data-finding="location"]')).toHaveText(/^High\s*Location/);
  await expect(page.getByRole('img', { name: /^Map of where/ })).toBeVisible();

  const presets = page.getByRole('radio', { name: 'Personal', exact: true });
  await tabTo(presets);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'All', exact: true })).toBeChecked();
  await tabTo(page.getByRole('checkbox', { name: 'Color profile' }));
  await expect(page.getByRole('checkbox', { name: 'Color profile' })).toHaveAccessibleDescription(/keeps colors right/);
  await tabTo(button('Download this image'));
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(file.suggestedFilename()).toBe('mountain-lake-clean.jpg');
  const bytes = fs.readFileSync(await file.path());
  for (const trace of ['Sam Sample', 'Lumen', 'LX-000000', '2026:06:21']) expect(bytes.includes(trace), trace).toBe(false);
  await expect(button('Download this image')).toBeFocused();
  await expect.poll(async () => (await page.evaluate(() => said)).join(' ')).toContain('mountain-lake-clean.jpg saved.');
  await expect(page.locator('#download-status')).toHaveText('mountain-lake-clean.jpg saved.');
});

test('gives the focus back after every dialog, menu and message', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('');
  const { add, button, tiles, inState } = parts(page);
  const more = button('More actions');
  for (const [open, back] of [
    [() => openShortcuts(page), more],
    // By a key, back to where that was.
    [async () => (await button('Add images').focus(), await page.keyboard.press('?')), button('Add images')],
  ]) {
    await open();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(back).toBeFocused();
    await open();
    await button('Close').click();
    await expect(back).toBeFocused();
  }
  await more.click();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();

  await add(...photos(2), TEXT);
  await expect(inState('done')).toHaveCount(2);
  await tiles.first().click();
  await page.locator('#remove').click();
  await expect(page.locator('#remove')).toBeFocused(); // Now for the next one.
  await button('Undo').click();
  await expect(page.locator('#strip :focus')).toHaveAccessibleName(/^1\.jpg/);
  await tiles.nth(2).click();
  await button('Retry').click();
  await expect(page.locator('#strip :focus')).toHaveAccessibleName(/^notes\.txt/);
  await more.click();
  await page.locator('#menu-clear').click();
  await expect(button('choose files')).toBeFocused();
});

for (const [tool, screens] of [['convert', eachScreen], ['compress', compressScreens], ['resize', resizeScreens], ['inspect', inspectScreens]]) test(`at 200% zoom nothing is cut off, ${tool}`, async ({ page }) => {
  // What a window of 1280 by 800 has left at that zoom.
  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto(`#${tool}`);
  const cutOff = () => page.evaluate(() => {
    const names = [];
    if (document.documentElement.scrollWidth > window.innerWidth) names.push(`page, ${document.documentElement.scrollWidth} wide`);
    const scrolls = document.scrollingElement.scrollHeight > window.innerHeight;
    for (const node of document.querySelectorAll('button, a, label, input, h1, h2')) {
      if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || node.closest('.sr-only, .skip-link, #strip')) continue;
      const { left, right, bottom, width } = node.getBoundingClientRect();
      const name = node.id || node.getAttribute('aria-label') || node.textContent.trim().slice(0, 30);
      if (width > 1 && (left < -1 || right > window.innerWidth + 1)) names.push(`${name}, beside the page`);
      // Below the window it has to be possible to scroll there.
      let box = node.parentElement;
      while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
      if (bottom > window.innerHeight + 1 && !box && !scrolls) names.push(`${name}, below the page`);
      if (node.matches('button') && node.scrollWidth > node.clientWidth + 1) names.push(`${name}, text cut off`);
    }
    return names;
  });
  await screens(page, (where) => expect.poll(cutOff, where).toEqual([]), { isPhone: true });
});
