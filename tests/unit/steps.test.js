'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Steps } = loadScripts(['Steps']);

// A number that steps change.
function start(options) {
  const at = { value: 0 };
  const steps = Steps.create(options);
  const set = (value, more = {}) => {
    const before = at.value;
    at.value = value;
    return steps.add({ text: `to ${value}`, undo: () => (at.value = before), redo: () => (at.value = value), ...more });
  };
  return { at, steps, set };
}

test('takes steps back in their order, and does them again', () => {
  const { at, steps, set } = start();
  const image = {};
  set(1);
  set(2, { image });
  set(3);
  assert.deepEqual(steps.next(), { undo: 'to 3', redo: null });
  steps.undo();
  assert.equal(steps.undo().image, image);
  assert.deepEqual([at.value, steps.next()], [1, { undo: 'to 1', redo: 'to 2' }]);
  steps.redo();
  assert.equal(at.value, 2);
  set(9); // What was taken back can't follow on this.
  assert.deepEqual([steps.redo(), at.value], [null, 9]);
  for (let i = 0; i < 9; i++) steps.undo();
  assert.deepEqual([at.value, steps.undo()], [0, null]);
});

test('makes one step of a drag, and two of two', () => {
  const { at, steps, set } = start();
  const [first, second] = [{}, {}];
  for (const value of [1, 2, 3]) set(value, { group: first });
  for (const value of [4, 5]) set(value, { group: second });
  steps.undo();
  assert.equal(at.value, 3);
  steps.undo();
  assert.equal(at.value, 0);
  steps.redo();
  assert.equal(at.value, 3);
  // The same field again, after it was left.
  set(6, { group: 'field' });
  steps.end();
  set(7, { group: 'field' });
  steps.undo();
  assert.equal(at.value, 6);
  set(8, { group: 'field' });
  steps.undo();
  assert.equal(at.value, 6, 'nothing goes on after an undo');
});

test('knows whether a step is still the last one, and forgets the oldest', () => {
  let changes = 0;
  const { at, steps, set } = start({ most: 3, onChange: () => changes++ });
  const step = set(1);
  assert.equal(steps.has(step), true);
  set(2);
  assert.equal(steps.has(step), false);
  steps.undo();
  assert.equal(steps.has(step), true);
  for (const value of [2, 3, 4, 5]) set(value);
  while (steps.undo());
  assert.equal(at.value, 2);
  steps.clear();
  assert.deepEqual([steps.next(), steps.has(null)], [{ undo: null, redo: null }, false]);
  assert.equal(changes, 11);
});
