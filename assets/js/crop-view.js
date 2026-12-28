'use strict';

// Shows a picture as it is turned and straightened, with a frame over it that can be
// moved and resized by mouse, finger and keyboard, or the result alone. Everything it
// tells is in the real pixels of the picture, as Crop has them; only this file knows
// how large they are on the screen.
const CropView = (() => {
  const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  const KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const FAST = 10; // With Shift.
  const MARGIN = 24; // Around the picture, for the handles at its edges.
  const MOST_SCALE = 8; // Small pictures are enlarged up to this, to hit their pixels.

  // onFrame(frame, drag) gets each new frame, and for all of one drag the same object,
  // or none for a key. Returns { node, show, showResult, clear }.
  function create({ onFrame }) {
    const { make } = Dom;
    const picture = make('div', { class: 'crop-picture', 'aria-hidden': 'true' });
    const hole = make('div', { class: 'crop-hole' });
    const handles = HANDLES.map((name) => make('span', { class: 'crop-handle', 'data-handle': name }));
    const hint = make('span', { class: 'sr-only', id: 'crop-hint' }, 'Arrow keys move it by 1 pixel. With Alt they move its right and lower side. With Shift, by 10 pixels.');
    const frameNode = make('div', { class: 'crop-frame', tabindex: 0, role: 'application', 'aria-label': 'Crop frame', 'aria-describedby': 'crop-hint' }, make('span', { class: 'crop-thirds' }), ...handles);
    const sheet = make('div', { class: 'crop-sheet', hidden: true }, picture, make('div', { class: 'crop-dim', 'aria-hidden': 'true' }, hole), frameNode);
    const result = make('div', { class: 'crop-result', role: 'img', 'aria-label': 'Result', hidden: true });
    const busy = make('p', { class: 'crop-busy note', hidden: true }, 'Opening…');
    const node = make('div', { class: 'crop-area' }, sheet, result, busy, hint);

    let state = null; // { canvas, picture, plan, shape, isClear }
    let shown = null; // The canvas with the result, and its size: { canvas, width, height }
    let scale = 1;

    const px = (value) => `${value}px`;

    function place() {
      const [width, height] = [node.clientWidth - 2 * MARGIN, node.clientHeight - 2 * MARGIN];
      if (!state || width <= 0 || height <= 0) return;
      if (shown) {
        const fit = Math.min(width / shown.width, height / shown.height, 1);
        result.style.width = px(Math.max(1, shown.width * fit));
        result.style.height = px(Math.max(1, shown.height * fit));
        return;
      }
      const { canvas, plan: { bounds, matrix: [a, b, c, d, e, f] } } = state;
      scale = Math.min(width / bounds.width, height / bounds.height, MOST_SCALE);
      sheet.style.width = px(bounds.width * scale);
      sheet.style.height = px(bounds.height * scale);
      // The canvas may hold a smaller copy of the picture.
      const [x, y] = [(scale * state.picture.width) / canvas.width, (scale * state.picture.height) / canvas.height];
      canvas.style.transform = `matrix(${[a * x, b * x, c * y, d * y, e * scale, f * scale].join()})`;
      canvas.classList.toggle('is-enlarged', scale >= 2);
      placeFrame();
    }

    function placeFrame() {
      const { x, y, width, height } = state.plan.frame;
      const [w, h] = [width * scale, height * scale];
      for (const { style } of [frameNode, hole]) Object.assign(style, { left: px(x * scale), top: px(y * scale), width: px(w), height: px(h) });
      // None reaches out of the area, where it could not be touched.
      const [left, top] = [(node.clientWidth - state.plan.bounds.width * scale) / 2 + x * scale, (node.clientHeight - state.plan.bounds.height * scale) / 2 + y * scale];
      const within = (place, before, whole) => Math.max(-before, Math.min(place, whole - before - size));
      // In a small frame the handles move outwards, so that there is room left to move
      // it, and those of the sides make way for the corners.
      const size = handles[0].offsetWidth;
      const [across, down] = [Math.min(size / 2, w / 4), Math.min(size / 2, h / 4)];
      for (const handle of handles) {
        const name = handle.dataset.handle;
        const at = (length, inside, isFirst, isLast) => (isFirst ? inside - size : isLast ? length - inside : (length - size) / 2);
        const wished = [at(w, across, name.includes('w'), name.includes('e')), at(h, down, name.includes('n'), name.includes('s'))];
        const placed = [within(wished[0], left, node.clientWidth), within(wished[1], top, node.clientHeight)];
        handle.style.left = px(placed[0]);
        handle.style.top = px(placed[1]);
        // Where the mark is in it: on the line of the frame.
        const mark = (inside, isFirst, isLast) => (isFirst ? size - inside : isLast ? inside : size / 2);
        handle.style.setProperty('--x', px(mark(across, name.includes('w'), name.includes('e')) + wished[0] - placed[0]));
        handle.style.setProperty('--y', px(mark(down, name.includes('n'), name.includes('s')) + wished[1] - placed[1]));
        if (name.length === 1) handle.hidden = (['n', 's'].includes(name) ? w : h) < size * 2.5;
      }
    }

    function show(next) {
      const isNew = state?.canvas !== next.canvas;
      state = next;
      busy.hidden = true;
      if (isNew) picture.replaceChildren(next.canvas);
      for (const each of [sheet, result]) each.classList.toggle('is-clear', next.isClear);
      sheet.hidden = shown !== null;
      place();
    }

    // The result alone, or the picture with its frame for null.
    function showResult(next) {
      if (next?.canvas !== shown?.canvas) result.replaceChildren(...(next ? [next.canvas] : []));
      shown = next;
      result.hidden = !next;
      sheet.hidden = !state || Boolean(next);
      place();
    }

    function clear({ isOpening = false } = {}) {
      state = shown = null;
      picture.replaceChildren();
      result.replaceChildren();
      sheet.hidden = result.hidden = true;
      busy.hidden = !isOpening;
    }

    // ===== What can be done =====

    const dragged = (frame, handle, dx, dy) => {
      const { turned, angle } = state.plan;
      return handle ? Crop.drag(turned, angle, frame, handle, dx, dy, state.shape) : Crop.move(turned, angle, frame, frame.x + dx, frame.y + dy);
    };

    frameNode.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary || !state) return;
      event.preventDefault();
      frameNode.focus({ preventScroll: true });
      frameNode.setPointerCapture(event.pointerId);
      const handle = event.target.dataset.handle ?? null;
      const { frame } = state.plan;
      const { canvas } = state;
      const drag = {};
      const move = ({ clientX, clientY, pointerId }) => {
        // Another picture may have been chosen by a key meanwhile.
        if (pointerId === event.pointerId && state?.canvas === canvas) onFrame(dragged(frame, handle, (clientX - event.clientX) / scale, (clientY - event.clientY) / scale), drag);
      };
      const end = ({ pointerId }) => {
        if (pointerId !== event.pointerId) return;
        frameNode.removeEventListener('pointermove', move);
        for (const type of ['pointerup', 'pointercancel']) frameNode.removeEventListener(type, end);
      };
      frameNode.addEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel']) frameNode.addEventListener(type, end);
    });

    // At the edge of a screen a finger would leave the page, where it can be prevented.
    frameNode.addEventListener('touchstart', (event) => event.cancelable && event.preventDefault(), { passive: false });

    frameNode.addEventListener('keydown', (event) => {
      if (!Object.hasOwn(KEYS, event.key) || event.ctrlKey || event.metaKey || !state) return;
      // Also at an edge, where nothing moves: Alt with an arrow leaves the page.
      event.preventDefault();
      const [dx, dy] = KEYS[event.key].map((step) => step * (event.shiftKey ? FAST : 1));
      const { turned, angle, frame } = state.plan;
      if (!event.altKey) onFrame(Crop.move(turned, angle, frame, frame.x + dx, frame.y + dy));
      else onFrame(Crop.resize(turned, angle, frame, dx ? { width: Math.max(1, frame.width + dx) } : { height: Math.max(1, frame.height + dy) }, state.shape));
    });

    new ResizeObserver(place).observe(node);
    return { node, show, showResult, clear };
  }

  return { create };
})();
