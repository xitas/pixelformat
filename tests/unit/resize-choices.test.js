'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Crop, ResizeChoices } = loadScripts(['Crop', 'OwnChoices', 'ResizeChoices']);
const { COMMON, choiceOf, entryOf, shareOwn, start, withChoice, withCommon, withEdit, withOwn } = ResizeChoices;
const clean = (saved) => ResizeChoices.clean(saved);
const settings = (saved) => ResizeChoices.settingsOf(clean(saved));

test('takes saved choices only where they make sense', () => {
  const defaults = clean({});
  assert.deepEqual([defaults.shape, defaults.size, defaults.mayEnlarge], ['free', 'keep', false]);
  assert.deepEqual(clean({ shape: '5:4', isSwapped: 'yes', otherWidth: 0, otherHeight: '4', size: 1, by: 'depth', side: 10.5, percent: -1, mayEnlarge: null, more: 1 }), defaults);
  assert.deepEqual(clean({ side: 70_000, percent: Infinity, otherWidth: NaN }), defaults);
  const good = { shape: 'other', isSwapped: true, otherWidth: 1.91, otherHeight: 1, size: 'percent', by: 'height', side: 600, longest: 900, percent: 12.5, mayEnlarge: true, common: null };
  assert.deepEqual(clean(good), good);
});

test('gives the engine only what matters', () => {
  assert.deepEqual(settings({}), { shape: null, wanted: null });
  assert.deepEqual(settings({ shape: '4:3', isSwapped: true, size: 'pixels', by: 'height', side: 600 }), { shape: { width: 3, height: 4 }, wanted: { height: 600, mayEnlarge: false } });
  assert.deepEqual(settings({ shape: '16:9', isSwapped: true, size: 'percent' }), { shape: { width: 16, height: 9 }, wanted: { percent: 50, mayEnlarge: false } });
  assert.deepEqual(settings({ shape: 'other', otherWidth: 7, otherHeight: 5, percent: 1 }), { shape: { width: 7, height: 5 }, wanted: null });
});

test('changes wide and tall for every shape', () => {
  const twice = (choice) => ResizeChoices.swapped(ResizeChoices.swapped(choice));
  const shapeAfter = (saved) => ResizeChoices.settingsOf(ResizeChoices.swapped(clean(saved))).shape;
  assert.deepEqual(shapeAfter({ shape: '3:2' }), { width: 2, height: 3 });
  assert.deepEqual(shapeAfter({ shape: '16:9' }), { width: 9, height: 16 });
  assert.deepEqual(shapeAfter({ shape: 'other', otherWidth: 7, otherHeight: 5 }), { width: 5, height: 7 });
  assert.equal(shapeAfter({ shape: 'original' }), 'swapped');
  for (const shape of ['free', 'original', '1:1', '4:3', '3:2', '16:9', '9:16', 'other']) assert.deepEqual(twice(clean({ shape })), clean({ shape }), shape);
});

test('common sizes have exactly their numbers, for wide, tall and any other images', () => {
  const pictures = [[4000, 3000], [3000, 4000], [9000, 2000], [1999, 6001], [1201, 1921], [1920, 1920], [2017, 1931]];
  for (const { id, width, height } of COMMON.filter((common) => common.height)) {
    const { shape, wanted } = ResizeChoices.settingsOf(withCommon(clean({ shape: '4:3', isSwapped: true }), id));
    for (const [w, h] of pictures) {
      for (const edit of [Crop.START, Crop.turn({ width: w, height: h }, Crop.START, 1), Crop.straighten({ width: w, height: h }, Crop.START, 3.3)]) {
        const { frame, size } = Crop.plan({ width: w, height: h }, edit, shape, { ...wanted, mayEnlarge: true });
        assert.deepEqual([size.width, size.height], [width, height], `${id} of ${w}x${h}`);
        const { size: limited } = Crop.plan({ width: w, height: h }, edit, shape, wanted);
        // Smaller ones keep the size of their crop, which has the shape to a pixel.
        assert.deepEqual([limited.width, limited.height], limited.isLimited ? [frame.width, frame.height] : [width, height]);
        assert.ok(Math.abs(frame.width * height - frame.height * width) <= Math.max(width, height));
      }
    }
  }
  const small = Crop.plan({ width: 640, height: 480 }, Crop.START, ...Object.values(ResizeChoices.settingsOf(withCommon(clean({}), 'square')))).size;
  assert.deepEqual([small.width, small.height, small.isLimited], [480, 480, true]);
});

