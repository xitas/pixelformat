'use strict';

// Turns, straightens, crops and resizes at random. The frame has to stay in the
// picture.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Crop, SEED, change, pick, rounds, sizeWanted, whole } = require('./random-edits.js');

// Whether the frame has whole pixels and no corner outside of the picture, found by
// turning the corners back.
function checkFrame({ turned, bounds, angle, frame }, picture, edit) {
  const { x, y, width, height } = frame;
  assert.ok([x, y, width, height].every(Number.isInteger) && width >= 1 && height >= 1, 'whole pixels');
  assert.deepEqual([turned.width, turned.height], edit.turns % 2 ? [picture.height, picture.width] : [picture.width, picture.height]);
  const turn = (-angle * Math.PI) / 180;
  for (const [u, v] of [[x, y], [x + width, y], [x, y + height], [x + width, y + height]]) {
    const [dx, dy] = [u - bounds.width / 2, v - bounds.height / 2];
    assert.ok(Math.abs(dx * Math.cos(turn) - dy * Math.sin(turn)) <= turned.width / 2 + 1e-4, 'inside from left to right');
    assert.ok(Math.abs(dx * Math.sin(turn) + dy * Math.cos(turn)) <= turned.height / 2 + 1e-4, 'inside from top to bottom');
  }
}

test(`the frame always stays in the picture (SEED=${SEED})`, (t) => rounds(t, 4000, () => {
  const side = () => pick([whole(1, 5), whole(1, 400), whole(1000, 16_000)]);
  const picture = { width: side(), height: side() };
  let [edit, shape] = [Crop.START, null];
  for (let step = 0; step < 12; step++) {
    ({ edit, shape } = change(picture, edit, shape));
    const wanted = sizeWanted();
    const plan = Crop.plan(picture, edit, shape, wanted);
    checkFrame(plan, picture, edit);
    const { frame, size } = plan;
    assert.ok(Number.isInteger(size.width) && Number.isInteger(size.height) && size.width >= 1 && size.height >= 1);
    if (!wanted?.mayEnlarge) assert.ok(size.width <= frame.width + 1 && size.height <= frame.height + 1, 'not enlarged');
    if (wanted && !size.isLimited) for (const key of ['width', 'height']) if (wanted[key]) assert.equal(size[key], wanted[key]);
  }
}));
