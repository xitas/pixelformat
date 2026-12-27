'use strict';

// Saves results: one file, or all in a ZIP file. Shared by every tool.
const Downloads = (() => {
  const ZIP_NAME = 'pixelstudio-images.zip';

  // What goes into the ZIP file, and the names of the images that can't. Pure.
  function plan(images, entryOf) {
    const files = [];
    const leftOut = [];
    for (const image of images) {
      const { state, result } = entryOf(image.id) ?? {};
      if (state === 'done') files.push({ name: result.name, blob: result.blob });
      else leftOut.push(image.name);
    }
    return { files, leftOut };
  }

  // "2 images saved in a ZIP file. Left out: a.txt."
  function report({ files, leftOut }) {
    if (!files.length) return 'None of the images could be saved.';
    const saved = `${Labels.count(files.length, 'image')} saved in a ZIP file.`;
    return leftOut.length ? `${saved} Left out: ${Labels.list(leftOut)}.` : saved;
  }

  // onStatus(text) gets what is being done, and what came of it.
  function create({ images, onStatus }) {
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

    const one = (queue, image) => guard(async () => {
      await finish(queue, [image.id]);
      const { state, result } = queue.entry(image.id) ?? {};
      if (state === 'done') Dom.download(result.name, result.blob);
      onStatus(state === 'done' ? `${result.name} saved.` : `${image.name} could not be saved.`);
    });

    const all = (queue) => guard(async () => {
      await finish(queue);
      const content = plan(images.all(), queue.entry);
      if (content.files.length) Dom.download(ZIP_NAME, await Zip.create(content.files));
      onStatus(images.all().length ? report(content) : '');
    });

    return { one, all };
  }

  return { create, plan, report };
})();
