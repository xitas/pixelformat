'use strict';

// Saves an opened image in a format. Only pixels get here, so nothing else of the
// original file can be in the result.
//
//   encode(source, format, { width, height }, options)   a promise of { blob, width,
//                                                        height }
//   open(source, format, { width, height })              for saving one image several
//                                                        times: a promise of { save },
//                                                        and save(quality) promises a
//                                                        Blob. JPEG, WebP and AVIF
//   shrink({ width, height, data }, { width, height })   a promise of RGBA pixels in a
//                                                        smaller size, the same way
//   deflate(bytes)                                       a promise of them as a zlib
//                                                        stream
//   ICON_SIZES                                           what an icon can hold
const Encode = (function build() {
  const FORMATS = ['png', 'jpeg', 'webp', 'avif', 'bmp', 'ico', 'tiff'];
  const ICON_SIZES = [16, 32, 48, 64, 128, 256];

  // What the format can hold. Some browsers cut off the rest without an error.
  const MOST_WEBP_SIDE = 16_383;

  const isOpaque = (format, options) => format === 'jpeg' || (format === 'bmp' && !options.hasAlpha);

  async function paint(source, width, height, background = null) {
    Support.checkCanvas(width, height);
    const canvas = Support.makeCanvas(width, height);
    const context = canvas.getContext('2d');
    if (background) {
      context.fillStyle = '#fff'; // Stays when the color is not a valid one.
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
    }
    await Resize.draw(context, source, width, height);
    return canvas;
  }

  async function bytesOf(canvas, format, quality) {
    const { name, mime } = Formats.TYPES[format];
    const blob = await Support.toBlob(canvas, mime, quality);
    if (blob.type !== mime) throw new Formats.ImageError('unsupported', `This browser can’t save ${name} images.`);
    return blob;
  }

  // Browsers save WebP without loss at the quality 1, and only then.
  function webpQuality({ quality, lossless }) {
    return lossless ? 1 : Math.min(quality, 0.99);
  }

  function checkSize(format, { width, height }) {
    if (format !== 'webp' || Math.max(width, height) <= MOST_WEBP_SIDE) return;
    throw new Formats.ImageError('too-many-pixels', `An image of ${width} × ${height} pixels is too large for WebP, which allows ${MOST_WEBP_SIDE} pixels on a side. Choose a smaller size or another format.`);
  }

  async function open(source, format, { width, height }) {
    checkSize(format, { width, height });
    const canvas = await paint(source, width, height, isOpaque(format, {}) ? '#fff' : null);
    return { save: (quality) => bytesOf(canvas, format, format === 'webp' ? webpQuality({ quality }) : quality) };
  }

  async function shrink({ width, height, data }, size) {
    Support.checkCanvas(width, height);
    const image = Support.makeCanvas(width, height);
    image.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height), 0, 0);
    const canvas = await paint({ image, width, height }, size.width, size.height);
    const pixels = canvas.getContext('2d').getImageData(0, 0, size.width, size.height).data;
    return { ...size, data: new Uint8Array(pixels.buffer) };
  }

  async function icon(source, sizes) {
    const chosen = [...new Set(sizes)];
    if (!chosen.length || chosen.some((size) => !ICON_SIZES.includes(size))) throw new Formats.ImageError('bad-size', `An icon can have the sizes ${ICON_SIZES.join(', ')}.`);
    const images = [];
    for (const size of chosen) {
      // The whole image in the middle of a square.
      const { width, height } = Resize.size(source.width, source.height, { width: size, height: size, upscale: true });
      const canvas = Support.makeCanvas(size, size);
      await Resize.draw(canvas.getContext('2d'), source, width, height, Math.floor((size - width) / 2), Math.floor((size - height) / 2));
      images.push({ size, png: new Uint8Array(await (await bytesOf(canvas, 'png')).arrayBuffer()) });
    }
    return { bytes: Writers.ico(images), size: Math.max(...chosen) };
  }

  async function deflate(data) {
    const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // Returns { blob, width, height }. options: quality from 0 to 1 (JPEG, WebP, AVIF),
  // lossless (WebP), background (a CSS color, for formats without transparency),
  // hasAlpha (BMP), sizes (ICO), compress and resolution (TIFF; the latter as of
  // Resolution.read).
  async function encode(source, format, size, given = {}) {
    const options = { quality: 0.85, lossless: false, background: '#fff', hasAlpha: false, sizes: [16, 32, 48, 256], compress: true, resolution: null, ...given };
    if (!FORMATS.includes(format)) throw new Formats.ImageError('unsupported', 'Images can’t be saved in this format.');
    if (!(options.quality >= 0 && options.quality <= 1)) throw new RangeError('The quality goes from 0 to 1');
    const { mime } = Formats.TYPES[format];
    if (format === 'ico') {
      const { bytes, size: side } = await icon(source, options.sizes);
      return { blob: new Blob([bytes], { type: mime }), width: side, height: side };
    }
    if (format === 'webp' && options.lossless && !(await Support.writable()).webpLossless) throw new Formats.ImageError('unsupported', 'This browser can’t save WebP images without loss.');

    checkSize(format, size);
    const { width, height } = size;
    const canvas = await paint(source, width, height, isOpaque(format, options) ? options.background : null);
    if (format === 'bmp' || format === 'tiff') {
      const pixels = canvas.getContext('2d').getImageData(0, 0, width, height);
      let bytes;
      if (format === 'bmp') bytes = Writers.bmp(pixels, options);
      else bytes = Writers.tiff(pixels, options.compress && typeof CompressionStream !== 'undefined' ? await deflate(pixels.data) : null, { resolution: options.resolution });
      return { blob: new Blob([bytes], { type: mime }), width, height };
    }
    return { blob: await bytesOf(canvas, format, format === 'webp' ? webpQuality(options) : options.quality), width, height };
  }

  return { encode, open, shrink, deflate, ICON_SIZES, source: `const Encode = (${build})();` };
})();
