'use strict';

// What is chosen in Resize & Crop: a shape and a size for all images, own ones for
// some, and what was done to each. Pure.
//
// A choice is { shape, isSwapped, otherWidth, otherHeight, size, by, side, longest,
// percent, mayEnlarge, common }. States are those of OwnChoices, where each image also has
// an `edit` as Crop has it.
//
//   clean(saved)             a choice from what was saved, where it makes sense
//   isPart(n), isSide(n), isPercent(n)   what a number can be
//   settingsOf(choice)       { shape, wanted } as Crop.plan takes them
//   swapped(choice)          with wide and tall changed
//   COMMON                   the common sizes: { id, name, text } and more
//   withCommon(choice, id)   the choice for one of them, which names it in `common`
//   start, entryOf, choiceOf, withOwn, shareOwn   as in OwnChoices
//   withChoice(state, image, changed)   the same, but another shape or size is no common
//                            one any more
//   withEdit(state, image, edit)
const ResizeChoices = (() => {
  const SHAPES = ['free', 'original', '1:1', '4:3', '3:2', '16:9', '9:16', 'other'];
  const DEFAULTS = { shape: 'free', isSwapped: false, otherWidth: 5, otherHeight: 4, size: 'keep', by: 'width', side: 1080, longest: 1600, percent: 50, mayEnlarge: false, common: null };
  const CHOICES = { shape: SHAPES, size: ['keep', 'percent', 'pixels', 'longest'], by: ['width', 'height'] };
  const [MOST_SIDE, MOST_PERCENT, MOST_PART] = [65_535, 1000, 100_000];

  const COMMON = [
    ['profile', 'Profile photo', 400, 400], ['square', 'Square post', 1080, 1080], ['story', 'Story', 1080, 1920],
    ['link', 'Link preview', 1200, 630], ['full-hd', 'Full HD', 1920, 1080], ['email', 'Email', 1600],
  ].map(([id, name, width, height = null]) => ({ id, name, width, height, text: height ? `${width} × ${height}` : `longest side ${width}` }));

  const isPart = (value) => typeof value === 'number' && value > 0 && value <= MOST_PART;
  const isSide = (value) => Number.isInteger(value) && value >= 1 && value <= MOST_SIDE;
  const isPercent = (value) => typeof value === 'number' && value > 0 && value <= MOST_PERCENT;
  const NUMBERS = { otherWidth: isPart, otherHeight: isPart, side: isSide, longest: isSide, percent: isPercent };

  const isSame = (a, b) => Object.keys(DEFAULTS).every((key) => a[key] === b[key]);

  function clean(saved) {
    const choice = { ...DEFAULTS };
    for (const [key, values] of Object.entries(CHOICES)) if (values.includes(saved[key])) choice[key] = saved[key];
    for (const key of ['isSwapped', 'mayEnlarge']) if (typeof saved[key] === 'boolean') choice[key] = saved[key];
    for (const [key, isGood] of Object.entries(NUMBERS)) if (isGood(saved[key])) choice[key] = saved[key];
    const isCommon = COMMON.some(({ id }) => id === saved.common) && isSame({ ...withCommon(choice, saved.common), common: null }, choice);
    return isCommon ? { ...choice, common: saved.common } : choice;
  }

  function shapeOf({ shape, isSwapped, otherWidth, otherHeight }) {
    if (shape === 'free') return null;
    if (shape === 'original') return isSwapped ? 'swapped' : 'original';
    if (shape === 'other') return { width: otherWidth, height: otherHeight };
    const [width, height] = shape.split(':').map(Number);
    return isSwapped && ['4:3', '3:2'].includes(shape) ? { width: height, height: width } : { width, height };
  }

  function wantedOf({ size, by, side, longest, percent, mayEnlarge }) {
    if (size === 'keep') return null;
    return { ...(size === 'percent' ? { percent } : size === 'longest' ? { longest } : { [by]: side }), mayEnlarge };
  }

  const settingsOf = (choice) => ({ shape: shapeOf(choice), wanted: wantedOf(choice) });

  // Free has no shape to change.
  function swapped(choice) {
    const { shape, isSwapped, otherWidth, otherHeight } = choice;
    if (shape === 'other') return { ...choice, otherWidth: otherHeight, otherHeight: otherWidth };
    if (shape === '16:9' || shape === '9:16') return { ...choice, shape: shape === '16:9' ? '9:16' : '16:9' };
    return ['original', '4:3', '3:2'].includes(shape) ? { ...choice, isSwapped: !isSwapped } : choice;
  }

  // Where the row of shapes has one that is just as wide, it takes that.
  function withCommon(choice, id) {
    const { width, height } = COMMON.find((each) => each.id === id);
    if (!height) return { ...choice, size: 'longest', longest: width, common: id };
    const shape = ['1:1', '16:9', '9:16'].find((name) => width * name.split(':')[1] === height * name.split(':')[0]);
    return { ...choice, ...(shape ? { shape } : { shape: 'other', otherWidth: width, otherHeight: height }), size: 'pixels', by: 'width', side: width, common: id };
  }

  // ===== For all images and for one =====

  const own = OwnChoices.create({ isSame, rest: { edit: Crop.START } });
  const { start, entryOf, choiceOf, withOwn, shareOwn } = own;
  const withEdit = (state, image, edit) => own.withEntry(state, image, { edit });

  function withChoice(state, image, changed) {
    const before = choiceOf(state, image);
    const { mayEnlarge, common } = { ...before, ...changed };
    const isByHand = !changed.common && !isSame({ ...before, mayEnlarge, common }, { ...before, ...changed });
    return own.withChoice(state, image, isByHand ? { ...changed, common: null } : changed);
  }

  return {
    SHAPES, DEFAULTS, COMMON, isPart, isSide, isPercent, clean, settingsOf, swapped, withCommon,
    start, entryOf, choiceOf, withEdit, withChoice, withOwn, shareOwn,
  };
})();
