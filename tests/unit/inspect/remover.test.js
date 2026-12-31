'use strict';

// Removing details: each group, from each place, in each format that can be cleaned, and
// the check of every new file.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('./images.js');
const X = require('./rich.js');
const { files } = require('./real.js');
const { tracesIn } = require('./traces.js');
const { corpus } = require('./corpus.js');
const { FileInfo, Findings, Groups, HiddenData, Inventory, Remover, ExifEdit } = require('./reading.js');
const { loadScripts, readFixture } = require('../helpers.js');

const { Metadata, Cleaner } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Zip', 'Cleaner']);
const { J, P, W, T } = I;
const analyze = (bytes) => FileInfo.analyze(Uint8Array.from(bytes).buffer);
const hiddenIn = (bytes) => HiddenData.scanHidden(new Blob([bytes]));
const fails = (promise, code, message) => assert.rejects(promise, (error) => {
  assert.equal(error.code, code, error.stack);
  if (message) assert.match(error.message, message);
  return true;
});

// Neither reader of the app finds any of these groups, and the bytes don't have them.
async function assertGone(bytes, kind, groups, label) {
  const [report, hidden, short] = [await analyze(bytes), await hiddenIn(bytes), Metadata.read(bytes, kind)];
  assert.deepEqual(Inventory.found(report, hidden).filter((group) => groups.includes(group)), [], label);
  const seen = { location: short.hasLocation, camera: Boolean(short.make || short.model || short.software), dates: Boolean(short.date) };
  assert.deepEqual(Object.keys(seen).filter((group) => seen[group] && groups.includes(group)), [], label);
  const { entries } = await Inventory.list(bytes, kind);
  assert.deepEqual(entries.filter((entry) => Groups.goes(entry.groups, groups)), [], label);
  assert.deepEqual(tracesIn(bytes).filter((group) => groups.includes(group)), [], label);
}

describe('a photo with every detail in every place', () => {
  for (const kind of X.KINDS) {
    it(`${kind}: has them, for the readers and in its bytes`, async () => {
      const bytes = X.make(kind);
      const [report, hidden] = [await analyze(bytes), await hiddenIn(bytes)];
      // GIF has no EXIF and its color profile is not read.
      const all = kind === 'gif' ? X.GROUPS.filter((group) => group !== 'profile') : X.GROUPS;
      assert.deepEqual(Inventory.found(report, hidden), all);
      assert.deepEqual(Inventory.groupsOf((await Inventory.list(bytes, kind)).entries), X.GROUPS);
      assert.deepEqual(tracesIn(bytes).sort(), ['camera', 'dates', 'location', 'names', 'text', 'trailing']);
    });

    for (const le of [true, false]) {
      it(`${kind}: each group goes from all of them, ${le ? 'little' : 'big'} numbers first`, async () => {
        const bytes = X.make(kind, { le });
        const before = Uint8Array.from(bytes);
        for (const chosen of [...Groups.KEYS.map((key) => [key]), ...Object.values(Groups.PRESETS)]) {
          const { bytes: made } = await Remover.remove(bytes, chosen);
          assert.ok(made && made.length < bytes.length, `${chosen}`);
          await assertGone(made, kind, chosen, `${kind} ${chosen}`);
          // And nothing else that has a box, apart from what always goes along.
          const left = tracesIn(made);
          for (const group of ['camera', 'dates', 'location', 'names', 'text', 'trailing']) assert.equal(left.includes(group), !chosen.includes(group), `${kind}: ${group} after removing ${chosen}`);
          if (Groups.isAll(chosen)) assert.deepEqual(Findings.list(await analyze(made), { hidden: await hiddenIn(made) }).map(({ id }) => id), kind === 'gif' ? [] : ['profile']);
        }
        assert.deepEqual(bytes, before, 'the given bytes are not touched');
      });
    }
  }

  it('in one place alone, each group goes from there', async () => {
    for (const kind of X.KINDS) {
      for (const place of X.PLACES[kind]) {
        for (const group of X.GROUPS) {
          const bytes = X.make(kind, { places: [place] });
          const { bytes: made } = await Remover.remove(bytes, [group]);
          if (made) await assertGone(made, kind, [group], `${kind} ${place} ${group}`);
          else assert.deepEqual(Inventory.groupsOf((await Inventory.list(bytes, kind)).entries).includes(group), false, `${kind} ${place} ${group}`);
        }
      }
    }
  });
});

