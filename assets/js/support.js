'use strict';

// What this browser can do, found by trying it once with tiny images. Works on the
// page and in a worker.
//
//   readable(), writable()    promises of { png: true, … }; writable() also has
//                             webpLossless and tiffDeflate
//   canOpen(type)             a promise of whether files of a type open
//   turns(type, open)         whether openBitmap or openImage follow the EXIF
//                             orientation of a type
//   showsImages()             a promise of whether an <img> can show a Blob at all
//   openBitmap(blob), openImage(blob), toBlob(canvas, mime, quality)
//   makeCanvas(width, height), checkCanvas(width, height)
//   shrinksWell()             whether createImageBitmap shrinks without skipping
//   SAMPLES                   the tiny images all this is tried with
const Support = (function build() {
  // Printed by "node tools/make-fixtures.js --samples". The first three are 16 by 8
  // pixels or less and say that they have to be turned by 90 degrees.
  const SAMPLES = {
    jpeg: '/9j/4QAiRXhpZgAASUkqAAgAAAABABIBAwABAAAABgAAAAAAAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAARCAAIABADAREAAhEAAxEA/8QAHwAAAAAMAAAAAAAAAAAAAAAAAAECAwQFBgcICQoL/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACAAMAAD8AkwpU6v4VJaVmsWL/2Q==',
    png: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAGmVYSWZJSSoACAAAAAEAEgEDAAEAAAAGAAAAAAAAALdIESkAAAAUSURBVHgBAQkA9v8A/wAA/wD/AP8Q+AP92WS8UwAAAABJRU5ErkJggg==',
    webp: 'UklGRlIAAABXRUJQVlA4WAoAAAAYAAAAAQAAAAAAVlA4TBEAAAAvAQAAEDjA/wH+D/B/gP/QBABFWElGGgAAAElJKgAIAAAAAQASAQMAAQAAAAYAAAAAAAAA',
    tiff: 'SUkqAAgAAAAJAAABAwABAAAAAgAAAAEBAwABAAAAAQAAAAIBAwADAAAAegAAAAMBAwABAAAAAQAAAAYBAwABAAAAAgAAABEBBAABAAAAgAAAABUBAwABAAAAAwAAABYBAwABAAAAAQAAABcBBAABAAAABgAAAAAAAAAIAAgACAD/AAAA/wA=',
    avif: 'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQ0MAAAAABNjb2xybmNseAACAAIAAYAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACVtZGF0EgAKCBgANogQEAwgMg8f8D///8WfhwB8+ErK42A=',
    jxl: '/woIELASCAgQAFwASxLFgkWAHL0xqnCBCV0qDp901Te/5QM=',
    // 64 by 64 pixels, made with libheif.
    heic: 'AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAVZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABegABAAAAAAAAABwAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAA5waXRtAAAAAAABAAAA1mlwcnAAAAC3aXBjbwAAAHhodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQArQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbqSSmubgIaDAgAAAMAyAAAAwAIQGIAAQAHRAHBcrAiQAAAABNjb2xybmNseAABAA0ABoAAAAAUaXNwZQAAAAAAAABAAAAAQAAAABBwaXhpAAAAAAMICAgAAAAXaXBtYQAAAAAAAAABAAEEgQIDBAAAACRtZGF0AAAAGCgBrxOA5TPAn//l4o//qxzw+zICtUPU+A==',
  };
  const SIDES = [65535, 32767, 16384, 8192, 4096];
  const LOAD_MS = 30_000;
  const SAFE = { side: 4096, area: 4096 * 4096 }; // Every browser has these.

  const cache = new Map();
  function once(key, find) {
    if (!cache.has(key)) cache.set(key, find());
    return cache.get(key);
  }

  function sample(type) {
    const bytes = Uint8Array.from(atob(SAMPLES[type]), (char) => char.charCodeAt(0));
    return new Blob([bytes], { type: Formats.TYPES[type].mime });
  }

  // ===== Opening images =====

  async function openBitmap(blob) {
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (error) {
      // Older browsers don't know the option.
      if (!(error instanceof TypeError)) throw error;
      return createImageBitmap(blob);
    }
  }

  // Only on the page. The address is of no use to anything once it has loaded.
  async function openImage(blob) {
    const image = new Image();
    const url = URL.createObjectURL(blob);
    let timer = 0;
    try {
      await new Promise((resolve, reject) => {
        const fail = () => reject(new Error('The browser can’t read the image'));
        timer = setTimeout(fail, LOAD_MS); // A refused address may give no error.
        image.onload = resolve;
        image.onerror = fail;
        image.src = url;
      });
    } finally {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    }
    return image;
  }

  const showsImages = () => once('shows', () => openImage(sample('png')).then(() => true, () => false));

  // Whether opening an image with `open` already turns it as its EXIF data says.
  // Formats without a sample hold that in another way, which browsers do follow.
  function turns(type, open) {
    if (!['jpeg', 'png', 'webp'].includes(type)) return Promise.resolve(true);
    return once(`turns ${type} ${open.name}`, async () => {
      try {
        const image = await open(sample(type));
        return (image.naturalWidth ?? image.width) < (image.naturalHeight ?? image.height);
      } catch {
        return true;
      }
    });
  }

  // ===== Canvases =====

  function makeCanvas(width, height) {
    if (typeof document === 'undefined') return new OffscreenCanvas(width, height);
    return Object.assign(document.createElement('canvas'), { width, height });
  }

  // A canvas that is too large stays empty, or fails, depending on the browser.
  function works(width, height) {
    try {
      const canvas = makeCanvas(width, height);
      const context = canvas.getContext('2d');
      context.fillRect(width - 1, height - 1, 1, 1);
      const isDrawn = context.getImageData(width - 1, height - 1, 1, 1).data[3] === 255;
      canvas.width = canvas.height = 1; // Gives the memory back at once.
      return isDrawn;
    } catch {
      return false;
    }
  }

  const maxSide = () => once('side', () => SIDES.find((side) => works(side, 1) && works(1, side)) ?? SAFE.side);

  // Fails with a message when a canvas can't have this size. A large size is tried
  // out, as no browser tells its limits and they also depend on the device.
  function checkCanvas(width, height) {
    const fail = (reason) => {
      throw new Formats.ImageError('too-many-pixels', `An image of ${width} × ${height} pixels is too large for this browser${reason}. Choose a smaller size.`);
    };
    if (width <= SAFE.side && height <= SAFE.side) return;
    if (Math.max(width, height) > maxSide()) fail(`, which allows ${maxSide()} pixels on a side`);
    if (width * height <= SAFE.area) return;
    if (!once(`${width} × ${height}`, () => works(width, height))) fail('');
  }

  function toBlob(canvas, type, quality) {
    if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The canvas can’t be saved'))), type, quality));
  }

  // ===== What it can read and save =====

  // On the page also with an <img>, as Decode does.
  const canOpen = (type) => once(`open ${type}`, async () => {
    for (const open of typeof document === 'undefined' ? [openBitmap] : [openBitmap, openImage]) {
      try {
        (await open(sample(type))).close?.();
        return true;
      } catch {
        // The next one may do it.
      }
    }
    return false;
  });

  // TIFF files are read by TiffRead.
  async function readable() {
    const [svg, webp, avif, jxl, heic] = await Promise.all([showsImages(), ...['webp', 'avif', 'jxl', 'heic'].map(canOpen)]);
    return { png: true, jpeg: true, gif: true, bmp: true, ico: true, svg, tiff: true, webp, avif, jxl, heic };
  }

  const saved = (type, quality) => once(`save ${type} ${quality}`, async () => {
    try {
      const canvas = makeCanvas(1, 1);
      canvas.getContext('2d').fillRect(0, 0, 1, 1);
      const blob = await toBlob(canvas, type, quality);
      // For a type it can't save, a browser returns a PNG file.
      return blob.type === type ? new Uint8Array(await blob.arrayBuffer()) : null;
    } catch {
      return null;
    }
  });

  async function writable() {
    const [webp, lossless, avif] = await Promise.all([saved('image/webp', 0.8), saved('image/webp', 1), saved('image/avif', 0.8)]);
    return {
      png: true, jpeg: true, bmp: true, ico: true, tiff: true, webp: webp !== null, avif: avif !== null,
      webpLossless: lossless !== null && Formats.parts(lossless, 'webp').some(({ id }) => id === 'VP8L'),
      tiffDeflate: typeof CompressionStream !== 'undefined',
    };
  }

  // Whether createImageBitmap shrinks images well: fine stripes have to become an
  // even gray. Some browsers ignore the quality and skip most of the pixels.
  const shrinksWell = () => once('shrinks', async () => {
    try {
      const canvas = makeCanvas(64, 8);
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 64, 8);
      context.fillStyle = '#000';
      for (let x = 0; x < 64; x += 2) context.fillRect(x, 0, 1, 8);
      const small = await createImageBitmap(canvas, { resizeWidth: 9, resizeHeight: 1, resizeQuality: 'high' });
      if (small.width !== 9) return false;
      const result = makeCanvas(9, 1).getContext('2d');
      result.drawImage(small, 0, 0);
      const { data } = result.getImageData(0, 0, 9, 1);
      return [1, 2, 3, 4, 5, 6, 7].every((x) => Math.abs(data[x * 4] - 128) < 24);
    } catch {
      return false;
    }
  });

  return {
    SAMPLES, showsImages, openBitmap, openImage, turns, makeCanvas, checkCanvas, toBlob, readable, writable, canOpen, shrinksWell,
    source: `const Support = (${build})();`,
  };
})();
