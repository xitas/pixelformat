'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Folders } = loadScripts(['Folders']);

// Entries as browsers give them: a folder tells what it holds in pieces.
const file = (name) => ({ name, isDirectory: false, file: (resolve, reject) => (name === 'locked.png' ? reject(new Error('locked')) : resolve({ name })) });
function folder(name, ...content) {
  return {
    name,
    isDirectory: true,
    createReader() {
      const left = [...content];
      return { readEntries: (resolve, reject) => (name === 'secret' ? reject(new Error('refused')) : resolve(left.splice(0, 2))) };
    },
  };
}
const look = async ({ name }) => (name.endsWith('.png') ? { type: 'png', pixels: 5 } : { type: null, pixels: 0 });
const pathsOf = (items) => items.map((item) => `${item.folder}/${item.file?.name}`);

test('reads folders and their subfolders, in the order of the names', async () => {
  const tree = folder('trip', file('10.png'), folder('b', file('x.png')), file('9.png'), folder('a', folder('deep', file('y.png'))), file('.DS_Store'), folder('.git', file('z.png')), file('Thumbs.db'));
  const { items, skipped, isOver } = await Folders.pick(Folders.walk([tree, file('one.png')]), { look, room: 100 });
  assert.deepEqual(pathsOf(items), ['/one.png', 'trip/9.png', 'trip/10.png', 'trip/a/deep/y.png', 'trip/b/x.png']);
  assert.deepEqual([skipped, isOver, items[0].pixels], [0, false, 5]);
});

test('counts the files that are no images or can’t be read', async () => {
  const tree = folder('trip', file('a.txt'), file('b.png'), file('locked.png'), folder('secret'));
  const { items, skipped } = await Folders.pick(Folders.walk([tree]), { look, room: 100 });
  assert.deepEqual([pathsOf(items), skipped], [['trip/b.png'], 3]);
});

test('stops at the limit, also in a folder without an end', async () => {
  const many = Array.from({ length: 40 }, (_, i) => file(`${i}.png`));
  const pick = async (room) => {
    const { items, isOver } = await Folders.pick(Folders.walk([folder('many', ...many)]), { look, room });
    return [items.length, isOver];
  };
  assert.deepEqual([await pick(39), await pick(40)], [[39, true], [40, false]]);
  const endless = folder('loop', file('a.png'));
  const { createReader } = endless;
  endless.createReader = () => {
    let isFirst = true;
    return { readEntries: (resolve) => (isFirst ? createReader().readEntries((some) => resolve([...some, endless])) : resolve([]), (isFirst = false)) };
  };
  assert.equal((await Folders.pick(Folders.walk([endless]), { look, room: 1000 })).items.length, 32);
});

test('takes the paths of a file picker', async () => {
  const files = ['trip/a/x.png', 'trip/.hidden/y.png', 'trip/z.txt'].map((path) => ({ name: path.split('/').at(-1), webkitRelativePath: path }));
  const { items, skipped } = await Folders.pick(Folders.fromPicker(files), { look, room: 9 });
  assert.deepEqual([pathsOf(items), skipped], [['trip/a/x.png'], 1]);
});
