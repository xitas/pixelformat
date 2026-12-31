'use strict';

// Every finding: its level and its words, with the real values.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('./images.js');
const HF = require('./heif.js');
const { corpus } = require('./corpus.js');
const { FileInfo, Findings, Geo, World } = require('./reading.js');

const { T, J, P } = I;
const analyze = (data) => FileInfo.analyze(Uint8Array.from(data).buffer);
const ascii = (tag, value) => ({ tag, type: T.ASCII, value });
const jpeg = (exif, ...segments) => I.jpeg([J.exif(I.tiff({ ifd0: [], ...exif })), ...segments, J.sof()]);
const NONE = { hidden: { trailing: null, unknown: [] }, thumbnails: [], place: null };
const list = async (file, checks) => Findings.list(await analyze(file), { ...NONE, ...checks });

// [level, title, text] of one finding, or undefined.
async function finding(id, file, checks) {
  const found = (await list(file, checks)).filter((each) => each.id === id);
  assert.ok(found.length < 2, id);
  return found[0] && [found[0].level, found[0].title, found[0].text];
}

const at = (latitude, longitude) => ({ gps: [ascii(1, 'N'), { tag: 2, type: T.RATIONAL, value: [[latitude * 10, 10], [0, 1], [0, 1]] }, ascii(3, 'E'), { tag: 4, type: T.RATIONAL, value: [[longitude * 10, 10], [0, 1], [0, 1]] }] });

describe('High', () => {
  it('the location: the country by the map, or the coordinates', async () => {
    const file = jpeg(at(46.6, 7.9));
    const text = async (checks) => (await finding('location', file, checks))[2];
    const place = Geo.countryAt(7.9, 46.6, Geo.decodeWorld(World));
    assert.deepEqual(await finding('location', file, { place }), ['high', 'Location', 'In Switzerland. Anyone with the file can look up the exact spot.']);
    assert.equal(await text({ place: { reason: 'near', country: { name: 'Portugal' } } }), 'Near Portugal. Anyone with the file can look up the exact spot.');
    assert.equal(await text({ place: { reason: 'sea', country: null } }), 'At 46.600000, 7.900000. Anyone with the file can look up the exact spot.');
    assert.equal(await text(), 'At 46.600000, 7.900000. Anyone with the file can look up the exact spot.');
    for (const name of ['Netherlands', 'United Kingdom', 'Philippines', 'Falkland Islands']) assert.match(await text({ place: { reason: 'inside', country: { name } } }), new RegExp(`^In the ${name}\\.`));
  });

  it('names and serial numbers, each value once', async () => {
    const names = [ascii(0x13b, 'Sam Sample'), ascii(0x8298, 'Example Studio')];
    const serials = [ascii(0xa431, 'LX-000000'), ascii(0xa435, 'L-1')];
    const owner = ascii(0xa430, 'Sam Sample');
    assert.deepEqual(await finding('names', jpeg({ exif: [owner, serials[0]] })), ['high', 'Names and serial numbers', 'Owner “Sam Sample”, camera LX-000000']);
    assert.deepEqual(await finding('names', jpeg({ ifd0: names, exif: [owner] })), ['high', 'Names', 'Owner “Sam Sample”, copyright “Example Studio”']);
    assert.deepEqual(await finding('names', jpeg({ exif: serials })), ['high', 'Serial numbers', 'Camera LX-000000, lens L-1']);
    assert.equal((await finding('names', I.jpeg([J.photoshop({ iptc: I.iim(I.IPTC_FIELDS) }), J.xmp(I.xmp({ rights: 'CC0' })), J.sof()])))[2], 'Creator “Ada Example”, rights “CC0”, creator “Ann Example”, credit “Example Agency”, and 1 more');
    assert.equal((await finding('names', I.png({ before: [P.text('Author', 'Bo Example'), P.text('Comment', 'hi')] })))[2], 'Author “Bo Example”');
  });

  it('the names of places', async () => {
    assert.deepEqual(await finding('places', I.jpeg([J.photoshop({ iptc: I.iim(I.IPTC_FIELDS) }), J.sof()])), ['high', 'Place names', 'Ribeira, Porto, Norte, Portugal']);
  });

  it('a small preview that differs from the picture', async () => {
    const file = I.jpeg([J.exif(I.cameraExif({ thumbnail: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9) })), J.sof()]);
    const seen = (same) => ({ thumbnails: [{ source: 'EXIF', same, score: 0 }] });
    assert.deepEqual(await finding('preview', file, seen(false)), ['high', 'An older version of the picture', 'The small preview inside the file differs from the picture. It may show what was cut off or covered later.']);
    assert.equal(await finding('same-preview', file, seen(false)), undefined);
    assert.deepEqual(await finding('same-preview', file, seen(true)), ['info', 'Small preview', 'It looks the same as the picture.']);
    assert.deepEqual(await finding('same-preview', file, seen(null)), ['info', 'Small preview', 'It could not be compared with the picture.']);
    assert.equal(await finding('preview', file, seen(null)), undefined);
  });
});

