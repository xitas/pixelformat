'use strict';

// What people do to a picture, at random, for the tests of cropping.
const { loadScripts } = require('../unit/helpers.js');

const { Crop, ResizeChoices, Steps } = loadScripts(['Crop', 'OwnChoices', 'ResizeChoices', 'Steps']);
const SEED = Number(process.env.SEED ?? Date.now() % 1e9);
const HANDLES = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
const SHAPES = [null, null, 'original', 'swapped', { width: 1, height: 1 }, { width: 16, height: 9 }, { width: 9, height: 16 }, { width: 1.91, height: 1 }, { width: 1, height: 500 }];

// The mulberry32 generator, from 0 to 1.
let state = SEED;
function random() {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}
const pick = (list) => list[Math.floor(random() * list.length)];
const whole = (least, most) => least + Math.floor(random() * (most - least + 1));
const around = (reach) => (random() - 0.5) * 2 * reach;

// One thing a person could do next: { edit, shape }.
function change(picture, edit, shape) {
  const { turned, angle, frame } = Crop.plan(picture, edit, shape);
  const sides = Crop.resolve(turned, shape);
  const reach = Math.max(picture.width, picture.height) * pick([0.02, 0.3, 2]);
  const set = (next) => ({ edit: Crop.withFrame(picture, edit, shape, next), shape });
  switch (whole(0, 7)) {
    case 0: return { edit: Crop.turn(picture, edit, pick([-1, 1, 2])), shape };
    case 1: return { edit: Crop.flip(picture, edit), shape };
    case 2: return { edit: Crop.straighten(picture, edit, pick([around(45), around(2), 0, 45, -45])), shape };
    case 3: return { edit, shape: pick(SHAPES) };
    case 4: return set(Crop.move(turned, angle, frame, frame.x + around(reach), frame.y + around(reach)));
    case 5: return set(Crop.resize(turned, angle, frame, { [pick(['width', 'height'])]: whole(1, reach + 1) }, sides));
    default: return set(Crop.drag(turned, angle, frame, pick(HANDLES), around(reach), around(reach), sides));
  }
}

const sizeWanted = () => pick([null, { percent: random() * 250 + 0.1 }, { width: whole(1, 400) }, { height: whole(1, 400) }, { longest: whole(1, 400) }].map((wanted) => wanted && { ...wanted, mayEnlarge: random() < 0.5 }));

// Tells the seed and the round with any error.
async function rounds(t, count, work) {
  t.diagnostic(`SEED=${SEED}`);
  for (let round = 0; round < count; round++) {
    try {
      await work();
    } catch (error) {
      error.message = `Round ${round} with SEED=${SEED}: ${error.message}`;
      throw error;
    }
  }
}

module.exports = { Crop, ResizeChoices, SEED, Steps, change, pick, rounds, sizeWanted, whole };
