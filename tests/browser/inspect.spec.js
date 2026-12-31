'use strict';

// The Inspect tool: the report of what a photo reveals.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
const { checkSizes, fixture, parts, watch } = require('./parts.js');
const { drawn, exif, heic, lake, plain } = require('./inspect-files.js');
const I = require('../unit/inspect/images.js');
const rich = require('../unit/inspect/rich.js');
const { tracesIn } = require('../unit/inspect/traces.js');
const { readZip } = require('../read-images.js');

const FILE_URL = pathToFileURL(path.join(__dirname, '..', '..', 'index.html')).href;

// The service worker would answer in the place of the server.
test.use({ trace: 'off', serviceWorkers: 'block' });

const own = (page) => ({
  ...parts(page),
  name: page.locator('#image-name'),
  counts: page.locator('.report-counts'),
  findings: page.getByRole('list').filter({ has: page.locator('[data-finding], .nothing') }).getByRole('listitem'),
  map: page.getByRole('region', { name: 'Where it was taken' }),
  picture: page.locator('.report-picture'),
  totals: page.locator('.strip-side .totals'),
  tool: (name) => page.locator('#tools').getByRole('link', { name }),
  open: (title) => page.locator('summary', { hasText: title }).click(),
});

// Everything that is read out, in order.
const listen = (page) => page.evaluate(() => {
  window.said = [];
  const region = document.getElementById('announce');
  new MutationObserver(() => said.push(region.textContent)).observe(region, { childList: true, characterData: true, subtree: true });
});

