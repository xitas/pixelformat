'use strict';

// Converts files: opens, resizes and saves them, in a worker where the browser can
// do that and otherwise on the page. The worker is made from the code the page has
// already loaded, so it also starts when the page is opened from a file.
//
//   convert(file, format, options)   a promise of { blob, width, height, name,
//     original: { type, width, height, size, hasTransparency }, metadata, removed,
//     notes: [{ code, text }], thumbnail, isInWorker }. Fails with a
//     Formats.ImageError when the file is to blame. `options` are those of
//     Encode.encode, with `resize` for Resize.size, `suffix` for the name and
//     `thumbnail`, the longest side of a small PNG picture of the original.
//   serve(scope), workerCode()       for the worker
const Engine = (function build() {
  const START_MS = 10_000;
  // Everything in a worker that can load something from the network.
  const NETWORK = [
    'fetch', 'importScripts', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'FontFace',
    'caches', 'indexedDB', 'Worker', 'SharedWorker', 'RTCPeerConnection',
  ];

  // ===== One file, on the page or in the worker =====

  async function notesOf(bytes, type, metadata, isTurned) {
    const notes = [];
    if (Formats.isAnimated(bytes, type)) notes.push({ code: 'animated', text: 'This image is animated. Only its first picture was converted.' });
    if (Formats.isCutOff(bytes, type)) notes.push({ code: 'cut-off', text: 'The end of this file is missing, so part of the image may be too.' });
    if (isTurned) notes.push({ code: 'orientation', text: 'This photo has an orientation tag that browsers ignore; it’s saved upright.' });
    if (metadata.hasIcc && !(await Metadata.hasSrgbProfile(bytes, type))) notes.push({ code: 'color-profile', text: 'This image had a color profile. Its colors were converted to sRGB.' });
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

  // job: { file, type } or, for an image the page has opened, also `image`.
  async function run({ file, type, image, format, options = {} }) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const metadata = Metadata.read(bytes, type);
    const source = image ? { image, width: image.width, height: image.height, close: () => image.close() } : await Decode.open(file, bytes, type, metadata.orientation);
    try {
      const size = Resize.size(source.width, source.height, options.resize);
      const result = await Encode.encode(source, format, size, options);
      return {
        ...result,
        original: { type, width: source.width, height: source.height, size: file.size, hasTransparency: hasTransparency(source, type) },
        thumbnail: options.thumbnail ? await thumbnailOf(source, options.thumbnail) : null,
        metadata,
        // The kinds of hidden information that the result no longer has.
        removed: Metadata.kinds(metadata),
        notes: await notesOf(bytes, type, metadata, source.isTurned),
      };
    } finally {
      source.close();
    }
  }

  // ===== The worker =====

  // It has the policy of the page. This is a second barrier.
  function removeNetwork(scope) {
    for (const name of NETWORK) {
      for (let owner = scope; owner; owner = Object.getPrototypeOf(owner)) delete owner[name];
    }
  }

  function serve(scope) {
    removeNetwork(scope);
    let canDraw = false;
    try {
      canDraw = typeof createImageBitmap === 'function' && Boolean(new OffscreenCanvas(1, 1).getContext('2d'));
    } catch {
      // Then the page does the work.
    }
    scope.onmessage = async ({ data: { id, job } }) => {
      try {
        scope.postMessage({ id, result: await run(job) });
      } catch (error) {
        scope.postMessage({ id, error: { code: error.code, message: error.message, isKnown: error instanceof Formats.ImageError } });
      }
    };
    scope.postMessage({ canDraw });
  }

  // ===== The page =====

  const waiting = new Map(); // What the worker still has to answer, by id.
  let lastId = 0;
  let starting = null; // A promise of the worker, or of null.

  function workerCode() {
    const modules = [SvgFile, Formats, Metadata, Writers, Support, Decode, Resize, Encode].map(({ source }) => source);
    return `'use strict';\n${modules.join('\n')}\n(${build})().serve(self);`;
  }

  function startWorker() {
    const blob = new Blob([workerCode()], { type: 'text/javascript' });
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      let worker = null;
      const finish = (isUsable) => {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
        if (!isUsable) worker?.terminate();
        resolve(isUsable ? worker : null);
      };
      const timer = setTimeout(finish, START_MS, false);
      try {
        worker = new Worker(url);
      } catch {
        finish(false);
        return;
      }
      worker.onerror = (event) => {
        event.preventDefault();
        finish(false);
      };
      worker.onmessage = ({ data }) => {
        worker.onmessage = answer;
        worker.onerror = (event) => {
          event.preventDefault();
          worker.terminate();
          starting = null; // The next file gets a new one.
          for (const { reject } of waiting.values()) reject(new Formats.ImageError('failed', 'The image could not be converted. It may be too large for this device.'));
          waiting.clear();
        };
        finish(data.canDraw);
      };
    });
  }

  function answer({ data: { id, result, error } }) {
    const { resolve, reject } = waiting.get(id);
    waiting.delete(id);
    if (!error) resolve(result);
    else reject(error.isKnown ? new Formats.ImageError(error.code, error.message) : new Error(error.message));
  }

  const getWorker = () => (starting ??= startWorker());

  function ask(worker, job) {
    return new Promise((resolve, reject) => {
      const id = ++lastId;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, job }, job.image ? [job.image] : []);
    });
  }

  async function convert(file, format, options = {}) {
    Decode.checkFile(file.size);
    const type = Formats.identify(new Uint8Array(await file.slice(0, 65536).arrayBuffer()));
    Decode.checkFile(file.size, type);
    const job = { file, type, format, options };
    const worker = await getWorker();
    let result = null;
    if (worker) {
      if (type === 'svg') {
        // A worker has no <img>, so it gets the picture.
        const { image } = await Decode.open(file, new Uint8Array(await file.arrayBuffer()), type);
        job.image = await createImageBitmap(image);
      }
      try {
        result = await ask(worker, job);
      } catch (error) {
        if (error.code !== 'needs-page') throw error;
      }
    }
    const isInWorker = result !== null;
    result ??= await run(job);
    return { ...result, name: Names.output(file.name ?? '', Formats.TYPES[format].extension, options), isInWorker };
  }

  return { convert, serve, workerCode };
})();
