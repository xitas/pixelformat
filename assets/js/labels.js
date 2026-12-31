'use strict';

// Sizes, changes and totals in words. Pure.
const Labels = (() => {
  // Decimal units, as in the file managers of phones and Macs: "486 KB", "5.2 MB".
  function size(bytes) {
    if (bytes < 1000) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`;
    if (bytes < 9950) return `${(bytes / 1000).toFixed(1)} KB`;
    if (bytes < 999_500) return `${Math.round(bytes / 1000)} KB`;
    return bytes < 999_950_000 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
  }

  // Never 100% smaller, as something is left.
  function percent(before, after) {
    const change = Math.round(((after - before) / before) * 100);
    return after > 0 ? Math.max(change, -99) : change;
  }

  // "−91%", "+12%" or "same size".
  function change(before, after) {
    const value = percent(before, after);
    if (value === 0) return 'same size';
    return `${value < 0 ? '−' : '+'}${Math.abs(value)}%`;
  }

  // The same to be read out: "91% smaller".
  function changeInWords(before, after) {
    const value = percent(before, after);
    if (value === 0) return 'about the same size';
    return `${Math.abs(value)}% ${value < 0 ? 'smaller' : 'larger'}`;
  }

  const count = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

  // "a", "a and b", "a, b and c".
  const list = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

  // Letters that can't be seen, or that turn the direction of the text around them, by
  // their numbers: "a[U+202E]b". Flags of parts of a country are made of such letters too.
  const HIDDEN = /\u{1f3f4}[\u{e0020}-\u{e007f}]{1,8}|[\u00ad\u180e\u200b\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]+/gu;
  const visible = (text) => text.replace(HIDDEN, (found) => {
    const [first, ...others] = found;
    if (first === '\u{1f3f4}') return found;
    return others.length ? `[${others.length + 1} invisible letters]` : `[U+${first.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`;
  });

  const KINDS = { location: 'location', camera: 'camera', date: 'date', software: 'software' };
  const OTHER_KINDS = ['exif', 'xmp', 'iptc', 'text'];

  // Of kinds as Metadata.kinds gives them: "location, camera and date", or "" for none.
  function information(kinds) {
    const words = Object.keys(KINDS).filter((kind) => kinds.includes(kind)).map((kind) => KINDS[kind]);
    return words.length ? list(words) : kinds.some((kind) => OTHER_KINDS.includes(kind)) ? 'hidden information' : '';
  }

  // "Location, camera and date removed", of a result as Engine gives it.
  function removed({ removed: kinds, metadata }) {
    if (!metadata.isChecked) return 'Only the picture itself is kept.';
    const text = information(kinds);
    return text ? `${text[0].toUpperCase()}${text.slice(1)} removed` : 'No hidden information found';
  }

  // What a file still has, of a result as Engine gives it, when only its picture could
  // be kept as it was; or null.
  function leftInside({ isCleaned, metadata, original }) {
    if (isCleaned) return null;
    const { name } = Formats.TYPES[original.type];
    if (metadata.isChecked && ['jpeg', 'png', 'webp'].includes(original.type)) return 'This file is damaged, so hidden information can’t be removed from it. It may still have some.';
    if (!metadata.isChecked) return `Hidden information can’t be removed from ${name} files that are kept. This one may still have some.`;
    const found = information(Metadata.kinds(metadata));
    return !found ? null : `Hidden information can’t be removed from ${name} files that are kept. This one still has ${found === 'hidden information' ? 'some' : `its ${found}`}.`;
  }

  // entries: [{ state, before, after }]. Only finished images count in the sizes.
  function totals(entries) {
    const of = (state) => entries.filter((entry) => entry.state === state);
    const [done, failed, leftOut] = [of('done'), of('failed').length, of('left-out').length];
    const sum = (key) => done.reduce((total, entry) => total + entry[key], 0);
    const words = [];
    const finished = done.length + failed + leftOut;
    if (finished < entries.length) words.push(`${finished} of ${entries.length} done`);
    else words.push(count(entries.length, 'image'));
    if (failed) words.push(`${failed} failed`);
    if (leftOut) words.push(`${leftOut} left out`);
    if (done.length) words.push(`${size(sum('before'))} → ${size(sum('after'))}`);
    return words.join(' · ');
  }

  return { size, change, changeInWords, count, list, visible, information, removed, leftInside, totals };
})();
