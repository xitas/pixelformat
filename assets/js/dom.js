'use strict';

// Small helpers for the page.
const Dom = (() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const TOAST_MS = 4000;
  const ICONS = {
    done: 'M5 12.5l4.5 4.5L19 7.5',
    failed: 'M12 7v6M12 16.5v.5',
    'left-out': 'M6 12h12',
    outdated: 'M19 12a7 7 0 1 1-2-4.9M19 4v4h-4',
  };

  const $ = (id) => document.getElementById(id);

  // An HTML element. Children are elements or texts, never markup.
  function make(name, attributes = {}, ...children) {
    const node = document.createElement(name);
    for (const [key, value] of Object.entries(attributes)) {
      if (value === true) node.setAttribute(key, '');
      else if (value !== false && value !== null) node.setAttribute(key, value);
    }
    node.append(...children);
    return node;
  }

  function icon(name) {
    const node = document.createElementNS(SVG, 'svg');
    const path = document.createElementNS(SVG, 'path');
    const attributes = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'icon' };
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    path.setAttribute('d', ICONS[name]);
    node.append(path);
    return node;
  }

  // Changes a text only when it differs, so that nothing is read out twice.
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  // Read out by screen readers. The same text twice needs a change between.
  function announce(text) {
    const region = $('announce');
    region.textContent = region.textContent === text ? `${text}\u00a0` : text;
  }

  // Says something for a moment, also to be seen.
  function toast(text, ms = TOAST_MS) {
    announce(text);
    const node = $('toast');
    node.textContent = text;
    node.hidden = false;
    clearTimeout(Number(node.dataset.timer));
    node.dataset.timer = setTimeout(() => (node.hidden = true), ms);
  }

  function download(name, blob) {
    const url = URL.createObjectURL(blob);
    make('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000); // Some browsers read it late.
  }

  // Shows the text of `data-tip` above an element that is pointed at or focused,
  // outside of anything that scrolls. The element's own label has the same text for
  // screen readers.
  function startTips() {
    const tip = $('tip');
    let owner = null;
    const show = (target) => {
      const node = target instanceof Element ? target.closest('[data-tip]') : null;
      if (node === owner) return;
      owner = node;
      tip.hidden = !node;
      if (!node) return;
      tip.textContent = node.dataset.tip;
      const box = node.getBoundingClientRect();
      const { width, height } = tip.getBoundingClientRect();
      const left = Math.min(Math.max(8, box.left + box.width / 2 - width / 2), window.innerWidth - width - 8);
      tip.style.left = `${left}px`;
      tip.style.top = `${box.top - height - 8 < 8 ? box.bottom + 8 : box.top - height - 8}px`;
    };
    document.addEventListener('pointerover', ({ target }) => show(target));
    document.addEventListener('focusin', ({ target }) => show(target));
    document.addEventListener('focusout', () => show(null));
    document.addEventListener('scroll', () => show(null), true);
    document.addEventListener('keydown', ({ key }) => key === 'Escape' && show(null));
  }

  return { $, make, icon, setText, announce, toast, download, startTips };
})();