describe('the picture', () => {
  it('is the same to the last byte, and shown in the same way', async () => {
    for (const kind of X.KINDS) {
      const clean = X.plain[kind]();
      const { bytes } = await Remover.remove(X.make(kind, { groups: X.GROUPS.filter((group) => group !== 'profile') }), Groups.PRESETS.all);
      const [made, before] = [await analyze(bytes), await analyze(clean)];
      assert.deepEqual([made.width, made.height, made.animation], [before.width, before.height, before.animation]);
      if (kind === 'gif') assert.deepEqual(bytes, clean);
      if (kind !== 'gif') assert.equal(made.exif.orientation, 6);
      // What is left besides the turn and the resolution is the file it was made from.
      if (kind === 'jpeg') assert.ok(Buffer.from(bytes).includes(Buffer.from(clean.subarray(20))));
      if (kind === 'png') assert.ok(Buffer.from(bytes).includes(Buffer.from(clean.subarray(33))));
    }
  });

  it('of an animation keeps every frame, and a scan its place between others', async () => {
    const inner = W.chunksOf(X.plain.webp()).subarray(18);
    const frame = (...more) => W.anmf(64, 48, 100, I.concat(inner, more));
    const animated = W.riff([W.vp8x({ width: 64, height: 48, anim: true, exif: true }), W.anim(3), frame(), frame(W.chunk('NOTE', X.NAME)), W.chunk('EXIF', X.exif(['names']))]);
    const { bytes } = await Remover.remove(animated, ['names']);
    assert.equal((await analyze(bytes)).animation.frames, 2);
    assert.equal(tracesIn(bytes).includes('names'), false);

    // A comment between two scans of a progressive JPEG.
    const progressive = files.progressive();
    const scan = Buffer.from(progressive).indexOf(Buffer.from([0xff, 0xda]), Buffer.from(progressive).indexOf(Buffer.from([0xff, 0xda])) + 2);
    assert.ok(scan > 0);
    const { bytes: made } = await Remover.remove(I.concat(progressive.subarray(0, scan), J.com(X.NOTE), progressive.subarray(scan)), ['text']);
    assert.deepEqual(made, progressive);
  });

  it('is compared, so that a change of it is found', async () => {
    for (const kind of X.KINDS) {
      const bytes = X.make(kind, { groups: ['names', ...(kind === 'gif' ? ['trailing'] : [])] });
      const { bytes: made } = await Remover.remove(bytes, ['names']);
      await Remover.check(bytes, made, ['names']);
      const changed = Uint8Array.from(made);
      const at = { jpeg: made.length - 60, png: Buffer.from(made).indexOf('IDAT') + 20, webp: Buffer.from(made).indexOf('VP8 ') + 60, gif: Buffer.from(made).indexOf('PK') - 12 }[kind];
      changed[at] ^= 1;
      await fails(Remover.check(bytes, changed, ['names']), 'still-there', /could not be read like the original/);
    }
  });
});

