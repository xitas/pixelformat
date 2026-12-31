'use strict';

// The images that are open, in order, and which one is chosen. They belong to the
// app: every tool works on the same ones. Only the files and small facts are held
// here, never pixels. Nothing is stored. Pure.
const Images = (() => {
  const MAX = 1000;
  const HEAD = 65536;
  const AT_ONCE = 16;
  // Such letters in a name could show it backwards, or on two lines. Names of results have
  // none of them either.
  const MISLEADING = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;

  // TIFF files often have their directory at the end. Returns a file with only that.
  async function directoryOf(file, bytes) {
    const isLittle = bytes[0] === 0x49;
    const view = new DataView(bytes.buffer);
    const start = view.getUint32(4, isLittle);
    const directory = new Uint8Array(await file.slice(start, start + HEAD).arrayBuffer());
    const all = new Uint8Array(8 + directory.length);
    all.set(bytes.subarray(0, 8));
    all.set(directory, 8);
    new DataView(all.buffer).setUint32(4, 8, isLittle);
    return all;
  }

  // What the first bytes tell, promised as { type, pixels, sides }: one of
  // Formats.TYPES or null; how many pixels the file has, or may have where only its
  // size can tell; and { width, height } as it is shown, upright, or null.
  async function look(file) {
    try {
      let bytes = new Uint8Array(await file.slice(0, HEAD).arrayBuffer());
      const { type } = Formats.detect(bytes);
      if (type === 'tiff' && file.size > HEAD) bytes = await directoryOf(file, bytes);
      if (!type) return { type, pixels: 0, sides: null };
      const size = Formats.dimensions(bytes, type);
      if (!size) return { type, pixels: file.size * 4, sides: null };
      const { width, height } = size;
      const isOnItsSide = Metadata.read(bytes, type).orientation >= 5;
      return { type, pixels: width * height, sides: isOnItsSide ? { width: height, height: width } : { width, height } };
    } catch {
      return { type: null, pixels: 0, sides: null }; // Working on it will tell what is wrong.
    }
  }

  // Calls `onChange` after each change. An image is { id, file, name, folder, size,
  // type, pixels, sides, facts, thumbnail }: `folder` is the path it came with, or "";
  // `type`, `pixels` and `sides` are those of look(), and `pixels` is null until then;
  // `facts` and `thumbnail` come with the first result of any tool.
  function create(onChange = () => {}) {
    let images = [];
    let chosen = null;
    let lastId = 0;

    const find = (id) => images.find((image) => image.id === id) ?? null;

    async function lookAt(added) {
      for (let at = 0; at < added.length; at += AT_ONCE) {
        const some = added.slice(at, at + AT_ONCE);
        await Promise.all(some.map(async (image) => Object.assign(image, await look(image.file))));
        onChange();
      }
    }

    // items: [{ file, folder, type, pixels, sides }], the last four where they are known.
    function add(items) {
      const added = items.map(({ file, folder = '', type = null, pixels = null, sides = null }) => ({
        id: ++lastId, file, name: file.name.replace(MISLEADING, '_') || 'image', folder: folder.replace(MISLEADING, '_'), size: file.size, type, pixels, sides, facts: null, thumbnail: null,
      }));
      if (!added.length) return added;
      images = [...images, ...added];
      chosen ??= added[0].id;
      onChange();
      lookAt(added.filter(({ pixels }) => pixels === null));
      return added;
    }

    // The next one is chosen in the place of the chosen one.
    function remove(...ids) {
      const isLeft = ({ id }) => !ids.includes(id);
      const at = images.findIndex(({ id }) => id === chosen);
      const next = images.slice(at).find(isLeft) ?? images.slice(0, Math.max(at, 0)).findLast(isLeft);
      images = images.filter(isLeft);
      chosen = next?.id ?? null;
      onChange();
    }

    function clear() {
      images = [];
      chosen = null;
      onChange();
    }

    // What restore() needs to bring the images, their order and the choice back. Those
    // that were added since then stay, after them.
    const save = () => ({ images, chosen });

    function restore(saved) {
      images = [...saved.images, ...images.filter((image) => !saved.images.includes(image))];
      ({ chosen } = saved);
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

  return { create, look, MAX };
})();
