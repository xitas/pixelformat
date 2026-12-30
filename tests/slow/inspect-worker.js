'use strict';

// Runs analyze() and measures the parts in a worker so the fuzz test can catch hangs and
// memory blow-ups.
const { parentPort } = require('node:worker_threads');
const { FileInfo: MD, FileParts, Formats: { ImageError } } = require('../unit/inspect/reading.js');

parentPort.on('message', async ({ id, data }) => {
  try {
    const r = await MD.analyze(data);
    const parts = await FileParts.measure(new Blob([data]), { buffer: data, report: r, hidden: {} });
    const isWhole = parts.reduce((sum, { size }) => sum + size, 0) === data.byteLength;
    parentPort.postMessage({ id, ok: isWhole && Array.isArray(r.warnings) && Array.isArray(r.encoding) && Array.isArray(r.text) });
  } catch (err) {
    parentPort.postMessage({ id, ok: err instanceof ImageError, error: String(err && err.stack) });
  }
});