describe('the check of the new file', () => {
  it('finds anything that is left, whatever says that it is gone', async () => {
    for (const kind of X.KINDS) {
      const bytes = X.make(kind);
      for (const group of Groups.KEYS) await fails(Remover.check(bytes, bytes, [group]), 'still-there', /still|also/);
    }
  });

  it('finds a name, a serial number or a position in what stays, and says where', async () => {
    const photo = (...segments) => I.injectJpeg(X.plain.jpeg(), segments);
    const owner = J.exif(X.exif(['names'], { notes: false }));
    await fails(Remover.remove(photo(owner, J.com(`Taken by ${X.NAME.toUpperCase()}!`)), ['names']), 'still-there', /“\(?c?\)? ?Mira Solenne” is also in “Comment”\. Tick “comments and other text” too\./);
    await fails(Remover.remove(photo(owner, J.com(`No. ${X.SERIAL}`)), ['names']), 'still-there', /“QX-7719-204” is also in/);
    await fails(Remover.remove(I.concat(photo(owner), 'by ', X.NAME), ['names']), 'still-there', /data after the end/);
    await fails(Remover.remove(photo(J.exif(X.exif(['location'])), J.com('at 46.6032, 7.9087')), ['location']), 'still-there', /^The location is also in “Comment”\./);
    // Ticking that as well makes it work. Other words that have the name in them are fine.
    assert.ok((await Remover.remove(photo(owner, J.com(X.NAME)), ['names', 'text'])).bytes);
    assert.ok((await Remover.remove(photo(owner, J.com('Miranda Solennedal, 46.6, 7.9')), ['names'])).bytes);
    // Some phones give their maker as the author.
    const brand = J.exif(I.tiff({ ifd0: [{ tag: 0x10f, type: T.ASCII, value: 'Lumen' }, { tag: 0x13b, type: T.ASCII, value: 'Lumen' }] }));
    assert.deepEqual((await analyze((await Remover.remove(photo(brand), ['names'])).bytes)).exif.fields, { make: 'Lumen' });
  });

  it('finds the IDs of the file in what stays, but not other words of its history', async () => {
    const photo = (...segments) => I.injectJpeg(X.plain.jpeg(), segments);
    const packet = J.xmp(X.xmp(['names']));
    for (const id of [X.IDS.document, X.IDS.instance, X.IDS.original, X.IDS.from, X.IDS.step, X.IDS.picture]) {
      await fails(Remover.remove(photo(packet, J.com(`made from ${id}`)), ['names']), 'still-there', /is also in “Comment”/);
    }
    await fails(Remover.remove(photo(J.photoshop({ iptc: X.iptc(['names']) }), J.com(X.IDS.iptc)), ['names']), 'still-there', /“doc-6620-41ff” is also in/);
    const { bytes } = await Remover.remove(photo(packet, J.com(`saved with ${X.PROGRAM}`)), ['names']);
    assert.deepEqual(tracesIn(bytes), ['camera']);
  });

  it('takes the program out of the history with the camera and software, and leaves the IDs', async () => {
    const photo = I.injectJpeg(X.plain.jpeg(), [J.xmp(X.xmp(['names', 'camera']))]);
    assert.deepEqual(tracesIn(photo), ['names', 'camera']);
    const { bytes } = await Remover.remove(photo, ['camera']);
    assert.deepEqual(tracesIn(bytes), ['names']);
    assert.ok(Object.values(X.IDS).filter((id) => id !== X.IDS.iptc).every((id) => Buffer.from(bytes).includes(id)));
  });

  it('finds a place in the photo or video after the end', async () => {
    const photo = I.injectJpeg(X.plain.jpeg(), [J.exif(X.exif(['location']))]);
    await fails(Remover.remove(I.concat(photo, X.make('jpeg', { groups: ['location'], places: ['exif'] })), ['location']), 'still-there', /Tick “data after the end” too/);
    await fails(Remover.remove(I.concat(photo, [0, 0, 0, 24], 'ftypmp42', new Uint8Array(30), '\xa9xyz+46.6032+007.9087/'), ['location']), 'still-there', /Tick “data after the end” too/);
    assert.ok((await Remover.remove(I.concat(photo, [0, 0, 0, 24], 'ftypmp42', new Uint8Array(30)), ['location'])).bytes);
  });
});

