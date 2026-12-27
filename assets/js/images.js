'use strict';

// The images that are open, in order, and which one is chosen. They belong to the
// app: every tool works on the same ones. Only the files and small facts are held
// here, never pixels. Nothing is stored. Pure.
const Images = (() => {
  // Calls `onChange` after each change. An image is { id, file, name, size, type,
  // facts, thumbnail }: `type` is one of Formats.TYPES or null, known soon after
  // adding; `facts` and `thumbnail` come with the first result of any tool.
  function create(onChange = () => {}) {
    let images = [];
    let chosen = null;
    let lastId = 0;

    const find = (id) => images.find((image) => image.id === id) ?? null;

    async function readType(image) {
      try {
        image.type = Formats.detect(new Uint8Array(await image.file.slice(0, 65536).arrayBuffer())).type;
      } catch {
        // Converting it will tell what is wrong with the file.
      }
      if (find(image.id)) onChange();
    }

    function add(files) {
      const added = [...files].map((file) => ({ id: ++lastId, file, name: file.name || 'image', size: file.size, type: null, facts: null, thumbnail: null }));
      if (!added.length) return added;
      images = [...images, ...added];
      chosen ??= added[0].id;
      onChange();
      for (const image of added) readType(image);
      return added;
    }

    // The next one is chosen in the place of the chosen one.
    function remove(id) {
      const at = images.findIndex((image) => image.id === id);
      if (at < 0) return;
      images = images.filter((image) => image.id !== id);
      if (chosen === id) chosen = (images[at] ?? images[at - 1])?.id ?? null;
      onChange();
    }

    function clear() {
      images = [];
      chosen = null;
      onChange();
    }

    // What restore() needs to bring the images, their order and the choice back.
    const save = () => ({ images, chosen });

    function restore(saved) {
      ({ images, chosen } = saved);
      onChange();
    }

    function choose(id) {
      if (chosen === id || !find(id)) return;
      chosen = id;
      onChange();
    }

    // Keeps what a tool's result says about the original.
    function learn(image, { original, metadata, thumbnail, notes = [] }) {
      if (original) image.facts = { ...original, metadata: metadata ?? null, isAnimated: notes.some(({ code }) => code === 'animated') };
      if (thumbnail) image.thumbnail = thumbnail;
      if (find(image.id)) onChange();
    }

    return { add, remove, clear, save, restore, choose, learn, all: () => images, chosen: () => find(chosen) };
  }

  return { create };
})();
