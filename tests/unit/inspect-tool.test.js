'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, FILES, READING, REPORT, loadScripts } = require('./helpers.js');

const BASE = ['SvgFile', 'Formats', 'Metadata', 'Labels', 'Tools'];
const at = (address) => {
  const { protocol, hostname } = new URL(address);
  return { protocol, hostname };
};

test('Inspect is offered on this computer only, until it is released', () => {
  const load = (address) => loadScripts([...BASE, 'InspectTool'], { window: { location: at(address) } });
  const isReady = (address) => load(address).Tools.row().find(({ id }) => id === 'inspect').isReady;
  for (const address of ['http://localhost:8617/pixelstudio/', 'http://127.0.0.1:8618/', 'file:///C:/pixelstudio/index.html']) assert.equal(isReady(address), true, address);
  for (const address of ['https://xitas.github.io/pixelstudio/', 'http://localhost.example/', 'https://127.0.0.1.example/', 'http://192.168.1.7:8617/']) assert.equal(isReady(address), false, address);
  const { InspectTool } = loadScripts([...BASE, 'InspectTool']);
  assert.equal(InspectTool.isOffered(undefined), false);
});

test('it loads its code in the order it is needed, and all of it is kept offline', () => {
  const { InspectTool, SwCore } = loadScripts([...BASE, 'InspectTool', 'SwCore']);
  const addresses = [...READING, ...REPORT].map((name) => `assets/js/${FILES[name]}`);
  assert.deepEqual([...InspectTool.CODE, InspectTool.WORLD].sort(), [...addresses].sort());
  assert.deepEqual(InspectTool.CODE, addresses.filter((address) => address !== InspectTool.WORLD), 'the order that all tests load it in');
  const kept = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'sw-core.js'), 'utf8');
  for (const address of [...InspectTool.CODE, InspectTool.WORLD, InspectTool.STYLE]) assert.ok(kept.includes(`'${address}'`), address);
  assert.ok(SwCore);
});

test('it says what was read in the line below the name, on the tiles and of all images', async () => {
  const { InspectView, MapView } = loadScripts([...BASE, 'ToolParts', 'OwnChoices', ...READING, ...REPORT]);
  const report = (more = {}) => ({ kind: 'jpeg', format: 'JPEG', width: 6000, height: 4000, exif: null, gps: null, xmp: null, iptc: null, icc: null, text: [], thumbnails: [], encoding: [], warnings: [], multiPicture: null, ...more });
  const result = (more) => ({ report: report(more), hidden: { trailing: null, unknown: [] }, previews: [] });
  const image = { name: 'lake.jpg', type: 'jpeg', size: 8_412_345, sides: { width: 40, height: 30 } };
  const there = result({ gps: { latitude: 46.6, longitude: 7.9, coordinates: '46.600000, 7.900000' } });

  assert.equal(InspectView.about(image, there), 'JPEG · 6000 × 4000 pixels · 8.4 MB');
  assert.equal(InspectView.about(image, null), 'JPEG · 40 × 30 pixels · 8.4 MB');
  assert.deepEqual(InspectView.describeResult(image, there), { label: '', spoken: 'lake.jpg, 1 high finding', announced: '1 high finding', badge: 'high' });
  assert.deepEqual(InspectView.describeResult(image, result()), { label: '', spoken: 'lake.jpg, No personal details found in the usual places', announced: 'No personal details found in the usual places', badge: null });

  const [done, plain, failed, waiting] = [{ state: 'done', result: there }, { state: 'done', result: result() }, { state: 'failed' }, { state: 'waiting' }];
  assert.equal(InspectView.totals([done, plain, done]), '3 images · 2 with a location');
  assert.equal(InspectView.totals([plain]), '1 image');
  assert.equal(InspectView.totals([done, failed, { state: 'left-out' }, waiting]), '3 of 4 read · 1 failed · 1 left out · 1 with a location');

  const many = { number: 3, count: 12 };
  const phone = loadScripts([...BASE, 'ToolParts', 'OwnChoices', ...READING, ...REPORT], { window: { matchMedia: () => ({ matches: true }) } });
  assert.equal(phone.InspectView.about(image, there, many), 'JPEG · 8.4 MB · 3 of 12');
  assert.equal(phone.InspectView.about(image, there), 'JPEG · 8.4 MB');
  assert.equal(InspectView.about(image, there, many), 'JPEG · 6000 × 4000 pixels · 8.4 MB');

  const country = { name: 'Portugal' };
  assert.equal(MapView.placeText({ reason: 'inside', country }, 268), 'Portugal, by the map in this app. The camera pointed west (268°).');
  assert.equal(MapView.placeText({ reason: 'near', country }, 350), 'Near Portugal, by the map in this app. The camera pointed north (350°).');
  assert.equal(MapView.placeText({ reason: 'sea', country: null }), 'At sea, or between countries.');
});
