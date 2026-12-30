'use strict';

// The tools of the app and their addresses, such as #convert. Pure.
//
// A tool is one object, given to Tools.register:
//   id, name           "convert", "Convert"
//   settingsPanel(host)   builds the tool's part of the panel on the right. Returns,
//                      or promises, { node, settings, show }: the element, the
//                      settings to begin with, and optionally a function called
//                      with (image, result, error, isPaused) of the chosen image;
//                      paused ones wait until the user continues. host has
//                      change(settings, { isMoving }) for new settings, and get(key,
//                      fallback) and set(key, value) for what stays on the device.
//                      Settings are plain data. When the promise fails, as code that is
//                      loaded only now is missing, people are asked to try again, which
//                      calls it again. Parts with the class "sheet-more"
//                      are folded away on phones.
//                      It may also return `stage`, an element that is shown in the
//                      place of the comparison, except for an image that can't be
//                      opened. show() is then called with null when there is none.
//                      What is done there to one image is no setting: process() gets
//                      it from the tool, and host.renew(image) makes the result again
//                      after a short pause.
//                      More for tools that need it: `tiles`, with inView(images), told
//                      which small pictures can be seen, none when the tool is left,
//                      and of(image), which returns { picture, text, isMarked } for
//                      one: a canvas or null, words for screen readers or null, and
//                      whether it has a mark. `hasTabs` when the panel has tabs of its
//                      own on phones, and so all of it is always there. `forget`, called
//                      when all images were removed and none can be brought back.
//                      The host has images(), learn(image, result) for facts and a
//                      `thumbnail` that were found besides, hasRoom(image) for work in
//                      the background, which tells whether that fits beside what the
//                      app is doing, isResting() when it does nothing, and refresh().
//                      With `hasSteps`, host.steps has add(step) and end() as in
//                      steps.js, back() and forth(), and next(). Removed images are
//                      steps too, in the same order.
//   process(image, settings, { signal })   promises a result: { blob, name } and,
//                      where it has them, `original`, `metadata`, `thumbnail` and `notes` as
//                      Engine.convert gives them, and view(), which promises a
//                      picture of a blob that browsers can't show. `nameInZip` is
//                      its name in ZIP files, if that is another. Several images
//                      are worked on at once. `signal` tells to stop; Engine.convert
//                      takes it as an option.
//   describeResult(image, result)   { label, spoken }: "WebP · 486 KB · −91%" and
//                      "photo.png converted, 486 KB, 91% smaller". Optional: `announced`,
//                      shorter, for when it is done, and `badge`, the icon of a mark.
//   busyText           optional: "Converting…", shown until there is a result
//   totals(entries)    optional: the line about all images, in the place of
//                      Labels.totals. Entries have `result` as well.
//   intro              optional: { note, formats } for the page without images: a
//                      sentence, and formats({ readable, writable }), which returns
//                      up to two rows such as ["Opens", ["png", "jpeg"]]. Both are
//                      given as { png: true, … }.
//   isReport           optional: its results are a report, shown in its `stage`, and have no
//                      `blob`. Work on other images is put off when another one is
//                      chosen. It has about(image, result, { number, count }), the line
//                      below the name. Its files come from makeFile(image, settings, {
//                      signal }), which promises { blob, name, nameInZip }, first for the
//                      chosen image only and for the others when they are downloaded.
//                      host.change() and host.renew() are about these then, and show()
//                      gets their entry of the queue as the last value. Its panel may have
//                      `tabs`, a node that is always there above the buttons, and
//                      `head`, { start, end }, two nodes beside the name. The host also has
//                      resultOf(image), errorOf(image), whenRead(), move(by) to another
//                      image and add()
//   saveTexts          optional: the words of the two buttons on phones, for one and all
//   isLazy             optional: only the chosen image is worked on, and the others
//                      when they are downloaded
//   hasSteps           optional: what is done in it can be undone, step by step.
//                      Only the first result of an image is read out, so the tool
//                      says itself what a change did
//   shortcuts          optional: more rows for the list of shortcuts
//   zoomNote           optional: "check quality", a reason to look at 100%
//   elsewhere          optional: the id of the tool for images that this one can't
//                      take. For those process() fails with a Formats.ImageError
//                      with the code "left-out" and the reason as its message.
const Tools = (() => {
  const FIRST = 'convert';
  // Those that are not there yet, in the order of the row.
  const PLANNED = [['convert', 'Convert'], ['compress', 'Compress'], ['resize', 'Resize & Crop'], ['inspect', 'Inspect']];
  const NEEDED = { id: 'string', name: 'string', settingsPanel: 'function', process: 'function', describeResult: 'function' };

  const tools = new Map();
  const listeners = [];

  function register(tool) {
    for (const [key, type] of Object.entries(NEEDED)) if (typeof tool[key] !== type) throw new TypeError(`A tool needs ${key}`);
    if (!/^[a-z][a-z-]*$/.test(tool.id)) throw new RangeError('The id of a tool has small letters only');
    if (tools.has(tool.id)) throw new RangeError(`There is already a tool ${tool.id}`);
    tools.set(tool.id, tool);
    for (const listener of listeners) listener();
  }

  // What the row shows: [{ id, name, isReady, reason }].
  function row() {
    const known = PLANNED.map(([id, name]) => {
      const isReady = tools.has(id);
      return { id, name, isReady, reason: isReady ? null : `${name} is not available yet. It comes in a later version.` };
    });
    const others = [...tools.values()].filter(({ id }) => !PLANNED.some(([planned]) => planned === id));
    return [...known, ...others.map(({ id, name }) => ({ id, name, isReady: true, reason: null }))];
  }

  // The tool of an address: { id, missing }. For any other address it is `last`, if
  // there is such a tool, or else the first one, with the entry of the row in
  // `missing` if one is planned there.
  function resolve(hash, last = null) {
    const id = hash.replace(/^#/, '');
    if (tools.has(id)) return { id, missing: null };
    return { id: tools.has(last) ? last : FIRST, missing: row().find((entry) => entry.id === id && !entry.isReady) ?? null };
  }

  return { register, row, resolve, get: (id) => tools.get(id) ?? null, onRegister: (listener) => void listeners.push(listener) };
})();
