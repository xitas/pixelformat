# PixelStudio

Image tools that run entirely in your browser: convert first, with compress,
resize & crop and inspect planned. Built with HTML, CSS and JavaScript. It is at
an early stage: Convert works, and the other tools are not there yet.

## Features

The tools are released one at a time, in this order.

### Convert (version 1.0)

- **Formats:** PNG, JPEG, WebP, BMP and ICO. AVIF can be opened, and is saved
  only where the browser can. HEIC (from Safari 17) and JPEG XL open only in
  browsers that support them. JPEG XL isn’t saved, because no browser that was
  tested can. GIF is only opened, with the first picture of an animation. TIFF
  is opened in its common kinds, with the first page of a file with several;
  JPEG inside TIFF, CMYK, Lab, fax, floating-point and BigTIFF are not. SVG
  files are turned into pixels; browsers run no scripts and load nothing from
  outside for them. [HEIC, AVIF and JPEG XL](docs/formats.md) explains why there
  are no libraries for these.
- **Batches:** convert up to 1,000 images, several at the same time, in the
  background. Cancel and continue at any time, and download the results together
  as a ZIP file, in parts if there is too much for one.
- **Folders:** add a folder with everything in it. The ZIP file keeps its
  subfolders.
- **Keyboard shortcuts:** press `?` to see them.
- **Before and after:** compare the original with the result by dragging a divider,
  zoom in, and see both file sizes.
- **Quality:** choose the quality of the result.
- **Hidden photo information:** removed from the result, with a short summary such
  as "Location removed".
- **Upright photos:** photos taken with a turned camera stay upright.
- **Planned:** working without a connection, and receiving images from a phone's
  Share menu.

### Compress (version 1.1)

- Make image files smaller.

### Resize & Crop (version 1.2)

- Change the size of images, and cut out the part you need.

### Inspect (version 1.3)

- See in detail what a photo reveals, such as where, when and with which camera
  it was taken, and remove it. This takes over from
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
| `npm run test:slow` | Slower checks: both of the next two |
| `npm run test:slow:node` | Those without a browser |
| `npm run test:slow:browser` | A large batch in Chromium |
| `npm run test:browser` | Browser tests in Chromium and Firefox |
| `npm run test:browser:chromium` | Browser tests in Chromium only |
| `npm run test:browser:firefox` | Browser tests in Firefox only |
| `npm run screenshots` | Saves screenshots of both themes to `screenshots/` |
| `node tools/make-fixtures.js` | Makes the test images in `tests/fixtures/` |
| `node tools/make-icons.js` | Makes all icons from `assets/icons/icon.svg` |
| `node tools/sw-version.js` | Updates the version and the file list of the offline copy after changing any file of the page |
| `node tools/csp-hash.js` | Updates the Content-Security-Policy after changing an inline script |

## License

Free for personal and other non-commercial use. Commercial use needs permission:
open a GitHub issue to ask. The full terms are in [LICENSE](LICENSE) (PolyForm
Noncommercial License 1.0.0).
