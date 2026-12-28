'use strict';

// Makes a PNG file smaller without changing a pixel: only the packing of its data is
// done again, never by way of a canvas, which would lose colors of 16 bits, colors
// under transparency and color profiles. Everything else in the file stays, also the
// other pictures of an animation. Pure.
//
//   pack(bytes)   a promise of the bytes of a smaller file, or of null when there is
//                 none, or when the file makes no sense
const PngPack = (function build() {
  const MAX_BYTES = 512 * 1024 * 1024; // Unpacked.
  const SAMPLES = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }; // By the kind of color.
  const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  // Where the pixels of each pass of an interlaced image are: [x, y, every x, every y].
  const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
  const PALETTE = 3;

  // { size, step, isSimple, passes: [{ rowBytes, rows }] }, or null.
  function layOut(bytes, header) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + header.start, 13);
    const [width, height] = [view.getUint32(0), view.getUint32(4)];
    const [depth, color, packing, filter, interlaced] = bytes.subarray(header.start + 8, header.end);
    if (!width || !height || !DEPTHS[color]?.includes(depth) || packing || filter || interlaced > 1) return null;
    const bits = SAMPLES[color] * depth;
    const passes = (interlaced ? PASSES : [[0, 0, 1, 1]])
      .map(([x, y, everyX, everyY]) => ({ across: Math.ceil((width - x) / everyX), rows: Math.ceil((height - y) / everyY) }))
      .filter(({ across, rows }) => across > 0 && rows > 0)
      .map(({ across, rows }) => ({ rowBytes: Math.ceil((across * bits) / 8), rows }));
    const size = passes.reduce((sum, { rowBytes, rows }) => sum + (rowBytes + 1) * rows, 0);
    return size <= MAX_BYTES ? { size, step: Math.max(1, bits >> 3), isSimple: color === PALETTE || depth < 8, passes } : null;
  }

  // Exactly `size` bytes, or null.
  async function inflate(pieces, size) {
    const reader = new Blob(pieces).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const data = new Uint8Array(size);
    for (let at = 0; ; ) {
      const { done, value } = await reader.read();
      if (done) return at === size ? data : null;
      if (at + value.length > size) {
        await reader.cancel();
        return null;
      }
      data.set(value, at);
      at += value.length;
    }
  }

  // Which of left, above and above left is nearest to what they suggest.
  function nearest(left, up, corner) {
    const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
    return a <= b && a <= c ? left : b <= c ? up : corner;
  }

  // Calls work(at, rowBytes, isFirst) for each row; `at` is where its filter stands.
  function eachRow({ passes }, work) {
    let at = 0;
    for (const { rowBytes, rows } of passes) {
      for (let y = 0; y < rows; y++, at += rowBytes + 1) if (work(at, rowBytes, y === 0) === false) return false;
    }
    return true;
  }

  // Turns differences back into samples, in place. False when a filter is unknown.
  function undoFilters(data, layout) {
    const { step } = layout;
    return eachRow(layout, (at, rowBytes, isFirst) => {
      const kind = data[at];
      if (kind > 4) return false;
      data[at] = 0;
      const above = rowBytes + 1;
      for (let i = at + 1, x = 0; x < rowBytes && kind; i++, x++) {
        const left = x >= step ? data[i - step] : 0;
        const up = isFirst ? 0 : data[i - above];
        if (kind === 1) data[i] += left;
        else if (kind === 2) data[i] += up;
        else if (kind === 3) data[i] += (left + up) >> 1;
        else data[i] += nearest(left, up, x >= step && !isFirst ? data[i - above - step] : 0);
      }
      return true;
    });
  }

  // For each row the filter whose differences are smallest, the usual rule for photos.
  function chooseFilters(data, layout) {
    const { step } = layout;
    const result = new Uint8Array(data.length);
    const longest = Math.max(...layout.passes.map(({ rowBytes }) => rowBytes));
    const tries = Array.from({ length: 5 }, () => new Uint8Array(longest));
    const [none, sub, over, average, paeth] = tries;
    eachRow(layout, (at, rowBytes, isFirst) => {
      const sums = [0, 0, 0, 0, 0];
      const above = rowBytes + 1;
      for (let i = at + 1, x = 0; x < rowBytes; i++, x++) {
        const value = data[i];
        const left = x >= step ? data[i - step] : 0;
        const up = isFirst ? 0 : data[i - above];
        none[x] = value;
        sub[x] = value - left;
        over[x] = value - up;
        average[x] = value - ((left + up) >> 1);
        paeth[x] = value - nearest(left, up, x >= step && !isFirst ? data[i - above - step] : 0);
        for (let kind = 0; kind < 5; kind++) {
          const difference = tries[kind][x];
          sums[kind] += difference < 128 ? difference : 256 - difference;
        }
      }
      const best = sums.indexOf(Math.min(...sums));
      result[at] = best;
      result.set(tries[best].subarray(0, rowBytes), at + 1);
    });
    return result;
  }

  async function deflate(data) {
    return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  }

  // The file with other pixel data in the place of the old.
  function withData(bytes, parts, packed) {
    const [first, last] = [parts.find(({ id }) => id === 'IDAT'), parts.findLast(({ id }) => id === 'IDAT')];
    const [before, after] = [bytes.subarray(0, first.start - 8), bytes.subarray(last.end + 4)];
    const result = new Uint8Array(before.length + packed.length + 12 + after.length);
    result.set(before);
    const at = before.length;
    const view = new DataView(result.buffer);
    view.setUint32(at, packed.length);
    result.set([0x49, 0x44, 0x41, 0x54], at + 4);
    result.set(packed, at + 8);
    view.setUint32(at + 8 + packed.length, Zip.crc32(result.subarray(at + 4, at + 8 + packed.length)));
    result.set(after, at + packed.length + 12);
    return result;
  }

  async function pack(bytes) {
    if (typeof CompressionStream === 'undefined') return null;
    const parts = Formats.parts(bytes, 'png');
    const [first, last] = [parts.findIndex(({ id }) => id === 'IDAT'), parts.findLastIndex(({ id }) => id === 'IDAT')];
    const content = parts.slice(first, last + 1);
    if (parts[0]?.id !== 'IHDR' || parts[0].end - parts[0].start !== 13 || parts.at(-1).id !== 'IEND') return null;
    if (first < 0 || content.some(({ id }) => id !== 'IDAT')) return null;
    const layout = layOut(bytes, parts[0]);
    // Packed data unpacks to at most about a thousand times its size.
    if (!layout || layout.size > content.reduce((sum, { start, end }) => sum + end - start, 0) * 1100) return null;
    let data;
    try {
      data = await inflate(content.map(({ start, end }) => bytes.subarray(start, end)), layout.size);
    } catch {
      return null; // Damaged.
    }
    if (!data) return null;
    // With the filters it has, with none, and with those that suit each row.
    let best = await deflate(data);
    if (!undoFilters(data, layout)) return null;
    const consider = (packed) => {
      if (packed.length < best.length) best = packed;
    };
    consider(await deflate(data));
    if (!layout.isSimple) consider(await deflate(chooseFilters(data, layout)));
    const result = withData(bytes, parts, best);
    return result.length < bytes.length ? result : null;
  }

  return { pack, source: `const PngPack = (${build})();` };
})();
