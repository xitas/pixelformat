'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Undo } = loadScripts(['Undo']);

function start(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const shown = [];
  const undone = [];
  const undo = Undo.create((text) => shown.push(text));
  return { undo, shown, undone, offer: (text) => undo.show(text, () => undone.push(text)), wait: (ms) => t.mock.timers.tick(ms) };
}

test('can be used once, within ten seconds', (t) => {
  const { undo, shown, undone, offer, wait } = start(t);
  offer('a');
  wait(9_999);
  undo.use();
  undo.use();
  assert.deepEqual([shown, undone], [['a', null], ['a']]);
  offer('b');
  wait(10_000);
  undo.use();
  assert.deepEqual([shown, undone], [['a', null, 'b', null], ['a']]);
});

test('tells when an offer ends without being used', (t) => {
  const { undo, wait } = start(t);
  const ends = [];
  const show = (text) => undo.show(text, () => ends.push(`${text} used`), () => ends.push(text));
  show('a');
  wait(10_000);
  show('b');
  show('c');
  undo.use();
  show('d');
  undo.drop();
  undo.drop();
  assert.deepEqual(ends, ['a', 'b', 'c used', 'd']);
});

test('the time stands still while the message is pointed at or focused', (t) => {
  const { undo, shown, offer, wait } = start(t);
  offer('a');
  wait(6_000);
  undo.hold('pointer', true);
  undo.hold('focus', true);
  wait(60_000);
  undo.hold('pointer', false);
  wait(60_000);
  assert.deepEqual(shown, ['a']);
  undo.hold('focus', false);
  wait(3_999);
  assert.deepEqual(shown, ['a']);
  wait(1);
  assert.deepEqual(shown, ['a', null]);
});

test('a new offer takes the place of the one before, with its full time', (t) => {
  const { undo, shown, undone, offer, wait } = start(t);
  offer('a');
  wait(9_000);
  offer('b');
  wait(9_000);
  undo.use();
  assert.deepEqual([shown, undone], [['a', 'b', null], ['b']]);
  offer('c');
  undo.hold('focus', true);
  undo.drop();
  undo.use();
  offer('d'); // Not held by what held the one before.
  wait(10_000);
  assert.deepEqual([shown.slice(3), undone], [['c', null, 'd', null], ['b']]);
});
