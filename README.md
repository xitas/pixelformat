<p align="center"><img src="assets/icons/icon-192.png" width="96" height="96" alt=""></p>

<h1 align="center">PixelStudio</h1>

<p align="center">Convert images in your browser: one or a thousand, with the original beside the result, and without uploading anything.</p>

<p align="center">
  <a href="https://xitas.github.io/pixelstudio/"><strong>Try it live</strong></a>
</p>

<p align="center">
  <a href="https://github.com/xitas/pixelstudio/actions/workflows/test.yml"><img src="https://github.com/xitas/pixelstudio/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-555555" alt="License: PolyForm Noncommercial 1.0.0"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/hero-dark.png">
  <img src="media/hero-light.png" alt="A picture of mountains at dusk with a divider in the middle: the original JPEG on the left, the smaller WebP on the right. Below it a row of eight converted images, and beside it the format, the quality and the download buttons.">
</picture>

## See it in action

<p align="center"><img src="media/demo.gif" width="720" alt="Dropping six images on the page, dragging the divider between original and result, changing the format to JPEG and lowering the quality, and downloading all as a ZIP file."></p>

## Features

**Formats.** Save as PNG, JPEG, WebP, BMP, ICO or TIFF. Open these and GIF, SVG, AVIF, JPEG XL and HEIC, as far as your browser can; see [Supported formats](#supported-formats).

**Before and after.** Drag a divider between the original and the result, zoom to 100% or 200%, and see both file sizes.

**Settings that fit the format.** Quality for JPEG and WebP, lossless WebP, a background color where a format has no transparency, and the sizes inside an icon.

**Batches.** Convert up to 1,000 images, several at the same time, in the background. Cancel and continue at any time, and try failed ones again.

**Folders and ZIP.** Add a folder with everything in it. The ZIP file keeps its subfolders, and comes in parts if there is too much for one.

**Hidden photo information.** Location, camera and date are removed from every result, with a short summary such as "Location removed".

**Upright photos.** Photos taken with a turned camera stay upright.

**Undo.** Removed images can be brought back for ten seconds.

**Offline and install.** Works offline after the first visit and installs as an app, which can open image files and, on some phones, take shared photos.

**Themes and accessibility.** System, Light and Dark, in black, white and soft grays, so the only colors are those of your images. WCAG AA contrast, keyboard use, screen reader labels and a phone layout.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/batch-dark.png">
  <img src="media/batch-light.png" alt="A batch of fourteen images while it works: five are done, with a progress bar and a Cancel button, and one of them is compared with its original at 200%.">
</picture>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="media/phone-dark.png">
    <img src="media/phone-light.png" width="300" alt="PixelStudio on a phone: the picture with the divider at the top, the row of images below it, and a sheet with the formats and a button to save all.">
  </picture>
</p>

## Supported formats

| Format | Open | Save |
| --- | --- | --- |
| PNG, JPEG, BMP, ICO | Every browser | Every browser |
| WebP | Every browser | Chrome, Edge, Firefox, and Safari where its version can |
| TIFF | Every browser, the common kinds | Every browser |
| GIF | Every browser, the first picture of an animation | No |
| SVG | Every browser, turned into pixels | No |
| AVIF | Chrome, Edge, Firefox, and Safari from version 16 | Only where the browser can; none that was tested can |
| JPEG XL | Chrome and Edge from version 155, Firefox from 158, Safari from 17 | No |
| HEIC | Safari from version 17 | No |

The app tries out what your browser can do and shows it on the first page. [HEIC, AVIF and JPEG XL](docs/formats.md) explains why there are no libraries for these.

## How it works

- **Your browser does the work.** It opens each image and draws it, and saves the pixels again. PixelStudio itself reads TIFF, writes BMP, ICO, TIFF and ZIP files, and tells formats apart by their bytes, never by the file name.
- **Only pixels are carried over.** Nothing else of the original file can get into the result, so its hidden information is gone.
- **In the background.** Several workers convert at the same time, fewer on phones and devices with little memory. One that crashes is replaced, and its image gets a second try. Where a browser allows no workers, or none that can read files, the page converts the images itself.
- **Files are not trusted.** Headers, sizes and offsets are checked before a browser may decode an image. File names and what a photo says are only ever shown as text. SVG files are drawn as images, where browsers run no scripts and load nothing from outside.

## Privacy

The app never uploads your images. Everything happens in your browser.

- The page's Content-Security-Policy forbids it to send requests (`connect-src 'none'`), and allows no script, style, image or frame from elsewhere. A browser test records every request while images are added, converted and downloaded, and finds none outside the app's own files.
- Images are kept only while the page is open. Your settings are kept in your browser, in `localStorage` (keys starting `pixelstudio.`).
- Offline use saves only the app's own files, never your images.

There is one rare exception, which the app can't prevent: if the site's data was cleared and you share a photo with the installed app before opening it again, the browser may send that photo to the web server. Opening the app once fixes it. This is because the part of the app that takes shared images on your device is deleted with the site's data. To make that less likely, the installed app asks the browser to keep its data, and it checks this part at every start.

## Limitations

- Up to 1,000 images at a time, files up to 200 MB, and SVG files up to 20 MB. Very large images may need more memory than the browser gives; they then fail with a message, and the others go on.
- Animations are not kept: only the first picture of a GIF, WebP or PNG animation is converted.
- Of a TIFF file with several pages, the first is opened. JPEG inside TIFF, CMYK, Lab, fax, floating-point and BigTIFF are not supported.
- Results have 8 bits per color and sRGB colors. The color profile of a TIFF file is not used yet, and a note says so.
- **Sharing after clearing the site's data:** open the app once before you share again. Otherwise the browser may send the photo to the web server, see [Privacy](#privacy).
- **Sharing on Android** opens the app anew, without the images that were in it. **On ChromeOS** it works only while PixelStudio is closed.
- The page does not run inside a frame of another page.

## Keyboard shortcuts

| Action | Windows and Linux | Mac |
| --- | --- | --- |
| Previous or next image | ← or → | ← or → |
| First or last image, in the row of images | Home or End | Home or End |
| Add images | A | A |
| Paste an image | Ctrl + V | ⌘ + V |
| Download this image | D | D |
| Download all | Shift + D | ⇧ + D |
| Zoom: fit, 100% or 200% | 0, 1 or 2 | 0, 1 or 2 |
| Remove this image | Delete | ⌫ |
| Move the divider, when it is focused | ← or → | ← or → |
| This list | ? | ? |
| Close a dialog or menu | Esc | Esc |

Those with letters, digits and ? can be turned off in the list of shortcuts, for people who speak to their computer.

## Browser support

Current versions of Chrome, Edge, Firefox and Safari, on computers and phones. By what the page uses, Chrome and Edge 108+, Firefox 113+ and Safari 16.4+ should work, but such old versions are not tested. Every change is tested in Chromium and Firefox, and the main paths in WebKit, Safari's engine.

| | Chrome, Edge | Firefox | Safari |
| --- | --- | --- | --- |
| Converting, batches and ZIP files | Yes | Yes | Yes |
| Offline use | 120+ | 115+ | 17+ |
| Install app button | Yes | No | No; on iPhone and iPad, use Share, then Add to Home Screen |
| Open files with the installed app | Yes, on computers | No | No |

Opened from a file on disk, everything works except offline use and installing. Safari's engine lets no background worker read files there, so images are converted one after another on the page itself, which can respond slowly meanwhile.

## Install and offline use

From its web address, PixelStudio works offline after the first visit, and can be installed as an app: from your browser's menu, or with **Install app** in the header or the ⋯ menu when the browser offers it.

- **Offline:** the app (about 270 KB) is saved when you first open it. "Works offline" then appears at the top, or in the ⋯ menu.
- **Updates:** a bar says **A new version is ready · Reload**. The page never reloads by itself, and the bar waits while images are being converted or results are not downloaded.
- **Opening files:** on computers, the app installed with Chrome or Edge can open image files. They are added to the images that are already there.
- **Sharing:** the installed app appears in the Share menu for images on some systems:

  | System | In the Share menu |
  | --- | --- |
  | Android, installed with Chrome or another browser based on it | Yes |
  | ChromeOS | Yes, while PixelStudio is closed |
  | iPhone and iPad | No, Safari doesn't offer this |
  | Windows, macOS and Linux | No |

  Up to 100 images with 500 MB in total can be shared at a time. The app takes them on your device, keeps them only until it has read them, and then deletes them. There is [one rare exception](#privacy) after the site's data was cleared.

## Performance

On a computer with 12 threads and 16 GB of memory:

| What | Result |
| --- | --- |
| First load, compressed | 95 KB |
| Usable, in Chromium | 0.12 s |
| Usable on "Slow 4G" with a 4 times slower processor, in Chromium | about 2.6 s over HTTP/2, as on GitHub Pages |
| 15 photos of 12 megapixels from JPEG to WebP, in Chromium | 4.7 s |
| The same in Firefox | 9.9 s |

`npm run perf` measures these with drawn photos of about 2 MB each, over a local HTTP/1.1 server, where the slow connection takes about 5.2 s. After the first visit the app opens from the offline copy.

## Development

No build step: open `index.html`, or serve the folder with `npm run serve` (http://127.0.0.1:8617/pixelstudio/). The dev dependencies are for tests and pictures only: Playwright and axe-core. They need Node.js 22 or later.

```bash
npm ci
npx playwright install chromium firefox webkit
```

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests in Node: formats, metadata, TIFF, ZIP files, batches, the service worker, the page's policy and this README |
| `npm run test:slow` | Slower checks: both of the next two |
| `npm run test:slow:node` | Damaged files, random names, the real server, and TIFF and ZIP files compared with Python where it is installed |
| `npm run test:slow:browser` | A large batch in Chromium |
| `npm run test:browser` | Page tests in Chromium and Firefox, over a local server and from `file://` |
| `npm run test:browser:chromium` | The page tests in Chromium only |
| `npm run test:browser:firefox` | The page tests in Firefox only |
| `npm run test:browser:webkit` | A smoke suite of the main paths in WebKit |
| `npm run test:a11y` | The accessibility audit in Chromium: axe on every screen in both themes, a keyboard-only walk, focus after dialogs, and 200% zoom |
| `npm run serve` | The local server: the site under `/pixelstudio/`, wrong-case paths rejected like GitHub Pages |
| `npm run perf` | The numbers under Performance |
| `npm run screenshots` | Screenshots of every screen in both themes, into `screenshots/` (not committed) |
| `npm run readme-media` | Makes the README's pictures and demo GIF in `media/` |

**After changing any file the page loads, run `node tools/sw-version.js`.** It gives installed copies the new version; `npm test` fails until you do. The local server is saved for offline use too, so press **Reload** on the page to see the change.

**Time limits.** `npm test` stays under 15 seconds, each browser's suite on Windows under 2 minutes, `npm run test:slow` under 5 minutes, and each CI job under 5 minutes. Tests that would break a limit are made faster first.

Changes are listed in [CHANGELOG.md](CHANGELOG.md).

### Docker (Linux browsers)

CI runs the browser tests in the official Playwright image. To run them the same way locally, use the image tag that matches the installed `@playwright/test` version (1.66.1). The second `-v` keeps the container's `node_modules` separate from yours.

```bash
docker run --rm --ipc=host -v "$PWD:/work" -v /work/node_modules -w /work \
  mcr.microsoft.com/playwright:v1.66.1-noble \
  bash -c "npm ci && npx playwright test"
```

In Git Bash on Windows, put `MSYS_NO_PATHCONV=1` in front of `docker`. In PowerShell, write it on one line with `"${PWD}:/work"`.

### Continuous integration

[`.github/workflows/test.yml`](.github/workflows/test.yml) runs on every pull request and on master, as parallel jobs: the unit and slow tests, and the browser tests in Chromium, Firefox and WebKit, with the accessibility audit and the large batch in the Chromium job. The browser jobs run in the Playwright Docker image. `npm test` checks that the workflow's image matches the installed version.

## Project structure

```
.
├── index.html               # Page markup, and the scripts below in order
├── manifest.webmanifest     # Installing: name, colors, icons, opened and shared files
├── sw.js                    # Service worker: offline use and shared images
├── playwright.config.js     # The browser test projects
├── CHANGELOG.md
├── assets/
│   ├── css/tokens.css       # Every color, light and dark (shared with the sister apps)
│   ├── css/style.css        # Styles
│   ├── icons/               # App icons, made by tools/make-icons.js
│   └── js/
│       ├── svg-file.js        # Engine: the size of SVG files (global: SvgFile)
│       ├── formats.js         # Engine: tells formats apart by their bytes (global: Formats)
│       ├── metadata.js        # Engine: hidden information and color profiles (global: Metadata)
│       ├── resolution.js      # Engine: the print resolution (global: Resolution)
│       ├── names.js           # Engine: safe names for results (global: Names)
│       ├── zip.js             # Engine: writes ZIP files (global: Zip)
│       ├── cleaner.js         # Engine: removes hidden information, and leaves the picture data (global: Cleaner)
│       ├── png-pack.js        # Engine: packs PNG files again without loss (global: PngPack)
│       ├── writers.js         # Engine: writes BMP, ICO and TIFF (global: Writers)
│       ├── tiff-read.js       # Engine: reads TIFF (global: TiffRead)
│       ├── support.js         # Engine: what the browser can do (global: Support)
│       ├── decode.js          # Engine: opens images, upright (global: Decode)
│       ├── resize.js          # Engine: sizes and drawing (global: Resize)
│       ├── encode.js          # Engine: saves pixels in a format (global: Encode)
│       ├── fit.js             # Engine: finds what fits into a file size (global: Fit)
│       ├── colors.js          # Engine: reduces an image to 256 colors or fewer (global: Colors)
│       ├── compress.js        # Engine: makes files smaller in their own format (global: Compress)
│       ├── pool.js            # Engine: several workers (global: Pool)
│       ├── engine.js          # Engine: converts files, in workers where it can (global: Engine)
│       ├── settings.js        # Saved settings (global: Settings)
│       ├── theme.js           # The System, Light and Dark switch (global: Theme)
│       ├── labels.js          # Sizes, changes and totals in words (global: Labels)
│       ├── images.js          # The images that are open (global: Images)
│       ├── queue.js           # Works through the images in order (global: Queue)
│       ├── undo.js            # Offers to bring images back (global: Undo)
│       ├── tools.js           # The tools and their addresses (global: Tools)
│       ├── folders.js         # Finds the images in folders (global: Folders)
│       ├── dom.js             # Page UI: small helpers (global: Dom)
│       ├── intake.js          # Page UI: chosen, dropped and pasted files (global: Intake)
│       ├── compare.js         # Page UI: original and result with the divider (global: Compare)
│       ├── views.js           # Page UI: pictures for files that can't be shown as they are (global: Views)
│       ├── strip.js           # Page UI: the row of images (global: Strip)
│       ├── downloads.js       # Page UI: saves results (global: Downloads)
│       ├── shortcuts.js       # Page UI: keyboard shortcuts and their list (global: Shortcuts)
│       ├── shell.js           # Page UI: what all tools share (global: Shell)
│       ├── convert-tool.js    # Page UI: the Convert tool (global: ConvertTool)
│       ├── compress-tool.js   # Page UI: the Compress tool, so far only on localhost (global: CompressTool)
│       ├── shared-images.js   # Images from the Share menu (global: SharedImages)
│       ├── pwa.js             # Installing, updates, opened and shared files (global: Pwa)
│       ├── sw-core.js         # What the service worker keeps and how it answers (global: SwCore)
│       └── app.js             # Page UI: connects everything (no global)
├── docs/formats.md          # HEIC, AVIF and JPEG XL: what was found out
├── media/                   # README pictures and the social preview (not kept offline)
├── tests/
│   ├── unit/                # Node tests (npm test)
│   ├── slow/                # Random and slower tests (npm run test:slow)
│   ├── browser/             # Playwright tests (npm run test:browser, test:browser:webkit, test:a11y)
│   ├── fixtures/            # Small images of every kind, some damaged or hostile
│   └── read-images.js       # Reads results without the code of the app
├── tools/
│   ├── serve.js             # Local server that behaves like GitHub Pages
│   ├── sw-version.js        # Gives the service worker a new version from the app's files
│   ├── csp-hash.js          # Keeps the policy's script hashes in step with the page
│   ├── make-fixtures.js     # Makes the images in tests/fixtures/
│   ├── make-icons.js        # Makes the icons from assets/icons/icon.svg
│   ├── make-social.js       # Makes media/social-preview.png, the repository's social preview
│   ├── make-readme-media.js # Makes the README's pictures (with png.js and gif.js)
│   ├── pictures.js          # Draws the landscapes for the pictures and for measuring
│   ├── png.js               # Reads and shrinks screenshots
│   ├── gif.js               # Writes the demo GIF
│   ├── perf.js              # Measures loading and a batch
│   └── screenshots.js       # Screenshots of every screen, for checking changes
├── .github/workflows/
│   └── test.yml             # CI
├── LICENSE
└── README.md
```

The scripts are plain (not modules) and load in order, so the page also works when opened from a file. Each defines a single global, except `app.js`, which needs none. The engine knows nothing of the page or the app, and can be used elsewhere.

## What's next

The tools are released one at a time:

- **Compress (1.1):** make image files smaller.
- **Resize & Crop (1.2):** change the size of images, and cut out the part you need.
- **Inspect (1.3):** see in detail what a photo reveals, such as where, when and with which camera it was taken, and remove it. This takes over from [PixelPeek](https://github.com/xitas/pixel-peek), a separate app today.

## Credits

This is other people's work, under its own license.

| What | Used for | License |
| --- | --- | --- |
| [axe-core](https://github.com/dequelabs/axe-core) 4.14.1, by Deque | The accessibility audit, in the tests only; it never reaches the page | MPL-2.0 |
| [Playwright](https://github.com/microsoft/playwright) 1.66.1, by Microsoft | The browser tests and the pictures; it never reaches the page | Apache-2.0 |

## Contributing

Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment.

## License

Free for personal and other non-commercial use. Commercial use needs permission: open a GitHub issue to ask. The full terms are in [LICENSE](LICENSE) (PolyForm Noncommercial License 1.0.0).