describe('files that are not changed', () => {
  it('have nothing of what was chosen', async () => {
    for (const kind of X.KINDS) {
      const bytes = X.make(kind, { groups: ['camera'] });
      for (const group of ['trailing', 'profile']) assert.deepEqual(await Remover.remove(bytes, [group]), { bytes: null, also: [] }, `${kind} ${group}`);
      const plain = X.make(kind, { groups: [], places: [] });
      for (const preset of Object.values(Groups.PRESETS)) assert.equal((await Remover.remove(plain, preset)).bytes, null, kind);
    }
  });

  it('are of formats that can’t be cleaned, which is said', async () => {
    for (const { name, data } of corpus().filter((file) => /^(?:tiff|heic|avif)/.test(file.name))) {
      await fails(Remover.remove(data, Groups.PRESETS.personal), 'left-out', /^Details can’t be removed from (?:TIFF|HEIC|AVIF) files\.$/);
      assert.equal(Remover.canClean(FileInfo.detectFormat(data)), false, name);
    }
    await fails(Remover.remove(I.bytes('not an image at all'), ['names']), 'left-out');
  });

  it('are damaged ones, which are refused', async () => {
    for (const kind of X.KINDS) {
      const bytes = X.make(kind, { groups: ['names', 'location'] });
      for (const part of [0.5, 0.9, 0.99]) await fails(Remover.remove(bytes.subarray(0, Math.floor(bytes.length * part)), ['names']), 'damaged', /^This file is damaged \(.+\)\. Changing it could make it worse, so it was left as it is\.$/);
    }
    await fails(Remover.remove(readFixture('truncated.jpg'), ['names']), 'damaged');
    const png = files.png();
    png[Buffer.from(png).indexOf('IDAT') + 9] ^= 1;
    await fails(Remover.remove(png, ['names']), 'damaged', /a part of it has changed/);
    await fails(Remover.remove(I.png({ before: [I.pngChunk('ABcD', 'needed')] }), ['names']), 'damaged');
  });
});

