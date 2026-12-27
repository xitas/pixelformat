# PixelStudio

Image tools that run entirely in your browser: convert first, with compress,
resize & crop and inspect planned. Built with HTML, CSS and JavaScript. It is at
an early stage: the page is set up, and the features below are planned.

## Planned features

The tools are released one at a time, in this order.

### Convert (version 1.0)

- **Formats:** PNG, JPEG, WebP, BMP and ICO. AVIF can be opened, and saved where
  the browser supports it. GIF is only opened, with the first picture of an
  animation. TIFF is only saved for now; opening common TIFF files is planned.
  HEIC and JPEG XL come later. SVG files are turned into pixels; browsers run no
  scripts and load nothing from outside for them.
- **Batches:** convert many images at once, in the background, and download them
  together as a ZIP file.
- **Before and after:** compare the original with the result, with both file
  sizes.
- **Quality and size:** choose the quality and resize images.
- **Hidden photo information:** see what a photo says about where and with which
  camera it was taken, and remove it.
- **Upright photos:** photos taken with a turned camera stay upright.
- **Offline and on phones:** works without a connection, and receives images from
  a phone's Share menu.

### Compress (version 1.1)

- Make image files smaller.

### Resize & Crop (version 1.2)

- Change the size of images, and cut out the part you need.

### Inspect (version 1.3)

- See what a photo reveals, such as where, when and with which camera it was
  taken, and remove it. This takes over from
  [PixelPeek](https://github.com/xitas/pixel-peek), a separate app today.

## Privacy

Everything happens in your browser. Your images never leave your device, and the
page's security policy blocks it from sending requests.

## Development

There is no build step: open `index.html` in a browser, or serve the folder. The
tools and tests need Node.js 22 or later:

```sh
npm ci
npx playwright install chromium firefox
```

| Command | What it does |
| --- | --- |
| `npm run serve` | Serves the page at http://127.0.0.1:8617/pixelstudio/ |
| `npm test` | Unit tests |
| `npm run test:slow` | Slower checks, with the real server |
| `npm run test:browser` | Browser tests in Chromium and Firefox |
| `npm run test:browser:chromium` | Browser tests in Chromium only |
| `npm run test:browser:firefox` | Browser tests in Firefox only |
| `npm run screenshots` | Saves screenshots of both themes to `screenshots/` |
| `node tools/make-fixtures.js` | Makes the test images in `tests/fixtures/` |
| `node tools/csp-hash.js` | Updates the Content-Security-Policy after changing an inline script |

## License

Free for personal and other non-commercial use. Commercial use needs permission:
open a GitHub issue to ask. The full terms are in [LICENSE](LICENSE) (PolyForm
Noncommercial License 1.0.0).
