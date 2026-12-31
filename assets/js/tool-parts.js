'use strict';

// What several tools need in the same way, on the page and besides it.
//
//   typesIn(support)              the types in { png: true, … }, for `intro` in tools.js
//   thumbnail(image)              the option for Engine: a small picture, if it has none
//   withNote(result)              a result, with a note when hidden information is left
//   saved(host, defaults)         what is saved for each of the defaults
//   radios(name, values, chosen, look)   a row of choices, from [[value, text]]
//   useFor(id, { what, note, onOwn, onShare })   the choice between one image and all, for
//                                 OwnChoices: { node, show({ count, isOwn, others }) }.
//                                 `what` is the choice in words, such as "shape and size".
//                                 onOwn(isOwn) and onShare() are called for what is chosen
//   tabs(id, groups, { label, onOpen, onLayout })   groups, [[id, name, nodes]], that are
//                                 behind tabs on phones: { node, nodes, open(id),
//                                 hide(id, isHidden), isNarrow() } with the row of tabs and
//                                 a node for each group. onOpen(id) is called when one is
//                                 clicked, and onLayout(isNarrow) now and when the
//                                 width changes
//   hiddenInformation(id, text)   { node, show(result, isWaiting) }: what became of it
const ToolParts = (() => {
  const THUMBNAIL = 160;

  const typesIn = (support) => Object.keys(Formats.TYPES).filter((type) => support[type]);
  const thumbnail = (image) => (image.thumbnail ? 0 : THUMBNAIL);

  function withNote(result) {
    const text = Labels.leftInside(result);
    return text ? { ...result, notes: [...result.notes, { code: 'information-left', text }] } : result;
  }

  const saved = (host, defaults) => Object.fromEntries(Object.keys(defaults).map((key) => [key, host.get(key)]));

  function radios(name, values, chosen = null, look = '') {
    const { make } = Dom;
    return make('div', { class: `segmented wide ${look}`.trim() }, ...values.map(([value, text]) => make('label', {},
      make('input', { type: 'radio', name, value, checked: value === chosen }), make('span', {}, text))));
  }

  function useFor(id, { what, note, onOwn, onShare }) {
    const { make } = Dom;
    const uses = radios(`${id}-use`, [['own', 'This image'], ['all', '']]);
    const own = make('p', { class: 'note small' });
    const share = make('button', { type: 'button', class: 'button small' }, 'Use these for all images');
    const input = (value) => uses.querySelector(`[value="${value}"]`);
    uses.addEventListener('change', ({ target }) => onOwn(target.value === 'own'));
    share.addEventListener('click', () => {
      onShare();
      input('all').focus(); // The button is gone now.
    });
    const node = make('fieldset', { class: 'part use' }, make('legend', {}, 'Use this for'), uses, ...(note ? [make('p', { class: 'note small' }, note)] : []), own, share);

    function show({ count, isOwn, others }) {
      node.hidden = count < 2;
      input(isOwn ? 'own' : 'all').checked = true;
      Dom.setText(input('all').nextElementSibling, `All ${count} images`);
      Dom.setText(own, isOwn ? `This image has its own ${what}.` : others ? `${Labels.count(others, 'image')} ${others === 1 ? 'has its' : 'have their'} own ${what}.` : '');
      share.hidden = !isOwn;
    }
    return { node, show };
  }

  function tabs(id, groups, { label, onOpen = () => {}, onLayout = () => {} }) {
    const { make } = Dom;
    const narrow = window.matchMedia('(max-width: 40rem)');
    const all = groups.map(([name, text, nodes]) => {
      const tab = make('button', { type: 'button', class: 'tab', id: `${id}-tab-${name}` }, text);
      tab.addEventListener('click', () => {
        open(name);
        onOpen(name);
      });
      return { name, tab, node: make('div', { class: 'tab-group', id: `${id}-group-${name}` }, ...nodes) };
    });
    const node = make('div', { class: 'tabs phone-only', role: 'tablist', 'aria-label': label }, ...all.map(({ tab }) => tab));
    let openName = null;

    function open(name) {
      openName = name;
      for (const each of all) {
        const isOpen = each.name === name;
        each.node.classList.toggle('is-shown', isOpen);
        each.tab.setAttribute('aria-selected', String(isOpen));
        each.tab.tabIndex = isOpen ? 0 : -1;
      }
    }

    function hide(name, isHidden) {
      all.find((each) => each.name === name).tab.hidden = isHidden;
      if (isHidden && openName === name) open(all[0].name);
    }

    node.addEventListener('keydown', (event) => {
      const shown = all.filter(({ tab }) => !tab.hidden);
      const at = shown.findIndex(({ tab }) => tab === event.target);
      const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: shown.length - 1 }[event.key];
      if (to === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault(); // Also of the keys that open another image.
      const { name, tab } = shown[(to + shown.length) % shown.length];
      open(name);
      tab.focus();
    });

    function layOut() {
      for (const { tab, name, node: group } of all) {
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', group.id);
        if (narrow.matches) {
          group.setAttribute('role', 'tabpanel');
          group.setAttribute('aria-labelledby', `${id}-tab-${name}`);
        } else for (const attribute of ['role', 'aria-labelledby']) group.removeAttribute(attribute);
      }
      onLayout(narrow.matches);
    }
    narrow.addEventListener('change', layOut);
    layOut();
    open(all[0].name);
    return { node, nodes: Object.fromEntries(all.map(({ name, node: group }) => [name, group])), open, hide, isNarrow: () => narrow.matches };
  }

  function hiddenInformation(id, text) {
    const { make } = Dom;
    const summary = make('p', { class: 'privacy-summary', id });
    const node = make('section', { class: 'part box privacy', 'aria-label': 'Hidden information' }, make('p', {}, text), summary);
    function show(result, isWaiting = false) {
      if (result) Dom.setText(summary, Labels.leftInside(result) ?? Labels.removed(result));
      else Dom.setText(summary, isWaiting ? 'Looking at this image…' : '');
      summary.hidden = !summary.textContent;
    }
    show(null);
    return { node, show };
  }

  return { typesIn, thumbnail, withNote, saved, radios, useFor, tabs, hiddenInformation };
})();