describe('Medium', () => {
  it('date and time', async () => {
    const taken = ascii(0x9003, '2026:06:21 18:42:10');
    assert.deepEqual(await finding('date', jpeg({ exif: [taken] })), ['medium', 'Date and time', '21 June 2026, 18:42:10']);
    assert.equal((await finding('date', jpeg({ exif: [taken, ascii(0x9011, '+02:00')] })))[2], '21 June 2026, 18:42:10 (UTC+02:00)');
    assert.equal((await finding('date', jpeg({ ifd0: [ascii(0x132, '2026:06:22 08:00:00')] })))[2], 'Last changed on 22 June 2026, 08:00:00');
    assert.equal((await finding('date', I.jpeg([J.xmp(I.xmp({ extra: '<x exif:DateTimeOriginal="2026-06-21T18:42"/>' })), J.sof()])))[2], '21 June 2026, 18:42');
    assert.equal((await finding('date', I.jpeg([J.photoshop({ iptc: I.iim(I.IPTC_FIELDS) }), J.sof()])))[2], '6 May 2024, 19:30:00 (UTC+01:00)');
  });

  it('camera and software', async () => {
    const [make, model, program] = [ascii(0x10f, 'Lumen'), ascii(0x110, 'X100'), ascii(0x131, 'Example Editor 1.0')];
    assert.deepEqual(await finding('camera', jpeg({ ifd0: [make, model, program] })), ['medium', 'Camera and software', 'Lumen X100, saved with Example Editor 1.0']);
    assert.deepEqual(await finding('camera', jpeg({ ifd0: [make, model] })), ['medium', 'Camera', 'Lumen X100']);
    assert.deepEqual(await finding('camera', jpeg({ ifd0: [program, ascii(0x13c, 'Desk 4')] })), ['medium', 'Software', 'Saved with Example Editor 1.0, on “Desk 4”']);
    assert.deepEqual(await finding('camera', jpeg({ exif: [ascii(0xa434, 'Lumen 23 mm')] })), ['medium', 'Camera', 'Lens Lumen 23 mm']);
    assert.equal((await finding('camera', jpeg({ ifd0: [make, program] }, J.xmp(I.xmp({ creatorTool: 'Other 2.0' })))))[2], 'Lumen, saved with Example Editor 1.0 and Other 2.0');
  });

  it('GPS data without a position, and notes of the camera', async () => {
    const gps = [{ tag: 6, type: T.RATIONAL, value: [[568, 1]] }, ascii(0x10, 'T'), { tag: 0x11, type: T.RATIONAL, value: [[90, 1]] }];
    assert.deepEqual(await finding('gps', jpeg({ gps })), ['medium', 'GPS data without a position', '568 m above sea level, direction 90° (true north)']);
    assert.equal(await finding('location', jpeg({ gps })), undefined);
    assert.deepEqual(await finding('maker-notes', jpeg({ exif: [{ tag: 0x927c, type: T.UNDEFINED, value: new Uint8Array(40) }] })), ['medium', 'Notes of the camera', 'This app can’t read them. They often have serial numbers.']);
  });

  it('comments and text, not longer than a line or two', async () => {
    const file = jpeg({ ifd0: [ascii(0x10e, 'At the lake')] }, J.com('Shot on a test rig'));
    assert.deepEqual(await finding('text', file), ['medium', 'Comments and text', 'Description “At the lake”, comment “Shot on a test rig”']);
    assert.equal((await finding('text', I.png({ before: [P.text('Source', 'a scan')] })))[2], 'Source “a scan”');
    assert.equal((await finding('text', jpeg({}, J.com(`${'long '.repeat(40)}\nend`))))[2], `Comment “${'long '.repeat(16).trim()}…”`);
    const many = await finding('text', I.jpeg([J.photoshop({ iptc: I.iim(I.IPTC_FIELDS) }), J.com('one'), J.com('two'), J.sof()]));
    assert.equal(many[2], 'Title “Harbour at dusk”, caption “Boats in the old harbour”, keywords “boats, harbour, evening”, instructions “Not for sale”, and 2 more');
    assert.equal(await finding('text', I.png({ before: [P.rawProfile('icc', [0, 0])] })), undefined);
  });

  it('IDs of the file and its history, wherever they are', async () => {
    const [TITLE, END] = ['Unique IDs and history', 'This can show which files belong together.'];
    const shared = (count) => `${count} that this picture can share with its copies and other versions`;
    assert.deepEqual(await finding('history', I.jpeg([J.xmp(I.xmp({ extra: I.XMP_HISTORY })), J.sof()])), ['info', TITLE, `${shared('3 IDs')}, and a history of 3 editing steps. ${END}`]);
    const id = ascii(0xa420, '5d0c7e11a94f4b0e');
    assert.deepEqual(await finding('history', jpeg({ exif: [id] })), ['info', TITLE, `${shared('1 ID')}. ${END}`]);
    // The same one in two places.
    const both = I.png({ before: [P.exif(I.tiff({ exif: [id] })), P.text('exif:ImageUniqueID', '5d0c7e11a94f4b0e')] });
    assert.equal((await finding('history', both))[2], `${shared('1 ID')}. ${END}`);
    const iptc = [[2, 187, 'doc-1'], [2, 231, 'opened, saved']];
    assert.equal((await finding('history', I.jpeg([J.photoshop({ iptc: I.iim(iptc) }), J.sof()])))[2], `${shared('1 ID')}, and a written history of what was done to it. ${END}`);
    assert.equal(await finding('history', jpeg({ ifd0: [ascii(0x10f, 'Lumen')] })), undefined);
  });

  it('more pictures, data after the end and unknown parts', async () => {
    const file = I.jpeg([J.mpfIndex([[0x030000, 5000, 0], [0x000000, 2048, 6000]]), J.sof()]);
    assert.deepEqual(await finding('pictures', file), ['medium', 'More pictures in the file', 'Unspecified image (often a depth or gain map), 2.0 KB']);
    const trailing = (type, size = 3000) => ({ hidden: { trailing: { offset: 9, size, type }, unknown: [] } });
    assert.deepEqual(await finding('trailing', file, trailing('ZIP archive')), ['medium', 'Data after the end of the picture', '3.0 KB, by its first bytes: ZIP archive. Most programs that show the picture ignore it.']);
    assert.equal(await finding('trailing', file, trailing('zero bytes (padding)')), undefined);
    assert.deepEqual(await finding('padding', file, trailing('zero bytes (padding)', 10)), ['info', 'Empty bytes after the end of the picture', '10 bytes of zeros.']);
    assert.deepEqual(await finding('unknown', file, { hidden: { trailing: null, unknown: [{ name: 'APP4 (Meta)', count: 1, size: 20 }] } }), ['medium', 'Unknown parts', 'APP4 (Meta), 20 bytes. They can hold anything.']);
  });
});