test('shows all that a photo reveals: picture, map, findings and details', async ({ page, context, browserName }) => {
  const problems = watch(page);
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('#inspect');
  await expect(page.locator('#can-open')).toHaveText('PNG, JPEG, WebP, AVIF, GIF, TIFF and HEIC');
  await listen(page);
  const { add, button, tiles, counts, findings, map, picture, totals, name, tool, open } = own(page);
  const photo = await lake(page);
  await add(photo, plain());

  await test.step('findings, High first', async () => {
    await expect(name).toHaveText('mountain-lake.jpg');
    await expect(page.locator('#image-about')).toHaveText(/^JPEG · 1500 × 1000 pixels · \d+ KB$/);
    await expect(page.getByRole('heading', { name: 'What this photo reveals' })).toBeVisible();
    await expect(counts).toHaveText('3 High, 2 Medium');
    await expect(findings.locator('strong')).toHaveText([/^Location$/, 'Names and serial numbers', 'An older version of the picture', 'Date and time', 'Camera and software', ...(browserName === 'chromium' ? ['Color profile'] : [])]);
    await expect(findings.first()).toHaveText('HighLocationIn Switzerland. Anyone with the file can look up the exact spot.');
    await expect(findings.nth(1)).toContainText('Owner “Sam Sample”, camera LX-000000');
    await expect(findings.nth(4)).toContainText('Lumen X100, saved with Example Editor 1.0');
    await expect(totals).toHaveText('2 images · 1 with a location');
    await expect(tiles.first()).toHaveAccessibleName('mountain-lake.jpg, 3 high, 2 medium findings');
    await expect(tiles.first().locator('.thumb-badge svg')).toBeVisible();
    await expect(tiles.nth(1).locator('.thumb-badge svg')).toHaveCount(0);
    // What no image has is still in the panel, but quiet.
    const none = page.getByRole('checkbox', { name: 'Data after the end' });
    await expect(none).toHaveAccessibleDescription('Medium Found in none of the images');
    await expect(page.locator('.remove-row.is-quiet').filter({ has: none })).toHaveCount(1);
    // Once, and only of the chosen image.
    expect(await page.evaluate(() => said)).toEqual(['2 images added.', '3 high, 2 medium findings']);
  });

  await test.step('the picture and the map', async () => {
    await expect.poll(() => picture.locator('img').evaluate((node) => [node.naturalWidth, node.naturalHeight])).toEqual([1500, 1000]);
    await expect(map.locator('.map-place')).toHaveText('Switzerland, by the map in this app. The camera pointed southeast (120°).');
    const drawing = map.getByRole('img', { name: /^Map of where/ });
    const zoom = () => drawing.getAttribute('data-zoom');
    await button('Zoom in').click();
    expect(await zoom()).toBe('close');
    await expect(button('Zoom in')).toBeDisabled(); // The end, but it keeps the focus.
    await drawing.focus();
    for (const [key, level] of [['-', 'region'], ['-', 'world'], ['-', 'world'], ['+', 'region'], ['0', 'world']]) {
      await page.keyboard.press(key);
      expect(await zoom(), key).toBe(level);
    }
    await button('Copy the coordinates 46.600000, 7.900000').click();
    await expect(page.locator('#toast')).toHaveText('Copied: 46.600000, 7.900000');
    if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('46.600000, 7.900000');
    const link = map.getByRole('link', { name: 'Open in OpenStreetMap' });
    await expect(link).toHaveAccessibleDescription(/Opening it sends these coordinates there\.$/);
    expect(await link.evaluate(({ href, target, rel }) => [href, target, rel])).toEqual(['https://www.openstreetmap.org/?mlat=46.6&mlon=7.9#map=15/46.6/7.9', '_blank', 'noopener noreferrer']);
  });

  await test.step('the older preview beside the picture', async () => {
    const show = button('Show the older version beside the picture');
    await show.click();
    await expect.poll(() => page.locator('.pair img').evaluateAll((all) => all.map(({ naturalWidth, naturalHeight }) => [naturalWidth, naturalHeight]))).toEqual([[160, 140], [1500, 1000]]);
    await button('Hide the older version beside the picture').click();
    await expect(page.locator('.report .pair')).toBeHidden();
  });

  await test.step('details, closed at first, and what would help', async () => {
    await expect(page.locator('.values')).toBeHidden();
    await open('Picture and camera');
    await expect(page.locator('.values')).toContainText('Lumen 23 mm F2');
    await button('Copy Exposure: 1/250 s, f/5.6').click();
    await expect(page.locator('#toast')).toHaveText('Copied: 1/250 s, f/5.6');
    await open(/^Why \d+ KB\?$/);
    const numbers = (await page.locator('.part-size').allTextContents()).map((words) => Number(words.replace(/\D/g, '')));
    expect(numbers.pop()).toBe(photo.buffer.length);
    expect(numbers.reduce((sum, each) => sum + each)).toBe(photo.buffer.length);
    await page.getByRole('listitem').filter({ hasText: 'Most of the file is the picture itself' }).getByRole('button', { name: 'Open in Compress' }).click();
    await expect(tool('Compress')).toHaveAttribute('aria-current', 'page');
    await expect(name).toHaveText('mountain-lake.jpg');
    await expect(button('Export')).toBeHidden();
    await tool('Inspect').click();
    await expect(counts).toHaveText('3 High, 2 Medium');
    await expect(button('Export')).toBeVisible();
  });

  await test.step('the open parts are remembered, and nothing of the images', async () => {
    await page.reload();
    await add(plain());
    await expect(page.locator('details[open]')).toHaveCount(2);
    const saved = await page.evaluate(() => Object.entries(localStorage));
    expect(saved.filter(([key]) => key.startsWith('pixelstudio.inspect'))).toEqual([['pixelstudio.inspect.open', '["camera","size"]']]);
    expect(JSON.stringify(saved)).not.toMatch(/Sample|Lumen|46\.6|lake/);
  });
  expect(problems).toEqual([]);
});

