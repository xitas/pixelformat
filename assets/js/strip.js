'use strict';

// The row of small pictures of all images. Only those in view are in the page, so
// that a thousand are as quick as ten. Shared by every tool.
const Strip = (() => {
  const KEYS = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
  const EXTRA = 4; // Tiles on each side that are ready before they are in view.

  // Never empty: until the bytes have told the format, and for files that are no
  // images, it is the ending of the name.
  function formatOf({ type, name }) {
    return type ? Formats.TYPES[type].name : name.match(/\.(\w{1,5})$/)?.[1].toUpperCase() ?? 'File';
  }

  // The places [from, to) of the tiles that are drawn. `step` is the width of one.
  function range({ count, step, scroll, width }) {
    const from = Math.min(Math.max(0, Math.floor(scroll / step) - EXTRA), count);
    return [from, Math.max(from, Math.min(count, Math.ceil((scroll + width) / step) + EXTRA))];
  }

  // Those of them that can be seen, also in part.
  function inView({ count, step, scroll, width }) {
    if (!width) return [0, 0];
    const from = Math.min(Math.max(0, Math.floor(scroll / step)), count);
    return [from, Math.max(from, Math.min(count, Math.ceil((scroll + width) / step)))];
  }

  // How far to scroll so that a tile is in view: no further than needed.
  function reveal({ at, step, scroll, width }) {
    if (at * step < scroll) return at * step;
    return Math.max(scroll, (at + 1) * step - width);
  }

  // `list` is as wide as all tiles together, inside `scroller`. onChoose(id) and
  // onRemove(id) are called for what is done here, and onView(images) with those that
  // can be seen, each time the row is drawn. Returns { show, focus }.
  function create(scroller, list, { onChoose, onRemove, onView = () => {} }) {
    const tiles = new Map(); // Those in the page, by the id of the image.
    let images = [];
    let places = new Map(); // Of the images, by their id.
    let chosenId = null;
    let shownId = null; // The chosen one that was scrolled to.
    let focusId = null; // To be focused as soon as it is in the page.
    let describe = null;

    function makeTile(image) {
      const picture = Dom.make('img', { alt: '', draggable: 'false', hidden: true });
      const type = Dom.make('span', { class: 'thumb-type', 'aria-hidden': 'true' });
      const mark = Dom.make('span', { class: 'thumb-mark', 'aria-hidden': 'true' });
      const badge = Dom.make('span', { class: 'thumb-badge', 'aria-hidden': 'true' });
      const button = Dom.make('button', { type: 'button', class: 'thumb' }, picture, type, mark, badge, Dom.make('span', { class: 'thumb-progress', 'aria-hidden': 'true' }));
      button.addEventListener('click', () => onChoose(image.id));
      return { image, node: Dom.make('li', {}, button), button, picture, type, mark, badge, own: null, url: null, state: null, name: null };
    }

    function dropTile(id) {
      const { node, url } = tiles.get(id);
      if (url) URL.revokeObjectURL(url);
      node.remove();
      tiles.delete(id);
    }

    // `own` is a canvas in the place of the small copy of the original.
    function showPicture(tile, own) {
      const { image, picture, type, button } = tile;
      Dom.setText(type, formatOf(image));
      if (own !== tile.own) {
        tile.own?.remove();
        if (own) button.prepend(own);
        tile.own = own;
      }
      if (!own && !tile.url && image.thumbnail) {
        tile.url = URL.createObjectURL(image.thumbnail);
        // Some browsers refuse the address.
        picture.onerror = () => Views.canvas(image.thumbnail).then((canvas) => {
          canvas.hidden = picture.hidden;
          picture.replaceWith(canvas);
          tile.picture = canvas;
        }, () => {});
        picture.src = tile.url;
      }
      tile.picture.hidden = Boolean(own) || !tile.url;
      type.hidden = Boolean(own) || Boolean(tile.url);
    }

    function update(tile, at, step) {
      const { image, node, button, type, mark, badge } = tile;
      const isChosen = image.id === chosenId;
      const { state, label, picture = null, badge: name = null } = describe(image);
      if (tile.state !== state) {
        tile.state = state;
        button.dataset.state = state;
        mark.replaceChildren(...(['done', 'failed', 'left-out', 'outdated'].includes(state) ? [Dom.icon(state)] : []));
      }
      if (name !== tile.name) {
        tile.name = name;
        badge.replaceChildren(...(name ? [Dom.icon(name)] : []));
      }
      showPicture(tile, picture);
      node.style.left = `${at * step}px`;
      // The place in the whole list, as most of it is not in the page.
      node.setAttribute('aria-posinset', at + 1);
      node.setAttribute('aria-setsize', images.length);
      // All text that is seen is in the name, so that it can be spoken to choose the tile.
      const spoken = type.hidden ? label : `${label.replace(/\.$/, '')}, ${type.textContent}`;
      if (button.getAttribute('aria-label') !== spoken) button.setAttribute('aria-label', spoken);
      button.dataset.tip = ['failed', 'left-out', 'outdated'].includes(state) ? label : image.name;
      button.tabIndex = isChosen ? 0 : -1;
      if (isChosen) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }

    function draw() {
      // The least width of the list is that of one tile.
      const step = parseFloat(getComputedStyle(list).minWidth) || 1;
      list.style.width = `${images.length * step}px`;
      const hadFocus = list.contains(document.activeElement);
      if (chosenId !== shownId && scroller.clientWidth) {
        shownId = chosenId;
        const at = places.get(chosenId);
        if (at !== undefined) scroller.scrollLeft = reveal({ at, step, scroll: scroller.scrollLeft, width: scroller.clientWidth });
      }
      const [from, to] = range({ count: images.length, step, scroll: scroller.scrollLeft, width: scroller.clientWidth });
      // The chosen tile is always there, for the Tab key, and so is a focused one.
      const focused = [...tiles.values()].find(({ button }) => button === document.activeElement)?.image.id;
      const wanted = new Set([chosenId, focused].map((id) => places.get(id)).filter((at) => at !== undefined));
      for (let at = from; at < to; at++) wanted.add(at);
      const order = [...wanted].sort((a, b) => a - b);

      const ids = new Set(order.map((at) => images[at].id));
      for (const id of [...tiles.keys()]) if (!ids.has(id)) dropTile(id);
      order.forEach((at, i) => {
        const image = images[at];
        if (!tiles.has(image.id)) tiles.set(image.id, makeTile(image));
        const tile = tiles.get(image.id);
        // In order in the page as well, for screen readers.
        if (list.children[i] !== tile.node) list.insertBefore(tile.node, list.children[i] ?? null);
        update(tile, at, step);
      });

      if (focusId !== null && tiles.has(focusId)) tiles.get(focusId).button.focus({ preventScroll: true });
      // The one that had it is gone.
      else if (hadFocus && !list.contains(document.activeElement)) tiles.get(chosenId)?.button.focus({ preventScroll: true });
      focusId = null;
      onView(images.slice(...inView({ count: images.length, step, scroll: scroller.scrollLeft, width: scroller.clientWidth })));
    }

    // describeImage(image) returns { state, label }, with the text to be read out, and
    // optionally `picture`, a canvas to show, and `badge`, the icon of a mark.
    function show(all, id, describeImage) {
      if (all !== images) places = new Map(all.map((image, at) => [image.id, at]));
      images = all;
      chosenId = id;
      describe = describeImage;
      if (id === null) shownId = null;
      draw();
    }

    function focus(id) {
      focusId = id;
      draw();
    }

    scroller.addEventListener('scroll', () => describe && draw());
    // In the next frame, as drawing can change the size again.
    new ResizeObserver(() => requestAnimationFrame(() => describe && draw())).observe(scroller);

    list.addEventListener('keydown', (event) => {
      const tile = [...tiles.values()].find(({ button }) => button === event.target);
      if (!tile || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const at = places.get(tile.image.id);
      if (event.key === 'Delete') onRemove(tile.image.id);
      else {
        const to = { Home: 0, End: images.length - 1 }[event.key] ?? (event.key in KEYS ? at + KEYS[event.key] : null);
        if (to === null) return;
        if (images[to]) {
          focusId = images[to].id;
          onChoose(focusId);
        }
      }
      event.preventDefault();
    });

    return { show, focus };
  }

  return { create, formatOf, range, inView, reveal };
})();
