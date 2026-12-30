'use strict';

// Converts files: opens, resizes and saves them, in workers where the browser can
// do that and otherwise on the page. The workers are made from the code the page has
// already loaded, so they also start when the page is opened from a file.
//
//   convert(file, format, options)   a promise of { blob, width, height, name,
//     original: { type, width, height, size, hasTransparency }, metadata, removed,
//     notes: [{ code, text }], thumbnail, isInWorker }. Fails with a
//     Formats.ImageError when the file is to blame. `options` are those of
//     Encode.encode, with `resize` for Resize.size, `suffix` for the name and
//     `thumbnail`, the longest side of a small PNG picture of the original, and
//     `signal` and `isUrgent` as in Pool.run.
//   compress(file, options)          the same with a smaller file of the same format,
//     and what else Compress.save says about it, such as `isKept`. `options`
//     are those of Compress.save, with `suffix`, `thumbnail` and `isUrgent`
//   crop(file, options)              the same with a part of the picture, turned and in
//     another size, and what else Cut.save says about it, such as its `format`.
//     `options` are `edit`, `shape` and `wanted` of Cut.save, and the last ones above
//   serve(scope), workerCode()       for the worker
const Engine = (function build() {
  // ===== One file, on the page or in the worker =====

  // `isRedrawn`: the pixels went through a canvas.
  async function notesOf(bytes, type, metadata, { isTurned, notes: found = [] }, { isRedrawn, notes: made = [] }) {
    // What was left out of the picture matters only when it was saved again.
    const notes = found.filter(({ code }) => isRedrawn || code !== 'pages');
    if (Formats.isAnimated(bytes, type)) notes.push({ code: 'animated', text: `This image is animated. ${isRedrawn ? 'Only its first picture was converted' : 'All its pictures are kept'}.` });
    if (Formats.isCutOff(bytes, type)) notes.push({ code: 'cut-off', text: 'The end of this file is missing, so part of the image may be too.' });
    notes.push(...made);
    if (!isRedrawn) return notes;
    if (isTurned) notes.push({ code: 'orientation', text: 'This photo has an orientation tag that browsers ignore; it’s saved upright.' });
    if (metadata.hasIcc && !(await Metadata.hasSrgbProfile(bytes, type))) notes.push({ code: 'color-profile', text: type === 'tiff' ? 'This image had a color profile, which can’t be used yet. Its colors may look different.' : 'This image had a color profile. Its colors were converted to sRGB.' });
    return notes;
  }

  // Seen in a small copy, so a few clear pixels in a large image don't count.
  function hasTransparency({ image, width, height }, type) {
    if (type === 'jpeg') return false;
    const [w, h] = [Math.min(width, 256), Math.min(height, 256)];
    const context = Support.makeCanvas(w, h).getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, w, h);
    const { data } = context.getImageData(0, 0, w, h);
    for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
    return false;
  }

  async function thumbnailOf(source, side) {
    const size = Resize.size(source.width, source.height, { width: side, height: side });
    return (await Encode.encode(source, 'png', size)).blob;
  }

  // A worker may not be allowed to read files that the page can read.
  async function bytesOf(file) {
    try {
      return new Uint8Array(await file.arrayBuffer());
    } catch {
      if (typeof document === 'undefined') throw new Formats.ImageError('needs-page', 'Only the page can read this file.');
      throw new Formats.ImageError('unreadable', 'This file can’t be read. It may have been moved or changed, or be too large for this device.');
    }
  }

  // job: { file, type } or, for an image the page has opened, also `image`.
  async function run({ file, type, image, format, isCompressing = false, isCropping = false, options = {} }) {
    const bytes = await bytesOf(file);
    if (isCompressing) Compress.check(bytes, type); // Before the work of opening it.
    const metadata = Metadata.read(bytes, type);
    const source = image ? { image, width: image.width, height: image.height, close: () => image.close() } : await Decode.open(file, bytes, type, metadata.orientation);
    try {
      const isClear = hasTransparency(source, type);
      let result;
      if (isCropping) result = await Cut.save(source, bytes, type, { ...options, orientation: metadata.orientation, hasAlpha: isClear });
      else if (isCompressing) result = { width: source.width, height: source.height, ...(await Compress.save(source, bytes, type, options)) };
      else result = { isCleaned: true, isRedrawn: true, ...(await Encode.encode(source, format, Resize.size(source.width, source.height, options.resize), options)) };
      return {
        ...result,
        original: { type, width: source.width, height: source.height, size: file.size, hasTransparency: isClear },
        thumbnail: options.thumbnail ? await thumbnailOf(source, options.thumbnail) : null,
        metadata,
        // The kinds of hidden information that the result no longer has.
        removed: result.isCleaned ? Metadata.kinds(metadata) : [],
        notes: await notesOf(bytes, type, metadata, source, result),
      };
    } finally {
      source.close();
    }
  }

  // ===== The worker =====

  const serve = (scope) => Pool.serve(scope, run);

  // ===== The page =====

  function workerCode() {
    const modules = [SvgFile, Formats, Metadata, Resolution, Zip, Cleaner, PngPack, Writers, TiffRead, Support, Decode, Resize, Encode, Fit, Colors, Compress, Crop, Cut, Pool].map(({ source }) => source);
    return `'use strict';\n${modules.join('\n')}\n(${build})().serve(self);`;
  }

  let pool = null; // Made with the first image.
  let pageWork = Promise.resolve();

  // On the page, one after another.
  function runHere(job, signal) {
    const work = pageWork.then(() => {
      if (signal?.aborted) throw new Formats.ImageError('stopped', 'The work on this image was stopped.');
      return run({ ...job, options: { ...job.options, signal } });
    });
    pageWork = work.catch(() => {});
    return work;
  }

  // wanted: { format }, { isCompressing } or { isCropping }.
  async function work(file, wanted, { signal, isUrgent, ...options }) {
    Decode.checkFile(file.size);
    const type = Formats.identify(await bytesOf(file.slice(0, 65536)));
    Decode.checkFile(file.size, type);
    const job = { file, type, ...wanted, options };
    pool ??= Pool.create({ makeWorker: () => Pool.start(workerCode()), size: Pool.capacity().workers });
    // A worker has no <img>, so it gets the picture.
    const draw = async () => createImageBitmap((await Decode.open(file, await bytesOf(file), type)).image);
    if (type === 'svg') job.image = await draw();
    let result = null;
    try {
      result = await pool.run(job, { transfer: job.image ? [job.image] : [], signal, isUrgent });
    } catch (error) {
      if (error instanceof Formats.ImageError) throw error;
      if (error.code !== 'needs-page') throw error.isKnown ? new Formats.ImageError(error.code, error.message) : new Error(error.message);
      if (job.image) job.image = await draw(); // The worker took the first one.
    }
    const isInWorker = result !== null;
    result ??= await runHere(job, signal);
    return { ...result, name: Names.output(file.name ?? '', Formats.TYPES[result.format ?? wanted.format ?? type].extension, options), isInWorker };
  }

  const convert = (file, format, options = {}) => work(file, { format }, options);
  const compress = (file, options = {}) => work(file, { isCompressing: true }, options);
  const crop = (file, options = {}) => work(file, { isCropping: true }, options);

  return { convert, compress, crop, serve, workerCode };
})();
