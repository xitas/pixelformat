'use strict';

// Names for converted files. Pure.
//
//   output(name, extension, { suffix })   "photo.jpg" as "photo.webp"
//   unique(names)                         the names, with " (2)" where one is taken
const Names = (() => {
  const EXTENSIONS = /\.(?:png|apng|jpe?g|jpe|jfif|webp|avif|gif|bmp|dib|ico|cur|tiff?|svg|heic|heif|jxl)$/i;
  const MAX_LENGTH = 200;

  // The same name with the new extension: "photo.jpg" becomes "photo.webp". Only
  // the extension of an image is taken off, so "v1.2" stays whole.
  function output(name, extension, { suffix = '' } = {}) {
    const base = clean(String(name)).replace(EXTENSIONS, '').replace(/^\.+/, '').slice(0, MAX_LENGTH);
    return `${clean(base + suffix).trim() || 'image'}.${extension}`;
  }

  // Without folders and without what Windows allows in no name.
  function clean(name) {
    return name.replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/gu, '_').replace(/[. ]+$/, '');
  }

  // The names in order, with " (2)", " (3)" added to those that are taken. Names
  // that differ only in case are the same file on Windows and macOS.
  function unique(names) {
    const key = (name) => name.normalize('NFC').toLowerCase();
    const taken = new Set();
    const next = new Map();
    return names.map((given) => {
      const name = clean(given) || 'file';
      let result = name;
      const dot = name.lastIndexOf('.');
      const [base, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
      for (let count = next.get(key(name)) ?? 2; taken.has(key(result)); count++) {
        result = `${base} (${count})${end}`;
        next.set(key(name), count + 1);
      }
      taken.add(key(result));
      return result;
    });
  }

  return { output, unique };
})();
