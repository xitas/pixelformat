'use strict';

// Edits, settings and removed images at random, all undone and done again.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Crop, ResizeChoices, SEED, Steps, change, pick, rounds, whole } = require('./random-edits.js');

const { COMMON, choiceOf, entryOf, settingsOf, shareOwn, start, swapped, withChoice, withCommon, withEdit, withOwn } = ResizeChoices;

// The next state, and what the step is about.
function next(state, image) {
  const choice = choiceOf(state, image);
  switch (whole(0, 6)) {
    case 0: return withOwn(state, image, pick([true, false]));
    case 1: return shareOwn(state, image);
    case 2: return withChoice(state, image, withCommon(choice, pick(COMMON).id));
    case 3: return withChoice(state, image, pick([swapped(choice), { shape: pick(ResizeChoices.SHAPES) }, { size: pick(['keep', 'percent', 'pixels', 'longest']) }]));
    case 4: return withChoice(state, image, { [pick(['side', 'longest', 'percent'])]: whole(1, 900) });
    default: return withEdit(state, image, change(image, entryOf(state, image).edit, settingsOf(choice).shape).edit);
  }
}

test(`undoing all leads to the start, and redoing all to the end (SEED=${SEED})`, (t) => rounds(t, 1500, () => {
  let state = start(ResizeChoices.clean({}));
  let images = Array.from({ length: whole(1, 5) }, () => ({ width: whole(1, 3000), height: whole(1, 3000) }));
  const steps = Steps.create({ most: 1000 });
  const all = images;
  // Everything a person can see: which images there are, and what becomes of each.
  const seen = () => JSON.stringify([state.shared, images.map((image) => {
    const { shape, wanted } = settingsOf(choiceOf(state, image));
    return [all.indexOf(image), entryOf(state, image), Crop.plan(image, entryOf(state, image).edit, shape, wanted)];
  })]);
  const history = [seen()];
  const go = (way) => {
    const at = history.indexOf(seen());
    const step = steps[way]();
    if (step) assert.notEqual(at, -1, 'only states that there were');
    return step;
  };
  for (let count = whole(1, 40); count > 0 && images.length; count--) {
    if (whole(0, 5) === 0) {
      // Some back, and perhaps forth again.
      for (let i = whole(1, 4); i > 0; i--) go('undo');
      for (let i = whole(0, 3); i > 0; i--) go('redo');
      continue;
    }
    const [before, had] = [state, images];
    if (whole(0, 9) === 0 && images.length > 1) images = images.filter((image) => image !== pick(images));
    else state = next(state, pick(images));
    const [after, has] = [state, images];
    if (before === after && had === has) continue;
    // Moves of one drag now and then.
    steps.add({ text: '', group: whole(0, 2) ? null : 'drag', undo: () => ([state, images] = [before, had]), redo: () => ([state, images] = [after, has]) });
    if (whole(0, 3) === 0) steps.end();
    history.push(seen());
  }
  while (steps.redo());
  const end = seen();
  while (steps.undo());
  assert.equal(seen(), history[0]);
  while (steps.redo());
  assert.equal(seen(), end);
}));
