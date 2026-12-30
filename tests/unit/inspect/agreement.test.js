'use strict';

// Two parts of the app read hidden information: metadata.js, for a short line in every
// tool, and the reading code of Inspect. They have to say the same about a file.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const I = require('./images.js');
const { corpus } = require('./corpus.js');
const { FileInfo, Findings } = require('./reading.js');
const { ROOT, loadScripts, readFixture } = require('../helpers.js');

const { Metadata } = loadScripts(['SvgFile', 'Formats', 'Metadata']);
const { T, J, P, W } = I;
const text = (tag, value) => ({ tag, type: T.ASCII, value });

const place = (latitude, north, longitude, east) => [text(1, north), { tag: 2, type: T.RATIONAL, value: latitude }, text(3, east), { tag: 4, type: T.RATIONAL, value: longitude }];
const XMP = '<exif:GPSLatitude>46,36.0N</exif:GPSLatitude><exif:GPSLongitude>7,54,0E</exif:GPSLongitude><tiff:Make>Lumen</tiff:Make><tiff:Model>X100</tiff:Model><exif:DateTimeOriginal>2026-06-21T18:42:10</exif:DateTimeOriginal>';
const EXIF = {
  everything: { ifd0: [text(0x10f, 'Lumen'), text(0x110, 'X100'), text(0x131, 'Example Editor 1.0'), text(0x132, '2026:06:22 08:00:00')], exif: [text(0x9003, '2026:06:21 18:42:10')], gps: place([[46, 1], [36, 1], [0, 1]], 'N', [[7, 1], [54, 1], [0, 1]], 'E') },
  'south and west': { gps: place([[33, 1], [51, 1], [30, 1]], 'S', [[151, 1], [12, 1], [36, 1]], 'W') },
  'a position that is no number': { ifd0: [text(0x10f, 'Lumen')], gps: place([[0, 0], [0, 0], [0, 0]], 'N', [[0, 0], [0, 0], [0, 0]], 'E') },
  'a position outside the world': { gps: place([[91, 1], [0, 1], [0, 1]], 'N', [[7, 1], [0, 1], [0, 1]], 'E') },
  'only a height': { gps: [{ tag: 6, type: T.RATIONAL, value: [[568, 1]] }] },
  'only the date of the last change': { ifd0: [text(0x132, '2026:06:22 08:00:00')] },
  'a date without a time': { exif: [text(0x9003, '2026:06:21')] },
  'a clock that was never set': { ifd0: [text(0x132, '0000:00:00 00:00:00')], exif: [text(0x9003, '    :  :     :  :  ')] },
  'a name in Latin-1': { ifd0: [text(0x10f, 'Lumi\xe8re'), text(0x131, 'Caf\xe9')] },
  nothing: { ifd0: [] },
};

function files() {
  const all = corpus().filter(({ name }) => !name.startsWith('bad-')).map(({ name, data }) => [name, data]);
  for (const name of fs.readdirSync(path.join(ROOT, 'tests', 'fixtures'))) all.push([name, readFixture(name)]);
  for (const [name, content] of Object.entries(EXIF)) {
    for (const le of [true, false]) {
      const exif = I.tiff({ ...content, le });
      all.push([`JPEG with ${name}`, I.jpeg([J.exif(exif), J.sof()])], [`PNG with ${name}`, I.png({ before: [P.exif(exif)] })], [`WebP with ${name}`, W.riff([W.vp8x({ width: 5, height: 5, exif: true }), W.vp8(5, 5), W.chunk('EXIF', exif)])], [`TIFF with ${name}`, exif]);
    }
  }
  const xmp = I.xmp({ extra: XMP });
  all.push(['JPEG with XMP', I.jpeg([J.xmp(xmp), J.exif(I.tiff(EXIF.nothing)), J.sof()])], ['PNG with XMP', I.png({ before: [P.itxt('XML:com.adobe.xmp', xmp)] })]);
  all.push(['JPEG with half a position in XMP', I.jpeg([J.xmp(I.xmp({ extra: '<exif:GPSLatitude>46,36.0N</exif:GPSLatitude>' })), J.sof()])]);
  return all;
}

// What Inspect knows, in the form of metadata.js.
function inFull({ exif, gps, xmp }) {
  const fields = exif?.fields ?? {};
  const inXmp = (key) => xmp?.fields.find((field) => field.key === key)?.value;
  const date = fields.dateTaken ?? fields.dateModified ?? inXmp('exif:DateTimeOriginal') ?? inXmp('photoshop:DateCreated');
  return {
    hasLocation: Boolean(gps?.coordinates),
    make: fields.make ?? inXmp('tiff:Make') ?? null,
    model: fields.model ?? inXmp('tiff:Model') ?? null,
    date: date?.replace('T', ' ').slice(0, 19).replace(/ \(.*$/, '') ?? null,
    software: fields.software ?? inXmp('xmp:CreatorTool') ?? null,
  };
}

describe('metadata.js and the report of Inspect', () => {
  it('say the same of location, camera, date and software', async () => {
    const seen = { hasLocation: 0, make: 0, date: 0, software: 0 };
    for (const [name, bytes] of files()) {
      const type = FileInfo.detectFormat(bytes);
      if (!['jpeg', 'png', 'webp', 'tiff'].includes(type)) continue;
      const full = await FileInfo.analyze(Uint8Array.from(bytes).buffer);
      const { hasLocation, position, make, model, date, software } = Metadata.read(bytes, type);
      assert.deepEqual({ hasLocation, make, model, date, software }, inFull(full), name);
      if (position) assert.deepEqual([position.latitude.toFixed(5), position.longitude.toFixed(5)], [full.gps.latitude.toFixed(5), full.gps.longitude.toFixed(5)], name);
      // The same kinds are in the list of findings.
      const ids = Findings.list(full).map(({ id }) => id);
      assert.deepEqual([ids.includes('location'), date !== null && !ids.includes('date'), Boolean(make || model || software) && !ids.includes('camera')], [hasLocation, false, false], name);
      for (const key of Object.keys(seen)) if ({ hasLocation, make, date, software }[key]) seen[key]++;
    }
    for (const [key, count] of Object.entries(seen)) assert.ok(count > 10, `${key}: ${count}`);
  });

  it('a position in XMP has a place on the map', async () => {
    const { gps } = await FileInfo.analyze(I.jpeg([J.xmp(I.xmp({ extra: XMP })), J.sof()]).buffer);
    assert.deepEqual(gps, { latitude: 46.6, longitude: 7.9, latitudeDms: '46° 36′ 0.00″ N', longitudeDms: '7° 54′ 0.00″ E', coordinates: '46.600000, 7.900000' });
  });
});
