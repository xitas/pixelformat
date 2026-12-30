'use strict';

// Reads all that a file says, in a worker where the browser can do that and otherwise
// on the page, with pauses. Of large files only the needed parts are read.
//
//   read(file, { side, signal })   promises { report, hidden, parts, previews,
//     thumbnail, bytesRead, isInWorker }. `report` is that of FileInfo. The
//     files of its `thumbnails` are in `previews`, [{ source, same, blob }], compared
//     with the picture, with `same` null where that is not possible. `hidden` is that of
//     HiddenData and `parts` those of FileParts. `thumbnail` is a small upright PNG
//     picture, at most `side` pixels wide and high, or null without `side` or where
//     the browser can't open the file. `isLookedAt` says if the reading place had a
//     canvas for that; the page does it for workers without one. `signal` is that of an
//     AbortController. Fails with a Formats.ImageError
//   readHere(file, { side, scope, pause })   the same work, right here
//   serve(scope), workerCode()   for the worker
const PhotoReader = (function build() {
  const stopped = () => new Formats.ImageError('stopped', 'The reading of this file was stopped.');
  const TURNED = ['jpeg', 'png', 'webp']; // Where the turn is in the EXIF data.

  // What the page offers to look at pictures. Some browsers have no canvas for workers,
  // and there the page's own one does it.
  function pageScope() {
    if (typeof OffscreenCanvas === 'function' || typeof createImageBitmap !== 'function') return globalThis;
    function PageCanvas(width, height) {
      const canvas = Support.makeCanvas(width, height);
      canvas.convertToBlob = ({ type }) => new Promise((resolve) => canvas.toBlob(resolve, type));
      return canvas;
    }
    return { Blob, createImageBitmap: (...args) => createImageBitmap(...args), OffscreenCanvas: PageCanvas };
  }

  function lookAtPicture(scope, file, report, side) {
    if (!Previews.canSampleBlob(scope) || !(side || report.thumbnails.length)) return { compared: [], copy: null };
    const orientation = TURNED.includes(report.kind) ? report.exif?.orientation ?? 1 : 1;
    return Previews.lookAt(scope, file, report.thumbnails, { side, orientation });
  }

  async function readHere(file, { side = 0, scope = globalThis, pause = null } = {}) {
    if (!file.size) throw new Formats.ImageError('empty', 'This file is empty.');
    PartReader.checkSize(file.size);
    const { buffer, bytesRead } = await PartReader.readForAnalysis(file, { pause });
    const report = await FileInfo.analyze(buffer, { pause });
    if (pause) await pause();
    let hidden = null;
    try {
      hidden = await HiddenData.scanHidden(file);
    } catch (error) {
      if (error.name === 'NotReadableError') throw error; // The file is gone.
    }
    const parts = await FileParts.measure(file, { buffer, report, hidden: hidden ?? {}, pause });
    if (pause) await pause();
    const { compared, copy } = await lookAtPicture(scope, file, report, side);
    const previews = report.thumbnails.map(({ source, bytes, mime }, i) => ({ source, same: compared[i]?.same ?? null, blob: new Blob([bytes], { type: mime ?? 'image/jpeg' }) }));
    return { report: { ...report, thumbnails: previews.map(({ source }) => ({ source })) }, hidden, parts, previews, thumbnail: copy, isLookedAt: Previews.canSampleBlob(scope), bytesRead };
  }

  // A worker may not be allowed to read files that the page can read.
  async function run({ file, side }, scope) {
    try {
      return await readHere(file, { side, scope });
    } catch (error) {
      if (error instanceof Formats.ImageError) throw error;
      throw error.name === 'NotReadableError' ? new Formats.ImageError('needs-page', 'Only the page can read this file.') : error;
    }
  }

  // The same result, with what a worker without a canvas had to leave out.
  function lookOnPage(file, result, side, signal) {
    const work = pageWork.then(async () => {
      if (signal?.aborted) throw stopped();
      const thumbnails = result.previews.map(({ source, blob }) => ({ source, bytes: blob, mime: blob.type }));
      const { compared, copy } = await lookAtPicture(pageScope(), file, { ...result.report, thumbnails }, side);
      if (signal?.aborted) throw stopped();
      return { ...result, thumbnail: copy, previews: result.previews.map((preview, i) => ({ ...preview, same: compared[i]?.same ?? null })) };
    });
    pageWork = work.catch(() => {});
    return work;
  }

  const serve = (scope) => Pool.serve(scope, (job) => run(job, scope));

  function workerCode() {
    const modules = [SvgFile, Formats, Metadata, Pool, Bytes, Tiff, Exif, Icc, Xmp, Iptc, Isobmff, JpegInfo, PngInfo, GifInfo, WebpInfo, TiffInfo, HeifInfo, FileInfo, PartReader, Previews, HiddenData, FileParts, Groups, ExifEdit, XmpEdit, IptcEdit, PhotoParts, Inventory, Remover].map(({ source }) => source);
    return `'use strict';\n${modules.join('\n')}\n(${build})().serve(self);`;
  }

  let pool = null; // Made with the first file.
  let pageWork = Promise.resolve();

  // On the page, one after another, so that it can answer in between.
  function runOnPage(file, side, signal) {
    async function pause() {
      if (signal?.aborted) throw stopped();
      await new Promise((resolve) => setTimeout(resolve));
      if (signal?.aborted) throw stopped();
    }
    const work = pageWork.then(async () => {
      await pause();
      try {
        return await readHere(file, { side, scope: pageScope(), pause });
      } catch (error) {
        if (error.name !== 'NotReadableError') throw error;
        throw new Formats.ImageError('unreadable', 'This file can’t be read. It may have been moved or changed, or be too large for this device.');
      }
    });
    pageWork = work.catch(() => {});
    return work;
  }

  async function read(file, { side = 0, signal = null } = {}) {
    pool ??= Pool.create({ makeWorker: () => Pool.start(workerCode()), size: Pool.capacity().workers });
    let result = null;
    try {
      result = await pool.run({ file, side }, { signal });
    } catch (error) {
      if (error instanceof Formats.ImageError) throw error;
      if (error.code !== 'needs-page') throw error.isKnown ? new Formats.ImageError(error.code, error.message) : new Error(error.message);
    }
    if (result && !result.isLookedAt) result = await lookOnPage(file, result, side, signal);
    return result ? { ...result, isInWorker: true } : { ...(await runOnPage(file, side, signal)), isInWorker: false };
  }

  return { read, readHere, serve, workerCode };
})();
