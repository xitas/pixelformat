'use strict';

// Reads files, and lists and removes what is in them, in a worker, so that the tests can
// catch hangs and memory blow-ups.
const { parentPort } = require('node:worker_threads');
const { FileInfo: MD, FileParts, Formats: { ImageError }, Groups, PhotoReader, Remover } = require('../unit/inspect/reading.js');

// Refusing a file, with a reason, is fine.
const refused = (error) => {
  if (!(error instanceof ImageError)) throw error;
};

async function listAndRemove(data) {
  const { entries } = await PhotoReader.listHere(new Blob([data]));
  for (const groups of [['location'], ['names'], Groups.PRESETS.all]) await Remover.remove(new Uint8Array(data), groups).catch(refused);
  return Array.isArray(entries);
}

parentPort.on('message', async ({ id, task, data }) => {
  try {
    if (task === 'remove') {
      parentPort.postMessage({ id, ok: await listAndRemove(data) });
      return;
    }
    const r = await MD.analyze(data);
    const parts = await FileParts.measure(new Blob([data]), { buffer: data, report: r, hidden: {} });
    const isWhole = parts.reduce((sum, { size }) => sum + size, 0) === data.byteLength;
    parentPort.postMessage({ id, ok: isWhole && Array.isArray(r.warnings) && Array.isArray(r.encoding) && Array.isArray(r.text) });
  } catch (err) {
    parentPort.postMessage({ id, ok: err instanceof ImageError, error: String(err && err.stack) });
  }
});
