'use strict';

// Saves results: one file, or all in a ZIP file. Shared by every tool.
const Downloads = (() => {
  const ZIP_NAME = 'pixelstudio-images.zip';

  const MAX_NAMES = 5;

  // What goes into the ZIP file, with the folders the images came from; the names of
  // the images that failed; and how many are not done. Pure.
  function plan(images, entryOf) {
    const files = [];
    const leftOut = [];
    let undone = 0;
    for (const image of images) {
      const { state, result } = entryOf(image.id) ?? {};
      if (state === 'done') {
        const name = result.nameInZip ?? result.name;
        files.push({ name: image.folder ? `${image.folder}/${name}` : name, blob: result.blob });
      } else if (state === 'failed') leftOut.push(image.name);
      else undone++;
    }
    return { files, leftOut, undone };
  }

  // "2 images saved in a ZIP file. Left out: a.txt."
  function report({ files, leftOut, undone = 0 }) {
    if (!files.length) return 'None of the images could be saved.';
    const words = [`${Labels.count(files.length, 'image')} saved in a ZIP file.`];
    const more = leftOut.length - MAX_NAMES;
    if (leftOut.length) words.push(`Left out: ${Labels.list(more > 0 ? [...leftOut.slice(0, MAX_NAMES), `${more} more`] : leftOut)}.`);
    if (undone) words.push(`Not done yet: ${undone}.`);
    return words.join(' ');
  }

  // onStatus(text) gets what is being done, and what came of it. onSaved(blobs) gets
  // the results that were saved. onParts(parts) gets [{ label, save }] when one ZIP
  // file can't hold everything, before anything is made.
  function create({ images, onStatus, onSaved, onParts }) {
    let isBusy = false;

    async function guard(work) {
      if (isBusy) return;
      isBusy = true;
      try {
        await work();
      } catch (error) {
        onStatus(error instanceof Formats.ImageError ? error.message : 'The file could not be made. The images may be too large for this device.');
      } finally {
        isBusy = false;
      }
    }

    async function finish(queue, ids) {
      const { length } = queue.open(ids);
      if (length) onStatus(`Finishing ${Labels.count(length, 'image')}…`);
      // Again if the settings change just then.
      while (queue.open(ids).length) await queue.whenDone(ids);
    }

    async function saveZip(name, files) {
      onStatus('Making the ZIP file…');
      Dom.download(name, await Zip.create(files));
      onSaved(files.map(({ blob }) => blob));
    }

    const one = (queue, image) => guard(async () => {
      queue.want([image.id]);
      await finish(queue, [image.id]);
      const { state, result } = queue.entry(image.id) ?? {};
      if (state === 'done') {
        Dom.download(result.name, result.blob);
        onSaved([result.blob]);
        onStatus(`${result.name} saved.`);
      } else onStatus(state === 'failed' ? `${image.name} could not be saved.` : '');
    });

    const all = (queue) => guard(async () => {
      queue.wantAll();
      const wasStopped = queue.progress().isStopped;
      await finish(queue);
      // Whoever cancels the work doesn't wait for the file any more.
      if (!images.all().length || (!wasStopped && queue.progress().isStopped)) {
        onStatus('');
        return;
      }
      const content = plan(images.all(), queue.entry);
      const parts = Zip.parts(content.files);
      if (parts.length > 1) {
        const sizeOf = (files) => files.reduce((sum, { blob }) => sum + blob.size, 0);
        onStatus('');
        onParts(parts.map((files, i) => {
          const text = `Part ${i + 1} of ${parts.length}`;
          return {
            label: `${text} · ${Labels.size(sizeOf(files))}`,
            save: () => guard(async () => {
              await saveZip(ZIP_NAME.replace('.zip', `-${i + 1}-of-${parts.length}.zip`), files);
              onStatus(`${text} saved, with ${Labels.count(files.length, 'image')}.`);
            }),
          };
        }), sizeOf(content.files));
        return;
      }
      if (content.files.length) await saveZip(ZIP_NAME, content.files);
      onStatus(report(content));
    });

    return { one, all };
  }

  return { create, plan, report };
})();
