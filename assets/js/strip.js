'use strict';

// The row of small pictures of all images. Shared by every tool.
const Strip = (() => {
  const KEYS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

  // Never empty: until the bytes have told the format, and for files that are no
  // images, it is the ending of the name.
  function formatOf({ type, name }) {
    return type ? Formats.TYPES[type].name : name.match(/\.(\w{1,5})$/)?.[1].toUpperCase() ?? 'File';
  }

  // onChoose(id) and onRemove(id) are called for what is done here. Returns
  // { show, focus }.
  function create(list, { onChoose, onRemove }) {
    const tiles = new Map(); // By the id of the image.

    function makeTile(image) {
      const picture = Dom.make('img', { alt: '', draggable: 'false', hidden: true });
      const type = Dom.make('span', { class: 'thumb-type', 'aria-hidden': 'true' });
      const mark = Dom.make('span', { class: 'thumb-mark', 'aria-hidden': 'true' });
      const button = Dom.make('button', { type: 'button', class: 'thumb' }, picture, type, mark, Dom.make('span', { class: 'thumb-progress', 'aria-hidden': 'true' }));
      button.addEventListener('click', () => onChoose(image.id));
      return { image, node: Dom.make('li', {}, button), button, picture, type, mark, url: null, state: null };
    }

    function showPicture(tile) {
      const { image, picture, type } = tile;
      Dom.setText(type, formatOf(image));
      if (tile.url || !image.thumbnail) return;
      tile.url = URL.createObjectURL(image.thumbnail);
      picture.src = tile.url;
      picture.hidden = false;
      type.hidden = true;
    }

    // describe(image) returns { state, label } with the text to be read out.
    function show(images, chosenId, describe) {
      const ids = new Set(images.map(({ id }) => id));
      const hadFocus = list.contains(document.activeElement);
      for (const [id, { node, url }] of tiles) {
        if (ids.has(id)) continue;
        if (url) URL.revokeObjectURL(url);
        node.remove();
        tiles.delete(id);
      }
      for (const [i, image] of images.entries()) {
        if (!tiles.has(image.id)) tiles.set(image.id, makeTile(image));
        const tile = tiles.get(image.id);
        // One that is brought back goes to where it was.
        if (list.children[i] !== tile.node) list.insertBefore(tile.node, list.children[i] ?? null);
        const isChosen = image.id === chosenId;
        const { state, label } = describe(image);
        if (tile.state !== state) {
          tile.state = state;
          tile.button.dataset.state = state;
          tile.mark.replaceChildren(...(state === 'done' || state === 'failed' ? [Dom.icon(state)] : []));
        }
        showPicture(tile);
        if (tile.button.getAttribute('aria-label') !== label) tile.button.setAttribute('aria-label', label);
        tile.button.dataset.tip = state === 'failed' ? label : image.name;
        tile.button.tabIndex = isChosen ? 0 : -1;
        if (isChosen && !tile.button.hasAttribute('aria-current')) {
          tile.button.setAttribute('aria-current', 'true');
          tile.node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } else if (!isChosen) tile.button.removeAttribute('aria-current');
      }
      // The one that had it is gone.
      if (hadFocus && !list.contains(document.activeElement)) focus(chosenId);
    }

    const focus = (id) => tiles.get(id)?.button.focus();

    list.addEventListener('keydown', (event) => {
      const all = [...list.children].map((node) => [...tiles.values()].find((tile) => tile.node === node));
      const at = all.findIndex(({ button }) => button === event.target);
      if (at < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Delete') onRemove(all[at].image.id);
      else {
        const to = { Home: 0, End: all.length - 1 }[event.key] ?? (event.key in KEYS ? at + KEYS[event.key] : null);
        if (to === null) return;
        if (all[to]) {
          all[to].button.focus();
          onChoose(all[to].image.id);
        }
      }
      event.preventDefault();
    });

    return { show, focus };
  }

  return { create, formatOf };
})();
