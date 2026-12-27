'use strict';

// The size of the result, and drawing an image in that size.
//
//   size(width, height, options)                     { width, height } of the result
//   draw(context, source, width, height, left, top)  draws it in that size
//   halve(…)                                         the same, for browsers that
//                                                    shrink badly
const Resize = (function build() {
  const NAMES = { width: 'width', height: 'height', percent: 'percentage' };

  // options: { percent } or { width, height } or one of the two. With both, the
  // image fits within them, or fills them exactly with `keepRatio` off. It never
  // gets larger than it is without `upscale`.
  function size(width, height, options = {}) {
    const { percent = null, upscale = false, keepRatio = true } = options;
    const wanted = { width: options.width ?? null, height: options.height ?? null, percent };
    for (const [key, value] of Object.entries(wanted)) {
      if (value !== null && !(Number.isFinite(value) && value > 0)) throw new Formats.ImageError('bad-size', `The ${NAMES[key]} has to be a number above 0.`);
    }
    let [x, y] = [1, 1];
    if (percent !== null) x = y = percent / 100;
    else if (wanted.width !== null || wanted.height !== null) {
      x = (wanted.width ?? Infinity) / width;
      y = (wanted.height ?? Infinity) / height;
      if (keepRatio || !Number.isFinite(x) || !Number.isFinite(y)) x = y = Math.min(x, y);
    }
    if (!upscale) [x, y] = [Math.min(x, 1), Math.min(y, 1)];
    return { width: Math.max(1, Math.round(width * x)), height: Math.max(1, Math.round(height * y)) };
  }

  // Draws { image, width, height } on a context, in the given size and place.
  async function draw(context, source, width, height, left = 0, top = 0) {
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    if (width >= source.width && height >= source.height) {
      context.drawImage(source.image, left, top, width, height);
      return;
    }
    if (await Support.shrinksWell()) {
      const small = await createImageBitmap(source.image, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
      context.drawImage(small, left, top);
      small.close();
      return;
    }
    halve(context, source, width, height, left, top);
  }

  // A browser that shrinks in one go looks at only some of the pixels. In steps of
  // at most one half, each pixel counts.
  function halve(context, source, width, height, left = 0, top = 0) {
    let { image, width: w, height: h } = source;
    while (w > width * 2 || h > height * 2) {
      const [nextW, nextH] = [Math.max(width, Math.ceil(w / 2)), Math.max(height, Math.ceil(h / 2))];
      const canvas = Support.makeCanvas(nextW, nextH);
      const step = canvas.getContext('2d');
      step.imageSmoothingQuality = 'high';
      step.drawImage(image, 0, 0, w, h, 0, 0, nextW, nextH);
      [image, w, h] = [canvas, nextW, nextH];
    }
    context.drawImage(image, 0, 0, w, h, left, top, width, height);
  }

  return { size, draw, halve, source: `const Resize = (${build})();` };
})();
