'use strict';

// What Inspect does with the details of photos on the page: compare, export, search, and
// say what stays.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { READING, REPORT, loadScripts } = require('../helpers.js');
const rich = require('./rich.js');
const I = require('./images.js');

const { EverythingView, Findings, Groups, PhotoCompare, PhotoExport, PhotoReader, RemovePanel } = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Labels', 'Pool', 'ToolParts', 'OwnChoices', ...READING, ...REPORT]);

async function read(name, bytes) {
  const file = new Blob([bytes]);
  const result = await PhotoReader.readHere(file);
  const { entries } = await PhotoReader.listHere(file);
  const findings = Findings.list(result.report, { hidden: result.hidden, thumbnails: result.previews });
  return { image: { name, folder: '', size: file.size, file }, result, entries, findings, place: null };
}
const photo = async (name = 'pier.jpg') => read(name, await rich.make('jpeg', { groups: rich.GROUPS }));

describe('comparing two photos', () => {
  const detail = (part, name, value) => ({ part, name, value });

  it('puts the same details beside each other, part by part, and marks what differs', () => {
    const rows = PhotoCompare.rows(
      [detail('File', 'Name', 'a'), detail('EXIF', 'Make', 'Lumen'), detail('EXIF', 'ISO', 200), detail('XMP', 'Word', 'x'), detail('XMP', 'Word', 'y')],
      [detail('File', 'Name', 'b'), detail('Text', 'Author', 'M'), detail('EXIF', 'ISO', '200'), detail('EXIF', 'Flash', 'On'), detail('XMP', 'Word', 'x')],
    );
    assert.deepEqual(rows.map(({ part, name, values, differs }) => [part, name, ...values, differs]), [
      ['File', 'Name', 'a', 'b', true], ['EXIF', 'Make', 'Lumen', null, true], ['EXIF', 'ISO', '200', '200', false], ['EXIF', 'Flash', null, 'On', true],
      ['XMP', 'Word', 'x', 'x', false], ['XMP', 'Word, number 2', 'y', null, true], ['Text', 'Author', null, 'M', true],
    ]);
  });

  it('takes the file, the findings, the camera and every entry', async () => {
    const { image, result, entries, findings } = await photo();
    const details = PhotoCompare.detailsOf(image, result, entries, findings);
    for (const part of ['File', 'What it reveals', 'Picture and camera', 'EXIF', 'XMP', 'IPTC']) assert.ok(details.some((each) => each.part === part), part);
    assert.ok(PhotoCompare.rows(details, details).every(({ differs }) => !differs));
  });
});

