'use strict';

// Saves a part of an image, turned, straightened and in another size: all of it from
// the pixels of the file, never from an earlier result. The format stays where the
// browser can save it, and is PNG otherwise. When nothing at all is changed, the
// picture is not saved again: it is the picture data as it was, without hidden
// information where Cleaner can remove that.
//
//   save(source, bytes, type, options)   a promise of { blob, format, width, height,
//              isKept, isCleaned, isRedrawn, notes }, which says the same as that of
//              Compress.save. `source` is of Decode.open. The print resolution stays.
//              Options: `edit`, `shape` and `wanted` as for Crop.plan; `orientation`,
//              that of the file; and `hasAlpha`, for BMP
//   formatFor(type, writable)   what a type is saved as; `writable` is of Support
const Cut = (function build() {
  const SAME = ['jpeg', 'png', 'webp', 'avif', 'bmp', 'tiff'];
  const QUALITY = 0.9;

  const formatFor = (type, writable) => (SAME.includes(type) && writable[type] ? type : 'png');

  // The frame alone, in its full size. Turned by quarters, each pixel stays as it is.
  function part({ image, width, height }, { frame, matrix, angle }) {
    if (matrix.join() === '1,0,0,1,0,0' && frame.width === width && frame.height === height) return { image, width, height, close() {} };
    Support.checkCanvas(frame.width, frame.height);
    const canvas = Support.makeCanvas(frame.width, frame.height);
    const context = canvas.getContext('2d');
    context.imageSmoothingEnabled = angle !== 0;
    context.imageSmoothingQuality = 'high';
    const [a, b, c, d, e, f] = matrix;
    context.setTransform(a, b, c, d, e - frame.x, f - frame.y);
    context.drawImage(image, 0, 0);
    // An empty canvas gives its memory back at once.
    return { image: canvas, width: frame.width, height: frame.height, close: () => (canvas.width = canvas.height = 1) };
  }

  async function save(source, bytes, type, { edit = Crop.START, shape = null, wanted = null, orientation = 1, hasAlpha = false }) {
    const plan = Crop.plan({ width: source.width, height: source.height }, edit, shape, wanted);
    const { width, height } = plan.size;
    if (plan.isUntouched) {
      const cleaned = Cleaner.clean(bytes, type);
      const blob = new Blob([cleaned ?? bytes], { type: Formats.TYPES[type].mime });
      return { blob, format: type, width, height, isKept: true, isCleaned: cleaned !== null, isRedrawn: false, notes: [] };
    }
    const format = formatFor(type, await Support.writable());
    const found = Resolution.read(bytes, type);
    const isOnItsSide = (orientation >= 5) !== (edit.turns % 2 === 1);
    const resolution = found && isOnItsSide ? { ...found, x: found.y, y: found.x } : found;
    const cut = part(source, plan);
    let { blob } = await Encode.encode(cut, format, { width, height }, { quality: QUALITY, hasAlpha, resolution });
    cut.close();
    if (resolution && ['jpeg', 'png', 'webp'].includes(format)) {
      blob = new Blob([Resolution.add(new Uint8Array(await blob.arrayBuffer()), format, resolution)], { type: blob.type });
    }
    const notes = format === type ? [] : [{ code: 'format', text: `Saved as PNG, as ${type === 'svg' ? 'a part of an SVG image has pixels' : `browsers can’t save ${Formats.TYPES[type].name} images`}.` }];
    return { blob, format, width, height, isKept: false, isCleaned: true, isRedrawn: true, notes };
  }

  return { save, formatFor, source: `const Cut = (${build})();` };
})();
