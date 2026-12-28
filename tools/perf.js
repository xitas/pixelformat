'use strict';

// Measures the size of the first load, the time until the page can be used, and
// how long a batch of photos takes in Chromium and Firefox. For the README's table.
// Usage: node tools/perf.js
const { chromium, firefox } = require('@playwright/test');
const { createServer, listen } = require('./serve.js');
const { drawPhotos } = require('./pictures.js');

const LOADS = 5; // On a slow connection fewer, as these take long and differ little.
const SLOW_LOADS = 3;
// The "Slow 4G" setting of Chromium's developer tools.
const SLOW_4G = { offline: false, latency: 562.5, downloadThroughput: 180_000, uploadThroughput: 84_375 };
const PHOTOS = 15;
const RUNS = 3;

const middle = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
const seconds = (time) => `${(time / 1000).toFixed(2)} s`;

// One visit with nothing cached. "Usable" is when the page has found out what the
// browser can save, which is the last thing it does before it waits for images.
async function load(browser, url, isSlow) {
  // Without the service worker, which fetches everything again to save it.
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const devtools = await context.newCDPSession(page);
  await devtools.send('Network.enable');
  let bytes = 0;
  let requests = 0;
  devtools.on('Network.loadingFinished', ({ encodedDataLength }) => {
    bytes += encodedDataLength;
    requests++;
  });
  if (isSlow) {
    await devtools.send('Network.emulateNetworkConditions', SLOW_4G);
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  await page.goto(url, { waitUntil: 'commit' });
  const usable = await (await page.waitForFunction(() => document.getElementById('can-save')?.textContent.includes('PNG') && performance.now())).jsonValue();
  await page.waitForLoadState('load');
  await context.close();
  return { usable, bytes, requests };
}

// From adding the photos until all are done, with the usual settings of a tool and
// what else is saved in `settings`.
async function batch(browser, url, tool, settings = {}) {
  // Wide enough to have the tiles of all photos in view.
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 2400, height: 900 } });
  await page.addInitScript((all) => {
    for (const [key, value] of Object.entries(all)) localStorage.setItem(`pixelstudio.${key}`, JSON.stringify(value));
  }, settings);
  await page.goto(`${url}#${tool}`);
  await page.locator('#can-open').filter({ hasText: 'PNG' }).waitFor();
  const photos = await page.evaluateHandle(drawPhotos, { count: PHOTOS, width: 4000, height: 3000 });
  const bytes = await photos.evaluate((files) => files.reduce((sum, { size }) => sum + size, 0));
  const times = [];
  for (let i = 0; i < RUNS; i++) {
    times.push(await photos.evaluate(async (files) => {
      const dataTransfer = new DataTransfer();
      for (const file of files) dataTransfer.items.add(file);
      const begin = performance.now();
      document.dispatchEvent(new DragEvent('drop', { dataTransfer }));
      while (document.querySelectorAll('.thumb[data-state="done"]').length < files.length) await new Promise(requestAnimationFrame);
      const time = performance.now() - begin;
      document.getElementById('clear').click();
      return time;
    }));
  }
  await page.close();
  return { time: middle(times), bytes };
}

async function main() {
  const server = createServer(undefined, { likePages: true });
  const url = await listen(server);
  try {
    for (const type of [chromium, firefox]) {
      const browser = await type.launch();
      try {
        for (const isSlow of type === chromium ? [false, true] : []) {
          const visits = [];
          for (let i = 0; i < (isSlow ? SLOW_LOADS : LOADS); i++) visits.push(await load(browser, url, isSlow));
          const { bytes, requests } = visits[0];
          if (!isSlow) console.log(`First load: ${Math.round(bytes / 1000)} KB compressed, ${requests} files`);
          console.log(`Usable after ${seconds(middle(visits.map(({ usable }) => usable)))}, ${isSlow ? 'on Slow 4G with a 4 times slower processor' : 'on this computer'}`);
        }
        for (const [what, ...options] of [
          ['to WebP', 'convert'],
          ['compressed', 'compress'],
          ['compressed to 500 KB each', 'compress', { 'compress.aim': 'size', 'compress.size': 500 }],
        ]) {
          const { time, bytes } = await batch(browser, url, ...options);
          console.log(`${PHOTOS} photos of 12 megapixels (${(bytes / PHOTOS / 1e6).toFixed(1)} MB each) ${what} in ${type.name()}: ${seconds(time)}`);
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
