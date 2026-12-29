'use strict';

// What several tools need in the same way, on the page and besides it.
//
//   typesIn(support)              the types in { png: true, … }, for `intro` in tools.js
//   thumbnail(image)              the option for Engine: a small picture, if it has none
//   withNote(result)              a result, with a note when hidden information is left
//   saved(host, defaults)         what is saved for each of the defaults
//   radios(name, values, chosen, look)   a row of choices, from [[value, text]]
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

  return { typesIn, thumbnail, withNote, saved, radios, hiddenInformation };
})();
