'use strict';

// Page UI: every entry of a file, to search and copy, and the pictures inside of it. Only
// some hundred rows are on the page at a time, however many there are.
//
//   fill(body, { entries, pictures, more, isWhole }, { onCopy, show })   shows them in
//                            `body`. onCopy(text) copies, and show(blob, alt) promises an
//                            element with a picture, or null
//   search(entries, text)    those that have all the words, in the name, value or place
const EverythingView = (() => {
  const STEP = 200;
  const LONG = 240; // Letters that are shown of a value at first.
  const PICTURE_TYPES = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/gif': 'GIF', 'image/tiff': 'TIFF', 'image/heic': 'HEIC', 'image/avif': 'AVIF' };

  const known = new WeakMap(); // The letters of an entry to search in.
  function lettersOf(entry) {
    if (!known.has(entry)) known.set(entry, `${entry.name}\n${entry.value}\n${entry.place}`.toLowerCase());
    return known.get(entry);
  }

  function search(entries, text) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? entries.filter((entry) => words.every((word) => lettersOf(entry).includes(word))) : entries;
  }

  // Those of one place together, in the order the places first appear.
  function byPlace(entries) {
    const places = new Map();
    for (const entry of entries) {
      if (!places.has(entry.place)) places.set(entry.place, []);
      places.get(entry.place).push(entry);
    }
    return places;
  }

  function fill(body, { entries, pictures, more, isWhole }, { onCopy, show }) {
    const { make } = Dom;
    const total = entries.length;
    const sorted = [...byPlace(entries).values()].flat();
    const field = make('input', { type: 'search', id: 'entries-search', autocomplete: 'off', spellcheck: 'false' });
    const status = make('p', { class: 'note', role: 'status' });
    const list = make('div', { class: 'entries' });
    const further = make('button', { type: 'button', class: 'button' });
    let found = sorted;
    let shown = 0;
    let last = null; // { place, node } of the rows that were added last.

    // What is copied is as it is in the file.
    function row({ name: own, value }) {
      const name = Labels.visible(own);
      const seen = Labels.visible(value);
      const text = make('span', {}, seen.length > LONG ? `${seen.slice(0, LONG)}…` : seen);
      const copy = make('button', { type: 'button', class: 'button small', 'aria-label': `Copy ${name}` }, 'Copy');
      copy.addEventListener('click', () => onCopy(value));
      const cell = make('dd', {}, text, copy);
      if (seen.length > LONG) {
        const all = make('button', { type: 'button', class: 'button small', 'aria-expanded': 'false', 'aria-label': `Show all of ${name}` }, 'Show all');
        all.addEventListener('click', () => {
          const isOpen = all.getAttribute('aria-expanded') !== 'true';
          Dom.setText(text, isOpen ? seen : `${seen.slice(0, LONG)}…`);
          Dom.setText(all, isOpen ? 'Show less' : 'Show all');
          all.setAttribute('aria-expanded', String(isOpen));
        });
        cell.insertBefore(all, copy);
      }
      return make('div', {}, make('dt', {}, name), cell);
    }

    function addRows() {
      const next = found.slice(shown, shown + STEP);
      const first = next[0];
      for (const entry of next) {
        if (last?.place !== entry.place) {
          last = { place: entry.place, node: make('dl', { class: 'values' }) };
          list.append(make('h4', {}, entry.place), last.node);
        }
        last.node.append(row(entry));
      }
      shown += next.length;
      further.hidden = shown >= found.length;
      Dom.setText(further, `Show ${Math.min(STEP, found.length - shown)} more`);
      return first;
    }

    function restart() {
      found = search(sorted, field.value);
      shown = 0;
      last = null;
      list.replaceChildren();
      addRows();
      inside.hidden = !pictures.length || Boolean(field.value.trim());
      const all = Labels.count(total, 'entry', 'entries');
      Dom.setText(status, !total ? 'Nothing was found besides the picture.' : found.length === total ? `${all}${more ? `. ${more.toLocaleString('en')} more are not listed` : ''}` : `${found.length} of ${all}`);
    }

    function pictureRow({ place, name, size, mime, blob }) {
      const words = make('span', {}, make('strong', {}, name), ` ${place} · ${PICTURE_TYPES[mime] ?? 'unknown kind'} · ${Labels.size(size)}`);
      const item = make('li', {}, words);
      if (!mime) return item; // It is never opened.
      const button = make('button', { type: 'button', class: 'button small', 'aria-expanded': 'false', 'aria-label': `Show ${name}, ${place}` }, 'Show');
      let picture = null;
      button.addEventListener('click', async () => {
        const isOpen = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(isOpen));
        Dom.setText(button, isOpen ? 'Hide' : 'Show');
        if (!picture) {
          picture = make('div', { class: 'inside-picture' });
          item.append(picture);
          picture.append((await show(blob, name)) ?? make('p', { class: 'note' }, 'This browser can’t show it.'));
        }
        picture.hidden = button.getAttribute('aria-expanded') !== 'true';
      });
      item.append(button);
      return item;
    }

    const inside = make('section', { 'aria-label': 'Pictures in the file' }, make('h4', {}, 'Pictures in the file'), make('ul', { class: 'inside' }, ...pictures.slice(0, STEP).map(pictureRow)));
    field.addEventListener('input', restart);
    further.addEventListener('click', () => {
      const at = list.querySelectorAll('.values > div').length;
      addRows();
      list.querySelectorAll('.values > div')[at]?.querySelector('button').focus(); // The first new one.
    });
    body.replaceChildren(
      make('div', { class: 'entries-head' }, make('label', { for: 'entries-search' }, 'Search by name or value'), field, status),
      ...(isWhole ? [] : [make('p', { class: 'note' }, 'This file can’t be taken apart, so the list has what could be read.')]), inside, list, further,
    );
    field.closest('.entries-head').classList.toggle('is-empty', !total);
    restart();
  }

  return { fill, search };
})();
