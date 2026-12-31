'use strict';

// Makes media/social-preview.png, 1280 by 640: the picture that GitHub shows
// with links to the repository. It is uploaded in the repository's settings.
// Usage: node tools/make-social.js
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { drawPhotos } = require('./pictures.js');

const ROOT = path.join(__dirname, '..');
const OUTPUT = path.join(ROOT, 'media', 'social-preview.png');

// The icon with the colors of the dark theme's header.
const icon = fs
  .readFileSync(path.join(ROOT, 'assets', 'icons', 'icon.svg'), 'utf8')
  .replaceAll('#222222', '#e8e8e8')
  .replaceAll('#f2f2f2', '#1c1c1c');

// A picture as it is on one side of the divider, and in coarse squares on the other.
const html = `<!DOCTYPE html><meta charset="utf-8"><style>
  body { margin: 0; width: 1280px; height: 640px; box-sizing: border-box; padding: 0 72px 0 96px; display: flex; align-items: center;
    justify-content: space-between; background: #1c1c1c; color: #e8e8e8; font-family: "Segoe UI", system-ui, sans-serif; }
  .brand { display: flex; align-items: center; gap: 24px; }
  .brand svg { width: 100px; height: 100px; }
  h1 { margin: 0; font-size: 76px; font-weight: 700; letter-spacing: -1px; }
  p { margin: 32px 0 0; font-size: 34px; line-height: 1.45; color: #ababab; }
  .compare { position: relative; width: 500px; height: 400px; border-radius: 18px; overflow: hidden; }
  .compare canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  .compare canvas + canvas { image-rendering: pixelated; clip-path: inset(0 0 0 50%); }
  .line { position: absolute; left: 50%; top: 0; bottom: 0; width: 4px; margin-left: -2px; background: #ffffff; }
  .knob { position: absolute; left: 50%; top: 50%; width: 56px; height: 56px; margin: -28px; border-radius: 50%; background: #ffffff; }
  .knob svg { display: block; width: 36px; margin: 10px; }
</style><body>
  <div><div class="brand">${icon}<h1>PixelStudio</h1></div>
  <p>Convert, Compress, Resize &amp; Crop<br>and Inspect: four image tools.<br>The app never uploads anything.</p></div>
  <div class="compare"><canvas width="1000" height="800"></canvas><canvas width="50" height="40"></canvas><div class="line"></div>
  <div class="knob"><svg viewBox="0 0 24 24" fill="none" stroke="#1c1c1c" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/></svg></div></div>
</body>`;

async function main() {
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  const browser = await chromium.launch({ args: ['--force-color-profile=srgb'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await page.setContent(html);
  const photos = await page.evaluateHandle(drawPhotos, { count: 1, width: 1000, height: 800, names: ['photo.png'], grain: 0 });
  await photos.evaluate(async ([file]) => {
    const image = await createImageBitmap(file);
    for (const canvas of document.querySelectorAll('canvas')) canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  });
  await page.screenshot({ path: OUTPUT });
  await browser.close();
  console.log(`media/social-preview.png: ${Math.round(fs.statSync(OUTPUT).size / 1024)} KB`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