describe('the whole list', () => {
  it('without personal details: only Info, and no promise', async () => {
    const findings = await list(I.png({ before: [P.iccp('n', I.icc())] }));
    assert.deepEqual(findings, [{ level: 'info', id: 'profile', title: 'Color profile', text: '“Example Test RGB”. It tells how to show the colors.' }]);
    assert.equal(Findings.counts(findings), '');
    assert.equal(Findings.spoken(findings), 'No personal details found in the usual places');
    assert.match(Findings.NO_GUARANTEE, /no guarantee/);
  });

  it('High first, then Medium and Info, and how many', async () => {
    const findings = await list(I.jpeg([J.exif(I.cameraExif()), ...J.icc(I.icc(), 1), J.sof()]));
    assert.deepEqual(findings.map(({ id }) => id), ['location', 'names', 'date', 'camera', 'maker-notes', 'text', 'profile']);
    assert.equal(Findings.counts(findings), '2 High, 4 Medium');
    assert.equal(Findings.spoken(findings), '2 high, 4 medium findings');
    assert.equal(Findings.spoken(findings.slice(0, 1)), '1 high finding');
  });

  it('says when a part could not be read', async () => {
    const { hidden } = NONE;
    assert.equal(Findings.isPartlyRead(await analyze(I.png()), { hidden }), false);
    assert.equal(Findings.isPartlyRead(await analyze(I.png()), { hidden: null }), true);
    assert.equal(Findings.isPartlyRead(await analyze(I.png().subarray(0, 60)), { hidden }), true);
  });

  it('has words for every file, and calls none of them safe', async () => {
    const files = [...corpus().map(({ data }) => data), HF.cameraHeic()];
    let seen = 0;
    for (const file of files) {
      const findings = await list(file).catch(() => []);
      for (const { level, title, text } of findings) {
        seen++;
        assert.ok(level in Findings.LEVELS && title && text.length < 500, text);
        assert.doesNotMatch(`${title} ${text}`, /undefined|null|NaN|\[object|\bsafe/i);
        assert.match(text, /^[^a-z]/, text);
      }
    }
    assert.ok(seen > 60, String(seen));
    assert.doesNotMatch(Findings.NOTHING_FOUND + Findings.NO_GUARANTEE, /\bsafe/i);
  });
});
