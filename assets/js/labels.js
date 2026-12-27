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

  // entries: [{ state, before, after }]. Only finished images count in the sizes.
  function totals(entries) {
    const of = (state) => entries.filter((entry) => entry.state === state);
    const [done, failed] = [of('done'), of('failed').length];
    const sum = (key) => done.reduce((total, entry) => total + entry[key], 0);
    const words = [];
    if (done.length + failed < entries.length) words.push(`${done.length + failed} of ${entries.length} done`);
    else words.push(count(entries.length, 'image'));
    if (failed) words.push(`${failed} failed`);
    if (done.length) words.push(`${size(sum('before'))} → ${size(sum('after'))}`);
    return words.join(' · ');
  }

  return { size, change, changeInWords, count, list, totals };
})();
