'use strict';

// Reads the common kinds of TIFF files, which most browsers can't open. Files can be
// damaged or made to do harm: every offset, count and size is checked before it is
// used, and no more is unpacked than the image needs. Pure.
//
//   read(bytes)   { width, height, data, orientation, page, pages, isDamaged, bits,
//                 hasLayers }: the
//                 pixels of the first page as RGBA, one byte each, from the top left,
//                 with colors not multiplied by the opacity. `orientation` is that of
//                 EXIF and not yet followed. `isDamaged` when parts were missing and
//                 stayed empty. The file has `bits` for each color, and `hasLayers`
//                 when it holds more than the finished picture. Fails with a
//                 Formats.ImageError.
const TiffRead = (function build() {
  const MAX_PIXELS = 16384 * 16384;
  const MAX_BLOCK = 2 ** 30; // Bytes of one strip or tile.
  const MAX_BLOCKS = 2 ** 20;
  const MAX_PAGES = 10_000;
  const TAG = {
    kind: 254, width: 256, height: 257, bits: 258, compression: 259, photometric: 262, fillOrder: 266, offsets: 273, orientation: 274,
    samples: 277, rows: 278, counts: 279, planar: 284, predictor: 317, palette: 320, tileWidth: 322, tileHeight: 323, tileOffsets: 324,
    tileCounts: 325, inner: 330, extra: 338, format: 339, layers: 37724,
  };
  const SIZES = { 1: 1, 3: 2, 4: 4, 7: 1 }; // Of the kinds of whole numbers, and of plain bytes.
  const [NONE, LZW, DEFLATE, PACKBITS] = [1, 5, 8, 32773];
  // How many bytes one packed byte can become at most, roughly rounded up.
  const RATIOS = { [NONE]: 64, [LZW]: 1500, [DEFLATE]: 1040, [PACKBITS]: 64 };
  const COMPRESSIONS = {
    2: 'fax compression', 3: 'fax compression', 4: 'fax compression', 6: 'JPEG compression', 7: 'JPEG compression', 9: 'JBIG compression', 10: 'JBIG compression',
    34661: 'JBIG compression', 34676: 'LogLuv compression', 34677: 'LogLuv compression', 34712: 'JPEG 2000 compression', 33003: 'JPEG 2000 compression',
    33005: 'JPEG 2000 compression', 34887: 'LERC compression', 34892: 'JPEG compression', 34925: 'LZMA compression', 50000: 'Zstandard compression',
    50001: 'WebP compression', 50002: 'JPEG XL compression', 52546: 'JPEG XL compression',
  };
  const COLORS = { 4: 'a transparency mask', 5: 'CMYK colors', 6: 'YCbCr colors', 8: 'Lab colors', 9: 'Lab colors', 10: 'Lab colors', 32803: 'raw camera pixels', 32844: 'LogLuv colors', 32845: 'LogLuv colors', 34892: 'raw camera pixels' };
  const [WHITE_IS_ZERO, , RGB, PALETTE] = [0, 1, 2, 3];

  const damaged = () => new Formats.ImageError('damaged', 'This TIFF file is damaged and can’t be opened.');
  const unsupported = (what) => new Formats.ImageError('unsupported', `This TIFF file can’t be opened, as it has ${what}, which ${/s$/.test(what) && !/compression$/.test(what) ? 'are' : 'is'} not supported.`);

  // ===== The directories =====

  function openFile(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 8) throw damaged();
    const isLittle = view.getUint16(0) === 0x4949;
    if (!isLittle && view.getUint16(0) !== 0x4d4d) throw damaged();
    const version = view.getUint16(2, isLittle);
    if (version === 43) throw unsupported('the BigTIFF format');
    if (version !== 42) throw damaged();
    return { bytes, view, isLittle, first: view.getUint32(4, isLittle) };
  }

  // Returns { start, count, next } of the directory at `offset`, or null.
  function directoryAt({ bytes, view, isLittle }, offset) {
    if (offset < 8 || offset + 2 > bytes.length) return null;
    const start = offset + 2;
    const count = Math.min(view.getUint16(offset, isLittle), Math.floor((bytes.length - start) / 12));
    const end = start + count * 12;
    return count ? { start, count, next: end + 4 <= bytes.length ? view.getUint32(end, isLittle) : 0 } : null;
  }

  // A page may be a smaller copy of another one, or its mask.
  function isWhole({ view, isLittle }, { start, count }) {
    for (let i = 0; i < Math.min(count, 8); i++) {
      const at = start + i * 12;
      if (view.getUint16(at, isLittle) !== TAG.kind) continue;
      const kind = view.getUint16(at + 2, isLittle) === 3 ? view.getUint16(at + 8, isLittle) : view.getUint32(at + 8, isLittle);
      return (kind & 0b101) === 0;
    }
    return true;
  }

  // The first whole page and how many there are. No directory is visited twice.
  function findPages(file) {
    const seen = new Set();
    let first = null;
    let whole = null;
    let pages = 0;
    for (let offset = file.first; offset && !seen.has(offset) && seen.size < MAX_PAGES; ) {
      seen.add(offset);
      const directory = directoryAt(file, offset);
      if (!directory) break;
      first ??= directory;
      if (isWhole(file, directory)) {
        whole ??= directory;
        pages++;
      }
      offset = directory.next;
    }
    if (!first) throw damaged();
    return { directory: whole ?? first, pages: Math.max(pages, 1), hasWhole: whole !== null };
  }

  // Returns { has(tag), one(tag, fallback), list(tag, limit) } for whole numbers.
  function readTags({ bytes, view, isLittle }, { start, count }) {
    const entries = new Map();
    for (let i = 0; i < count; i++) {
      const at = start + i * 12;
      const tag = view.getUint16(at, isLittle);
      const size = SIZES[view.getUint16(at + 2, isLittle)];
      const length = view.getUint32(at + 4, isLittle);
      if (!size || !length || entries.has(tag)) continue;
      const from = size * length <= 4 ? at + 8 : view.getUint32(at + 8, isLittle);
      if (from >= bytes.length) continue;
      // Of a list that goes on past the end of the file, only what is there.
      entries.set(tag, { size, from, length: Math.min(length, Math.floor((bytes.length - from) / size)) });
    }
    const at = ({ size, from }, i) => (size === 1 ? bytes[from + i] : size === 2 ? view.getUint16(from + i * 2, isLittle) : view.getUint32(from + i * 4, isLittle));
    return {
      has: (tag) => entries.has(tag),
      one: (tag, fallback = null) => (entries.get(tag)?.length ? at(entries.get(tag), 0) : fallback),
      list(tag, limit) {
        const entry = entries.get(tag);
        return entry ? Array.from({ length: Math.min(entry.length, limit) }, (_, i) => at(entry, i)) : null;
      },
    };
  }

  // ===== What kind of image it is =====

  function describe(tags, hasWhole) {
    const [width, height] = [tags.one(TAG.width, 0), tags.one(TAG.height, 0)];
    if (!hasWhole && tags.has(TAG.inner)) throw unsupported('raw camera pixels');
    if (!width || !height) throw damaged();
    if (width * height > MAX_PIXELS) throw new Formats.ImageError('too-many-pixels', `This image has ${width} × ${height} pixels, which is too large to open.`);

    let compression = tags.one(TAG.compression, NONE);
    if (compression === 32946) compression = DEFLATE; // Its older number.
    if (!(compression in RATIOS)) throw unsupported(COMPRESSIONS[compression] ?? `an unknown kind of compression (${compression})`);

    const samples = tags.one(TAG.samples, 1);
    const photometric = tags.one(TAG.photometric, samples >= 3 ? RGB : 1);
    if (photometric > PALETTE) throw unsupported(COLORS[photometric] ?? `an unknown kind of color (${photometric})`);
    const colors = photometric === RGB ? 3 : 1;
    if (samples < colors) throw damaged();

    const formats = new Set(tags.list(TAG.format, samples) ?? [1]);
    if (formats.has(3)) throw unsupported('floating-point pixels');
    if ([...formats].some((format) => format !== 1 && format !== 4)) throw unsupported('signed or complex pixels');
    const depths = new Set(tags.list(TAG.bits, samples) ?? [1]);
    if (depths.size > 1) throw unsupported('channels of different depths');
    const [bits] = depths;
    const allowed = { [RGB]: [8, 16], [PALETTE]: [1, 4, 8] }[photometric] ?? [1, 4, 8, 16];
    if (!allowed.includes(bits)) throw unsupported(`${bits} bits per channel`);

    const planar = tags.one(TAG.planar, 1);
    if (planar !== 1 && planar !== 2) throw damaged();
    if (tags.one(TAG.fillOrder, 1) === 2) throw unsupported('a reversed bit order');
    const isPredicted = (compression === LZW || compression === DEFLATE) && tags.one(TAG.predictor, 1) !== 1;
    if (isPredicted && (tags.one(TAG.predictor) !== 2 || bits < 8)) throw unsupported('an unusual predictor');

    // Of the channels after the colors, the first that is opacity counts: 1 is
    // multiplied into the colors, 2 is not. Old files have a fourth one without
    // saying what it is.
    const extra = tags.list(TAG.extra, 64) ?? (samples === colors + 1 ? [2] : []);
    const alpha = extra.findIndex((kind) => kind === 1 || kind === 2);
    const hasAlpha = alpha >= 0 && colors + alpha < samples;
    return {
      width, height, compression, samples, photometric, colors, bits, isPredicted,
      isPlanar: planar === 2 && samples > 1,
      alpha: hasAlpha ? colors + alpha : null,
      isMultiplied: hasAlpha && extra[alpha] === 1,
      palette: photometric === PALETTE ? readPalette(tags, bits) : null,
    };
  }

  // All red values, then all green and all blue ones.
  function readPalette(tags, bits) {
    const size = 2 ** bits;
    const list = tags.list(TAG.palette, size * 3);
    if (list?.length !== size * 3) throw damaged();
    // They go up to 65535, but some programs wrote them up to 255.
    const shift = list.some((value) => value > 255) ? 8 : 0;
    return Uint8Array.from(list, (value) => value >> shift);
  }

  // The strips or tiles: { width, height, across, planes, rowBytes, size, offsets,
  // counts }. A strip is a tile as wide as the image.
  function layOut(tags, image, length) {
    const isTiled = tags.has(TAG.tileWidth) || tags.has(TAG.tileOffsets);
    const width = isTiled ? tags.one(TAG.tileWidth, 0) : image.width;
    const height = isTiled ? tags.one(TAG.tileHeight, 0) : Math.min(tags.one(TAG.rows, image.height), image.height);
    if (!width || !height) throw damaged();
    const across = Math.ceil(image.width / width);
    const down = Math.ceil(image.height / height);
    const planes = image.isPlanar ? image.samples : 1;
    const rowBytes = Math.ceil((width * image.bits * (image.isPlanar ? 1 : image.samples)) / 8);
    const size = rowBytes * height;
    // A small file can claim to be a huge image.
    const all = isTiled ? size * across * down * planes : rowBytes * image.height * planes;
    if (all > length * RATIOS[image.compression] || across * down * planes > MAX_BLOCKS) throw damaged();
    if (size > MAX_BLOCK) throw new Formats.ImageError('too-large', 'This TIFF file has parts that are too large to open.');
    const count = across * down * planes;
    const offsets = tags.list(isTiled ? TAG.tileOffsets : TAG.offsets, count) ?? tags.list(TAG.offsets, count);
    if (!offsets) throw damaged();
    return { isTiled, width, height, across, down, planes, rowBytes, size, offsets, counts: tags.list(isTiled ? TAG.tileCounts : TAG.counts, count) ?? [] };
  }

  // ===== Unpacking =====
  // Each fills `out` from `input` and returns how many bytes it wrote. They stop at
  // the end of either, and where the input makes no sense.

  function unpackBits(input, out) {
    let [from, to] = [0, 0];
    while (from < input.length && to < out.length) {
      const head = input[from++];
      if (head < 128) {
        const count = Math.min(head + 1, input.length - from, out.length - to);
        out.set(input.subarray(from, from + count), to);
        from += head + 1;
        to += count;
      } else if (head > 128 && from < input.length) {
        const end = Math.min(to + 257 - head, out.length);
        out.fill(input[from++], to, end);
        to = end;
      }
    }
    return to;
  }

  // Codes of 9 to 12 bits, the highest bit first. A text of the table is the one of
  // an earlier code and one more byte, so it is found in what was written before.
  function unpackLzw(input, out) {
    const [CLEAR, END, FIRST] = [256, 257, 258];
    const starts = new Uint32Array(4096);
    const lengths = new Uint16Array(4096);
    let next = FIRST;
    let size = 9;
    let last = -1; // Where the text of the code before starts, and its length.
    let lastLength = 0;
    let [held, count, to] = [0, 0, 0];
    for (let from = 0; to < out.length; ) {
      while (count < size) {
        if (from >= input.length) return to;
        held = ((held << 8) | input[from++]) & 0xffffff;
        count += 8;
      }
      count -= size;
      const code = (held >>> count) & ((1 << size) - 1);
      if (code === END) return to;
      if (code === CLEAR) {
        next = FIRST;
        size = 9;
        last = -1;
        continue;
      }
      const start = to;
      let length = 1;
      if (code < 256) out[to++] = code;
      else {
        // The code that is about to be made is the last text and its first byte.
        if (last < 0 || code > next || (code === next && next > 4095)) return to;
        const isNew = code === next;
        let at = isNew ? last : starts[code];
        length = isNew ? lastLength + 1 : lengths[code];
        const end = Math.min(to + length, out.length);
        while (to < end) out[to++] = out[at++];
      }
      if (last >= 0 && next < 4096) {
        starts[next] = last;
        lengths[next] = lastLength + 1;
        next++;
      }
      // One code early, which TIFF does by tradition.
      if (next >= (1 << size) - 1 && size < 12) size++;
      last = start;
      lastLength = length;
    }
    return to;
  }

  // Before the format was settled, codes began with their lowest bit.
  const isOldLzw = (input) => input.length > 1 && input[0] === 0 && (input[1] & 1) === 1;

  const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  // For codes of up to QUICK bits, a table by the next bits of the input: the symbol
  // times 16, and the length of its code. The longer ones, which are 0 there, are
  // found by counting. Null for lengths that can't be.
  const QUICK = 10;
  function huffman(lengths) {
    const counts = new Uint16Array(16);
    for (const length of lengths) counts[length]++;
    counts[0] = 0;
    const nexts = new Uint16Array(16);
    const places = new Uint16Array(16);
    let code = 0;
    for (let length = 1; length < 16; length++) {
      code = (code + counts[length - 1]) << 1;
      nexts[length] = code;
      places[length] = places[length - 1] + counts[length - 1];
      if (code + counts[length] > 1 << length) return null;
    }
    const symbols = new Uint16Array(lengths.length); // By their codes.
    const table = new Uint16Array(1 << QUICK);
    for (let symbol = 0; symbol < lengths.length; symbol++) {
      const length = lengths[symbol];
      if (!length) continue;
      symbols[places[length]++] = symbol;
      if (length > QUICK) continue;
      let reversed = 0;
      for (let bit = 0, value = nexts[length]++; bit < length; bit++, value >>= 1) reversed = (reversed << 1) | (value & 1);
      for (let at = reversed; at < table.length; at += 1 << length) table[at] = (symbol << 4) | length;
    }
    return { table, counts, symbols };
  }

  let fixed = null;
  const fixedCodes = () => (fixed ??= {
    literals: huffman(Uint8Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))),
    distances: huffman(new Uint8Array(30).fill(5)),
  });

  // The browser's own reader gives nothing at all of a damaged file, and may be missing.
  function inflate(input, out) {
    if (input.length < 2 || (input[0] & 15) !== 8 || ((input[0] << 8) | input[1]) % 31 !== 0 || input[1] & 32) return 0;
    let from = 2;
    let to = 0;
    let [held, count] = [0, 0];
    let isPastEnd = false;
    const need = (bits) => {
      while (count < bits) {
        if (from >= input.length + 4) isPastEnd = true; // Some codes end just before the end.
        held |= (input[from++] ?? 0) << count;
        count += 8;
      }
    };
    const take = (bits) => {
      need(bits);
      const value = held & ((1 << bits) - 1);
      held >>>= bits;
      count -= bits;
      return value;
    };
    const decode = ({ table, counts, symbols }) => {
      need(15);
      const entry = table[held & ((1 << QUICK) - 1)];
      if (entry) {
        held >>>= entry & 15;
        count -= entry & 15;
        return entry >> 4;
      }
      for (let length = 1, code = 0, first = 0, place = 0; length < 16; length++) {
        code = (code << 1) | ((held >>> (length - 1)) & 1);
        first <<= 1;
        if (code - first < counts[length]) {
          held >>>= length;
          count -= length;
          return symbols[place + code - first];
        }
        first += counts[length];
        place += counts[length];
      }
      return -1;
    };

    function readCodes() {
      const [literalCount, distanceCount, orderCount] = [take(5) + 257, take(5) + 1, take(4) + 4];
      const orders = new Uint8Array(19);
      for (let i = 0; i < orderCount; i++) orders[ORDER[i]] = take(3);
      const order = huffman(orders);
      if (!order || literalCount > 286) return null;
      const lengths = new Uint8Array(literalCount + distanceCount);
      for (let i = 0; i < lengths.length; ) {
        const symbol = decode(order);
        if (symbol < 0 || isPastEnd) return null;
        if (symbol < 16) {
          lengths[i++] = symbol;
          continue;
        }
        if (symbol === 16 && !i) return null;
        const value = symbol === 16 ? lengths[i - 1] : 0;
        const times = symbol === 16 ? take(2) + 3 : symbol === 17 ? take(3) + 3 : take(7) + 11;
        if (i + times > lengths.length) return null;
        lengths.fill(value, i, i + times);
        i += times;
      }
      const [literals, distances] = [huffman(lengths.subarray(0, literalCount)), huffman(lengths.subarray(literalCount))];
      return literals && distances && { literals, distances };
    }

    for (let isLast = false; !isLast && !isPastEnd && to < out.length; ) {
      isLast = take(1) === 1;
      const kind = take(2);
      if (kind === 3) return to;
      if (kind === 0) {
        // Bytes as they are, after the rest of this one.
        take(count & 7);
        const length = take(16);
        if ((take(16) ^ length) !== 0xffff) return to;
        while (count >= 8) {
          from--;
          count -= 8;
        }
        held = count = 0;
        const part = input.subarray(from, from + Math.min(length, out.length - to));
        out.set(part, to);
        to += part.length;
        from += length;
        if (from > input.length) return to;
        continue;
      }
      const codes = kind === 1 ? fixedCodes() : readCodes();
      if (!codes) return to;
      const { literals, distances } = codes;
      while (to < out.length) {
        const symbol = decode(literals);
        if (symbol < 0 || isPastEnd) return to;
        if (symbol < 256) {
          out[to++] = symbol;
          continue;
        }
        if (symbol === 256) break;
        if (symbol > 285) return to;
        const length = LENGTH_BASE[symbol - 257] + take(LENGTH_EXTRA[symbol - 257]);
        const place = decode(distances);
        if (place < 0 || place > 29) return to;
        const distance = DISTANCE_BASE[place] + take(place < 4 ? 0 : (place >> 1) - 1);
        if (distance > to || isPastEnd) return to;
        const end = Math.min(to + length, out.length);
        for (; to < end; to++) out[to] = out[to - distance];
      }
    }
    return to;
  }

  const UNPACK = { [LZW]: unpackLzw, [DEFLATE]: inflate, [PACKBITS]: unpackBits };

  // Each value was stored as its difference to that of the pixel before.
  function undoPredictor(data, rowBytes, rows, step, bits, isLittle) {
    for (let y = 0; y < rows; y++) {
      const [start, end] = [y * rowBytes, (y + 1) * rowBytes];
      if (bits === 8) for (let i = start + step; i < end; i++) data[i] += data[i - step];
      else {
        const [low, high] = isLittle ? [0, 1] : [1, 0];
        for (let i = start + step * 2; i < end; i += 2) {
          const sum = data[i + low] + data[i + low - step * 2];
          data[i + high] += data[i + high - step * 2] + (sum >> 8);
          data[i + low] = sum;
        }
      }
    }
  }

  // ===== The pixels =====

  // Puts one channel of a strip or tile into every fourth byte of `to`. Of a palette
  // the numbers of the colors stay as they are.
  function putChannel(block, to, { step, index, bits, isLittle, scale }) {
    const { data, rowBytes, width, rows, x: left, y: top, imageWidth, channel } = block;
    for (let y = 0; y < rows; y++) {
      let out = ((top + y) * imageWidth + left) * 4 + channel;
      const start = y * rowBytes;
      if (bits === 8) {
        for (let x = 0, at = start + index; x < width; x++, at += step, out += 4) to[out] = data[at];
      } else if (bits === 16) {
        const [low, high] = isLittle ? [0, 1] : [1, 0];
        for (let x = 0, at = start + index * 2; x < width; x++, at += step * 2, out += 4) {
          const value = (data[at + high] << 8) | data[at + low];
          to[out] = (value - (value >> 8) + 128) >> 8; // Rounded, as 65535 is 255.
        }
      } else {
        const mask = (1 << bits) - 1;
        for (let x = 0, bit = index * bits; x < width; x++, bit += step * bits, out += 4) {
          to[out] = ((data[start + (bit >> 3)] >> (8 - bits - (bit & 7))) & mask) * scale;
        }
      }
    }
  }

  // From the channels to the colors that are meant.
  function finish(data, { photometric, palette, alpha, isMultiplied }) {
    const size = palette ? palette.length / 3 : 0;
    for (let i = 0; i < data.length; i += 4) {
      if (alpha === null) data[i + 3] = 255;
      else if (isMultiplied && data[i + 3] && data[i + 3] < 255) {
        for (let part = i; part < i + (photometric === RGB ? 3 : 1); part++) data[part] = Math.floor((data[part] * 255) / data[i + 3] + 0.5);
      }
      if (photometric === RGB) continue;
      let value = data[i];
      if (palette) {
        data[i] = palette[value];
        data[i + 1] = palette[value + size];
        data[i + 2] = palette[value + size * 2];
        continue;
      }
      if (photometric === WHITE_IS_ZERO) value = 255 - value;
      data[i] = data[i + 1] = data[i + 2] = value;
    }
  }

  function readPixels(file, image, layout) {
    const { bytes, isLittle } = file;
    const { width: imageWidth, height: imageHeight, samples, bits, compression } = image;
    const pixels = new Uint8ClampedArray(imageWidth * imageHeight * 4);
    const scale = image.palette ? 1 : 255 / (2 ** Math.min(bits, 8) - 1);
    const step = image.isPlanar ? 1 : samples;
    // Which channels are needed, and where they go.
    const channels = Array.from({ length: image.colors }, (_, i) => [i, i]);
    if (image.alpha !== null) channels.push([image.alpha, 3]);
    let buffer = null; // One for all, as they follow one another.
    let isDamaged = false;
    let isEmpty = true;

    for (let i = 0; i < layout.across * layout.down * layout.planes; i++) {
      const plane = Math.floor(i / (layout.across * layout.down));
      const wanted = image.isPlanar ? channels.filter(([index]) => index === plane).map(([, channel]) => [0, channel]) : channels;
      if (!wanted.length) continue;
      const place = i % (layout.across * layout.down);
      const x = (place % layout.across) * layout.width;
      const y = Math.floor(place / layout.across) * layout.height;
      const rows = Math.min(layout.height, imageHeight - y);
      const offset = layout.offsets[i] ?? 0;
      if (offset < 8 || offset >= bytes.length) {
        isDamaged = true;
        if (i >= layout.offsets.length) break;
        continue;
      }
      // Without a count, all that follows.
      const input = bytes.subarray(offset, layout.counts[i] ? offset + layout.counts[i] : bytes.length);
      const size = rows * layout.rowBytes; // Tiles may go on below the image.
      let data = input;
      let written = Math.min(input.length, size);
      if (compression !== NONE) {
        if (compression === LZW && isOldLzw(input)) throw unsupported('an old kind of LZW compression');
        buffer ??= new Uint8Array(layout.size);
        data = buffer.subarray(0, size);
        written = UNPACK[compression](input, data);
        data.fill(0, written);
      } else if (written < size) {
        data = new Uint8Array(size);
        data.set(input);
      }
      if (written < size) isDamaged = true;
      if (written) isEmpty = false;
      if (image.isPredicted) undoPredictor(data, layout.rowBytes, rows, step, bits, isLittle);
      const block = { data, rowBytes: layout.rowBytes, width: Math.min(layout.width, imageWidth - x), rows, x, y, imageWidth };
      for (const [index, channel] of wanted) putChannel({ ...block, channel }, pixels, { step, index, bits, isLittle, scale });
    }
    if (isEmpty) throw damaged();
    finish(pixels, image);
    return { data: pixels, isDamaged };
  }

  function read(bytes) {
    const file = openFile(bytes);
    const { directory, pages, hasWhole } = findPages(file);
    const tags = readTags(file, directory);
    const image = describe(tags, hasWhole);
    const layout = layOut(tags, image, bytes.length);
    const orientation = tags.one(TAG.orientation, 1);
    return {
      width: image.width, height: image.height, ...readPixels(file, image, layout),
      orientation: orientation >= 1 && orientation <= 8 ? orientation : 1, page: 1, pages,
      bits: image.bits, hasLayers: tags.has(TAG.layers),
    };
  }

  return { read, source: `const TiffRead = (${build})();` };
})();
