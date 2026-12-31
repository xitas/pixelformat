'use strict';

// Page UI: what is removed from photos. The choice is for all images, or for one, and is
// not kept for the next visit, so that it always begins with "Personal".
//
//   create(host, { groupsOf, findingsOf, readable })   { node, show(image, result, file) }.
//                            groupsOf(image) gives the kinds of details of an image, or null
//                            until it is read, and findingsOf(result) the findings
//   settings()               the choice for all images
//   makeFile(image, settings, { signal })   the new file, see tools.js
//   forget()                 when all images are gone
//   stays(groups, chosen)    "After this: camera and software stay."
//   levels(findings)         the level of each kind, by the findings of a photo
const RemovePanel = (() => {
  const { KEYS, PRESETS } = Groups;
  const capital = (text) => text[0].toUpperCase() + text.slice(1);
  const NAMES = Object.fromEntries(KEYS.map((key) => [key, capital(Remover.LABELS[key])]));
  const PRESET_NAMES = { location: 'Location', personal: 'Personal', all: 'All' };
  const USUAL = { location: 'high', names: 'high', previews: 'high', dates: 'medium', camera: 'medium', text: 'medium', trailing: 'medium' };
  // The kinds that the findings are about.
  const ABOUT = {
    location: 'location', places: 'location', gps: 'location', names: 'names', preview: 'previews', 'same-preview': 'previews', pictures: 'previews', date: 'dates',
    camera: 'camera', 'maker-notes': 'camera', history: 'names', text: 'text', unknown: 'text', trailing: 'trailing', padding: 'trailing',
  };
  const ONE = ['location', 'trailing', 'profile']; // A single thing, which "stays".
  const MOST_NAMES = 4;

  const choices = OwnChoices.create({ isSame: (a, b) => a.chosen.join() === b.chosen.join() });
  const fresh = () => choices.start({ chosen: PRESETS.personal });
  let state = fresh();

  // The findings come with the highest level first.
  function levels(findings) {
    const found = {};
    for (const { id, level } of findings) if (ABOUT[id]) found[ABOUT[id]] ??= level;
    return { ...USUAL, ...found };
  }

  function stays(groups, chosen) {
    const left = groups.filter((key) => !chosen.includes(key));
    if (!left.length) return groups.length ? 'After this: nothing that was found of these kinds stays.' : 'None of these kinds was found in this image.';
    const names = left.map((key) => Remover.LABELS[key]);
    // Some names have an "and" of their own.
    return `After this: ${names.length > 1 ? `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}` : names[0]} ${left.length === 1 && ONE.includes(left[0]) ? 'stays' : 'stay'}.`;
  }

  async function makeFile(image, shared, { signal }) {
    const { chosen } = choices.entryOf(state, image).own ?? shared;
    const made = await PhotoReader.remove(image.file, chosen, { signal });
    return { ...made, name: made.isSame ? image.name : image.name.replace(/(\.[^.]*)?$/, '-clean$1'), nameInZip: image.name };
  }

  function create(host, { groupsOf, findingsOf, readable }) {
    const { make } = Dom;
    let image = null;

    const presets = ToolParts.radios('remove-preset', Object.entries(PRESET_NAMES));
    presets.setAttribute('role', 'radiogroup');
    presets.setAttribute('aria-label', 'What to remove');
    const rows = KEYS.map((key) => {
      const box = make('input', { type: 'checkbox', 'aria-label': NAMES[key], 'aria-describedby': `remove-${key}-level remove-${key}-note` });
      const level = make('span', { class: 'remove-level', id: `remove-${key}-level` });
      const note = make('span', { class: 'note small', id: `remove-${key}-note` });
      box.addEventListener('change', () => commit(KEYS.filter((each) => (each === key ? box.checked : chosen().includes(each)))));
      return { key, box, level, note, node: make('label', { class: 'check remove-row' }, box, make('span', { class: 'remove-name' }, NAMES[key], note), level) };
    });
    const after = make('p', { class: 'remove-after' });
    const why = make('p', { class: 'note small' }, '“All” leaves the color profile and how the picture is turned. Without them, the colors or the direction could be wrong.');
    const outcome = make('p', { class: 'note small' });
    const message = make('p');
    const convert = make('button', { type: 'button', class: 'button small' }, 'Open in Convert');
    const trouble = make('div', { class: 'box remove-trouble' }, message, convert);
    const use = ToolParts.useFor('remove', {
      what: 'choice', note: null,
      onOwn: (isOwn) => image && restore(choices.withOwn(state, image, isOwn)),
      onShare: () => {
        if (!image) return;
        restore(choices.shareOwn(state, image));
        Dom.announce('Used for all images');
      },
    });
    const node = make('div', { class: 'parts removal' },
      make('fieldset', { class: 'part' }, make('legend', {}, 'Remove'), presets, trouble, make('div', { class: 'remove-rows' }, ...rows.map((row) => row.node)), after, why, outcome),
      use.node, make('p', { class: 'note' }, 'The picture itself is not saved again, so it loses no quality.'));

    const chosen = () => (image ? choices.choiceOf(state, image) : state.shared).chosen;
    const commit = (keys) => restore(choices.withChoice(state, image, { chosen: keys }));

    function restore(next) {
      const before = state;
      state = next;
      if (next.shared !== before.shared) host.change(next.shared);
      for (const each of new Set([...before.images.keys(), ...next.images.keys()])) if (choices.entryOf(before, each) !== choices.entryOf(next, each)) host.renew(each);
      host.refresh();
    }

    presets.addEventListener('change', ({ target }) => commit(PRESETS[target.value]));
    convert.addEventListener('click', () => (window.location.hash = '#convert')); // The image stays chosen.

    // What became of the file, if it can be said yet.
    function outcomeOf(file) {
      if (file?.state !== 'done' || !chosen().length) return '';
      const { isSame, also } = file.result;
      if (isSame) return 'Nothing of what is ticked was found in this image, so its file stays as it is.';
      const names = also.length > MOST_NAMES ? [...also.slice(0, MOST_NAMES), `${also.length - MOST_NAMES} more`] : also;
      return `The new file was read again, and nothing of what is ticked was found in it.${also.length ? ` Also removed, as it can’t be taken apart or may hold any of these: ${Labels.visible(Labels.list(names))}.` : ''}`;
    }

    function show(next, result, file) {
      image = next;
      const keys = chosen();
      const images = host.images();
      const all = images.map(groupsOf);
      const isRead = all.every(Boolean);
      const own = image && groupsOf(image);
      const level = levels(result ? findingsOf(result) : []);
      const preset = Groups.presetOf(keys);
      for (const input of presets.querySelectorAll('input')) input.checked = input.value === preset;
      for (const row of rows) {
        const { key } = row;
        const isAnywhere = all.some((groups) => groups?.includes(key));
        row.box.checked = keys.includes(key);
        Dom.setText(row.level, key === 'profile' ? 'keeps colors right' : Findings.LEVELS[level[key]]);
        Dom.setText(row.note, !own || own.includes(key) ? '' : isAnywhere || !isRead || images.length < 2 ? 'Not found in this image' : 'Found in none of the images');
        row.node.classList.toggle('is-quiet', isRead && !isAnywhere);
      }
      const error = file?.state === 'failed' ? file.error : null;
      Dom.setText(after, own && !error ? stays(own, keys) : '');
      after.hidden = !after.textContent;
      why.hidden = preset !== 'all' || Boolean(error);
      const isForConvert = error?.code === 'left-out' && Boolean(readable[image?.type]);
      trouble.hidden = !error;
      Dom.setText(message, [error?.message, isForConvert && 'Convert makes a new file without the hidden information.'].filter(Boolean).map(Labels.visible).join(' '));
      convert.hidden = !isForConvert;
      Dom.setText(outcome, outcomeOf(file));
      outcome.hidden = !outcome.textContent;
      use.show({ count: images.length, isOwn: Boolean(image && choices.entryOf(state, image).own), others: images.filter((each) => each !== image && choices.entryOf(state, each).own).length });
    }

    return { node, show };
  }

  const forget = () => (state = choices.start(state.shared));

  return { create, settings: () => state.shared, makeFile, forget, stays, levels };
})();