test('loads its code only when it is opened, the map only for a location, and nothing from elsewhere', async ({ page, baseURL }) => {
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  const lazy = () => requests.filter((url) => /inspect\//.test(url) || url.endsWith('inspect.css')).map((url) => url.replace(/.*\//, ''));
  const problems = watch(page);
  await page.goto('');
  const { add, inState, tool, findings, map, picture, counts, tiles } = own(page);
  await add(fixture('photo.jpg'), plain(), fixture('picture.tif'));
  await expect(inState('done')).toHaveCount(3);
  for (const id of ['Compress', 'Resize & Crop']) {
    await tool(id).click();
    await expect(tool(id)).toHaveAttribute('aria-current', 'page');
    await expect(id === 'Compress' ? inState('done').first() : page.locator('.crop-line')).not.toHaveText('?');
  }
  await expect(page.locator('.crop-line')).toHaveText(/^Crop /);
  expect(lazy()).toEqual([]);

  await tiles.nth(1).click();
  await tool('Inspect').click();
  await expect(findings).toHaveText([/^No personal details found in the usual placesThis is no guarantee\./]);
  await expect(counts).toHaveText('');
  await expect(map).toBeHidden();
  await expect(picture.locator('img')).toBeVisible();
  await tiles.nth(2).click();
  await expect.poll(() => picture.locator('img').evaluate(({ naturalWidth }) => naturalWidth)).toBe(32); // Browsers can't show TIFF.
  expect(lazy()).toContain('findings.js');

  await tiles.nth(0).click();
  await expect(map.locator('.map-place')).toHaveText(/, by the map in this app\./);
  expect(lazy()).toContain('world.js');
  for (const url of requests) expect(url.startsWith('blob:') ? url : `${new URL(url).origin}/pixelstudio/`).toMatch(new RegExp(`^(?:blob:|${baseURL}$)`));
  expect(problems).toEqual([]);
});

test('reports on files that the browser can’t show, and on damaged ones', async ({ page, browserName }) => {
  await page.goto('#inspect');
  const { add, counts, findings, picture, map, tiles, button } = own(page);
  test.skip(await page.evaluate(async () => (await Support.readable()).heic), 'This browser shows HEIC');
  const photo = await lake(page);
  await add(heic(), { ...photo, name: 'cut.jpg', buffer: photo.buffer.subarray(0, 6000) }, { name: 'notes.txt', mimeType: '', buffer: Buffer.from('Not an image') }, { name: 'old.bmp', mimeType: '', buffer: Buffer.concat([Buffer.from('BM'), Buffer.alloc(60)]) });
  await expect(counts).toHaveText(/^2 High/);
  await expect(picture).toHaveText('This browser can’t show HEIC pictures. The report doesn’t need it.');
  await expect(findings.first()).toContainText('In Switzerland.');
  await expect(map).toBeVisible();
  await page.locator('summary', { hasText: 'Why' }).click();
  await expect(page.locator('.file-parts')).toBeVisible();
  await expect(page.locator('.advice')).toHaveCount(0); // The other tools can't open it either.
  await tiles.nth(1).click();
  await expect(findings.first()).toContainText('In Switzerland.');
  await tiles.nth(2).click();
  await expect(page.locator('.compare-message p')).toHaveText(/^This file is not an image that can be read\./);
  await expect(page.locator('.report')).toBeHidden();
  await tiles.nth(3).click();
  await expect(page.locator('.compare-message p')).toHaveText(/^The hidden information of BMP files can’t be read\./);
  await expect(button('Retry')).toBeHidden();
  expect(browserName).toBeTruthy();
});

test('reads the chosen image first when images change quickly, and stops the others for it', async ({ page }) => {
  await page.goto('#inspect');
  const { add, name, counts, tiles, totals } = own(page);
  await add(plain('first.png'));
  await expect(page.locator('.nothing')).toBeVisible();
  // From now on nothing is finished until it is let go of.
  await page.evaluate(() => {
    const { read } = PhotoReader;
    window.log = [];
    let isOpen = false;
    const held = [];
    window.release = () => {
      isOpen = true;
      for (const goOn of held) goOn();
    };
    PhotoReader.read = (file, options) => {
      log.push(`read ${file.name}`);
      options.signal.addEventListener('abort', () => log.push(`stop ${file.name}`));
      return isOpen ? read(file, options) : new Promise((resolve, reject) => held.push(() => (options.signal.aborted ? reject(new Error('stopped')) : read(file, options).then(resolve, reject))));
    };
  });
  const photo = await lake(page, { width: 300, height: 200 });
  await add(...Array.from({ length: 12 }, (_, i) => plain(`${i}.png`)), { ...photo, name: 'last.jpg' });
  await expect.poll(() => page.evaluate(() => log.length)).toBeGreaterThan(0);
  await tiles.first().focus();
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('End');
  await expect(name).toHaveText('last.jpg');
  const log = await page.evaluate(() => window.log);
  expect(log.filter((line) => line.startsWith('read')).at(-1)).toBe('read last.jpg');
  expect(log.filter((line) => line.startsWith('stop')).length).toBeGreaterThan(5);
  await page.evaluate(() => release());
  await expect(counts).toHaveText('3 High, 2 Medium');
  await expect(totals).toHaveText('14 images · 1 with a location'); // The stopped ones as well.
});

test('says what could not be loaded, and tries again', async ({ page }) => {
  await page.goto('');
  const { add, tool, findings, map, button } = own(page);
  const photo = await lake(page);
  let isOnline = false;
  await page.route(/iptc\.js|world\.js/, (route) => (isOnline ? route.continue() : route.abort()));
  await tool('Inspect').click();
  const message = page.locator('#load-text');
  await expect(message).toHaveText('Inspect couldn’t be loaded. Check the connection, then try again.');
  await expect(page.locator('#announce')).toHaveText(/^Inspect couldn’t be loaded\./);
  await tool('Convert').click(); // The others go on.
  await expect(page.locator('#choose')).toBeVisible();
  await tool('Inspect').click();
  await button('Try again').click();
  await expect(message).toHaveText(/^Inspect couldn’t be loaded\./);
  isOnline = true;
  await button('Try again').click();
  await expect(page.locator('#choose')).toBeVisible();
  isOnline = false;
  await add(photo);
  await expect(findings.first()).toContainText('At 46.600000, 7.900000.');
  await expect(map).toContainText('The map couldn’t be loaded.');
  isOnline = true;
  await button('Try again').click();
  await expect(findings.first()).toContainText('In Switzerland.');
  await expect(map.locator('.map-place')).toHaveText(/^Switzerland/);
});

test('says so when loading its code takes a while', async ({ page }) => {
  await page.goto('');
  await expect(page.locator('#can-open')).toContainText('PNG');
  let answer;
  const isAnswered = new Promise((resolve) => (answer = resolve));
  await page.route(/iptc\.js/, async (route) => { await isAnswered; await route.continue(); });
  await own(page).tool('Inspect').click();
  await expect(page.locator('#load-text')).toHaveText('Loading Inspect…');
  await expect(page.locator('#announce')).toHaveText('Loading Inspect…');
  await expect(page.locator('#load-again')).toBeHidden();
  answer();
  await expect(page.locator('#can-open')).toContainText('HEIC');
  await expect(page.locator('#load')).toBeHidden();
});

test('works opened from a file on disk', async ({ page }) => {
  const problems = watch(page);
  await page.goto(`${FILE_URL}#inspect`);
  const { add, counts, map, findings } = own(page);
  await add(await lake(page));
  await expect(counts).toHaveText('3 High, 2 Medium');
  await expect(findings.first()).toContainText('In Switzerland.');
  await expect(map).toBeVisible();
  expect(problems).toEqual([]);
});

test('removes details from one image and from many of several formats', async ({ page }) => {
  const problems = watch(page);
  await page.goto('#inspect');
  await listen(page);
  const { add, button, tiles, name, choose, download, counts } = own(page);
  const box = (label) => page.getByRole('checkbox', { name: label, exact: true });
  const presets = ['Location', 'Personal', 'All'].map((label) => page.getByRole('radio', { name: label, exact: true }));
  const chosen = async () => (await Promise.all(presets.map((preset) => preset.isChecked()))).indexOf(true);
  const after = page.locator('.remove-after');
  const files = [];
  for (const kind of rich.KINDS) files.push({ name: `pier.${kind === 'jpeg' ? 'JPG' : kind}`, mimeType: '', buffer: Buffer.from(await rich.make(kind, { groups: rich.GROUPS })) });
  await add(...files, fixture('picture.tif'), heic(), plain());
  await expect(page.locator('.strip-side .totals')).toHaveText(/^7 images · \d with a location$/);

  await test.step('begins with what is personal, and says what stays', async () => {
    await expect(name).toHaveText('pier.JPG');
    expect(await chosen()).toBe(1);
    await expect(page.locator('[data-finding="history"]')).toHaveText(/^InfoUnique IDs and history\d IDs that .+, and a history of 1 editing step\. This can show which files belong together\.$/);
    await expect(after).toHaveText('After this: camera and software, and color profile stay.');
    await expect(box('Location')).toHaveAccessibleDescription('High');
    await expect(box('Color profile')).toHaveAccessibleDescription('keeps colors right');
    const file = await download('Download this image');
    expect(file.name).toBe('pier-clean.JPG');
    expect(tracesIn(file.bytes)).toEqual(['camera']);
    expect(file.bytes.length).toBeLessThan(files[0].buffer.length);
    await expect(page.locator('#download-status')).toHaveText('pier-clean.JPG saved.');
  });

  await test.step('changed by hand, the names of the choices fit or not', async () => {
    await box('Date and time').uncheck();
    expect(await chosen()).toBe(-1);
    await box('Date and time').check();
    expect(await chosen()).toBe(1);
    await box('Camera and software').check();
    expect(await chosen()).toBe(2);
    await expect(page.getByText(/^“All” leaves the color profile and how the picture is turned\./)).toBeVisible();
    await expect(after).toHaveText('After this: color profile stays.');
  });

  await test.step('one image with a choice of its own', async () => {
    await tiles.nth(1).click();
    await choose('This image');
    await choose('Location');
    await expect(page.getByText('This image has its own choice.')).toBeVisible();
    await tiles.nth(0).click();
    expect(await chosen()).toBe(2);
    await expect(page.getByText('1 image has its own choice.')).toBeVisible();
  });

  await test.step('what can’t be cleaned says so, and leads to Convert', async () => {
    await tiles.nth(4).click();
    await expect(page.locator('.remove-trouble')).toContainText('Details can’t be removed from TIFF files. Convert makes a new file without the hidden information.');
    await expect(button('Download this image')).toBeDisabled();
    await expect(after).toBeHidden();
    await button('Open in Convert').click();
    await expect(name).toHaveText('picture.tif');
    await expect(own(page).tool('Convert')).toHaveAttribute('aria-current', 'page');
    await own(page).tool('Inspect').click();
    await tiles.nth(6).click();
    await expect(page.locator('.nothing')).toBeVisible();
    await expect(box('Names and serial numbers')).toHaveAccessibleDescription('High Not found in this image');
  });

  await test.step('all in a ZIP file, with their names, and without the others', async () => {
    const zip = await download('Download all (.zip)');
    await expect(page.locator('#download-status')).toHaveText('5 images saved in a ZIP file. Left out: picture.tif and phone.heic.');
    const inside = readZip(zip.bytes);
    expect(inside.map((file) => file.name)).toEqual([...files.map((file) => file.name), 'plain.png']);
    expect(inside.slice(0, 4).map(({ bytes }) => tracesIn(bytes))).toEqual([[], expect.not.arrayContaining(['location']), [], []]);
    expect(tracesIn(inside[1].bytes)).toEqual(expect.arrayContaining(['names', 'dates', 'camera']));
    expect(Buffer.from(inside[4].bytes).equals(plain().buffer)).toBe(true);
  });

  await test.step('nothing is offered while something ticked is still there', async () => {
    // The owner is also in the comment, which is not ticked.
    const twice = { name: 'twice.jpg', mimeType: '', buffer: Buffer.from(I.injectJpeg(await drawn(page, 300, 200), [I.J.exif(exif()), I.J.com('Taken by Sam Sample')])) };
    await add(twice);
    await tiles.last().click();
    await expect(counts).toHaveText(/High/);
    await choose('This image');
    await box('Comments and other text').uncheck();
    await expect(page.locator('.remove-trouble')).toContainText(/“Sam Sample” is also in “.+”\. Tick “comments and other text” too\./);
    await expect(button('Download this image')).toBeDisabled();
    await expect.poll(() => page.evaluate(() => said.some((text) => text.startsWith('twice.jpg: “Sam Sample”')))).toBe(true);
    await box('Comments and other text').check();
    await expect(page.locator('.remove-trouble')).toBeHidden();
    await expect(button('Download this image')).toBeEnabled();
  });
  expect(problems).toEqual([]);
});

test('lists, searches, compares and exports everything', async ({ page }) => {
  const problems = watch(page);
  await page.goto('#inspect');
  const { add, button, tiles, open, name, download } = own(page);
  const pier = { name: 'pier.jpg', mimeType: '', buffer: Buffer.from(await rich.make('jpeg', { groups: rich.GROUPS })) };
  // A PNG file with many texts, one of them long, and one that looks like a formula.
  const many = { name: '=many.png', mimeType: '', buffer: Buffer.from(I.png({ before: [I.P.text('Author', '=1+1'), I.P.text('Comment', 'word '.repeat(400)), ...Array.from({ length: 6000 }, (_, i) => I.P.text('Comment', `Note number ${i}`))] })) };
  await add(await lake(page), pier, many);
  const everything = page.locator('details[data-part="everything"]');
  const rows = everything.locator('.values > div');
  const field = page.getByRole('searchbox', { name: 'Search by name or value' });

  await test.step('every entry, by name and by value', async () => {
    await expect(everything.locator('.entry-count')).toHaveText(/^\d\d entries$/);
    await open('Everything');
    await expect(everything.getByRole('heading')).toContainText(['Everything', 'Pictures in the file', 'EXIF', 'EXIF, GPS']);
    await everything.getByRole('button', { name: 'Show Small preview, EXIF' }).click();
    await expect.poll(() => everything.locator('.inside-picture img').evaluate(({ naturalWidth }) => naturalWidth)).toBe(160);
    await field.fill('sample');
    await expect(rows).toHaveText([/^CameraOwnerName ?Sam SampleCopy$/]);
    await expect(everything.getByRole('status')).toHaveText(/^1 of \d\d entries$/);
    await button('Copy CameraOwnerName').click();
    await expect(page.locator('#toast')).toHaveText('Copied: Sam Sample');
    await field.fill('nothing like that');
    await expect(rows).toHaveCount(0);
  });

  await test.step('thousands of entries, some at a time', async () => {
    await tiles.nth(2).click();
    await expect(everything.locator('.entry-count')).toHaveText(/^6,0\d\d entries$/);
    await expect(rows).toHaveCount(200);
    const long = rows.nth(1).locator('dd span');
    expect((await long.textContent()).length).toBeLessThan(300);
    await button('Show all of Comment').first().click();
    expect((await long.textContent()).length).toBe(1999);
    await button('Show 200 more').click();
    await expect(rows).toHaveCount(400);
    await expect(rows.nth(200).getByRole('button')).toBeFocused();
    // Quick enough to type in: the rows are there before the next picture is drawn.
    await field.fill('number 5999');
    await expect(rows).toHaveCount(1);
  });

  await test.step('two images, only what differs or all', async () => {
    await tiles.nth(0).click();
    await button('Compare with…').click();
    const dialog = page.getByRole('dialog', { name: 'Compare with…' });
    await expect(dialog.getByRole('listitem')).toHaveText(['pier.jpg', '=many.png']);
    await dialog.getByRole('button', { name: 'pier.jpg' }).click();
    const comparison = page.getByRole('region', { name: 'Comparison' });
    await expect(comparison.getByRole('heading')).toHaveText('mountain-lake.jpg and pier.jpg');
    await expect(comparison.getByRole('heading')).toBeFocused();
    await expect(page.locator('.report')).toBeHidden();
    const row = (label) => comparison.getByRole('row').filter({ has: page.getByRole('rowheader', { name: label, exact: true }) }).first();
    await expect(row('CameraOwnerName').getByRole('cell')).toHaveText([/Sam Sample$/, /Mira Solenne$/]);
    await expect(row('Format')).toHaveCount(0);
    await comparison.getByRole('checkbox', { name: 'Show all details' }).check();
    await expect(row('Format').getByRole('cell')).toHaveText([/JPEG$/, /JPEG$/]);
    await expect(comparison.locator('.comparison-picture img')).toHaveCount(2);
    await tiles.nth(2).click(); // The other side stays.
    await expect(comparison.getByRole('heading')).toHaveText('=many.png and pier.jpg');
    await tiles.nth(1).click(); // An image is not compared with itself.
    await expect(comparison).toBeHidden();
    await expect(name).toHaveText('pier.jpg');
  });

  await test.step('saves the details, after saying what is in them', async () => {
    const dialog = page.getByRole('dialog', { name: 'Export the details' });
    const save = async (kind) => {
      await button('Export').click();
      await expect(dialog).toHaveAccessibleDescription(/^The file will contain the location, names and everything else/);
      const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: new RegExp(`^${kind}`) }).click()]);
      await expect(dialog).toBeHidden();
      return { name: file.suggestedFilename(), text: fs.readFileSync(await file.path(), 'utf8') };
    };
    const json = await save('JSON');
    expect(json.name).toBe('pier-details.json');
    expect(JSON.parse(json.text)).toMatchObject({ file: { name: 'pier.jpg' }, location: { latitude: 46.6032, country: 'Switzerland' } });
    const csv = await save('CSV');
    expect(csv.name).toBe('pixelstudio-details.csv');
    const lines = csv.text.trimEnd().split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toMatch(/^mountain-lake\.jpg,.*,46\.6,7\.9,Switzerland,/);
    expect(lines[3]).toMatch(/^'=many\.png,/);
  });
  expect(download).toBeTruthy();
  expect(problems).toEqual([]);
});

