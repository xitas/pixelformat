'use strict';

// Opens image files as something that can be drawn, upright. Works on the page and
// in a worker, except for what needs an <img>, which only the page has.
//
//   open(blob, bytes, type, orientation)   a promise of { image, width, height,
//                                          close, isTurned, notes }, or fails with a
//                                          Formats.ImageError
//   turn(image, width, height, orientation)   a canvas with the image upright
//   checkFile(size, type)                  fails when a file is too large
const Decode = (function build() {
  const MB = 1024 * 1024;
  const MAX_BYTES = 200 * MB;
  const MAX_SVG_BYTES = 20 * MB;
  // Four bytes each: more than this is likely to end the tab.
  const MAX_PIXELS = 16384 * 16384;

  const DAMAGED = { code: 'damaged-parts', text: 'This file is damaged, so parts of the image are missing.' };

  const isPage = () => typeof document !== 'undefined';

  function checkFile(size, type) {
    const limit = type === 'svg' ? MAX_SVG_BYTES : MAX_BYTES;
    if (size > limit) throw new Formats.ImageError('too-large', `This file has ${Math.ceil(size / MB)} MB. ${type === 'svg' ? 'SVG files' : 'Files'} can have up to ${limit / MB} MB.`);
  }

  // How to draw an image for each EXIF orientation, from its own width and height.
  const TURNS = {
    2: (w) => [-1, 0, 0, 1, w, 0],
    3: (w, h) => [-1, 0, 0, -1, w, h],
    4: (w, h) => [1, 0, 0, -1, 0, h],
    5: () => [0, 1, 1, 0, 0, 0],
    6: (w, h) => [0, 1, -1, 0, h, 0],
    7: (w, h) => [0, -1, -1, 0, h, w],
    8: (w) => [0, -1, 1, 0, 0, w],
  };

  function turn(image, width, height, orientation) {
    const size = orientation >= 5 ? [height, width] : [width, height];
    Support.checkCanvas(...size);
    const canvas = Support.makeCanvas(...size);
    const context = canvas.getContext('2d');
    context.setTransform(...TURNS[orientation](width, height));
    context.drawImage(image, 0, 0);
    return canvas;
  }

  // Browsers choose different images of an icon file, and not all know cursors. So
  // they get a file with only the largest one.
  function openIcon(bytes) {
    const icon = Formats.largestIcon(bytes);
    if (!icon) return null;
    const content = bytes.subarray(icon.start, icon.end);
    if (icon.isPng) return new Blob([content], { type: Formats.TYPES.png.mime });
    const header = new Uint8Array(22);
    header.set([0, 0, 1, 0, 1, 0]);
    header.set(icon.entry.subarray(0, 8), 6);
    header.set([1, 0], 10); // Where a cursor has the point it clicks with.
    header.set(icon.entry.subarray(8, 12), 14);
    header[18] = 22;
    return new Blob([header, content], { type: Formats.TYPES.ico.mime });
  }

  // iPhones save photos in this format, so many people have such files.
  const NO_HEIC = 'This browser can’t open HEIC photos. Open this page in Safari 17 or later, or export the photo as JPEG first. '
    + 'On an iPhone, Settings > Camera > Formats > Most Compatible makes new photos JPEG.';

  async function explain(type) {
    const { name } = Formats.TYPES[type];
    if (type === 'svg' && !(await Support.showsImages())) return new Formats.ImageError('unsupported', 'This browser can’t open SVG images on this page.');
    const isKnown = type in Support.SAMPLES && (await Support.canOpen(type));
    if (['heic', 'jxl', 'avif', 'webp'].includes(type) && !isKnown) return new Formats.ImageError('unsupported', type === 'heic' ? NO_HEIC : `This browser can’t open ${name} images.`);
    return new Formats.ImageError('damaged', `This ${name} file is damaged and can’t be opened.`);
  }

  // Of a damaged file some browsers draw what there is, but can do nothing else with
  // it. Then this is a copy on a canvas.
  async function drawable(image) {
    try {
      (await createImageBitmap(image, 0, 0, 1, 1)).close();
      return image;
    } catch {
      const { naturalWidth: width, naturalHeight: height } = image;
      Support.checkCanvas(width, height);
      const canvas = Support.makeCanvas(width, height);
      canvas.getContext('2d').drawImage(image, 0, 0);
      return canvas;
    }
  }

  // Returns { image, width, height, notes, close }, with `isTurned` when the browser would
  // show the file without following its EXIF orientation. In a worker, a file that
  // needs an <img> fails with the code "needs-page".
  async function open(blob, bytes, type, orientation = 1) {
    if (type === 'svg') return openSvg(bytes);
    if (type === 'tiff') return openTiff(bytes);
    const claimed = Formats.dimensions(bytes, type);
    if (claimed && claimed.width * claimed.height > MAX_PIXELS) {
      throw new Formats.ImageError('too-many-pixels', `This image has ${claimed.width} × ${claimed.height} pixels, which is too large to open.`);
    }
    const file = type === 'ico' ? openIcon(bytes) : blob.slice(0, blob.size, Formats.TYPES[type].mime);
    if (!file) throw await explain(type);

    let image;
    let notes = [];
    let opener = Support.openBitmap;
    try {
      image = await opener(file);
    } catch {
      if (!isPage()) throw new Formats.ImageError('needs-page', 'Only the page can try this file again.');
      opener = Support.openImage;
      try {
        image = await opener(file);
      } catch {
        throw await explain(type);
      }
      const whole = await drawable(image);
      if (whole !== image && !Formats.isCutOff(bytes, type)) notes = [DAMAGED];
      image = whole;
    }
    const width = image.naturalWidth ?? image.width;
    const height = image.naturalHeight ?? image.height;
    const close = () => image.close?.();
    if (orientation === 1 || (await Support.turns(type, opener))) return { image, width, height, notes, close };
    const turned = turn(image, width, height, orientation);
    close();
    return { image: turned, width: turned.width, height: turned.height, isTurned: true, notes, close() {} };
  }

  // In every browser with the same code, as most can't open these.
  async function openTiff(bytes) {
    const { width, height, data, orientation, page, pages, isDamaged } = TiffRead.read(bytes);
    const notes = [];
    if (pages > 1) notes.push({ code: 'pages', text: `Page ${page} of ${pages}. The other pages were not converted.` });
    if (isDamaged) notes.push(DAMAGED);
    const image = await createImageBitmap(new ImageData(data, width, height));
    if (orientation === 1) return { image, width, height, notes, close: () => image.close() };
    const turned = turn(image, width, height, orientation);
    image.close();
    return { image: turned, width: turned.width, height: turned.height, notes, close() {} };
  }

  async function openSvg(bytes) {
    const file = SvgFile.prepare(bytes);
    if (!file) throw await explain('svg');
    const { text, width, height } = file;
    Support.checkCanvas(width, height);
    let image;
    try {
      image = await Support.openImage(new Blob([text], { type: Formats.TYPES.svg.mime }));
    } catch {
      throw await explain('svg');
    }
    const canvas = Support.makeCanvas(width, height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, width, height);
    try {
      context.getImageData(0, 0, 1, 1);
    } catch {
      // Some browsers let nothing read a picture with parts of a web page in it.
      throw new Formats.ImageError('unsupported', 'This SVG file has parts of a web page in it, which this browser can’t convert.');
    }
    return { image: canvas, width, height, close() {} };
  }

  return { open, turn, checkFile, source: `const Decode = (${build})();` };
})();
