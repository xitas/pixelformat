# Changelog

All notable changes to PixelStudio. Versions follow [semantic versioning](https://semver.org/).

## 1.3.0 — 2026-12-31

A fourth tool: Inspect shows what a photo reveals, such as where, when and with which camera it was taken, and removes it.

- A report of what is in a file, with the most personal first: location, names and serial numbers, an older version of the picture in the small preview, dates, camera, comments, and data after the end of the picture.
- A map in the app shows the country, without asking a server. A link opens the exact spot in OpenStreetMap, if you want that.
- Every entry of a file can be searched and copied, two photos compared, and the details saved as JSON or CSV.
- Remove the location, everything personal, or all, from one image or from a thousand. The picture is not saved again, so it loses no quality. Every new file is read again before it is offered.
- Reads JPEG, PNG, WebP, GIF, TIFF, HEIC and AVIF files, and removes details from the first four.
- Works with a keyboard and with screen readers. On phones the report, the details and what to remove are in tabs.
- Inspect is loaded when it is first opened, so the other tools start as fast as before.

Fixed:

- A click on a button was lost at times, when what is in the button changed at the same moment.
- The short line about hidden information, such as "Location removed", missed some of it: names with accents in older files, dates without a time, EXIF data that is written as text in PNG files, and what only XMP says. It no longer calls a location what is no valid position.
- The settings of a tool start at their beginning, also when those of the tool before were scrolled down.
- Letters that turn the direction of a text are shown as "_" in the names of images.

## 1.2.0 — 2026-12-29

A third tool: Resize & Crop cuts out the part of an image you need, and changes its size.

- Crop with a frame, by mouse, finger, keyboard or exact numbers. Turn, flip and straighten the picture without empty corners. A preview shows only the result.
- Shapes such as 1:1 and 16:9, or your own. Sizes in percent, in pixels or by the longest side, and common sizes such as a square post. Small images are not enlarged unless you allow it.
- One shape and size for all images, or own ones for single images. Each image keeps its own frame.
- Every step can be undone and redone.
- Images keep their format where the browser can save it. What you don't change is not saved again.
- Works with a keyboard and with screen readers, which hear each change once and briefly. On phones the settings are in tabs below the picture.

Fixed:

- Images over 16,383 pixels on a side lost a part when saved as WebP, and are now refused with a message.
- Chrome and Edge refused some damaged images that other browsers open. Now they show what is left, with a note.
- In high contrast mode, the open tool now stands out in the top row.

## 1.1.0 — 2026-12-28

A second tool: Compress makes image files smaller in the format they have.

- Compress JPEG, PNG, WebP and TIFF files with a quality, or into a file size such as 200 KB. The best quality that fits is found for each image, not below 40. If that is not enough, the pictures may also get fewer pixels.
- PNG files get a palette of up to 256 colors where that looks right, or are packed without any loss.
- A file never gets bigger. One that is small already is kept as it was, without its hidden information where that can be removed.
- What Compress can't take, such as GIF and SVG, is left out with the reason, and opens in Convert with one click.
- Convert and Compress share the images, and each keeps its results.
- The installed app starts with the tool used last, also for opened files and shared images. The web page starts with Convert.
- Each tool says on the empty page which formats it takes in your browser.
- Fixed: a file with only its orientation or print resolution is no longer said to have hidden information.
- Security: tests with damaged and hostile PNG files, and a limit for small files that unpack to huge pictures.

## 1.0.0 — 2026-12-28

The first release, with the Convert tool. A careful final pass: no new features.

- Safari's engine (WebKit) is now tested too, with a smoke suite of the main paths, as a third browser in CI. Fixed: Esc closes the ⋯ menu in Safari after a button in it was clicked.
- Accessibility audit with axe on every screen, menu, dialog and message, on computers and phones, in both themes: no serious or critical problems. Fixed: the keyboard focus is no longer lost when a batch ends; controls have names with the words that are seen on them, for people who speak to their computer.
- Fixed: the Lossless checkbox is large enough to touch on every phone, also with a narrow font.
- Fixed: a file with a name such as " .photo.png" is no longer saved as a hidden file.
- Security: tests with damaged color profiles and random file names, and one that records every request while images are added, converted and downloaded, and finds none outside the app.
- Fixed: opened from a file on disk, images could not be converted in Safari's engine, where workers can't read files. The page now converts them itself. Where a browser refuses to show pictures from its own memory, they are drawn instead.
- The app shows its version in the list of keyboard shortcuts.

## 0.5.0 — 2026-12-28

Installable app and offline use.

- An app icon and a web app manifest: install PixelStudio as an app, and open image files with it on computers with Chrome or Edge.
- A service worker saves the app for offline use. New versions wait for "Reload".
- On Android and ChromeOS, the installed app takes images from the Share menu.

## 0.4.0 — 2026-12-28

More formats.

- Opens the common kinds of TIFF in every browser, and HEIC where the browser can.
- Says what to do with HEIC photos elsewhere, and why there are no libraries for HEIC, AVIF and JPEG XL.

## 0.3.0 — 2026-12-27

Large batches.

- Up to 1,000 images at a time, several of them converted at once in the background, with progress, Cancel, Continue and Retry.
- Folders with their subfolders, which the ZIP file keeps. What is too much for one ZIP file is offered in parts.
- Keyboard shortcuts, and a list of them.

## 0.2.0 — 2026-12-27

The Convert tool.

- Add images by picker, drop or paste, and save them as PNG, JPEG, WebP, BMP, ICO or TIFF.
- The original beside the result, with a divider to drag, zoom and both file sizes.
- Quality, lossless WebP, a background color for JPEG, and the sizes of an icon.
- Removed images can be brought back for ten seconds.

## 0.1.0 — 2026-12-27

The start.

- The project, its page, the System, Light and Dark themes, the Content-Security-Policy, and the tests and CI.
- The engine: tells formats apart by their bytes, reads the hidden information of photos, converts in a worker, and writes BMP, ICO, TIFF and ZIP files.
- The page refuses to run inside another page.