test('works on phones with fingers, in three tabs', async ({ browser, browserName, baseURL }) => {
  test.skip(browserName === 'firefox', 'It can’t play a phone');
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  const problems = watch(page);
  await page.goto('#inspect');
  const { add, button, picture, map, findings, counts, name } = own(page);
  const tab = (label) => page.getByRole('tab', { name: label, exact: true });
  const foot = page.locator('.panel-foot');
  const top = async (node) => (await node.boundingBox()).y;
  const bottom = async (node) => { const { y, height } = await node.boundingBox(); return y + height; };
  const save = button('Remove from all (.zip)');
  await add(await lake(page));
  await expect(counts).toHaveText('3 High, 2 Medium');
  await expect(button('Remove and save')).toBeVisible(); // There is no other image.
  await expect(save).toBeHidden();
  await expect(button('Next image')).toBeHidden();
  await add(plain(), heic());

  await test.step('two findings are in sight at once, below the picture and the map', async () => {
    await expect(page.locator('#image-about')).toHaveText(/^JPEG · \d+ KB · 1 of 3$/);
    await expect(picture.locator('img')).toBeVisible();
    await expect(map).toBeVisible();
    expect(await bottom(findings.nth(1))).toBeLessThan(await top(foot));
    expect((await picture.boundingBox()).width).toBeLessThan(110);
    expect(await top(picture)).toBeLessThan(await top(map));
    await expect(page.locator('.strip')).toBeHidden();
    await expect(page.locator('.map-chip')).toHaveText(/^Switzerland/);
    await checkSizes(page);
  });

  await test.step('the place behind a button, with the words before the link', async () => {
    const link = page.getByRole('link', { name: 'Open in OpenStreetMap' });
    await expect(link).toBeHidden();
    await button('More about the place').tap();
    await expect(link).toBeVisible();
    expect(await top(page.locator('#map-warning'))).toBeLessThan(await top(link));
    await expect(button('Copy the coordinates 46.600000, 7.900000')).toBeVisible();
    await checkSizes(page);
  });

  await test.step('details', async () => {
    await tab('Details').tap();
    await expect(findings.first()).toBeHidden();
    for (const title of ['Picture and camera', 'Why', 'Everything']) await page.locator('summary', { hasText: title }).tap();
    await expect(page.locator('.entries .values').first()).toBeVisible();
    await checkSizes(page);
    await page.locator('main').evaluate((node) => node.scrollTo(0, node.scrollHeight));
    await expect(save).toBeInViewport({ ratio: 1 });
    await button('Compare with…').tap();
    await page.getByRole('dialog').getByRole('button', { name: 'plain.png' }).tap();
    const cells = page.getByRole('cell');
    expect(await top(cells.nth(1))).toBeGreaterThan(await top(cells.first()));
    await checkSizes(page);
    await button('Back to the report').tap();
  });

  await test.step('removing', async () => {
    await tab('Remove').tap();
    await expect(page.locator('.report')).toBeHidden();
    await page.getByRole('checkbox', { name: 'Camera and software' }).tap();
    await expect(page.locator('.remove-after')).toHaveText(browserName === 'chromium' ? 'After this: color profile stays.' : /^After this:/);
    await checkSizes(page);
    for (const label of ['Remove and save', 'Remove from all (.zip)']) await expect(button(label)).toBeInViewport({ ratio: 1 });
    const [file] = await Promise.all([page.waitForEvent('download'), save.tap()]);
    expect(readZip(new Uint8Array(fs.readFileSync(await file.path()))).map((each) => each.name)).toEqual(['mountain-lake.jpg', 'plain.png']);
    await expect(page.locator('#download-status')).toHaveText('2 images saved in a ZIP file. Left out: phone.heic.');
  });

  await test.step('the other images, and without this one', async () => {
    await button('Next image').tap();
    await expect(name).toHaveText('plain.png');
    await tab('Report').tap();
    await expect(page.locator('.nothing')).toBeVisible();
    await button('More actions').tap();
    await page.locator('#menu-remove').tap();
    await expect(name).toHaveText('phone.heic');
    await expect(button('Next image')).toBeDisabled();
    await expect(picture).toHaveText(/^This browser can’t show HEIC/);
    await button('Undo').tap();
    await expect(name).toHaveText('plain.png');
  });

  await page.setViewportSize({ width: 320, height: 640 });
  for (const label of ['Remove', 'Details', 'Report']) {
    await tab(label).tap();
    await checkSizes(page);
  }
  expect(problems).toEqual([]);
  await context.close();
});
