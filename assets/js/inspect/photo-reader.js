'use strict';

// Reads all that a file says, lists its entries and removes details from it, in a worker
// where the browser can do that and otherwise on the page, with pauses. For the report,
// only the needed parts of large files are read.
//
//   read(file, { side, signal })   promises { report, hidden, parts, previews,
//     thumbnail, groups, bytesRead, isInWorker }. `report` is that of FileInfo. The
//     files of its `thumbnails` are in `previews`, [{ source, same, blob }], compared
//     with the picture, with `same` null where that is not possible. `hidden` is that of
//     HiddenData and `parts` those of FileParts. `thumbnail` is a small upright PNG
//     picture, at most `side` pixels wide and high, or null without `side` or where
//     the browser can't open the file. `isLookedAt` says if the reading place had a
//     canvas for that; the page does it for workers without one. `signal` is that of an
//     AbortController. `groups` are the kinds of details as Groups has them. Fails
//     with a Formats.ImageError
//   list(file, { signal })     promises { entries, pictures, more, isWhole }: those of
//     Inventory, with a `blob` for each picture, and how many entries there are `more`.
//     It is not whole for files that can't be taken apart
//   remove(file, chosen, { signal })   promises { blob, also, isSame }: the file without
//     the `chosen` Groups, as Remover makes and checks it, or the same file
//   readHere(file, { side, scope, pause }), listHere(file, { pause }),
//   removeHere(file, { chosen })   the same work, right here
//   serve(scope), workerCode()   for the worker
const PhotoReader = (function build() {
  const stopped = () => new Formats.ImageError('stopped', 'The reading of this file was stopped.');
  const MOST_ENTRIES = 20_000; // That are listed.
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
    const report = await FileInfo.analyze(buffer, { pause, keepsRaw: true });
    if (pause) await pause();
    let hidden = null;
    try {
      hidden = await HiddenData.scanHidden(file);
    } catch (error) {
      if (error.name === 'NotReadableError') throw error; // The file is gone.
    }
    const parts = await FileParts.measure(file, { buffer, report, hidden: hidden ?? {}, pause });
    const groups = kindsOf(report, hidden);
    delete report.raw;
    if (pause) await pause();
    const { compared, copy } = await lookAtPicture(scope, file, report, side);
    const previews = report.thumbnails.map(({ source, bytes, mime }, i) => ({ source, same: compared[i]?.same ?? null, blob: new Blob([bytes], { type: mime ?? 'image/jpeg' }) }));
    return { report: { ...report, thumbnails: previews.map(({ source }) => ({ source })) }, hidden, parts, previews, thumbnail: copy, isLookedAt: Previews.canSampleBlob(scope), groups, bytesRead };
  }

  // By both readers.
  function kindsOf(report, hidden) {
    const kinds = [...Inventory.found(report, hidden), ...Inventory.groupsOf(Inventory.ofReport(report))];
    return Groups.KEYS.filter((key) => kinds.includes(key));
  }

  const bytesOf = async (file) => new Uint8Array(await file.arrayBuffer());

  // What was read of a file that can't be taken apart.
  async function listReport(file, bytes, pause) {
    const report = await FileInfo.analyze(bytes.buffer, { pause, keepsRaw: true });
    const entries = Inventory.ofReport(report);
    const { trailing, unknown = [] } = (await HiddenData.scanHidden(file).catch(() => null)) ?? {};
    for (const { name, size } of unknown) entries.push({ place: 'Unknown parts', name, value: `${Bytes.fmtInt(size)} bytes`, groups: ['mixed'] });
    if (trailing) entries.push({ place: 'After the end', name: 'Data', value: `${Bytes.fmtInt(trailing.size)} bytes, by its first bytes: ${trailing.type}`, groups: ['trailing'] });
    const pictures = report.thumbnails.map((each) => ({ place: each.source, name: 'Small preview', size: each.bytes.length, mime: each.mime ?? 'image/jpeg', bytes: each.bytes, groups: ['previews'] }));
    return { entries, pictures, isWhole: false };
  }

  async function listHere(file, { pause = null } = {}) {
    PartReader.checkSize(file.size);
    const bytes = await bytesOf(file);
    const kind = FileInfo.detectFormat(bytes);
    let found = null;
    if (Remover.canClean(kind)) {
      try {
        found = { ...(await Inventory.list(bytes, kind)), isWhole: true };
      } catch (error) {
        if (!(error instanceof Formats.ImageError)) throw error; // It is damaged.
      }
    }
    const { entries, pictures, isWhole } = found ?? (await listReport(file, bytes, pause));
    return {
      entries: entries.slice(0, MOST_ENTRIES), more: Math.max(0, entries.length - MOST_ENTRIES), isWhole,
      pictures: pictures.map(({ bytes: content, ...picture }) => ({ ...picture, blob: new Blob([content], { type: picture.mime ?? '' }) })),
    };
  }

  async function removeHere(file, { chosen }) {
    if (!chosen.length) return { blob: null, also: [], isSame: true };
    PartReader.checkSize(file.size);
    const bytes = await bytesOf(file);
    const { bytes: made, also } = await Remover.remove(bytes, chosen);
    return { blob: made && new Blob([made], { type: `image/${FileInfo.detectFormat(made)}` }), also, isSame: !made };
  }

  const WORK = { read: readHere, list: listHere, remove: removeHere };

  // A worker may not be allowed to read files that the page can read.
  async function run({ what, file, options }, scope) {
    try {
      return await WORK[what](file, { ...options, scope });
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
  function runOnPage(what, file, options, signal) {
    async function pause() {
      if (signal?.aborted) throw stopped();
      await new Promise((resolve) => setTimeout(resolve));
      if (signal?.aborted) throw stopped();
    }
    const work = pageWork.then(async () => {
      await pause();
      try {
        return await WORK[what](file, { ...options, scope: pageScope(), pause });
      } catch (error) {
        if (error.name !== 'NotReadableError') throw error;
        throw new Formats.ImageError('unreadable', 'This file can’t be read. It may have been moved or changed, or be too large for this device.');
      }
    });
    pageWork = work.catch(() => {});
    return work;
  }

  async function work(what, file, options, { signal = null, isUrgent = false } = {}) {
    pool ??= Pool.create({ makeWorker: () => Pool.start(workerCode()), size: Pool.capacity().workers });
    let result = null;
    try {
      result = await pool.run({ what, file, options }, { signal, isUrgent });
    } catch (error) {
      if (error instanceof Formats.ImageError) throw error;
      if (error.code !== 'needs-page') throw error.isKnown ? new Formats.ImageError(error.code, error.message) : new Error(error.message);
    }
    return result ? { ...result, isInWorker: true } : { ...(await runOnPage(what, file, options, signal)), isInWorker: false };
  }

  async function read(file, { side = 0, signal = null } = {}) {
    const result = await work('read', file, { side }, { signal });
    return result.isLookedAt || !result.isInWorker ? result : lookOnPage(file, result, side, signal);
  }

  const list = (file, { signal = null } = {}) => work('list', file, {}, { signal, isUrgent: true });

  async function remove(file, chosen, { signal = null } = {}) {
    const result = await work('remove', file, { chosen }, { signal });
    return { ...result, blob: result.blob ?? file };
  }

  return { read, list, remove, readHere, listHere, removeHere, serve, workerCode };
})();
