'use strict';

// Names for converted files. Pure.
//
//   output(name, extension, { suffix })   "photo.jpg" as "photo.webp"
//   unique(names)                         the names, with " (2)" where one is taken.
//                                         "/" stands between folders. The paths are
//                                         safe to unpack on any system
const Names = (() => {
  const EXTENSIONS = /\.(?:png|apng|jpe?g|jpe|jfif|webp|avif|gif|bmp|dib|ico|cur|tiff?|svg|heic|heif|jxl)$/i;
  const MAX_LENGTH = 200;
  // Devices on Windows, with any extension.
  const RESERVED = /^(?:con|prn|aux|nul|com[\d¹²³]|lpt[\d¹²³]|conin\$|conout\$) *(?:\.|$)/i;

  // The same name with the new extension: "photo.jpg" becomes "photo.webp". Only
  // the extension of an image is taken off, so "v1.2" stays whole.
  function output(name, extension, { suffix = '' } = {}) {
    const base = clean(String(name)).replace(EXTENSIONS, '').replace(/^[. ]+/, '').slice(0, MAX_LENGTH);
    return clean(`${clean(base + suffix).trim() || 'image'}.${extension}`);
  }

  // Without folders and without what Windows allows in no name.
  function clean(name) {
    const text = name.replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/gu, '_').replace(/[. ]+$/, '');
    return RESERVED.test(text) ? `_${text}` : text;
  }

  // The parts of a path. "..", "." and empty ones are left out, so that it never
  // leads out of the folder it is unpacked in.
  const partsOf = (path) => path.split('/').map((part) => clean(part.trim().slice(0, MAX_LENGTH + 10))).filter(Boolean);

  // The names in order, with " (2)", " (3)" added to those that are taken. Names
  // that differ only in case are the same file on Windows and macOS.
  function unique(names) {
    const key = (name) => name.normalize('NFC').toLowerCase();
    const paths = names.map((given) => {
      const parts = partsOf(given);
      return { folders: parts.slice(0, -1), name: parts.at(-1) ?? 'file' };
    });
    // A file can't have the name of a folder either.
    const taken = new Set(paths.flatMap(({ folders }) => folders.map((_, i) => key(folders.slice(0, i + 1).join('/')))));
    const next = new Map();
    return paths.map(({ folders, name }) => {
      const start = folders.map((folder) => `${folder}/`).join('');
      const path = start + name;
      let result = path;
      const dot = name.lastIndexOf('.');
      const [base, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
      for (let count = next.get(key(path)) ?? 2; taken.has(key(result)); count++) {
        result = `${start}${base} (${count})${end}`;
        next.set(key(path), count + 1);
      }
      taken.add(key(result));
      return result;
    });
  }

  return { output, unique };
})();
