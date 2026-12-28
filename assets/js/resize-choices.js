'use strict';

// What is chosen in Resize & Crop: a shape and a size for all images, own ones for
// some, and what was done to each. Nothing here is ever changed, only replaced, so
// that an older state can come back. Pure.
//
// A choice is { shape, isSwapped, otherWidth, otherHeight, size, by, side, longest,
// percent, mayEnlarge, common }. A state is { shared, images }: a choice, and a Map from images
// to { edit, own }: an edit as Crop has it, and a choice of their own or null.
//
//   clean(saved)             a choice from what was saved, where it makes sense
//   isPart(n), isSide(n), isPercent(n)   what a number can be
//   settingsOf(choice)       { shape, wanted } as Crop.plan takes them
//   swapped(choice)          with wide and tall changed
//   COMMON                   the common sizes: { id, name, text } and more
//   withCommon(choice, id)   the choice for one of them, which names it in `common`
//   start(shared)            the state without images
//   entryOf(state, image), choiceOf(state, image)   what is true for an image
//   withEdit(state, image, edit)
//   withChoice(state, image, changed)   changes the image's own choice if it has one,
//                            and otherwise the shared one. Another shape or size is
//                            no common one any more
//   withOwn(state, image, isOwn)   gives it an own choice, or takes that away
//   shareOwn(state, image)   makes its choice that of all images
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

  const NOTHING = { edit: Crop.START, own: null };
  const start = (shared) => ({ shared, images: new Map() });
  const entryOf = ({ images }, image) => images.get(image) ?? NOTHING;
  const choiceOf = (state, image) => entryOf(state, image).own ?? state.shared;

  function withEntry(state, image, changed) {
    const images = new Map(state.images);
    const entry = { ...entryOf(state, image), ...changed };
    if (entry.own === null && entry.edit === Crop.START) images.delete(image);
    else images.set(image, entry);
    return { ...state, images };
  }

  const withEdit = (state, image, edit) => (edit === entryOf(state, image).edit ? state : withEntry(state, image, { edit }));

  function withChoice(state, image, changed) {
    const { own } = entryOf(state, image);
    const before = own ?? state.shared;
    const choice = { ...before, ...changed };
    if (isSame(choice, before)) return state;
    if (!isSame({ ...before, mayEnlarge: choice.mayEnlarge, common: choice.common }, choice) && !changed.common) choice.common = null;
    return own ? withEntry(state, image, { own: choice }) : { ...state, shared: choice };
  }

  function withOwn(state, image, isOwn) {
    const { own } = entryOf(state, image);
    return isOwn === (own !== null) ? state : withEntry(state, image, { own: isOwn ? state.shared : null });
  }

  function shareOwn(state, image) {
    const { own } = entryOf(state, image);
    if (!own) return state;
    const images = new Map();
    for (const [each, { edit }] of state.images) if (edit !== Crop.START) images.set(each, { edit, own: null });
    return { shared: own, images };
  }

  return {
    SHAPES, DEFAULTS, COMMON, isPart, isSide, isPercent, clean, settingsOf, swapped, withCommon,
    start, entryOf, choiceOf, withEdit, withChoice, withOwn, shareOwn,
  };
})();
