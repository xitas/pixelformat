'use strict';

// A choice for all images, and own ones for some, as several tools have it. Nothing here
// is ever changed, only replaced, so that an older state can come back. Pure.
//
//   create({ isSame, rest })   for choices that isSame(a, b) compares. `rest` is what else
//                              belongs to each image, as it is at first
//
// A state is { shared, images }: a choice, and a Map from images to { own, ...rest }, with
// a choice of their own or null. Returns:
//   start(shared)              the state without images
//   entryOf(state, image), choiceOf(state, image)   what is true for an image
//   withEntry(state, image, changed)    changes the rest
//   withChoice(state, image, changed)   changes the image's own choice if it has one, and
//                              otherwise the shared one
//   withOwn(state, image, isOwn)        gives it an own choice, or takes that away
//   shareOwn(state, image)     makes its choice that of all images
// What changes nothing gives the same state.
const OwnChoices = (() => {
  function create({ isSame, rest = {} }) {
    const NOTHING = { ...rest, own: null };
    const isNothing = (entry) => Object.keys(NOTHING).every((key) => entry[key] === NOTHING[key]);

    const start = (shared) => ({ shared, images: new Map() });
    const entryOf = ({ images }, image) => images.get(image) ?? NOTHING;
    const choiceOf = (state, image) => entryOf(state, image).own ?? state.shared;

    function withEntry(state, image, changed) {
      const before = entryOf(state, image);
      if (Object.keys(changed).every((key) => changed[key] === before[key])) return state;
      const images = new Map(state.images);
      const entry = { ...before, ...changed };
      if (isNothing(entry)) images.delete(image);
      else images.set(image, entry);
      return { ...state, images };
    }

    function withChoice(state, image, changed) {
      const before = choiceOf(state, image);
      const choice = { ...before, ...changed };
      if (isSame(choice, before)) return state;
      return entryOf(state, image).own ? withEntry(state, image, { own: choice }) : { ...state, shared: choice };
    }

    function withOwn(state, image, isOwn) {
      return isOwn === (entryOf(state, image).own !== null) ? state : withEntry(state, image, { own: isOwn ? state.shared : null });
    }

    function shareOwn(state, image) {
      const { own } = entryOf(state, image);
      if (!own) return state;
      const images = new Map();
      for (const [each, entry] of state.images) if (!isNothing({ ...entry, own: null })) images.set(each, { ...entry, own: null });
      return { shared: own, images };
    }

    return { start, entryOf, choiceOf, withEntry, withChoice, withOwn, shareOwn };
  }

  return { create };
})();
