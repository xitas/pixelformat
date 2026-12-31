'use strict';

// Compares with ExifTool, another reader of hidden information: what it finds after a
// group was removed. It comes with "npm install", for this test only.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const X = require('../unit/inspect/rich.js');
const { Groups, Remover } = require('../unit/inspect/reading.js');

const EXTENSION = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };
// Names of tags that tell something of each group.
const TAGS = {
  location: /^(?!GPSVersionID).*(?:GPS|City|Country|Sub-?location|Province)/i,
  names: /Serial|Owner|Artist|Copyright|Creator$|By-line|Credit|Photographer|PersonInImage|RegionName|XPAuthor|(?:Document|Instance|Unique)ID$|^DerivedFrom|^History/i,
  dates: /DateTimeOriginal|CreateDate|ModifyDate|DateCreated|TimeCreated|SubSecTime|OffsetTime/i,
  camera: /^(?:Make|(?:Camera)?Model(?:Name)?|Software|HostComputer|LensModel|CreatorTool|OriginatingProgram|HistorySoftwareAgent)$/i,
  text: /UserComment|ImageDescription|^Title$|Headline|Subject|Keywords|Caption|XPComment|^Comment$/i,
  previews: /ThumbnailImage|PreviewImage|MPImage|ThumbnailLength/i,
  profile: /^Profile(?:Description|Copyright|CMMType)$/,
};
const ID_TAGS = ['DocumentID', 'InstanceID', 'OriginalDocumentID', 'DerivedFromInstanceID', 'DerivedFromDocumentID', 'HistoryAction', 'HistoryInstanceID', 'ImageUniqueID'];

// On Windows a program of its own, elsewhere a script that runs with perl.
function run(...options) {
  let result;
  try {
    const main = require.resolve('exiftool-vendored');
    const file = require(require.resolve(`exiftool-vendored.${process.platform === 'win32' ? 'exe' : 'pl'}`, { paths: [main] }));
    result = process.platform === 'win32' ? spawnSync(file, options, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) : spawnSync('perl', [file, ...options], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    assert.fail(`ExifTool is missing. Run "npm install", with optional packages. (${error.message})`);
  }
  assert.equal(result.status, 0, `ExifTool doesn’t run: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
}

async function without(bytes, keys, name) {
  let made;
  try {
    made = await Remover.remove(bytes, keys);
  } catch (error) {
    assert.fail(`${name}, without ${keys}: no file was made. ${error.message}`);
  }
  assert.ok(made.bytes, `${name}, without ${keys}: nothing was removed`);
  return made.bytes;
}

describe('ExifTool', () => {
  it('finds nothing of a group that was removed', async (t) => {
    t.diagnostic(`ExifTool ${run('-ver').trim()}`);
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'removed-'));
    try {
      const chosen = [[], ...Object.keys(TAGS).map((key) => [key]), ...Object.values(Groups.PRESETS), Groups.KEYS];
      for (const kind of X.KINDS) for (const [i, keys] of chosen.entries()) {
        const name = `${kind}-${i}.${EXTENSION[kind]}`;
        const bytes = X.make(kind, { groups: X.GROUPS.filter((group) => group !== 'trailing') });
        fs.writeFileSync(path.join(folder, name), keys.length ? await without(bytes, keys, name) : bytes);
      }
      const all = JSON.parse(run('-j', '-a', '-u', '-G0:4', '-ee', folder));
      assert.equal(all.length, X.KINDS.length * chosen.length);
      for (const each of all) {
        const name = path.basename(each.SourceFile);
        const keys = chosen[Number(name.match(/-(\d+)\./)[1])];
        // A color profile has a copyright and a maker of its own, which stay with it.
        const isOfProfile = (tag) => tag.startsWith('ICC_Profile:');
        const tags = Object.keys(each).filter((tag) => !/^(?:File|ExifTool|SourceFile)\b/.test(tag) || /Comment$/.test(tag)).map((tag) => [tag.replace(/^.*:/, ''), isOfProfile(tag)]);
        const found = Object.keys(TAGS).filter((key) => tags.some(([tag, isProfile]) => (key === 'profile' || !isProfile || keys.includes('profile')) && TAGS[key].test(tag)));
        if (!keys.length) {
          assert.deepEqual(found, Object.keys(TAGS), `${name}: all groups are there at first`);
          assert.deepEqual(ID_TAGS.filter((id) => !tags.some(([tag]) => tag === id)), [], `${name}: IDs at first`);
        }
        const left = found.filter((key) => keys.includes(key)).map((key) => `${key}: ${Object.keys(each).filter((tag) => TAGS[key].test(tag.replace(/^.*:/, '')))}`);
        assert.deepEqual(left, [], `${name}, without ${keys}`);
      }
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
