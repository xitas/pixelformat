'use strict';

// Removing details from random made-up photos: any groups in any places, and damaged
// files. Whatever is offered as a new file must have nothing of what was removed, by the
// readers of the app and by a search of its bytes, and the same picture.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../unit/inspect/images.js');
const X = require('../unit/inspect/rich.js');
const { tracesIn } = require('../unit/inspect/traces.js');
const { corpus } = require('../unit/inspect/corpus.js');
const { FileInfo, Formats, Groups, HiddenData, Inventory, PhotoParts, Remover } = require('../unit/inspect/reading.js');
const { loadScripts } = require('../unit/helpers.js');

const { Metadata, Cleaner } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Zip', 'Cleaner']);
const SEED = Number(process.env.SEED ?? Date.now() % 1e9);
const TRACED = ['location', 'names', 'dates', 'camera', 'text', 'trailing'];

async function groupsIn(bytes, kind) {
  const report = await FileInfo.analyze(Uint8Array.from(bytes).buffer);
  const hidden = await HiddenData.scanHidden(new Blob([bytes]));
  const short = Metadata.read(bytes, kind);
  return new Set([
    ...Inventory.found(report, hidden), ...Inventory.groupsOf((await Inventory.list(bytes, kind)).entries),
    ...(short.hasLocation ? ['location'] : []), ...(short.make || short.model || short.software ? ['camera'] : []), ...(short.date ? ['dates'] : []),
  ]);
}

const some = (random, all) => all.filter(() => random() < 0.5);

describe('removing details', () => {
  it(`removes any groups from any places (SEED=${SEED})`, { timeout: 120000 }, async (t) => {
    const random = I.rng(SEED);
    const counts = { changed: 0, unchanged: 0 };
    for (let i = 0; i < 1500; i++) {
      const kind = X.KINDS[i % 4];
      const [groups, places] = [some(random, X.GROUPS), some(random, X.PLACES[kind])];
      let chosen = some(random, Groups.KEYS);
      if (i % 7 === 0) chosen = Groups.PRESETS.all;
      if (!chosen.length) chosen = ['names'];
      const bytes = X.make(kind, { groups, places, le: random() < 0.5 });
      const label = `#${i} ${kind}: ${groups} in ${places}, without ${chosen}`;
      let made;
      try {
        made = (await Remover.remove(bytes, chosen)).bytes;
      } catch (error) {
        assert.fail(`${label}: ${error.message}`);
      }
      counts[made ? 'changed' : 'unchanged']++;
      const left = await groupsIn(made ?? bytes, kind);
      assert.deepEqual(chosen.filter((key) => left.has(key)), [], label);
      const traces = tracesIn(made ?? bytes);
      assert.deepEqual(traces.filter((key) => chosen.includes(key)), [], label);
      // Notes of the camera go along, and nothing else that has a box.
      const before = tracesIn(bytes);
      assert.deepEqual(TRACED.filter((key) => groups.includes(key) && before.includes(key) && !chosen.includes(key) && !traces.includes(key) && ownPlaces(kind, places, key)), [], label);
      if (kind !== 'gif' && Groups.PRESETS.all.every((key) => chosen.includes(key))) assert.ok(Cleaner.clean(made ?? bytes, kind).length >= (made ?? bytes).length - 120, label);
    }
    t.diagnostic(JSON.stringify(counts));
    assert.ok(counts.changed > 1000);
  });

  it(`damaged files are refused, or cleaned like others (SEED=${SEED})`, { timeout: 120000 }, async (t) => {
    const seeds = [...X.KINDS.flatMap((kind) => [X.make(kind), X.make(kind, { places: X.PLACES[kind].slice(0, 2) })]), ...corpus().filter(({ data }) => PhotoParts.KINDS.includes(FileInfo.detectFormat(data))).map(({ data }) => data)];
    const counts = { cleaned: 0, unchanged: 0 };
    for (const [n, seed] of seeds.entries()) {
      for (let i = 0; i < 90; i++) {
        const damaged = I.mutate(seed, SEED + n * 7919 + i * 104729);
        const chosen = [Groups.PRESETS.personal, Groups.PRESETS.all, ['names'], ['location']][i % 4];
        const label = `file ${n}, #${i}, without ${chosen}`;
        let made;
        try {
          made = (await Remover.remove(damaged, chosen)).bytes;
        } catch (error) {
          assert.ok(error instanceof Formats.ImageError, `${label}: ${error.stack}`);
          counts[error.code] = (counts[error.code] ?? 0) + 1;
          continue;
        }
        counts[made ? 'cleaned' : 'unchanged']++;
        const kind = FileInfo.detectFormat(made ?? damaged);
        const left = await groupsIn(made ?? damaged, kind);
        assert.deepEqual(chosen.filter((key) => left.has(key)), [], label);
        if (made) assert.equal((await Remover.remove(made, chosen)).bytes, null, `${label}: a second time finds nothing more`);
      }
    }
    t.diagnostic(JSON.stringify(counts));
    assert.ok(counts.cleaned > 300 && counts.damaged > 300, JSON.stringify(counts));
  });
});

// Whether one of these places can have a group without others.
function ownPlaces(kind, places, key) {
  if (key === 'trailing') return true;
  const own = { jpeg: ['exif', 'xmp', 'photoshop'], png: ['exif', 'xmp', 'raw-exif', 'raw-xmp', 'raw-iptc', 'raw-8bim'], webp: ['exif', 'xmp'], gif: ['xmp'] }[kind];
  return places.some((place) => own.includes(place));
}
