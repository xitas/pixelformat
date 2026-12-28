'use strict';

// Reads and writes the pixel data of PNG files, never by way of a canvas, which would
// lose colors of 16 bits, colors under transparency and color profiles. Pure.
//
//   pack(bytes)   the same file with its data packed better. Not a pixel changes, and
//                 everything else stays, also the other pictures of an animation. A
//                 promise of the bytes of a smaller file, or of null when there is
//                 none, or when the file makes no sense
//   read(bytes)   a promise of { width, height, data, isGray }: RGBA with one byte each,
//                 as the values are in the file. Null for 16 bits, animations, huge ones
//                 and files that make no sense
//   index(bytes, { width, height, palette, indices, isThorough })   a promise of the
//                 file with these pixels in its place: `palette` is RGBA, with 256 colors
//                 at most. `isThorough` also tries differences between rows, which take
//                 longer and help only regular pictures
//   write(bytes, { width, height, data, isGray })       the same with RGBA. `isGray`
//                 when all are gray, and are to be saved so
//                 Both keep the color profile and the like
//   estimate({ width, height, data, isGray })   a promise of about how many bytes these
//                 pixels take without loss, from some of the rows
const PngPack = (function build() {
  const MAX_BYTES = 512 * 1024 * 1024; // Unpacked.
  const SAMPLES = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }; // By the kind of color.
  const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  // Where the pixels of each pass of an interlaced image are: [x, y, every x, every y].
  const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
  const PALETTE = 3;
  // What is about the old pixel data only.
  const OLD = ['IHDR', 'PLTE', 'tRNS', 'sBIT', 'bKGD', 'hIST', 'sPLT', 'IDAT', 'IEND'];

  // { width, height, depth, color, size, step, isSimple, passes: [{ x, y, everyX, everyY,
  // across, rows, rowBytes }] }, or null.
  function layOut(bytes, header) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + header.start, 13);
    const [width, height] = [view.getUint32(0), view.getUint32(4)];
    const [depth, color, packing, filter, interlaced] = bytes.subarray(header.start + 8, header.end);
    if (!width || !height || !DEPTHS[color]?.includes(depth) || packing || filter || interlaced > 1) return null;
    const bits = SAMPLES[color] * depth;
    const passes = (interlaced ? PASSES : [[0, 0, 1, 1]])
      .map(([x, y, everyX, everyY]) => ({ x, y, everyX, everyY, across: Math.ceil((width - x) / everyX), rows: Math.ceil((height - y) / everyY) }))
      .filter(({ across, rows }) => across > 0 && rows > 0)
      .map((pass) => ({ ...pass, rowBytes: Math.ceil((pass.across * bits) / 8) }));
    const size = passes.reduce((sum, { rowBytes, rows }) => sum + (rowBytes + 1) * rows, 0);
    return size <= MAX_BYTES ? { width, height, depth, color, size, step: Math.max(1, bits >> 3), isSimple: color === PALETTE || depth < 8, passes } : null;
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

  function join(pieces) {
    const all = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0));
    let at = 0;
    for (const piece of pieces) {
      all.set(piece, at);
      at += piece.length;
    }
    return all;
  }

  function chunk(id, data) {
    const result = new Uint8Array(data.length + 12);
    const view = new DataView(result.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) result[4 + i] = id.charCodeAt(i);
    result.set(data, 8);
    view.setUint32(8 + data.length, Zip.crc32(result.subarray(4, 8 + data.length)));
    return result;
  }

  // The file with other pixel data in the place of the old.
  function withData(bytes, parts, packed) {
    const [first, last] = [parts.find(({ id }) => id === 'IDAT'), parts.findLast(({ id }) => id === 'IDAT')];
    return join([bytes.subarray(0, first.start - 8), chunk('IDAT', packed), bytes.subarray(last.end + 4)]);
  }

  // { parts, layout, data }, with the filters still in the data, or null.
  async function open(bytes) {
    if (typeof CompressionStream === 'undefined') return null;
    const parts = Formats.parts(bytes, 'png');
    const [first, last] = [parts.findIndex(({ id }) => id === 'IDAT'), parts.findLastIndex(({ id }) => id === 'IDAT')];
    const content = parts.slice(first, last + 1);
    if (parts[0]?.id !== 'IHDR' || parts[0].end - parts[0].start !== 13 || parts.at(-1).id !== 'IEND') return null;
    if (first < 0 || content.some(({ id }) => id !== 'IDAT')) return null;
    const layout = layOut(bytes, parts[0]);
    // Packed data unpacks to at most about a thousand times its size.
    if (!layout || layout.size > content.reduce((sum, { start, end }) => sum + end - start, 0) * 1100) return null;
    try {
      const data = await inflate(content.map(({ start, end }) => bytes.subarray(start, end)), layout.size);
      return data && { parts, layout, data };
    } catch {
      return null; // Damaged.
    }
  }

  async function pack(bytes) {
    const opened = await open(bytes);
    if (!opened) return null;
    const { parts, layout, data } = opened;
    // With the filters it has, with none, and with those that suit each row.
    let best = await Encode.deflate(data);
    if (!undoFilters(data, layout)) return null;
    const consider = (packed) => {
      if (packed.length < best.length) best = packed;
    };
    consider(await Encode.deflate(data));
    if (!layout.isSimple) consider(await Encode.deflate(chooseFilters(data, layout)));
    const result = withData(bytes, parts, best);
    return result.length < bytes.length ? result : null;
  }

  // ===== Pixels =====

  // Makes four bytes of the samples at a place, for each kind of color.
  function painter({ depth, color }, data, palette, clear, result) {
    const scale = 255 / (2 ** depth - 1);
    const colors = palette && new Uint8Array(1024).map((_, i) => (i % 4 === 3 ? (clear[i >> 2] ?? 255) : (palette[(i >> 2) * 3 + (i % 4)] ?? 0)));
    const key = clear.length && Array.from({ length: clear.length >> 1 }, (_, i) => clear[i * 2] * 256 + clear[i * 2 + 1]);
    if (color === 2 || color === 6) {
      return (from, to) => {
        const [r, g, b] = [data[from], data[from + 1], data[from + 2]];
        result[to] = r;
        result[to + 1] = g;
        result[to + 2] = b;
        if (color === 6) result[to + 3] = data[from + 3];
        else result[to + 3] = key && r === key[0] && g === key[1] && b === key[2] ? 0 : 255;
      };
    }
    return (from, to, bit) => {
      const value = depth === 8 ? data[from] : (data[from] >> (8 - depth - bit)) & (2 ** depth - 1);
      if (color === PALETTE) {
        for (let i = 0; i < 4; i++) result[to + i] = colors[value * 4 + i];
        return;
      }
      result[to] = result[to + 1] = result[to + 2] = value * scale;
      if (color === 4) result[to + 3] = data[from + 1];
      else result[to + 3] = key && value === key[0] ? 0 : 255;
    };
  }

  async function read(bytes) {
    const opened = await open(bytes);
    // A small file can have huge areas of one color.
    if (!opened || opened.layout.width * opened.layout.height * 4 > MAX_BYTES || opened.layout.depth > 8 || Formats.isAnimated(bytes, 'png')) return null;
    const { parts, layout, data } = opened;
    const { width, height, depth, color, passes } = layout;
    const contentOf = (id) => {
      const part = parts.find((one) => one.id === id);
      return part ? bytes.subarray(part.start, part.end) : null;
    };
    const palette = color === PALETTE ? contentOf('PLTE') : null;
    if ((color === PALETTE && !palette) || !undoFilters(data, layout)) return null;
    const result = new Uint8Array(width * height * 4);
    const paint = painter(layout, data, palette, contentOf('tRNS') ?? [], result);
    const bits = SAMPLES[color] * depth;
    let at = 0;
    for (const { x, y, everyX, everyY, across, rows, rowBytes } of passes) {
      for (let row = 0; row < rows; row++, at += rowBytes + 1) {
        let to = ((y + row * everyY) * width + x) * 4;
        for (let i = 0; i < across; i++, to += everyX * 4) paint(at + 1 + ((i * bits) >> 3), to, (i * bits) & 7);
      }
    }
    return { width, height, data: result, isGray: color === 0 || color === 4 };
  }

  function headerOf(width, height, depth, color) {
    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    header.set([depth, color], 8);
    return header;
  }

  // The file with other pixels: `own` are the parts that go with them.
  function withPixels(bytes, header, own) {
    const parts = Formats.parts(bytes, 'png');
    const pixels = parts.findIndex(({ id }) => id === 'IDAT');
    const others = (some) => some.filter(({ id }) => !OLD.includes(id)).map(({ start, end }) => bytes.subarray(start - 8, end + 4));
    return join([
      bytes.subarray(0, 8), chunk('IHDR', header), ...others(parts.slice(0, pixels)),
      ...own.map(([id, data]) => chunk(id, data)), ...others(parts.slice(pixels)), chunk('IEND', new Uint8Array(0)),
    ]);
  }

  async function index(bytes, { width, height, palette, indices, isThorough = false }) {
    const count = palette.length >> 2;
    const depth = count <= 2 ? 1 : count <= 4 ? 2 : count <= 16 ? 4 : 8;
    const rowBytes = Math.ceil((width * depth) / 8);
    const data = new Uint8Array((rowBytes + 1) * height); // Without filters.
    for (let y = 0, i = 0; y < height; y++) {
      const at = y * (rowBytes + 1) + 1;
      if (depth === 8) data.set(indices.subarray(i, (i += width)), at);
      else for (let x = 0; x < width; x++, i++) data[at + ((x * depth) >> 3)] |= indices[i] << (8 - depth - ((x * depth) & 7));
    }
    const header = headerOf(width, height, depth, PALETTE);
    let packed = await Encode.deflate(data);
    if (isThorough) {
      const filtered = await Encode.deflate(chooseFilters(data, layOut(header, { start: 0, end: 13 })));
      if (filtered.length < packed.length) packed = filtered;
    }
    const colors = new Uint8Array(count * 3).map((_, i) => palette[Math.floor(i / 3) * 4 + (i % 3)]);
    const alphas = new Uint8Array(count).map((_, i) => palette[i * 4 + 3]);
    // Opacity is written up to the last color that isn't opaque.
    const clear = alphas.subarray(0, alphas.findLastIndex((alpha) => alpha < 255) + 1);
    return withPixels(bytes, header, [['PLTE', colors], ...(clear.length ? [['tRNS', clear]] : []), ['IDAT', packed]]);
  }

  // Some rows of an image as a file would have them, in the fewest samples.
  function rowsOf({ width, data, isGray = false }, wanted) {
    let isOpaque = true;
    for (let i = 3; i < data.length && isOpaque; i += 4) isOpaque = data[i] === 255;
    const channels = [...(isGray ? [0] : [0, 1, 2]), ...(isOpaque ? [] : [3])];
    const header = headerOf(width, wanted.length, 8, (isGray ? 0 : 2) + (isOpaque ? 0 : 4));
    const layout = layOut(header, { start: 0, end: 13 });
    const rows = new Uint8Array(layout.size);
    let to = 0;
    for (const y of wanted) {
      to++;
      for (let from = y * width * 4, x = 0; x < width; x++, from += 4) for (const channel of channels) rows[to++] = data[from + channel];
    }
    return { header, rows, layout };
  }

  async function write(bytes, image) {
    const { header, rows, layout } = rowsOf(image, Array.from({ length: image.height }, (_, y) => y));
    const [plain, filtered] = [await Encode.deflate(rows), await Encode.deflate(chooseFilters(rows, layout))];
    return withPixels(bytes, header, [['IDAT', plain.length < filtered.length ? plain : filtered]]);
  }

  async function estimate(image) {
    const { height } = image;
    const [bands, rows] = [8, 32];
    const wanted = height <= bands * rows
      ? Array.from({ length: height }, (_, y) => y)
      : Array.from({ length: bands * rows }, (_, i) => Math.floor((Math.floor(i / rows) * (height - rows)) / (bands - 1)) + (i % rows));
    const sample = rowsOf(image, wanted);
    const packed = await Encode.deflate(chooseFilters(sample.rows, sample.layout));
    return Math.round((packed.length * height) / wanted.length);
  }

  return { pack, read, index, write, estimate, source: `const PngPack = (${build})();` };
})();