test('the longest side keeps the shape of each image', () => {
  const { shape, wanted } = settings({ size: 'longest', longest: 1600 });
  for (const [w, h, ...expected] of [[4000, 3000, 1600, 1200], [3000, 4000, 1200, 1600], [5000, 5000, 1600, 1600], [30_000, 10, 1600, 1], [800, 600, 800, 600]]) {
    const { size } = Crop.plan({ width: w, height: h }, Crop.START, shape, wanted);
    assert.deepEqual([size.width, size.height], expected);
  }
  const tall = settings({ shape: '9:16', size: 'longest', longest: 1000 });
  assert.deepEqual(Crop.plan({ width: 4000, height: 3000 }, Crop.START, tall.shape, tall.wanted).size.height, 1000);
});

test('names the common size that is chosen, until something is changed by hand', () => {
  const image = {};
  const after = (id, changed) => choiceOf(withChoice(withChoice(start(clean({})), image, withCommon(clean({}), id)), image, changed), image).common;
  for (const { id } of COMMON) {
    assert.equal(after(id, {}), id);
    assert.equal(after(id, { mayEnlarge: true }), id, 'which is neither shape nor size');
    for (const changed of [{ side: 1081, by: 'height' }, { shape: '4:3' }, { size: 'keep' }, { longest: 7 }]) assert.equal(after(id, changed), null, `${id} ${JSON.stringify(changed)}`);
    const other = COMMON.find((common) => common.id !== id).id;
    assert.equal(after(id, withCommon(clean({}), other)), other);
    // Saved ones are only trusted when they fit.
    const saved = withCommon(clean({}), id);
    assert.equal(clean(saved).common, id);
    assert.equal(clean({ ...saved, size: 'percent' }).common, null);
  }
  assert.equal(withCommon(clean({ shape: '3:2' }), 'email').shape, '3:2');
  assert.equal(clean({ common: 'poster' }).common, null);
});

test('an image with settings of its own is left alone by the shared ones', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((name) => ({ name }));
  const turned = Crop.turn({ width: 4, height: 3 }, Crop.START, 1);
  const first = start(clean({}));
  let state = withChoice(first, a, { shape: '1:1' });
  assert.deepEqual([a, b].map((image) => choiceOf(state, image).shape), ['1:1', '1:1']);
  state = withOwn(state, b, true);
  assert.deepEqual(choiceOf(state, b), choiceOf(state, a), 'begins with the shared ones');
  state = withChoice(state, b, { shape: '16:9', size: 'longest' });
  state = withChoice(state, a, { shape: '3:2' });
  assert.deepEqual([a, b, c].map((image) => choiceOf(state, image).shape), ['3:2', '16:9', '3:2']);
  state = withEdit(state, b, turned);
  const before = state;
  state = shareOwn(state, b);
  assert.deepEqual([a, b, c].map((image) => [choiceOf(state, image).shape, entryOf(state, image).own]), Array(3).fill(['16:9', null]));
  assert.equal(entryOf(state, b).edit, turned, 'the frame stays its own');
  // Back to all, and no older state was touched.
  state = withOwn(before, b, false);
  assert.equal(choiceOf(state, b).shape, '3:2');
  assert.equal(entryOf(before, b).own.shape, '16:9');
  assert.deepEqual([first.shared.shape, first.images.size], ['free', 0]);
  // What changes nothing is no new state.
  for (const same of [withOwn(state, b, false), withEdit(state, a, Crop.START), withChoice(state, a, { shape: '3:2' }), shareOwn(state, a)]) assert.equal(same, state);
});
