'use strict';

// Compares with ExifTool, another reader of hidden information, where it is installed:
// what it finds after a group was removed. Without it, this is skipped and says so. Set
// EXIFTOOL to the script, which runs with perl, if it is not a command.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const X = require('../unit/inspect/rich.js');
const { Groups, Remover } = require('../unit/inspect/reading.js');

const [command, before] = process.env.EXIFTOOL ? ['perl', [process.env.EXIFTOOL]] : ['exiftool', []];
const isThere = spawnSync(command, [...before, '-ver'], { encoding: 'utf8' }).status === 0;
const EXTENSION = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };
// Names of tags that tell something of each group.
const TAGS = {
  location: /^(?!GPSVersionID).*(?:GPS|City|Country|Sub-?location|Province)/i,
  names: /Serial|Owner|Artist|Copyright|Creator$|By-line|Credit|Photographer|PersonInImage|RegionName|XPAuthor/i,
  dates: /DateTimeOriginal|CreateDate|ModifyDate|DateCreated|TimeCreated|SubSecTime|OffsetTime/i,
  camera: /^(?:Make|(?:Camera)?Model(?:Name)?|Software|HostComputer|LensModel|CreatorTool|OriginatingProgram)$/i,
  text: /UserComment|ImageDescription|^Title$|Headline|Subject|Keywords|Caption|XPComment|^Comment$/i,
  previews: /ThumbnailImage|PreviewImage|MPImage|ThumbnailLength/i,
};

describe('ExifTool', { skip: isThere ? false : 'ExifTool is not installed, so nothing is compared with it (install it, or set EXIFTOOL)' }, () => {
  it('finds nothing of a group that was removed', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'removed-'));
    try {
      const chosen = [[], ...Object.keys(TAGS).map((key) => [key]), ...Object.values(Groups.PRESETS)];
      for (const kind of X.KINDS) for (const [i, keys] of chosen.entries()) {
        const bytes = X.make(kind, { groups: X.GROUPS.filter((group) => group !== 'trailing') });
        fs.writeFileSync(path.join(folder, `${kind}-${i}.${EXTENSION[kind]}`), keys.length ? (await Remover.remove(bytes, keys)).bytes ?? bytes : bytes);
      }
      const { stdout } = spawnSync(command, [...before, '-j', '-a', '-u', '-G4', '-ee', folder], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const all = JSON.parse(stdout);
      assert.equal(all.length, X.KINDS.length * chosen.length);
      for (const each of all) {
        const name = path.basename(each.SourceFile);
        const keys = chosen[Number(name.match(/-(\d+)\./)[1])];
        const tags = Object.keys(each).filter((tag) => !/File(?:Modify|Access|Create|Inode)/.test(tag)).map((tag) => tag.replace(/^.*:/, ''));
        const found = Object.keys(TAGS).filter((key) => tags.some((tag) => TAGS[key].test(tag)));
        if (!keys.length) assert.ok(found.length >= 4, `${name}: ${found}`);
        assert.deepEqual(found.filter((key) => keys.includes(key)), [], name);
      }
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
