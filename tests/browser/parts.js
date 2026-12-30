'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { expect } = require('@playwright/test');
const { png } = require('../../tools/make-fixtures.js');

const fixture = (name, as = name) => ({ name: as, mimeType: '', buffer: fs.readFileSync(path.join(__dirname, '..', 'fixtures', name)) });
const photos = (count) => Array.from({ length: count }, (_, i) => fixture('photo.jpg', `${i + 1}.jpg`));
// Large enough to be zoomed, and with enough in it for the quality to matter.
const noise = (x, y) => (Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 16) & 63;
const largePicture = () => ({ name: 'large.png', mimeType: 'image/png', buffer: png({ width: 1600, height: 1000, at: (x, y) => [x >> 3, y >> 3, noise(x, y), 255] }) });

// Smooth with some grain, as photos are, so that fewer colors make it smaller.
const grain = createHash('shake256', { outputLength: 800 * 600 }).update('grain').digest();
const grainyPicture = (name = 'grainy.png') => ({ name, mimeType: 'image/png', buffer: png({ width: 800, height: 600, at: (x, y) => [(x >> 2) + (grain[y * 800 + x] & 15), y >> 2, 90, 255] }) });

// The parts of the page that most tests use.
const parts = (page) => ({
  add: (...files) => page.locator('#files').setInputFiles(files),
  button: (name) => page.getByRole('button', { name, exact: true }),
  tiles: page.getByRole('list', { name: 'Images' }).getByRole('button'),
  inState: (state) => page.locator(`.thumb[data-state="${state}"]`),
  format: (name) => page.getByRole('radio', { name, exact: true }),
  // The radio buttons themselves can't be seen; their labels are clicked.
  choose: (name) => page.locator('label', { has: page.getByRole('radio', { name, exact: true }) }).click(),
  result: page.locator('.label-after'),
  progress: page.locator('#progress-text'),
  // Lets the engine finish only the first images. release() lets it do the others,
  // also those it has begun.
  hold: (count, name = 'convert') => page.evaluate(([first, method]) => {
    const work = Engine[method];
    let left = first;
    const held = [];
    window.release = () => {
      Engine[method] = work;
      for (const goOn of held) goOn();
    };
    Engine[method] = (...all) => (left-- > 0 ? work(...all) : new Promise((resolve, reject) => {
      const { signal } = all.at(-1);
      held.push(() => !signal.aborted && work(...all).then(resolve, reject));
      signal.addEventListener('abort', () => reject(new Error('stopped')));
    }));
  }, [count, name]),
  async download(name) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name, exact: true }).click()]);
    return { name: file.suggestedFilename(), bytes: new Uint8Array(fs.readFileSync(await file.path())) };
  },
});

// Collects the errors of a page.
function watch(page, problems = []) {
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  return problems;
}

// Every control that can be seen has room for a finger, and nothing is wider than
// the screen. Also with letters that take hardly any room, as a control must not
// owe its size to a wide font.
async function checkSizes(page) {
  const found = await page.evaluate(() => {
    const small = [];
    const narrow = new CSSStyleSheet();
    narrow.replaceSync('* { letter-spacing: -0.45em !important; }');
    for (const sheets of [[], [narrow]]) {
      document.adoptedStyleSheets = sheets;
      for (const node of document.querySelectorAll('button, select, summary, textarea, a.tool, .segmented label, .check, input:not([type="file"], [type="radio"], [type="checkbox"])')) {
        if (!node.checkVisibility()) continue;
        const { width, height } = node.getBoundingClientRect();
        const isField = node.matches('input, select, textarea');
        if (width < 43.99 || height < 43.99 || (isField && parseFloat(getComputedStyle(node).fontSize) < 16)) small.push(`${node.outerHTML.slice(0, 90)} ${width}x${height}`);
      }
    }
    document.adoptedStyleSheets = [];
    const { scrollWidth, clientWidth } = document.documentElement;
    return { small, sideways: scrollWidth > clientWidth };
  });
  expect(found).toEqual({ small: [], sideways: false });
}

// The page of this server as if it was on another one, where tools that are still to
// come are not offered. Returns its address.
async function asPublicSite(page, baseURL) {
  await page.route('http://pixelstudio.example/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: new URL(pathname, baseURL).href }) });
  });
  return 'http://pixelstudio.example/pixelstudio/';
}

module.exports = { asPublicSite, checkSizes, fixture, grainyPicture, photos, largePicture, parts, watch };
