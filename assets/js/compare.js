'use strict';

// Shows the original and the result in the same place, with a divider between them
// to drag. Shared by every tool.
const Compare = (() => {
  const KEYS = { ArrowLeft: -2, ArrowDown: -2, ArrowRight: 2, ArrowUp: 2, PageDown: -10, PageUp: 10 };
  const HANDLE = 22; // Half its width.

  // `root` holds the parts by their classes. Returns { show, setZoom }.
  function create(root) {
    const part = (name) => root.querySelector(`.${name}`);
    const [scroller, sheet, divider, handle] = ['compare-scroll', 'compare-sheet', 'compare-divider', 'compare-handle'].map(part);
    const [before, after] = ['compare-before', 'compare-after'].map(part);
    const [beforeLabel, afterLabel, busy, message] = ['label-before', 'label-after', 'compare-busy', 'compare-message'].map(part);
    // What each side shows: `key` changes with the picture. `url` is let go of when
    // another one takes its place. `node` is `image`, or a canvas in its place.
    const sideOf = (image) => ({ image, node: image, key: null, url: null, isShown: false });
    const sides = { before: sideOf(before), after: sideOf(after) };
    let share = 50; // Of the original, in percent.
    let zoom = 'fit';
    let size = null; // Of the original, in pixels.

    // ===== Places and sizes =====

    function place() {
      const { clientWidth, clientHeight } = scroller;
      if (size && clientWidth) {
        const scale = zoom === 'fit' ? Math.min(clientWidth / size.width, clientHeight / size.height, 1) : zoom;
        sheet.style.width = `${Math.max(1, size.width * scale)}px`;
        sheet.style.height = `${Math.max(1, size.height * scale)}px`;
      }
      split();
    }

    // The divider stays where it is while the images move under it.
    function split() {
      const { clientWidth } = scroller;
      const x = (clientWidth * share) / 100;
      divider.style.left = `${x}px`;
      handle.style.left = `${Math.min(Math.max(x, HANDLE), Math.max(clientWidth - HANDLE, HANDLE))}px`;
      const isSplit = sides.after.isShown;
      const width = sheet.offsetWidth;
      const at = Math.min(Math.max(x + scroller.scrollLeft - sheet.offsetLeft, 0), width);
      sides.before.node.style.clipPath = isSplit ? `inset(0 ${width - at}px 0 0)` : 'none';
      sides.after.node.style.clipPath = `inset(0 0 0 ${at}px)`;
    }

    function setShare(value) {
      share = Math.min(Math.max(value, 0), 100);
      handle.setAttribute('aria-valuenow', String(Math.round(share)));
      handle.setAttribute('aria-valuetext', `Showing ${Math.round(share)}% original`);
      split();
    }

    // Keeps the middle in the middle.
    function setZoom(value) {
      const middle = [
        (scroller.scrollLeft + scroller.clientWidth / 2) / Math.max(scroller.scrollWidth, 1),
        (scroller.scrollTop + scroller.clientHeight / 2) / Math.max(scroller.scrollHeight, 1),
      ];
      zoom = value;
      scroller.tabIndex = zoom === 'fit' ? -1 : 0; // The arrow keys move the image.
      place();
      scroller.scrollLeft = middle[0] * scroller.scrollWidth - scroller.clientWidth / 2;
      scroller.scrollTop = middle[1] * scroller.scrollHeight - scroller.clientHeight / 2;
      split();
    }

    // ===== Pictures =====

    function drop(side) {
      showNode(side, side.image, null);
      side.image.removeAttribute('src');
      side.isShown = false;
      side.node.hidden = true;
    }

    function showNode(side, node, url) {
      if (side.url) URL.revokeObjectURL(side.url);
      if (side.node !== node) side.node.replaceWith(node);
      Object.assign(side, { node, url, isShown: true });
      node.hidden = false;
    }

    // Shows a blob by its address, or on a canvas where the browser refuses those.
    async function load(side, key, blob) {
      const url = URL.createObjectURL(blob);
      const stop = () => {
        if (side.key !== key) throw new Error('No longer needed');
      };
      try {
        const probe = new Image();
        probe.src = url;
        await probe.decode();
        stop();
        side.image.src = url;
        showNode(side, side.image, url);
        return { width: probe.naturalWidth, height: probe.naturalHeight };
      } catch (error) {
        URL.revokeObjectURL(url);
        stop();
        if (await Support.showsImages()) throw error;
      }
      const canvas = await Views.canvas(blob);
      stop();
      canvas.className = side.image.className;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', side.image.alt);
      showNode(side, canvas, null);
      side.image.removeAttribute('src');
      return canvas;
    }

    // open() promises the blob for a key; instead(), if given, another one for when
    // the browser can't show that.
    async function put(side, key, open, instead = null) {
      if (side.key === key) return;
      side.key = key;
      // The same image in a better form takes the place of the one before it.
      if (key === null || side.owner !== key.split(' ')[0]) drop(side);
      side.owner = key?.split(' ')[0];
      if (key === null) return;
      for (const source of [open, instead]) {
        if (!source) break;
        try {
          const blob = await source();
          if (side.key !== key) return;
          const { width, height } = await load(side, key, blob);
          if (side === sides.before && !size) size = { width: width || 300, height: height || 150 };
          updateBusy();
          place();
          return;
        } catch {
          if (side.key !== key) return;
        }
      }
      updateBusy();
    }

    let isWaiting = false;
    let isBroken = false;
    function updateBusy() {
      busy.hidden = isBroken || !(isWaiting || (sides.after.key !== null && !sides.after.isShown));
      afterLabel.hidden = isBroken || !busy.hidden;
      sheet.hidden = isBroken || !sides.before.isShown;
      for (const node of [divider, handle]) node.hidden = isBroken;
    }

    // image: of Images. entry: of Queue, or null.
    let resultCount = 0;
    const resultKeys = new WeakMap();
    function show(image, entry, label) {
      const { facts } = image;
      const isKnownToDiffer = facts && (facts.isAnimated || facts.metadata?.orientation > 1);
      isBroken = entry?.state === 'failed';
      isWaiting = !isBroken && entry?.state !== 'done';
      size = facts ? { width: facts.width, height: facts.height } : sides.before.owner === String(image.id) ? size : null;
      sheet.classList.toggle('is-clear', Boolean(facts?.hasTransparency));
      const type = image.type && Formats.TYPES[image.type].name;
      Dom.setText(beforeLabel, ['Original', type, Labels.size(image.size)].filter(Boolean).join(' · '));
      Dom.setText(afterLabel, label ?? '');
      Dom.setText(message.querySelector('p'), isBroken ? entry.error.message : '');
      message.hidden = !isBroken;

      if (isBroken || !image.type) put(sides.before, null);
      else put(sides.before, `${image.id} ${isKnownToDiffer ? 'upright' : 'plain'}`, () => Views.original(image), () => Views.pixels(image.file));
      const result = entry?.result;
      if (!result) put(sides.after, null);
      else {
        if (!resultKeys.has(result)) resultKeys.set(result, `result-${++resultCount}`);
        put(sides.after, resultKeys.get(result), result.view ?? (async () => result.blob), () => Views.pixels(image.file));
      }
      updateBusy();
      place();
    }

    function clear() {
      size = null;
      put(sides.before, null);
      put(sides.after, null);
    }

    // ===== What can be done =====

    // Both the round handle and the line are held.
    for (const node of [handle, divider]) {
      node.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        handle.focus({ preventScroll: true });
        node.setPointerCapture(event.pointerId);
        const start = event.clientX;
        const from = share;
        const move = ({ clientX }) => setShare(from + ((clientX - start) / scroller.clientWidth) * 100);
        const end = () => {
          node.removeEventListener('pointermove', move);
          node.removeEventListener('pointerup', end);
          node.removeEventListener('pointercancel', end);
        };
        node.addEventListener('pointermove', move);
        node.addEventListener('pointerup', end);
        node.addEventListener('pointercancel', end);
      });
    }
    handle.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Home') setShare(0);
      else if (event.key === 'End') setShare(100);
      else if (event.key in KEYS) setShare(share + KEYS[event.key]);
      else return;
      event.preventDefault();
    });

    // With a mouse, a zoomed image is moved by dragging. Fingers scroll it.
    scroller.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || zoom === 'fit') return;
      const box = scroller.getBoundingClientRect();
      if (event.clientX > box.left + scroller.clientWidth || event.clientY > box.top + scroller.clientHeight) return; // On a scrollbar.
      event.preventDefault();
      scroller.focus({ preventScroll: true });
      scroller.setPointerCapture(event.pointerId);
      let [x, y] = [event.clientX, event.clientY];
      const move = ({ clientX, clientY }) => {
        scroller.scrollLeft += x - clientX;
        scroller.scrollTop += y - clientY;
        [x, y] = [clientX, clientY];
      };
      scroller.addEventListener('pointermove', move);
      const end = () => scroller.removeEventListener('pointermove', move);
      scroller.addEventListener('pointerup', end, { once: true });
      scroller.addEventListener('pointercancel', end, { once: true });
    });
    scroller.addEventListener('scroll', split);
    new ResizeObserver(place).observe(scroller);
    setShare(50);

    return { show, clear, setZoom };
  }

  return { create };
})();
