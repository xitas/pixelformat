<p align="center"><img src="assets/icons/icon-192.png" width="96" height="96" alt=""></p>

<h1 align="center">PixelStudio</h1>

<p align="center">Convert, compress, crop and resize images in your browser, and see and remove what photos reveal: one or a thousand, without uploading anything.</p>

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

<p align="center"><img src="media/demo.gif" width="1000" alt="Dropping six images on the page, dragging the divider between original and result, changing the format to JPEG and lowering the quality, then making all of them fit into 40 KB in Compress. In Resize &amp; Crop all become square, one frame is moved, and the size of a profile photo is chosen. Inspect shows on a map where a photo was taken and what else it reveals, all of that is chosen to be removed, and the six are downloaded as a ZIP file."></p>

## Features

**Four tools, the same images.** Convert saves images in another format. Compress makes their files smaller in the format they have. Resize & Crop cuts out the part you need and changes the size. Inspect shows what photos reveal, and removes it. Switch between them at any time: the images stay, and each tool keeps its results.

**Formats.** In Convert, save as PNG, JPEG, WebP, BMP, ICO or TIFF. Open these and GIF, SVG, AVIF, JPEG XL and HEIC, as far as your browser can; see [Supported formats](#supported-formats).

**Before and after.** Drag a divider between the original and the result, zoom to 100% or 200%, and see both file sizes.

**A quality or a file size.** In Compress, choose how good the pictures have to be, or how large each file may be, such as 200 KB. See [Compress](#compress).

**Cropping by eye or by number.** In Resize & Crop, drag a frame, turn, flip and straighten the picture, and choose a shape and a size for one image or for all of them. See [Resize & Crop](#resize--crop).

**What a photo reveals.** In Inspect, see where, when, by whom and with which camera a photo was taken, and choose what to remove, without saving the picture again. See [Inspect](#inspect).

**Settings that fit the format.** In Convert, quality for JPEG and WebP, lossless WebP, a background color where a format has no transparency, and the sizes inside an icon.

**Batches.** Up to 1,000 images, several at the same time, in the background. Cancel and continue at any time, and try failed ones again.

**Folders and ZIP.** Add a folder with everything in it. The ZIP file keeps its subfolders, and comes in parts if there is too much for one.

**Hidden photo information.** Convert, Compress and Resize & Crop remove location, camera and date, with a short summary such as "Location removed". Where they can't be removed from a file that is kept as it was, the app says so.

**Upright photos.** Photos taken with a turned camera stay upright.

**Undo.** Removed images can be brought back for ten seconds. In Resize & Crop every step can be undone and redone.

**Offline and install.** Works offline after the first visit and installs as an app, which can open image files and, on some phones, take shared photos.

**Themes and accessibility.** System, Light and Dark, in black, white and soft grays, so the only colors are those of your images. WCAG AA contrast, keyboard use, screen reader labels and a phone layout.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/batch-dark.png">
  <img src="media/batch-light.png" alt="A batch of fourteen images while it works: five are done, with a progress bar and a Cancel button, and one of them is compared with its original at 200%.">
</picture>

## Compress

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/compress-dark.png">
  <img src="media/compress-light.png" alt="Eight photos in Compress with a file size of at most 50 KB for each: the original on the left of the divider, and on the right the smaller JPEG with the quality that was used for it.">
</picture>

Each file keeps its format, and its size in pixels unless you allow fewer.

- **Quality:** one setting for all files, 75 at first. It applies to JPEG, WebP and AVIF, and to how much the colors of PNG files may change.
- **File size:** the most that each file may have. 1 KB is 1,000 bytes. PixelStudio looks for the best quality that fits, but not below 40, where skies get bands and edges get dirty. If that is still too large, it gives you the smallest file and says so. You can allow it to make such pictures smaller in pixels too.
- **PNG colors:** with **Reduce colors**, a PNG gets a palette of up to 256 colors, which often makes it much smaller. Transparency stays. Images that would look too different keep all their colors. **Dithering** mixes colors in fine dots, for smooth slopes. With **Lossless**, not a pixel changes.
- **TIFF** is packed better, without any loss, unless a file size needs fewer pixels.
- **Never bigger:** a file that would hardly get smaller, or already fits, is kept as it was: "Already small, kept as it was". Its hidden information is removed all the same where that is possible: from JPEG, PNG and WebP files that are not damaged.

Some files are left out, with the reason and a button to open them in Convert:

| Left out | Why |
| --- | --- |
| GIF | It would lose colors or its animation. Another format can be smaller |
| SVG | It is made of shapes, not of pixels |
| BMP, ICO | BMP has no compression worth the name, and ICO files hold only small icons |
| HEIC, JPEG XL | Browsers can open some of these, but not save them |
| AVIF, WebP | Only where your browser can't save them |
| Animated WebP and AVIF | Only the first picture would be left. Animated PNG files stay whole |
| TIFF with several pages, layers, or more than 8 bits for each color | These would be lost |

## Resize & Crop

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/resize-dark.png">
  <img src="media/resize-light.png" alt="A sunset in Resize &amp; Crop, straightened by 3 degrees, with a frame in the shape 16:9 and handles on its corners and sides. On the right the shapes, the angle and the size with a longest side of 1200 pixels, and below the picture what will be saved: 1200 by 675 pixels as JPEG.">
</picture>

Drag the frame to move it, and its corners or sides to resize it. The line below the picture says what is saved. **Preview** shows only the result.

- **Turn, flip and straighten:** in quarter turns, or by up to 45 degrees. The frame never reaches over the edge of a straightened picture, so there are no empty corners.
- **Shape:** free, that of the original, a common one such as 1:1 or 16:9, or your own.
- **Exact frame:** its place and size in pixels, as numbers.
- **Size:** keep it, or choose a percentage, a width and height, or the longest side. **Common sizes** sets the shape and the size together, such as 1080 × 1080 for a square post.
- **Small images aren't enlarged.** An image that is smaller than the size you choose keeps the size of its crop, and a note says so. Tick **Allow enlarging** if you want it larger all the same; that adds pixels, but no detail.

With several images, **Use this for** decides where the shape and the size count:

- **All images:** one shape and one size for all of them. This is how it starts.
- **This image:** the open image gets a shape and size of its own, and a mark in the row of images. The others keep the common ones.

The frame, the turns and the angle always belong to one image. So you can make 50 photos square at once, and then move the frame on the two where it cuts off a head.

What is saved:

- The format stays: JPEG, PNG, WebP, AVIF, BMP and TIFF, where your browser can save it. Others become PNG, with a note.
- **JPEG and WebP lose a little.** A cropped or resized picture has to be saved again, with the quality 90. It is always made from your original file, so changing the frame ten times costs no more than once. PNG, BMP and TIFF files have no such loss.
- **Unchanged images are kept.** If you change nothing, the file is not saved again and its picture data stays the same. Only the hidden information is removed, from JPEG, PNG and WebP files that are not damaged.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="media/phone-dark.png">
    <img src="media/phone-light.png" width="300" alt="Resize &amp; Crop on a phone: a square frame on a picture, buttons to turn, flip and undo below it, the row of cropped images, and tabs for the shape, the size and which images they are for.">
  </picture>
</p>

## Inspect

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/inspect-dark.png">
  <img src="media/inspect-light.png" alt="A photo of mountains at dusk in Inspect: beside it a map with Switzerland marked and an arrow for the direction of the camera, below them what the photo reveals, first the location and then a name and a serial number, both High. On the right what to remove, with Personal chosen.">
</picture>

A photo can carry much more than its picture. Inspect reads the file and lists what it reveals, with the most personal first:

- **High:** the location, names and serial numbers, names of places, and a small preview that shows an older version of the picture, for example from before something was cut off.
- **Medium:** date and time, camera and software, comments, notes of the camera, more pictures in the file, and data after its end.
- **Info:** the color profile, unique IDs and the history of edits.

A map in the app shows the country, without asking any server. **Everything** lists every entry that was found, to search and to copy. **Compare with…** puts two photos side by side, and **Export** saves the details as JSON or CSV.

### Removing it

Choose what goes, for all images or for one:

| | Location | Personal | All |
| --- | --- | --- | --- |
| The location and names of places in their own fields | Removed | Removed | Removed |
| Names, serial numbers, unique IDs and the history of edits | Stay | Removed | Removed |
| Small previews and more pictures in the file | Stay | Removed | Removed |
| Date and time | Stays | Removed | Removed |
| Comments, titles, keywords and unknown parts | Stay | Removed | Removed |
| Data after the end of the picture | Stays | Removed | Removed |
| Camera and software | Stays | Stays | Removed |
| Color profile, and how the picture is turned | Stay | Stay | Stay |

It starts with **Personal**, and each kind can be ticked by itself, the color profile too. Some parts can't be taken apart, such as the notes of the camera. They go as a whole if they may hold something you ticked, and Inspect says so.

- **The picture is not saved again.** Only the details are taken out of the file, and the data of the picture is copied as it is. So it loses no quality.
- **Every new file is read again before it is offered.** If something of what you ticked is found in it, or a name you wanted removed is also in another place, you get no file but a message that says where.

A clean result means that nothing was found in the places that Inspect knows. It is no guarantee; see [Limitations](#limitations).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="media/inspect-phone-dark.png">
    <img src="media/inspect-phone-light.png" width="300" alt="Inspect on a phone: the photo and a map with Switzerland marked, below them the location, names and an older version of the picture, each High, and tabs for the report, the details and what to remove.">
  </picture>
</p>

## Supported formats

| Format | Open | Save in Convert | Compress | Resize & Crop saves it as |
| --- | --- | --- | --- | --- |
| PNG, JPEG | Every browser | Every browser | Every browser | The same |
| WebP | Every browser | Chrome, Edge, Firefox, and Safari where its version can | Where the browser can save it | The same where the browser can save it, or PNG |
| TIFF | Every browser, the common kinds | Every browser | Every browser, with one page and 8 bits | TIFF, of the first page and with 8 bits |
| BMP | Every browser | Every browser | No | The same |
| ICO | Every browser | Every browser | No | PNG |
| GIF | Every browser, the first picture of an animation | No | No | PNG |
| SVG | Every browser, turned into pixels | No | No | PNG |
| AVIF | Chrome, Edge, Firefox, and Safari from version 16 | Only where the browser can; none that was tested can | The same | PNG, or AVIF where the browser can |
| JPEG XL | Chrome and Edge from version 155, Firefox from 158, Safari from 17 | No | No | PNG |
| HEIC | Safari from version 17 | No | No | PNG |

What Inspect does with them:

| Format | Reads the details | Removes them |
| --- | --- | --- |
| JPEG, PNG, WebP, GIF | Yes | Yes |
| TIFF, HEIC, AVIF | Yes, also where the browser can't show the picture | No. Where Convert can open the file, it makes a new one without them |
| BMP, ICO, SVG, JPEG XL | No | No |

In Resize & Crop, GIF, SVG and the others that become PNG stay as they are if nothing is changed. The app tries out what your browser can do and shows it on the first page of each tool. [HEIC, AVIF and JPEG XL](docs/formats.md) explains why there are no libraries for these.

## How it works

- **Your browser does the work.** It opens each image and draws it, and saves the pixels again. PixelStudio itself reads TIFF, writes BMP, ICO, TIFF and ZIP files, chooses the colors of PNG files and packs them, and tells formats apart by their bytes, never by the file name.
- **Convert carries over only pixels.** Nothing else of the original file can get into the result, so its hidden information is gone.
- **Compress carries over a little more.** JPEG, WebP and AVIF files are drawn and saved again. The color profile of a PNG or TIFF stays, and so does the print resolution. JPEG, PNG and WebP files that are kept are copied part by part, and only the parts that make the picture are taken along.
- **Resize & Crop** works out your frame, turns and size as one step, and draws it once from the original file. Until you download, only the open image is made; the others are made then.
- **Inspect takes files apart.** It reads EXIF, XMP, IPTC, color profiles, comments and unknown parts itself. To remove something, it leaves those entries out and puts the file together again. Its code is loaded when you first open it, and the map only for a photo with a location.
- **A file size is found by trying.** A few versions are made, eight at most in one search, and only one that was really made and really fits is given to you.
- **In the background.** Several workers do this at the same time, fewer on phones and devices with little memory. One that crashes is replaced, and its image gets a second try. Where a browser allows no workers, or none that can read files, the page does the work itself.
- **Files are not trusted.** Headers, sizes and offsets are checked before a browser may decode an image. File names and what a photo says are only ever shown as text. SVG files are drawn as images, where browsers run no scripts and load nothing from outside.

## Privacy

The app never uploads your images. Everything happens in your browser.

- The page's Content-Security-Policy forbids it to send requests (`connect-src 'none'`), and allows no script, style, image or frame from elsewhere. A browser test records every request while images are added, converted, compressed, cropped, inspected and downloaded, and finds none outside the app's own files.
- **One link leads outside.** In Inspect, **Open in OpenStreetMap** opens that website and sends it the coordinates of the photo, but not the photo. Nothing is sent before you click it, and the page says so beside the link.
- Images are kept only while the page is open. Your settings are kept in your browser, in `localStorage` (keys starting `pixelstudio.`).
- Offline use saves only the app's own files, never your images.

There is one rare exception, which the app can't prevent: if the site's data was cleared and you share a photo with the installed app before opening it again, the browser may send that photo to the web server. Opening the app once fixes it. This is because the part of the app that takes shared images on your device is deleted with the site's data. To make that less likely, the installed app asks the browser to keep its data, and it checks this part at every start.

## Limitations

- Up to 1,000 images at a time, files up to 200 MB, and SVG files up to 20 MB. Very large images may need more memory than the browser gives; they then fail with a message, and the others go on.
- WebP images can have up to 16,383 pixels on a side. Larger ones are refused with a message instead of being cut off.
- Resize & Crop saves JPEG and WebP again, with the quality 90, also when a WebP file had no loss before. Of an animation that is cropped, only the first picture is left.
- What you did to an image in Resize & Crop is kept only while the page is open. The shape and size for all images are saved.
- Compress goes no lower than the quality 40 for a file size. Smaller files need fewer pixels, or another format.
- WebP has no place of its own for the print resolution, so Compress and Resize & Crop write it into a tiny EXIF part, which few programs read. It holds nothing else.
- Compressed files differ between browsers, as each has its own way of saving JPEG and WebP: at the same quality, one browser's file can be a quarter larger than another's.
- Large PNG photos take long: about 4 seconds for 12 megapixels, and about 9 with a file size.
- Results of Convert and Resize & Crop, and JPEG, WebP and AVIF files from Compress, have sRGB colors, so photos with a wider range lose their most intense ones.
- **Inspect gives no guarantee that nothing is left.** It looks in the places it knows. A file can have details in others.
- **The picture itself can show a lot:** faces, street signs, number plates or a view that people recognize. Inspect doesn't look at that.
- **With only Location chosen**, names of places in captions, titles and keywords stay, as these are texts. Personal removes them.
- **Videos after the end of a photo**, as some phones save them, are not read. They can have a location of their own. Personal and All remove them; Location alone doesn't.
- Details can be read from TIFF, HEIC and AVIF files, but not removed.
- The map names only the country, roughly along its border, and names none near a border or far out at sea.
- In Convert, animations are not kept: only the first picture of a GIF, WebP or PNG animation is converted.
- Of a TIFF file with several pages, the first is opened. JPEG inside TIFF, CMYK, Lab, fax, floating-point and BigTIFF are not supported.
- In Convert, results have 8 bits per color and sRGB colors. The color profile of a TIFF file is not used yet, and a note says so.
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
| Undo in Resize & Crop | Ctrl + Z | ⌘ + Z |
| Redo in Resize & Crop | Ctrl + Shift + Z or Ctrl + Y | ⌘ + ⇧ + Z or ⌘ + Y |
| Move the frame, when it is focused | ←, →, ↑ or ↓ | ←, →, ↑ or ↓ |
| Resize the frame | Alt + ←, →, ↑ or ↓ | ⌥ + ←, →, ↑ or ↓ |
| By 10 pixels | Shift, with one of these | ⇧, with one of these |
| Zoom the map, when it is focused | +, − or 0 | +, − or 0 |
| Open or close the common sizes, when focused | Enter or Esc | Enter or Esc |
| Move in the list of common sizes | ↑, ↓, Home or End | ↑, ↓, Home or End |
| This list | ? | ? |
| Close a dialog or menu | Esc | Esc |

Those with letters, digits and ? can be turned off in the list of shortcuts, for people who speak to their computer.

## Browser support

Current versions of Chrome, Edge, Firefox and Safari, on computers and phones. By what the page uses, Chrome and Edge 108+, Firefox 113+ and Safari 16.4+ should work, but such old versions are not tested. Every change is tested in Chromium and Firefox, and the main paths in WebKit, Safari's engine.

| | Chrome, Edge | Firefox | Safari |
| --- | --- | --- | --- |
| The four tools, batches and ZIP files | Yes | Yes | Yes, WebP where its version can save it |
| Offline use | 120+ | 115+ | 17+ |
| Install app button | Yes | No | No; on iPhone and iPad, use Share, then Add to Home Screen |
| Open files with the installed app | Yes, on computers | No | No |

Opened from a file on disk, everything works except offline use and installing. Safari's engine lets no background worker read files there, so the page itself works on the images one after another, and can respond slowly meanwhile.

## Install and offline use

From its web address, PixelStudio works offline after the first visit, and can be installed as an app: from your browser's menu, or with **Install app** in the header or the ⋯ menu when the browser offers it.

- **Offline:** the app with its map (about 1 MB) is saved when you first open it. "Works offline" then appears at the top, or in the ⋯ menu.
- **Updates:** a bar says **A new version is ready · Reload**. The page never reloads by itself, and the bar waits while images are being worked on or results are not downloaded.
- **Starting:** the web page starts with Convert. The installed app starts with the tool you used last, also for opened files and shared images.
- **Opening files:** on computers, the app installed with Chrome or Edge can open image files. If it is open already, they are added to its images, in the tool that is open.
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
| First load, compressed | 169 KB |
| Usable, in Chromium | 0.15 s |
| Usable on "Slow 4G" with a 4 times slower processor, in Chromium | about 3.1 s over HTTP/2, as on GitHub Pages |
| 15 photos of 12 megapixels from JPEG to WebP | 4.8 s in Chromium, 10.0 s in Firefox |
| The same photos compressed, with the quality 75 | 1.1 s in Chromium, 1.9 s in Firefox |
| Compressed to at most 500 KB each | 2.2 s in Chromium, 3.3 s in Firefox |

`npm run perf` measures these with drawn photos of about 2 MB each, over a local HTTP/1.1 server, where the slow connection takes about 7 s. Inspect loads its own code when it is first opened, about 4 s on that connection, and says so meanwhile. After the first visit the app opens from the offline copy.

## Development

No build step: open `index.html`, or serve the folder with `npm run serve` (http://127.0.0.1:8617/pixelstudio/). The dev dependencies are for tests and pictures only: Playwright, axe-core and ExifTool. They need Node.js 22 or later, and ExifTool also Perl on Linux and macOS.

```bash
npm ci
npx playwright install chromium firefox webkit
```

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests in Node: formats, metadata, TIFF, ZIP files, reading and removing details, batches, the service worker, the page's policy and this README |
| `npm run test:slow` | Slower checks: both of the next two |
| `npm run test:slow:node` | Damaged and hostile files, details removed at random, what ExifTool still finds in cleaned files, random colors and file sizes, random names, the real server, and TIFF and ZIP files compared with Python where it is installed |
| `npm run test:slow:browser` | In Chromium: large batches, the memory that large photos leave behind, and updates from the versions 1.0.0, 1.1.0 and 1.2.0, for which the clone needs their tags |
| `npm run test:browser` | Page tests in Chromium and Firefox, over a local server and from `file://` |
| `npm run test:browser:chromium` | The page tests in Chromium only |
| `npm run test:browser:firefox` | The page tests in Firefox only |
| `npm run test:browser:webkit` | A smoke suite of the main paths in WebKit |
| `npm run test:a11y` | The accessibility audit in Chromium: axe on every screen in both themes and in high contrast, keyboard-only walks through the four tools, focus after dialogs, and 200% zoom |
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

[`.github/workflows/test.yml`](.github/workflows/test.yml) runs on every pull request and on master, as parallel jobs: the unit and slow tests, and the browser tests in Chromium, Firefox and WebKit, with the accessibility audit and the large batches in the Chromium job. The updates from earlier versions are skipped there, as CI fetches no tags. The browser jobs run in the Playwright Docker image. `npm test` checks that the workflow's image matches the installed version.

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
│   ├── css/inspect.css      # Styles of the report of Inspect, loaded with it
│   ├── icons/               # App icons, made by tools/make-icons.js
│   └── js/
│       ├── svg-file.js        # Engine: the size of SVG files (global: SvgFile)
│       ├── formats.js         # Engine: tells formats apart by their bytes (global: Formats)
│       ├── metadata.js        # Engine: hidden information and color profiles (global: Metadata)
│       ├── resolution.js      # Engine: the print resolution (global: Resolution)
│       ├── names.js           # Engine: safe names for results (global: Names)
│       ├── zip.js             # Engine: writes ZIP files (global: Zip)
│       ├── cleaner.js         # Engine: removes hidden information, and leaves the picture data (global: Cleaner)
│       ├── png-pack.js        # Engine: reads PNG pixels, and packs them without loss or with a palette (global: PngPack)
│       ├── writers.js         # Engine: writes BMP, ICO and TIFF (global: Writers)
│       ├── tiff-read.js       # Engine: reads TIFF (global: TiffRead)
│       ├── support.js         # Engine: what the browser can do (global: Support)
│       ├── decode.js          # Engine: opens images, upright (global: Decode)
│       ├── resize.js          # Engine: sizes and drawing (global: Resize)
│       ├── encode.js          # Engine: saves pixels in a format (global: Encode)
│       ├── fit.js             # Engine: finds what fits into a file size (global: Fit)
│       ├── colors.js          # Engine: reduces an image to 256 colors or fewer (global: Colors)
│       ├── compress.js        # Engine: makes files smaller in their own format (global: Compress)
│       ├── crop.js            # Engine: frames, turns, straightening and sizes, as numbers (global: Crop)
│       ├── cut.js             # Engine: saves a part of an image, turned and in another size (global: Cut)
│       ├── pool.js            # Engine: several workers (global: Pool)
│       ├── engine.js          # Engine: converts and compresses files, in workers where it can (global: Engine)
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
│       ├── tool-parts.js      # Page UI: what several tools need in the same way (global: ToolParts)
│       ├── convert-tool.js    # Page UI: the Convert tool (global: ConvertTool)
│       ├── compress-tool.js   # Page UI: the Compress tool (global: CompressTool)
│       ├── steps.js           # Page UI: what was done, in order, for undo and redo (global: Steps)
│       ├── small-pictures.js  # Page UI: small copies of images, made while there is time (global: SmallPictures)
│       ├── own-choices.js     # A choice for all images, and own ones for some (global: OwnChoices)
│       ├── resize-choices.js  # Page UI: shapes and sizes for all images or for one (global: ResizeChoices)
│       ├── crop-view.js       # Page UI: a picture with a frame to crop it (global: CropView)
│       ├── resize-tool.js     # Page UI: the Resize & Crop tool (global: ResizeTool)
│       ├── inspect-tool.js    # Page UI: the Inspect tool, which loads the files below (global: InspectTool)
│       ├── shared-images.js   # Images from the Share menu (global: SharedImages)
│       ├── pwa.js             # Installing, updates, opened and shared files (global: Pwa)
│       ├── sw-core.js         # What the service worker keeps and how it answers (global: SwCore)
│       ├── app.js             # Page UI: connects everything (no global)
│       └── inspect/          # Loaded when Inspect is opened
│           ├── bytes.js          # Reading: bytes, text and numbers (global: Bytes)
│           ├── tiff.js           # Reading: the directories of TIFF files and EXIF data (global: Tiff)
│           ├── exif.js           # Reading: EXIF and GPS tags in words (global: Exif)
│           ├── icc.js            # Reading: color profiles (global: Icc)
│           ├── xmp.js            # Reading: XMP (global: Xmp)
│           ├── iptc.js           # Reading: IPTC, also inside Photoshop data (global: Iptc)
│           ├── isobmff.js        # Reading: the boxes of HEIC, HEIF and AVIF files (global: Isobmff)
│           ├── jpeg-info.js      # Reading: what a JPEG file says (global: JpegInfo)
│           ├── png-info.js       # Reading: what a PNG file says (global: PngInfo)
│           ├── gif-info.js       # Reading: what a GIF file says (global: GifInfo)
│           ├── webp-info.js      # Reading: what a WebP file says (global: WebpInfo)
│           ├── tiff-info.js      # Reading: what a TIFF file says (global: TiffInfo)
│           ├── heif-info.js      # Reading: what a HEIC, HEIF or AVIF file says (global: HeifInfo)
│           ├── file-info.js      # Reading: everything a file says, in any of these formats (global: FileInfo)
│           ├── part-reader.js    # Reading: reads only the needed parts of large files (global: PartReader)
│           ├── previews.js       # Reading: compares the small preview in a file with the picture (global: Previews)
│           ├── hidden-data.js    # Reading: data after the picture and unknown parts (global: HiddenData)
│           ├── file-parts.js     # Reading: what takes how much of a file (global: FileParts)
│           ├── groups.js          # Removing: which kind of detail an entry is (global: Groups)
│           ├── exif-edit.js       # Removing: EXIF data without some entries (global: ExifEdit)
│           ├── xmp-edit.js        # Removing: XMP without some entries (global: XmpEdit)
│           ├── iptc-edit.js       # Removing: IPTC and Photoshop data without some entries (global: IptcEdit)
│           ├── photo-parts.js     # Removing: files taken apart and put together again (global: PhotoParts)
│           ├── inventory.js       # Removing: every entry of a file besides the picture (global: Inventory)
│           ├── remover.js         # Removing: the new file, and the check of it (global: Remover)
│           ├── photo-reader.js   # Reading: all of the above for one file, in a worker (global: PhotoReader)
│           ├── geo.js            # Reading: countries, coordinates and the shape of the map (global: Geo)
│           ├── world.js          # Reading: the shapes of all countries, from Natural Earth (global: World)
│           ├── photo-details.js  # Picture and camera in words, and what makes a file smaller (global: PhotoDetails)
│           ├── findings.js       # What a file reveals, High, Medium or Info (global: Findings)
│           ├── photo-compare.js   # Inspect: two photos detail by detail (global: PhotoCompare)
│           ├── photo-export.js    # Inspect: what was read as JSON or CSV (global: PhotoExport)
│           ├── everything-view.js # Page UI: every entry, to search and copy (global: EverythingView)
│           ├── remove-panel.js    # Page UI: what is removed from photos (global: RemovePanel)
│           ├── compare-view.js    # Page UI: two photos beside each other (global: CompareView)
│           ├── export-dialog.js   # Page UI: saves what was read (global: ExportDialog)
│           ├── map-view.js       # Page UI: the map of where a photo was taken (global: MapView)
│           └── inspect-view.js   # Page UI: the report (global: InspectView)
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
│   ├── build-world.js       # Makes assets/js/inspect/world.js from the maps of Natural Earth
│   ├── make-social.js       # Makes media/social-preview.png, the repository's social preview
│   ├── make-readme-media.js # Makes the README's pictures (with png.js and gif.js)
│   ├── pictures.js          # Draws the landscapes for the pictures and for measuring
│   ├── png.js               # Reads screenshots
│   ├── gif.js               # Writes the demo GIF
│   ├── perf.js              # Measures loading and a batch
│   └── screenshots.js       # Screenshots of every screen, for checking changes
├── .github/workflows/
│   └── test.yml             # CI
├── LICENSE
└── README.md
```

The scripts are plain (not modules) and load in order, so the page also works when opened from a file. Each defines a single global, except `app.js`, which needs none. The engine knows nothing of the page or the app, and can be used elsewhere.

## Credits

This is other people's work, under its own license.

| What | Used for | License |
| --- | --- | --- |
| [Natural Earth](https://www.naturalearthdata.com/) | The shapes of the countries on the map in Inspect | Public domain |
| [ExifTool](https://exiftool.org/) 13.69, by Phil Harvey, installed with [exiftool-vendored](https://github.com/photostructure/exiftool-vendored.js) 39.6.0 | A test compares what is left in cleaned files; it never reaches the page | ExifTool: the terms of Perl (Artistic License or GPL). exiftool-vendored: MIT |
| [axe-core](https://github.com/dequelabs/axe-core) 4.14.1, by Deque | The accessibility audit, in the tests only; it never reaches the page | MPL-2.0 |
| [Playwright](https://github.com/microsoft/playwright) 1.66.1, by Microsoft | The browser tests and the pictures; it never reaches the page | Apache-2.0 |

## Contributing

Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment.

## License

Free for personal and other non-commercial use. Commercial use needs permission: open a GitHub issue to ask. The full terms are in [LICENSE](LICENSE) (PolyForm Noncommercial License 1.0.0).
