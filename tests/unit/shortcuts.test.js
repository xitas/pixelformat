'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Shortcuts } = loadScripts(['Shortcuts']);
const press = (key, event = {}, focus = {}) => Shortcuts.actionOf({ key, code: '', ...event }, focus);

test('knows the keys, on a Mac as well', () => {
  const keys = { ArrowLeft: 'previous', ArrowRight: 'next', a: 'add', A: 'add', d: 'download', 0: 'zoom-fit', 1: 'zoom-1', 2: 'zoom-2', '?': 'help', Delete: 'remove', Backspace: null, x: null, Escape: null, Enter: null, constructor: null };
  for (const [key, action] of Object.entries(keys)) assert.equal(press(key), action, key);
  assert.equal(press('D', { shiftKey: true }), 'download-all');
  assert.equal(press('A', { shiftKey: true }), null);
  assert.equal(press('?', { shiftKey: true }), 'help');
  assert.equal(press('1', { shiftKey: true }), 'zoom-1', 'French keyboards need Shift for digits');
  assert.equal(press('Backspace', {}, { isMac: true }), 'remove');
  assert.equal(press('в', { code: 'KeyD' }), 'download', 'the same place on other keyboards');
});

test('leaves keys to browsers, screen readers and other controls', () => {
  for (const key of ['ArrowLeft', 'a', 'd', '0', '?', 'Delete']) {
    for (const held of ['ctrlKey', 'altKey', 'metaKey', 'isComposing', 'defaultPrevented']) assert.equal(press(key, { [held]: true }), null, `${held} ${key}`);
    for (const place of ['isTyping', 'isInDialog']) assert.equal(press(key, {}, { [place]: true }), null, `${place} ${key}`);
  }
  assert.equal(press('ArrowLeft', { shiftKey: true }), null);
  assert.deepEqual(['ArrowLeft', 'd', 'Delete'].map((key) => press(key, {}, { isMoving: true })), [null, 'download', 'remove']);
  assert.deepEqual(['ArrowLeft', 'd'].map((key) => press(key, { repeat: true })), ['previous', null], 'holding a key saves no pile of files');
});

test('undoes and redoes with Ctrl or ⌘, but not in fields', () => {
  for (const held of ['ctrlKey', 'metaKey']) {
    const cases = [['z', {}, 'undo'], ['Z', { shiftKey: true }, 'redo'], ['y', {}, 'redo'], ['я', { code: 'KeyZ' }, 'undo'], ['Y', { shiftKey: true }, null], ['z', { altKey: true }, null], ['z', { isComposing: true }, null], ['x', {}, null], ['Delete', {}, null]];
    for (const [key, event, action] of cases) assert.equal(press(key, { [held]: true, ...event }), action, `${held} ${key}`);
    // Where Y and Z have changed places, the letter counts.
    assert.equal(press('z', { [held]: true, code: 'KeyY' }), 'undo');
    for (const place of ['isTyping', 'isInDialog']) assert.equal(press('z', { [held]: true }, { [place]: true }), null, place);
    assert.equal(press('z', { [held]: true, repeat: true }, { isMoving: true, hasLetters: false }), 'undo');
  }
  assert.deepEqual([press('z'), press('z', { ctrlKey: true, metaKey: true })], [null, null]);
});

test('letters, digits and signs can be turned off', () => {
  assert.deepEqual(['a', 'd', '1', '?', 'ArrowRight', 'Delete'].map((key) => press(key, {}, { hasLetters: false })), [null, null, null, null, 'next', 'remove']);
});
