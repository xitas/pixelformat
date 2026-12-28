'use strict';

// Keyboard shortcuts, and the list of them. Those that are letters, digits or signs
// can be turned off, as some people speak to their computer or press keys by
// accident. Only undo and redo have Ctrl or ⌘, which otherwise belong to browsers and
// screen readers, as Alt does.
const Shortcuts = (() => {
  const LETTERS = { a: 'add', d: 'download', 0: 'zoom-fit', 1: 'zoom-1', 2: 'zoom-2', '?': 'help' };
  // Where another control has the focus, it needs these itself.
  const OTHERS = { ArrowLeft: 'previous', ArrowRight: 'next', Delete: 'remove' };

  const LIST = [
    ['Previous or next image', '←', '→'],
    ['First or last image, in the row of images', 'Home', 'End'],
    ['Add images', 'A'],
    ['Paste an image', 'Ctrl+V'],
    ['Download this image', 'D'],
    ['Download all', 'Shift+D'],
    ['Zoom: fit, 100% or 200%', '0', '1', '2'],
    ['Remove this image', 'Delete'],
    ['Move the divider, when it is focused', '←', '→'],
    ['This list', '?'],
    ['Close a dialog or menu', 'Esc'],
  ];
  const MAC = { Ctrl: '⌘', Shift: '⇧', Alt: '⌥', Delete: '⌫' };

  // The name of what a key does, or null. `event` is that of a pressed key;
  // `isTyping`, `isMoving` and `isInDialog` tell what has the focus: a field, a
  // control that uses the arrow keys, a dialog or menu. Pure.
  // Undo and redo are left to fields that are typed in, which have their own.
  function historyOf({ key, code, ctrlKey, metaKey, shiftKey, altKey, isComposing, defaultPrevented }) {
    if (ctrlKey === metaKey || altKey || isComposing || defaultPrevented) return null;
    const letter = /^[a-z]$/i.test(key) ? key.toLowerCase() : { KeyZ: 'z', KeyY: 'y' }[code];
    return letter === 'z' ? (shiftKey ? 'redo' : 'undo') : letter === 'y' && !shiftKey ? 'redo' : null;
  }

  function actionOf(event, { isMac = false, hasLetters = true, isTyping = false, isMoving = false, isInDialog = false } = {}) {
    if (isTyping || isInDialog) return null;
    if (event.ctrlKey || event.metaKey) return historyOf(event);
    if (event.altKey || event.isComposing || event.defaultPrevented) return null;
    if (Object.hasOwn(OTHERS, event.key)) return event.shiftKey || (isMoving && event.key !== 'Delete') ? null : OTHERS[event.key];
    if (isMac && event.key === 'Backspace' && !event.shiftKey) return 'remove';
    if (!hasLetters || event.repeat) return null;
    // Keyboards for other scripts have the letters in the same places.
    const key = /^[^\x00-\x7f]$/.test(event.key) && /^Key[A-Z]$/.test(event.code) ? event.code.at(-1) : event.key;
    const letter = key.length === 1 ? key.toLowerCase() : '';
    if (letter === 'd' && event.shiftKey) return 'download-all';
    // On some keyboards the digits and "?" need Shift.
    if (event.shiftKey && /[a-z]/.test(letter)) return null;
    return Object.hasOwn(LETTERS, letter) ? LETTERS[letter] : null;
  }

  // ===== On the page =====

  const isMac = () => /Mac|iP/.test(navigator.platform);

  function focusOf(target) {
    const is = (selector) => target instanceof Element && target.closest(selector) !== null;
    return {
      isTyping: is('textarea, select, [contenteditable], input:not([type="range"], [type="radio"], [type="checkbox"], [type="color"])'),
      isMoving: is('input, [role="slider"], .compare-scroll[tabindex="0"], #strip'),
      isInDialog: is('dialog, .menu') || document.querySelector('dialog[open]') !== null,
    };
  }

  // onAction(name) does what a key stands for. hasLetters() tells whether single
  // letters are turned on.
  function start({ onAction, hasLetters }) {
    document.addEventListener('keydown', (event) => {
      const action = actionOf(event, { isMac: isMac(), hasLetters: hasLetters(), ...focusOf(event.target) });
      if (action && onAction(action) !== false) event.preventDefault();
    });
  }

  // `more` has the rows of the open tool, as those of LIST.
  function table(more = []) {
    const { make } = Dom;
    const keysOf = (text, names) => text.split('+').flatMap((key, i) => [...(i ? [' + '] : []), make('kbd', {}, names[key] ?? key)]);
    const cell = (all, names = {}) => make('td', {}, ...all.flatMap((text, i) => [...(i ? [' or '] : []), make('span', { class: 'keys' }, ...keysOf(text, names))]));
    const head = make('tr', {}, ...['Action', 'Windows and Linux', 'Mac'].map((text) => make('th', { scope: 'col' }, text)));
    const rows = [...LIST, ...more].map(([action, ...keys]) => make('tr', {}, make('th', { scope: 'row' }, action), cell(keys), cell(keys, MAC)));
    return make('table', { class: 'shortcuts' }, make('thead', {}, head), make('tbody', {}, ...rows));
  }

  return { actionOf, start, table };
})();
