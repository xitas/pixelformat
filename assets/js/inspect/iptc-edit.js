'use strict';

// Lists the entries of IPTC fields and of the data of Photoshop, and makes these without
// some of them. What stays is copied byte for byte.
//
//   list(bytes)            [{ name, value, groups }] of IPTC fields
//   remove(bytes, chosen)  { bytes, isChanged }: without what goes with these Groups, or
//                          with `bytes` null when nothing is left
//   resources(bytes)       the resources of Photoshop, [{ id, name, content, whole }]
//   resource(id, content)  the bytes of one
// All fail with an Error where the data is damaged.
const IptcEdit = (function build() {
  const NAMES = {
    0x03ed: 'Resolution', 0x03f3: 'Print flags', 0x0404: 'IPTC', 0x0406: 'JPEG quality', 0x0409: 'Small preview', 0x040a: 'Copyright flag', 0x040b: 'Web address',
    0x040c: 'Small preview', 0x040d: 'Angle of the light', 0x040f: 'Color profile', 0x0411: 'Untagged profile', 0x0419: 'Height of the light', 0x041a: 'Slices', 0x0421: 'Version',
    0x0422: 'EXIF', 0x0424: 'XMP', 0x0425: 'Check of the IPTC data', 0x2710: 'Print flags',
  };

  function damaged(what) {
    throw new Error(`damaged Photoshop data (${what})`);
  }

  function fields(bytes) {
    const { datasets, damaged: reason, skipped } = Iptc.readDatasets(bytes);
    if (reason || skipped) damaged(reason ?? 'too many fields');
    return datasets.map((set) => ({ id: Iptc.idOf(set), content: bytes.subarray(set.dataStart, set.end), whole: bytes.subarray(set.start, set.end) }));
  }

  function list(bytes) {
    const { datasets } = Iptc.readDatasets(bytes);
    const isUtf8 = Iptc.isUtf8(bytes, datasets);
    return fields(bytes).map(({ id, content }) => {
      const isText = Bytes.isPrintable(content) || (!content.includes(0) && content.length > 1);
      const value = id === '1:90' ? (isUtf8 ? 'UTF-8' : 'Latin-1') : isText ? Bytes.cleanText((isUtf8 ? Bytes.utf8 : Bytes.latin1).decode(content)) : Exif.genericValue(content);
      return { name: Iptc.NAMES[id] ?? `Field ${id}`, value, groups: Groups.iptc(id) };
    });
  }

  function join(pieces) {
    const all = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0));
    let at = 0;
    for (const piece of pieces) {
      all.set(piece, at);
      at += piece.length;
    }
    return all;
  }

  function remove(bytes, chosen) {
    const all = fields(bytes);
    const kept = all.filter(({ id }) => !Groups.goes(Groups.iptc(id), chosen));
    if (kept.every(({ id }) => Groups.iptc(id).includes('keep')) && (kept.length < all.length || Groups.isAll(chosen))) return { bytes: null, isChanged: true };
    if (kept.length === all.length) return { bytes, isChanged: false };
    return { bytes: join(kept.map(({ whole }) => whole)), isChanged: true };
  }

  function resources(bytes) {
    const { resources: found, damaged: reason } = Iptc.readResources(bytes);
    if (reason) damaged(reason);
    return found.map(({ id, start, dataStart, dataEnd, end }) => {
      const label = Bytes.cleanText(Bytes.latin1.decode(bytes.subarray(start + 7, start + 7 + bytes[start + 6])));
      return { id, name: NAMES[id] ?? `Resource 0x${id.toString(16).toUpperCase().padStart(4, '0')}`, label, content: bytes.subarray(dataStart, dataEnd), whole: bytes.subarray(start, end) };
    });
  }

  function resource(id, content) {
    const { length } = content;
    const head = Uint8Array.of(0x38, 0x42, 0x49, 0x4d, id >> 8, id & 255, 0, 0, length >>> 24, (length >>> 16) & 255, (length >>> 8) & 255, length & 255);
    return join([head, content, new Uint8Array(length & 1)]);
  }

  return { list, remove, resources, resource, join, source: `const IptcEdit = (${build})();` };
})();
