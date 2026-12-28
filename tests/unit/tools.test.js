'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const load = (...more) => loadScripts(['SvgFile', 'Formats', 'Names', 'Zip', 'Labels', 'Metadata', 'Images', 'Queue', 'Tools', ...more]);
const dummy = (id = 'echo') => ({
  id,
  name: 'Echo',
  settingsPanel: () => ({ node: {}, settings: { times: 2 } }),
  process: async (image, { times }) => ({ blob: new Blob([(await image.file.text()).repeat(times)]), name: `${times}-${image.name}` }),
  describeResult: (image, { blob }) => ({ label: `${blob.size} bytes`, spoken: `${image.name} repeated` }),
});

test('each tool has an address, and all others lead to the first tool', () => {
  const { Tools } = load();
  for (const id of ['convert', 'compress']) Tools.register(dummy(id));
  assert.deepEqual(Tools.resolve('#compress'), { id: 'compress', missing: null });
  for (const hash of ['', '#', '#convert', '#nothing', '#Convert', '#constructor']) assert.deepEqual(Tools.resolve(hash), { id: 'convert', missing: null }, hash);
  const { id, missing } = Tools.resolve('#resize');
  assert.deepEqual([id, missing.name], ['convert', 'Resize & Crop']);
});

test('an address without a tool can lead to the one used last', () => {
  const { Tools } = load();
  for (const id of ['convert', 'compress']) Tools.register(dummy(id));
  for (const hash of ['', '#', '#nothing', '#resize']) assert.equal(Tools.resolve(hash, 'compress').id, 'compress', hash);
  assert.equal(Tools.resolve('#convert', 'compress').id, 'convert');
  // What is saved can be damaged, or from a version with other tools.
  for (const last of [null, 'resize', 'constructor', '', 7, {}, ['compress']]) assert.equal(Tools.resolve('', last).id, 'convert', JSON.stringify(last));
});

test('the row has the planned tools, with a reason for those that are not there', () => {
  const { Tools } = load();
  Tools.register(dummy('convert'));
  assert.deepEqual(Tools.row().map(({ id, isReady }) => [id, isReady]), [['convert', true], ['compress', false], ['resize', false], ['inspect', false]]);
  for (const { isReady, reason } of Tools.row()) assert.equal(reason === null, isReady);
  assert.match(Tools.row()[1].reason, /^Compress is not available yet/);
});

test('refuses tools that lack a part or take the id of another', () => {
  const { Tools } = load();
  Tools.register(dummy());
  assert.throws(() => Tools.register(dummy()), /already/);
  assert.throws(() => Tools.register({ ...dummy('x'), process: undefined }), /process/);
  assert.throws(() => Tools.register(dummy('No good')), /id/);
});

// The page test in browser/convert.spec.js shows the same tool in the real page.
test('a new tool works with the shared parts as they are', async () => {
  const { Tools, Images, Queue, Labels, Downloads } = load('Downloads');
  let told = 0;
  Tools.onRegister(() => told++);
  Tools.register(dummy());
  assert.equal(told, 1);
  assert.deepEqual(Tools.row().at(-1), { id: 'echo', name: 'Echo', isReady: true, reason: null });
  const tool = Tools.get(Tools.resolve('#echo').id);

  const images = Images.create();
  images.add([{ file: new File(['ab'], 'a.txt'), folder: 'notes' }, { file: new File(['abc'], 'b.txt') }]);
  const queue = Queue.create({ process: tool.process });
  queue.setImages(images.all(), images.chosen().id);
  queue.setSettings(tool.settingsPanel().settings);
  queue.setActive(true);
  await queue.whenDone();
  const { files, leftOut } = Downloads.plan(images.all(), queue.entry);
  assert.deepEqual([files.map(({ name, blob }) => [name, blob.size]), leftOut], [[['notes/2-a.txt', 4], ['2-b.txt', 6]], []]);
  assert.equal(Labels.totals(images.all().map(({ id, size }) => ({ state: 'done', before: size, after: queue.entry(id).result.blob.size }))), '2 images · 5 bytes → 10 bytes');
  assert.equal(tool.describeResult(images.chosen(), queue.entry(images.chosen().id).result).label, '4 bytes');
});

test('says which images are not in the ZIP file', () => {
  const { Downloads } = load('Downloads');
  const states = { 1: { state: 'done', result: { name: 'a-small.webp', nameInZip: 'a.webp', blob: 'A' } }, 2: { state: 'failed' }, 3: { state: 'failed' } };
  const plan = Downloads.plan([{ id: 1, name: 'a.png' }, { id: 2, name: 'b.txt' }, { id: 3, name: 'c.txt' }, { id: 4, name: 'd.png' }], (id) => states[id]);
  assert.deepEqual(plan, { files: [{ name: 'a.webp', blob: 'A' }], leftOut: ['b.txt', 'c.txt'], undone: 1 });
  assert.equal(Downloads.report(plan), '1 image saved in a ZIP file. Left out: b.txt and c.txt. Not done yet: 1.');
  const many = Array.from({ length: 7 }, (_, i) => `${i}`);
  assert.equal(Downloads.report({ files: [1, 2], leftOut: many }), '2 images saved in a ZIP file. Left out: 0, 1, 2, 3, 4 and 2 more.');
  assert.equal(Downloads.report({ files: [], leftOut: ['b'] }), 'None of the images could be saved.');
});
