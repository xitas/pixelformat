'use strict';

// Finds the images in folders that are dropped or chosen, with their subfolders.
// Pure.
const Folders = (() => {
  const MAX_DEPTH = 32;
  const AT_ONCE = 16;
  // What systems put into folders by themselves. Nobody misses these.
  const isOfSystem = (name) => name.startsWith('.') || /^(?:thumbs\.db|desktop\.ini|__macosx)$/i.test(name);
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

  // An entry of the browser gives what a folder holds in pieces.
  async function listOf(entry) {
    const reader = entry.createReader();
    const all = [];
    for (;;) {
      const some = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!some.length) return all.sort(byName);
      all.push(...some);
    }
  }

  // The files of entries as { file, folder }: files before subfolders, by name.
  // `file` is null for what can't be read.
  async function* walk(entries, folder = '', depth = 0) {
    for (const entry of entries.filter(({ isDirectory }) => !isDirectory)) {
      if (isOfSystem(entry.name)) continue;
      const file = await new Promise((resolve) => entry.file(resolve, () => resolve(null)));
      yield { file, folder };
    }
    for (const entry of entries.filter(({ isDirectory }) => isDirectory)) {
      if (isOfSystem(entry.name) || depth >= MAX_DEPTH) continue;
      let list = [];
      try {
        list = await listOf(entry);
      } catch {
        yield { file: null, folder };
      }
      yield* walk(list, folder ? `${folder}/${entry.name}` : entry.name, depth + 1);
    }
  }

  // The same for the files of a file picker for folders.
  function* fromPicker(files) {
    const all = [...files].map((file) => {
      const path = (file.webkitRelativePath || file.name).split('/');
      return { file, folder: path.slice(0, -1).join('/'), path };
    });
    for (const { file, folder, path } of all) if (!path.some(isOfSystem)) yield { file, folder };
  }

  // Keeps the images, at most `room` of them. look(file) promises { type, pixels, … }.
  // Returns { items, skipped, isOver }: how many files are no images, and whether
  // there are more images than that.
  async function pick(files, { look, room }) {
    const items = [];
    let skipped = 0;
    let isOver = false;
    const take = async (some) => {
      const looks = await Promise.all(some.map(({ file }) => file && look(file)));
      some.forEach((each, i) => {
        if (!looks[i]?.type) skipped++;
        else if (items.length < room) items.push({ ...each, ...looks[i] });
        else isOver = true;
      });
    };
    let some = [];
    for await (const each of files) {
      some.push(each);
      if (some.length < AT_ONCE) continue;
      await take(some);
      some = [];
      if (isOver) break;
    }
    await take(some);
    return { items, skipped, isOver };
  }

  return { walk, fromPicker, pick };
})();
