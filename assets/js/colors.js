'use strict';

// Reduces an image to at most 256 colors, also half-transparent ones, for an indexed
// PNG. Works on the values as they are in the file, and gives the same result every
// time. Pixels are RGBA, one byte each, not multiplied by the opacity. Pure.
//
//   exact(data)   { palette, indices } when there are at most 256 colors, or null
//   prepare(data, width, height)   counts the colors, for the next two
//   choose(image, count)   a palette of at most that many colors, the clear ones first
//   apply(image, palette, isDithered)   { palette, indices, difference }
//   reduce(image, { difference, isDithered })   the same with 256 colors, or fewer where
//              that changes hardly more, or null when the difference is larger even so
//
// A palette is RGBA as well. The difference is that of the colors as they look, half on
// black and half on white: 0 for none, and 1 for one step of 255 everywhere. A small
// part that is far off counts as much as a slight change of everything.
const Colors = (function build() {
  const MOST = 256;
  const MANY = 65_536; // More colors than this are counted in groups.
  const [CLEAR, SEE_THROUGH, OPAQUE] = [0, 1, 2];
  // How much a change of red, green and blue is seen, in the square. Together 1.
  const [RED, GREEN, BLUE] = [0.3, 0.55, 0.15].map(Math.sqrt);
  const BLOCK = 16; // The side of the parts that are looked at on their own.
  const BLOCK_SHARE = 1 / 3;
  const ROUNDS = 3;
  // Fewer than 256 colors only while the difference stays below this part of what is
  // allowed, as smooth areas show bands long before the numbers get large.
  const FEWER = 0.4;

  const viewOf = (data) => new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
  const hashOf = (color) => (Math.imul(color ^ (color >>> 15), 0x9e3779b1) >>> 0) >>> 15;
  const groupOf = (alpha) => (alpha === 255 ? OPAQUE : alpha ? SEE_THROUGH : CLEAR);

  // The place of a color in a space where distances are what is seen: with c·a on black
  // and c·a + 1 − a on white, the mean of both squares is (c·a − a/2)² + a²/4.
  function place(r, g, b, a, to, at) {
    const part = a / 255;
    to[at] = RED * (r * part - a / 2);
    to[at + 1] = GREEN * (g * part - a / 2);
    to[at + 2] = BLUE * (b * part - a / 2);
    to[at + 3] = a / 2;
  }

  // The colors of an image and how often they are there, up to `most` of them.
  function count(data, most) {
    const pixels = viewOf(data);
    const size = 2 ** 17; // As many as hashOf can give.
    const slots = new Int32Array(size).fill(-1);
    const [colors, counts] = [[], []];
    let last = -1;
    for (let i = 0; i < pixels.length; i++) {
      const color = pixels[i];
      if (last >= 0 && colors[last] === color) {
        counts[last]++;
        continue;
      }
      let slot = hashOf(color);
      while (slots[slot] >= 0 && colors[slots[slot]] !== color) slot = (slot + 1) % size;
      if (slots[slot] < 0) {
        if (colors.length === most) return null;
        slots[slot] = colors.length;
        colors.push(color);
        counts.push(0);
      }
      last = slots[slot];
      counts[last]++;
    }
    return { colors: Uint32Array.from(colors), counts, find(color) {
      let slot = hashOf(color);
      while (colors[slots[slot]] !== color) slot = (slot + 1) % size;
      return slots[slot];
    } };
  }

  function exact(data) {
    const found = count(data, MOST);
    if (!found) return null;
    const bytes = new Uint8Array(found.colors.buffer);
    // Clear colors first, as only the opacity up to the last of them is written.
    const order = Array.from(found.colors, (_, i) => i).sort((a, b) => bytes[a * 4 + 3] - bytes[b * 4 + 3] || found.colors[a] - found.colors[b]);
    const palette = new Uint8Array(order.length * 4);
    const places = [];
    order.forEach((from, to) => {
      palette.set(bytes.subarray(from * 4, from * 4 + 4), to * 4);
      places[from] = to;
    });
    const pixels = viewOf(data);
    const indices = new Uint8Array(pixels.length);
    let [last, index] = [null, 0];
    for (let i = 0; i < pixels.length; i++) {
      if (pixels[i] !== last) {
        last = pixels[i];
        index = places[found.find(last)];
      }
      indices[i] = index;
    }
    return { palette, indices };
  }

  // ===== Counting =====

  // Each color on its own, or in groups of 8 steps of red, green and blue and 16 of
  // opacity, of which only the mean goes on.
  function prepare(data, width, height) {
    const found = count(data, MANY);
    let items;
    if (found) {
      const bytes = new Uint8Array(found.colors.buffer);
      items = { length: found.colors.length, places: new Float32Array(found.colors.length * 4), counts: Float64Array.from(found.counts), groups: new Uint8Array(found.colors.length) };
      for (let i = 0; i < items.length; i++) {
        const at = i * 4;
        place(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3], items.places, at);
        items.groups[i] = groupOf(bytes[at + 3]);
      }
    } else items = countGroups(data);
    return { data, width, height, items };
  }

  function countGroups(data) {
    // Opaque and clear colors are never mixed with others.
    const keyOf = (at) => {
      const alpha = data[at + 3];
      const step = alpha === 255 ? 17 : alpha ? 1 + (alpha >> 4) : 0;
      return step * 32768 + ((data[at] >> 3) << 10) + ((data[at + 1] >> 3) << 5) + (data[at + 2] >> 3);
    };
    const total = 18 * 32768;
    const sums = new Float64Array(total * 4);
    const counts = new Uint32Array(total);
    const one = new Float32Array(4);
    for (let at = 0; at < data.length; at += 4) {
      const key = keyOf(at);
      place(data[at], data[at + 1], data[at + 2], data[at + 3], one, 0);
      counts[key]++;
      for (let i = 0; i < 4; i++) sums[key * 4 + i] += one[i];
    }
    const keys = [];
    for (let key = 0; key < total; key++) if (counts[key]) keys.push(key);
    const items = { length: keys.length, places: new Float32Array(keys.length * 4), counts: new Float64Array(keys.length), groups: new Uint8Array(keys.length) };
    keys.forEach((key, i) => {
      for (let j = 0; j < 4; j++) items.places[i * 4 + j] = sums[key * 4 + j] / counts[key];
      items.counts[i] = counts[key];
      items.groups[i] = key < 32768 ? CLEAR : key >= 17 * 32768 ? OPAQUE : SEE_THROUGH;
    });
    return items;
  }

  // ===== Choosing the colors =====

  // The mean of some items, how far they are from it in all, and in which direction most.
  function boxOf({ places, weights }, members, from, to) {
    const [sum, squares] = [[0, 0, 0, 0], [0, 0, 0, 0]];
    let weight = 0;
    for (let i = from; i < to; i++) {
      const item = members[i];
      weight += weights[item];
      for (let j = 0; j < 4; j++) {
        const value = places[item * 4 + j];
        sum[j] += value * weights[item];
        squares[j] += value * value * weights[item];
      }
    }
    const spread = sum.map((value, j) => Math.max(0, squares[j] - (value * value) / weight));
    return { from, to, mean: sum.map((value) => value / weight), axis: spread.indexOf(Math.max(...spread)), error: spread.reduce((a, b) => a + b) };
  }

  // Cuts the box with the most difference in it in two, again and again.
  function split(items, most) {
    const members = Uint32Array.from({ length: items.length }, (_, i) => i).sort((a, b) => items.groups[a] - items.groups[b] || a - b);
    const boxes = [];
    for (let from = 0; from < members.length; ) {
      const group = items.groups[members[from]];
      let to = from;
      while (to < members.length && items.groups[members[to]] === group) to++;
      boxes.push({ ...boxOf(items, members, from, to), group });
      from = to;
    }
    while (boxes.length < most) {
      let widest = 0;
      for (let i = 1; i < boxes.length; i++) if (boxes[i].error > boxes[widest].error) widest = i;
      const { from, to, mean, axis, error, group } = boxes[widest];
      if (error < 1e-6 || to - from < 2) break;
      let middle = from;
      for (let i = from; i < to; i++) {
        if (items.places[members[i] * 4 + axis] > mean[axis]) continue;
        [members[i], members[middle]] = [members[middle], members[i]];
        middle++;
      }
      if (middle === from || middle === to) break;
      boxes[widest] = { ...boxOf(items, members, from, middle), group };
      boxes.push({ ...boxOf(items, members, middle, to), group });
    }
    return boxes;
  }

  // For finding the nearest color among those of one group, sorted by their green.
  function finderOf(colors) {
    const sorted = [...colors].sort((a, b) => a.mean[1] - b.mean[1]);
    const places = Float64Array.from(sorted.flatMap(({ mean }) => mean));
    const { length } = sorted;
    const finder = { sorted, places, square: 0 };
    // Its place in `sorted`; `square` then has the distance. `near` is where to begin,
    // by default at the last one, as neighbors are often alike. Outward from there, until
    // the green alone is further away than the best. This runs for each pixel.
    let last = 0;
    finder.find = (r, g, b, a, near = last) => {
      let best = near;
      let square = Infinity;
      for (let i = near, at = near * 4; i < length; i++, at += 4) {
        const dg = places[at + 1] - g;
        if (dg > 0 && dg * dg >= square) break;
        const dr = places[at] - r;
        const db = places[at + 2] - b;
        const da = places[at + 3] - a;
        const distance = dg * dg + dr * dr + db * db + da * da;
        if (distance < square) {
          square = distance;
          best = i;
        }
      }
      for (let i = near - 1, at = i * 4; i >= 0; i--, at -= 4) {
        const dg = places[at + 1] - g;
        if (dg < 0 && dg * dg >= square) break;
        const dr = places[at] - r;
        const db = places[at + 2] - b;
        const da = places[at + 3] - a;
        const distance = dg * dg + dr * dr + db * db + da * da;
        if (distance < square) {
          square = distance;
          best = i;
        }
      }
      last = best;
      finder.square = square;
      return best;
    };
    return finder;
  }

  function finders(colors) {
    return [CLEAR, SEE_THROUGH, OPAQUE].map((group) => {
      const own = colors.filter((color) => color.group === group);
      return own.length ? finderOf(own) : null;
    });
  }

  // Moves each color to the middle of those that are nearest to it.
  function settle({ length, places, weights, groups }, colors) {
    for (let round = 0; round < ROUNDS; round++) {
      const all = finders(colors);
      const sums = all.map((finder) => finder && new Float64Array(finder.sorted.length * 5));
      for (let i = 0; i < length; i++) {
        const at = i * 4;
        const to = all[groups[i]].find(places[at], places[at + 1], places[at + 2], places[at + 3]) * 5;
        const sum = sums[groups[i]];
        for (let j = 0; j < 4; j++) sum[to + j] += places[at + j] * weights[i];
        sum[to + 4] += weights[i];
      }
      all.forEach((finder, group) => finder?.sorted.forEach((color, i) => {
        const weight = sums[group][i * 5 + 4];
        if (weight) color.mean = color.mean.map((_, j) => sums[group][i * 5 + j] / weight);
      }));
    }
    return colors;
  }

  function toBytes({ mean: [r, g, b, a], group }) {
    if (group === CLEAR) return [0, 0, 0, 0];
    const alpha = group === OPAQUE ? 255 : Math.min(Math.max(Math.round(a * 2), 1), 254);
    const back = (value, share) => Math.min(Math.max(Math.round(((value / share + a) * 255) / (a * 2)), 0), 255);
    return [back(r, RED), back(g, GREEN), back(b, BLUE), alpha];
  }

  function choose({ items }, most) {
    // Rare colors count for more than their share, or small things would lose theirs.
    items.weights ??= Float64Array.from(items.counts, (value) => value ** 0.7);
    const boxes = split(items, most);
    if (boxes.length > most) return null;
    const colors = settle(items, boxes).map(toBytes);
    const unique = [...new Map(colors.map((color) => [color.join(), color])).values()];
    return Uint8Array.from(unique.sort((a, b) => a[3] - b[3] || a[1] - b[1] || a[0] - b[0] || a[2] - b[2]).flat());
  }

  // ===== Giving each pixel a color =====

  function searchIn(palette) {
    const colors = Array.from({ length: palette.length >> 2 }, (_, index) => {
      const mean = [0, 0, 0, 0];
      place(...palette.subarray(index * 4, index * 4 + 4), mean, 0);
      return { index, mean, group: groupOf(palette[index * 4 + 3]) };
    });
    const all = finders(colors);
    // Those that belong to no group of the palette go to the opaque or the other ones.
    return (group) => all[group] ?? all[SEE_THROUGH] ?? all[OPAQUE] ?? all[CLEAR];
  }

  // Each pixel gets the nearest color.
  function plain({ data, width, height }, palette) {
    const search = searchIn(palette);
    const pixels = viewOf(data);
    const indices = new Uint8Array(pixels.length);
    // The colors that were found last, each at one place.
    const [known, places, squares] = [new Uint32Array(65536), new Int16Array(65536).fill(-1), new Float32Array(65536)];
    const one = [0, 0, 0, 0];
    const across = Math.ceil(width / BLOCK);
    const blocks = new Float64Array(across * Math.ceil(height / BLOCK));
    for (let i = 0, y = 0; y < height; y++) {
      const row = Math.floor(y / BLOCK) * across;
      for (let x = 0; x < width; x++, i++) {
        const color = pixels[i];
        const slot = hashOf(color) >>> 1;
        if (places[slot] < 0 || known[slot] !== color) {
          const at = i * 4;
          const finder = search(groupOf(data[at + 3]));
          place(data[at], data[at + 1], data[at + 2], data[at + 3], one, 0);
          known[slot] = color;
          places[slot] = finder.sorted[finder.find(one[0], one[1], one[2], one[3])].index;
          squares[slot] = finder.square;
        }
        indices[i] = places[slot];
        blocks[row + Math.floor(x / BLOCK)] += squares[slot];
      }
    }
    let [sum, worst] = [0, 0];
    blocks.forEach((square, i) => {
      sum += square;
      const [w, h] = [Math.min(BLOCK, width - (i % across) * BLOCK), Math.min(BLOCK, height - Math.floor(i / across) * BLOCK)];
      // Of a sliver at the edge, as if the rest of the block had no difference.
      worst = Math.max(worst, square / Math.max(w * h, (BLOCK * BLOCK) / 4));
    });
    return { palette, indices, difference: Math.max(Math.sqrt(sum / pixels.length), Math.sqrt(worst) * BLOCK_SHARE) };
  }

  // What a color is off goes on to the pixels around it (Floyd and Steinberg, 1976),
  // so that a smooth change stays one. Exact colors begin no noise, and what goes on is
  // limited, so none runs into another part of the picture.
  function dither({ data, width, height }, palette) {
    const search = searchIn(palette);
    const indices = new Uint8Array(width * height);
    const LIMIT = 12;
    let [now, below] = [new Float32Array((width + 2) * 3), new Float32Array((width + 2) * 3)];
    const one = new Float64Array(4);
    // What was found last for opaque colors, each at one place, to half a step.
    const [known, places] = [new Int32Array(65536).fill(-1), new Uint8Array(65536)];
    for (let y = 0; y < height; y++) {
      const isBack = y % 2 === 1; // Every second row from the right.
      const step = isBack ? -1 : 1;
      below.fill(0);
      for (let n = 0, x = isBack ? width - 1 : 0; n < width; n++, x += step) {
        const i = y * width + x;
        const at = i * 4;
        const alpha = data[at + 3];
        const finder = search(groupOf(alpha));
        place(data[at], data[at + 1], data[at + 2], alpha, one, 0);
        const to = (x + 1) * 3;
        if (alpha) for (let j = 0; j < 3; j++) one[j] += now[to + j] > LIMIT ? LIMIT : now[to + j] < -LIMIT ? -LIMIT : now[to + j];
        let found;
        if (alpha === 255) {
          const key = ((one[0] * 2 + 256) << 18) | ((one[1] * 2 + 256) << 9) | (one[2] * 2 + 256);
          const slot = Math.imul(key, 0x9e3779b1) >>> 16;
          if (known[slot] !== key) {
            known[slot] = key;
            places[slot] = finder.find(one[0], one[1], one[2], one[3]);
          }
          found = places[slot];
        } else found = finder.find(one[0], one[1], one[2], one[3]);
        indices[i] = finder.sorted[found].index;
        if (!alpha) continue;
        for (let j = 0; j < 3; j++) {
          const off = (one[j] - finder.places[found * 4 + j]) / 16;
          now[to + step * 3 + j] += off * 7;
          below[to - step * 3 + j] += off * 3;
          below[to + j] += off * 5;
          below[to + step * 3 + j] += off;
        }
      }
      [now, below] = [below, now];
    }
    return indices;
  }

  // The difference is that of the nearest colors, as dithering trades some of it for
  // noise that is seen less.
  function apply(image, palette, isDithered = false) {
    const result = plain(image, palette);
    return isDithered ? { ...result, indices: dither(image, palette) } : result;
  }

  function reduce(image, { difference, isDithered = false }) {
    const make = (amount) => {
      const palette = choose(image, amount);
      return palette && plain(image, palette);
    };
    let best = make(MOST);
    if (!best || best.difference > difference) return null;
    // Halving a few times is enough, as some colors more or less change little.
    for (let [few, most, tries] = [2, MOST, 0]; tries < 5 && few < most; tries++) {
      const amount = Math.floor(Math.sqrt(few * most));
      const made = make(amount);
      if (made && made.difference <= difference * FEWER) [best, most] = [made, amount];
      else few = amount + 1;
    }
    return isDithered ? { ...best, indices: dither(image, best.palette) } : best;
  }

  return { exact, prepare, choose, apply, reduce, source: `const Colors = (${build})();` };
})();