describe('damaged details in a sound file', () => {
  const broken = I.concat('II', [42, 0, 8, 0, 0, 0], [200, 0], new Uint8Array(30));

  it('EXIF data: single details are refused, and “All” removes it', async () => {
    const photo = I.injectJpeg(X.plain.jpeg(), [J.exif(broken)]);
    await fails(Remover.remove(photo, ['location']), 'damaged', /“All” removes all of it/);
    const { bytes, also } = await Remover.remove(photo, Groups.PRESETS.all);
    assert.equal(Buffer.from(bytes).includes('Exif'), false);
    assert.deepEqual(also, ['Damaged EXIF data']);
    // The turn of the picture stays, also when the directory after it is damaged.
    const turned = X.exif(['names'], { le: false });
    new DataView(turned.buffer).setUint32(Buffer.from(turned).indexOf(Buffer.from([0x87, 0x69])) + 8, 0xffffff);
    assert.throws(() => ExifEdit.list(turned));
    const { bytes: made } = await Remover.remove(I.injectJpeg(X.plain.jpeg(), [J.exif(turned)]), Groups.PRESETS.all);
    assert.deepEqual((await analyze(made)).exif.groups.flatMap(({ tags }) => tags.map(({ name }) => name)), ['Orientation']);
  });

  it('XMP and Photoshop data goes as a whole, with any personal detail', async () => {
    const parts = [J.xmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><dc:title>half'), I.jpegSeg(0xed, I.concat('Photoshop 3.0\0', '8BIM', [4, 4, 0, 0, 0, 0, 99, 99], 'cut'))];
    const photo = I.injectJpeg(X.plain.jpeg(), parts);
    const { bytes, also } = await Remover.remove(photo, ['location']);
    assert.deepEqual(bytes, X.plain.jpeg());
    assert.deepEqual(also, ['Damaged XMP data', 'Damaged Photoshop data']);
    assert.equal((await Remover.remove(photo, ['trailing'])).bytes, null);
  });
});

// The other tools remove hidden information with a smaller one, which is loaded first.
describe('cleaner.js and “All”', () => {
  const samples = [
    ...X.KINDS.filter((kind) => kind !== 'gif').flatMap((kind) => [X.make(kind), X.make(kind, { le: false }), ...X.PLACES[kind].map((place) => X.make(kind, { places: [place] }))].map((bytes) => [kind, bytes])),
    ...corpus().filter(({ name }) => /^(?:jpeg|png|webp)/.test(name)).map(({ name, data }) => [name.split('-')[0], data]),
    ...['jpeg', 'progressive', 'png', 'webp'].map((name) => [name === 'progressive' ? 'jpeg' : name, files[name]()]),
  ];

  it('each removes at least as much as the other', async () => {
    let compared = 0;
    for (const [kind, bytes] of samples) {
      const short = Cleaner.clean(bytes, kind);
      if (!short) continue;
      const { bytes: full } = await Remover.remove(bytes, Groups.PRESETS.all);
      const made = full ?? bytes;
      compared++;
      const all = Groups.PRESETS.all;
      await assertGone(short, kind, all, `cleaner.js, ${kind}`);
      await assertGone(made, kind, all, `All, ${kind}`);
      // What is left after one has nothing for the other.
      assert.equal((await Remover.remove(short, all)).bytes, null, kind);
      // The turn of the picture and its resolution are all that may be left.
      assert.ok(Cleaner.clean(made, kind).length >= made.length - 70, `${kind}: ${made.length} and ${Cleaner.clean(made, kind).length}`);
      assert.deepEqual(Metadata.kinds(Metadata.read(made, kind)), Metadata.kinds(Metadata.read(short, kind)));
      const isText = kind === 'png' && !Buffer.from(bytes).includes('eXIf');
      assert.equal(Metadata.read(made, kind).orientation, isText ? 1 : Metadata.read(bytes, kind).orientation);
    }
    assert.ok(compared > 25, String(compared));
  });
});

describe('pictures in the file that stay', () => {
  it('lose their own details, and are found where the file says', async () => {
    const { bytes } = await Remover.remove(X.make('jpeg'), ['names', 'location', 'text']);
    const report = await analyze(bytes);
    assert.deepEqual(report.thumbnails.map(({ source }) => source), ['EXIF', 'Photoshop']);
    assert.equal(report.multiPicture.length, 3);
    for (const { offset, size } of report.multiPicture.slice(1)) {
      const picture = bytes.subarray(offset, offset + size);
      assert.deepEqual([...picture.subarray(0, 3), ...picture.subarray(-2)], [0xff, 0xd8, 0xff, 0xff, 0xd9]);
      assert.equal((await analyze(picture)).exif.fields.model, X.CAMERA);
      assert.equal(tracesIn(picture).includes('names'), false);
    }
    assert.equal(report.multiPicture[0].size, report.multiPicture[1].offset, 'the first ends where the next one starts');
  });

  it('go with a list that is wrong, as nobody can find them', async () => {
    const photo = I.concat(I.injectJpeg(X.plain.jpeg(), [J.mpfIndex([[0x030000, 0, 0], [0, 5000, 90000]])]), X.smallJpeg(['names']));
    assert.equal((await analyze((await Remover.remove(photo, ['location'])).bytes)).multiPicture, null);
    await fails(Remover.remove(photo, ['names']), 'still-there', /Tick “data after the end” too/);
    const { bytes } = await Remover.remove(photo, Groups.PRESETS.personal);
    assert.deepEqual(bytes, X.plain.jpeg());
  });
});

it('names what goes along although it was not chosen', async () => {
  const { also } = await Remover.remove(X.make('jpeg', { places: ['exif', 'unknown'], groups: ['location', 'names', 'camera'] }), ['location']);
  assert.deepEqual(also, ['MakerNote', 'APP9 (Secret)']);
  assert.deepEqual((await Remover.remove(X.make('png', { places: ['text'], groups: ['names'] }), ['names'])).also, []);
  assert.ok(P);
});

it('offers no file when there are more names than can be looked for', async () => {
  const names = Array.from({ length: 20000 }, (_, i) => `<rdf:li>Name number ${i} is quite long</rdf:li>`).join('');
  const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Bag>${names}</rdf:Bag></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>`;
  const plain = X.plain.png();
  const texts = Array.from({ length: 1000 }, (_, i) => P.text(`Software${i}`, 'b'.repeat(1000)));
  const photo = I.concat(plain.subarray(0, 33), P.itxt('XML:com.adobe.xmp', xmp), ...texts, plain.subarray(33));
  await fails(Remover.remove(photo, ['names']), 'still-there', /more names and texts than can be checked/);
  assert.deepEqual((await Remover.remove(photo, Groups.PRESETS.all)).bytes, plain);
});
