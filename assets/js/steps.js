'use strict';

// What was done, in one order, to take it back and do it again. Pure.
//
//   create({ onChange, most })   returns { add, end, undo, redo, clear, has, next }
//   add({ text, image, undo, redo, group })   what was just done. `undo` and `redo`
//              are functions; `text` says what it was, and `image` which one it was
//              about, if any. Steps in a row with the same `group` are one, such as
//              all moves of a drag
//   end()      whatever comes next is a step of its own
//   undo(), redo()   do that, and return the step, or null when there is none
//   has(step)  whether it is the last one that was done
//   next()     { undo, redo }: the texts of what these would do, or null
const Steps = (() => {
  const MOST = 200;

  function create({ onChange = () => {}, most = MOST } = {}) {
    let done = [];
    let undone = [];
    let isOpen = false; // Whether the last one can go on.

    function add({ text, image = null, undo, redo, group = null }) {
      const last = done.at(-1);
      undone = [];
      if (isOpen && group !== null && last.group === group) Object.assign(last, { text, redo });
      else done = [...done, { text, image, undo, redo, group }].slice(-most);
      isOpen = true;
      onChange();
      return done.at(-1);
    }

    function end() {
      isOpen = false;
    }

    function go(from, to, way) {
      end();
      const step = from.pop() ?? null;
      if (!step) return null;
      to.push(step);
      step[way]();
      onChange();
      return step;
    }

    function clear() {
      [done, undone] = [[], []];
      end();
      onChange();
    }

    return {
      add, end, clear,
      undo: () => go(done, undone, 'undo'),
      redo: () => go(undone, done, 'redo'),
      has: (step) => step !== null && done.at(-1) === step,
      next: () => ({ undo: done.at(-1)?.text ?? null, redo: undone.at(-1)?.text ?? null }),
    };
  }

  return { create };
})();
