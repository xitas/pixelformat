'use strict';

// Files that an <img> can show in the place of images that it can't, or would show
// in another way than they are converted.
const Views = (() => {
  // Of the last file only, as these can be large.
  let last = { file: null, blob: null };

  // The pixels of a file, upright, as a PNG file.
  function pixels(file) {
    if (last.file !== file) last = { file, blob: Engine.convert(file, 'png', { isUrgent: true }).then(({ blob }) => blob) };
    return last.blob;
  }

  function forget(files) {
    if (last.file && !files.includes(last.file)) last = { file: null, blob: null };
  }

  // Whether an <img> would show another picture of an icon file, play an animation
  // of which only the first picture is converted, or leave a photo on its side.
  async function differs({ type, facts }) {
    if (type === 'ico' || facts?.isAnimated) return true;
    const orientation = facts?.metadata?.orientation ?? 1;
    return orientation !== 1 && !((await Support.showsImages()) && (await Support.turns(type, Support.openImage)));
  }

  async function original(image) {
    if (await differs(image)) return pixels(image.file);
    Decode.checkFile(image.size, image.type);
    return image.file.slice(0, image.size, Formats.TYPES[image.type].mime);
  }

  // The picture of a file on a canvas, for browsers where an <img> can't show a Blob.
  async function canvas(blob) {
    const image = await Support.openBitmap(blob);
    try {
      Support.checkCanvas(image.width, image.height);
      const node = Support.makeCanvas(image.width, image.height);
      node.getContext('2d').drawImage(image, 0, 0);
      return node;
    } finally {
      image.close();
    }
  }

  return { original, pixels, differs, canvas, forget };
})();
