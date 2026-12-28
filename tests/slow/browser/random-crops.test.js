'use strict';

// Saves random parts of pictures in random sizes: each file has the size that was
// promised, and no empty corner.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const { createServer, listen } = require('../../../tools/serve.js');
const { Crop, SEED, change, pick, rounds, sizeWanted, whole } = require('../random-edits.js');

test(`files have the promised size and no empty corner (SEED=${SEED})`, { timeout: 100_000 }, async (t) => {
  const server = createServer();
  const url = await listen(server);
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(url);
  await rounds(t, 25, async () => {
    // Several at once, as each has to wait for the browser.
    const jobs = Array.from({ length: 10 }, () => {
      const picture = { width: whole(1, 220), height: whole(1, 220) };
      let [edit, shape] = [Crop.START, null];
      for (let step = whole(1, 8); step > 0; step--) ({ edit, shape } = change(picture, edit, shape));
      // Of a size that every format and browser allows. Others are refused.
      let wanted;
      do wanted = sizeWanted();
      while (Math.max(...Object.values(Crop.plan(picture, edit, shape, wanted).size).slice(0, 2)) > 16_383);
      return { picture, edit, shape, wanted, type: pick(['image/png', 'image/webp', 'image/jpeg']) };
    });
    const results = await page.evaluate((all) => Promise.all(all.map(async ({ picture: { width, height }, edit, shape, wanted, type }) => {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      context.fillStyle = '#c83214';
      context.fillRect(0, 0, width, height);
      const { blob } = await Engine.crop(new File([await canvas.convertToBlob({ type })], 'x'), { edit, shape, wanted });
      const image = await createImageBitmap(blob);
      const seen = new OffscreenCanvas(image.width, image.height).getContext('2d');
      seen.drawImage(image, 0, 0);
      const { data } = seen.getImageData(0, 0, image.width, image.height);
      let [least, most] = [255, 0]; // Of the opacity, and of how far the color is off.
      for (let i = 0; i < data.length; i += 4) {
        least = Math.min(least, data[i + 3]);
        most = Math.max(most, Math.abs(data[i] - 200), Math.abs(data[i + 1] - 50), Math.abs(data[i + 2] - 20));
      }
      return { type: blob.type, width: image.width, height: image.height, least, isRight: most < 16 };
    })), jobs);
    results.forEach((result, i) => {
      const { picture, edit, shape, wanted, type } = jobs[i];
      const { width, height } = Crop.plan(picture, edit, shape, wanted).size;
      assert.deepEqual(result, { type, width, height, least: 255, isRight: true }, JSON.stringify(jobs[i]));
    });
  });
});