describe('exporting', () => {
  it('never lets a value run as a formula', () => {
    const cells = {
      plain: 'plain', 'a,b': '"a,b"', 'say "hi"': '"say ""hi"""', 'two\nlines': '"two\nlines"', '=1+1': "'=1+1", '+SUM(A1)': "'+SUM(A1)", '-2': "'-2", '@cmd': "'@cmd",
      '\tx': '"\'\tx"', '\r=x': '"\'\r\'=x"', '  =1': "'  =1", '=HYPERLINK("http://x","y")': '"\'=HYPERLINK(""http://x"",""y"")"', 'x;=cmd': '"x;\'=cmd"', 'x\n=cmd': '"x\n\'=cmd"', '\uff1d1': "'\uff1d1", 'a-b=c': 'a-b=c',
    };
    for (const [value, cell] of Object.entries(cells)) assert.equal(PhotoExport.cell(value), cell, JSON.stringify(value));
    assert.deepEqual([null, undefined, -33.5, 0].map(PhotoExport.cell), ['', '', '-33.5', '0'], 'numbers are none');
  });

  it('shows letters that can’t be seen by their numbers, in both kinds of files', async () => {
    assert.equal(PhotoExport.cell('a\u202eb'), 'a[U+202E]b');
    assert.equal(PhotoExport.cell('\u200b=1+1'), '[U+200B]=1+1');
    const { image, result } = await photo();
    const text = PhotoExport.json({ ...image, name: 'a\u202eb\u{e0041}.jpg' }, result, {});
    assert.ok(text.includes('a\\u202eb\\udb40\\udc41.jpg'));
    assert.ok(JSON.stringify(JSON.parse(text)).includes('a\u202eb\u{e0041}.jpg'), 'it means the same');
  });

  it('writes one row for each image, also for one that can’t be read', async () => {
    const one = await photo('=cmd|x.jpg');
    const csv = PhotoExport.csv([one, { image: { name: 'notes.txt', folder: 'old', size: 5 }, result: null, error: { message: 'No image, sorry.' } }]);
    assert.ok(csv.startsWith('\ufeffFile name,Folder,Format,'));
    const lines = csv.trimEnd().split('\r\n');
    assert.equal(lines.length, 3);
    assert.match(lines[1], /^'=cmd\|x\.jpg,,JPEG,\d+,\d+,\d+,High,46\.6032,7\.9087,/);
    for (const word of [rich.NAME, rich.SERIAL, rich.CAMERA]) assert.ok(lines[1].includes(word), word);
    assert.ok(lines[2].startsWith('notes.txt,old,,5,') && lines[2].endsWith('"No image, sorry."'));
  });

  it('writes all of one image as JSON', async () => {
    const { image, result, ...more } = await photo();
    const all = JSON.parse(PhotoExport.json(image, result, more));
    assert.equal(all.location.latitude, 46.6032);
    assert.equal(all.file.name, 'pier.jpg');
    assert.equal(all.entries.length, more.entries.length);
    assert.ok(all.findings.length && all.picture.width && all.entries.some(({ value }) => value.includes(rich.SERIAL)));
    assert.deepEqual(JSON.parse(PhotoExport.json(image, (await read('p', I.png())).result, {})).location, null);
    assert.deepEqual(['a.b.jpeg', 'x', '.png'].map(PhotoExport.fileName), ['a.b-details.json', 'x-details.json', 'image-details.json']);
  });
});

it('finds entries by all words, wherever they are', () => {
  const entries = [{ place: 'EXIF', name: 'Make', value: 'Lumen' }, { place: 'XMP', name: 'tiff:Make', value: 'LUMEN works' }, { place: 'IPTC', name: 'City', value: 'Vorrinhaven' }];
  const names = (text) => EverythingView.search(entries, text).map(({ name }) => name);
  assert.deepEqual(names(' lumen  make'), ['Make', 'tiff:Make']);
  assert.deepEqual(names('xmp lumen'), ['tiff:Make']);
  assert.deepEqual(names('haven'), ['City']);
  assert.deepEqual(names('.*'), []);
  assert.equal(names('  ').length, 3);
});

describe('the choice of what goes', () => {
  it('says what stays', () => {
    const { personal, all } = Groups.PRESETS;
    assert.equal(RemovePanel.stays(['location', 'names', 'camera'], personal), 'After this: camera and software stay.');
    assert.equal(RemovePanel.stays(Groups.KEYS, personal), 'After this: camera and software, and color profile stay.');
    assert.equal(RemovePanel.stays(Groups.KEYS, all), 'After this: color profile stays.');
    assert.equal(RemovePanel.stays(['location'], all), 'After this: nothing that was found of these kinds stays.');
    assert.equal(RemovePanel.stays([], []), 'None of these kinds was found in this image.');
  });

  it('has the level of the findings, or the usual one', async () => {
    assert.equal(RemovePanel.levels([]).previews, 'high');
    assert.equal(RemovePanel.levels([{ id: 'same-preview', level: 'info' }]).previews, 'info');
    assert.equal(RemovePanel.levels([{ id: 'places', level: 'high' }, { id: 'gps', level: 'medium' }]).location, 'high');
    const { findings } = await photo();
    const known = new Set(Object.keys(RemovePanel.levels([])));
    for (const { id, level } of findings.filter((finding) => finding.id !== 'profile')) assert.ok([...known].some((key) => RemovePanel.levels([{ id, level: 'x' }])[key] === 'x'), id);
    assert.ok(findings.length > 5);
  });

  it('counts the layout of a TIFF file as no text', async () => {
    const { groups } = await PhotoReader.readHere(new Blob([require('../helpers.js').readFixture('picture.tif')]));
    assert.deepEqual(groups, []);
  });
});
