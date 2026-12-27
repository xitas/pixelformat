'use strict';

// Reads just enough of an SVG file to know its size, and gives it one. The text
// never becomes part of the page: it is only drawn as an image, where browsers
// run no scripts and load nothing from outside. Pure.
//
//   isSvg(bytes)     whether it is an SVG file
//   prepare(bytes)   { text, width, height } to draw, or null
const SvgFile = (function build() {
  const LONG_SIDE = 1024; // For files that give no size of their own.
  const UNITS = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 9.6 / 2.54, em: 16, rem: 16, ex: 8 };
  const NUMBER = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?';
  const LENGTH = new RegExp(`^\\s*(${NUMBER})(px|pt|pc|in|cm|mm|em|rem|ex)?\\s*$`, 'i');

  // The text without its XML declaration, which may name another encoding.
  function readText(bytes) {
    let encoding = 'utf-8';
    if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x3c && bytes[1] === 0)) encoding = 'utf-16le';
    else if ((bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1] === 0x3c)) encoding = 'utf-16be';
    else {
      const start = String.fromCharCode(...bytes.subarray(0, 200));
      const named = start.match(/^<\?xml[^>]*?\sencoding\s*=\s*["']([\w.:-]+)["']/)?.[1];
      if (named && !/^utf-?16/i.test(named)) encoding = named;
    }
    let decoder;
    try {
      decoder = new TextDecoder(encoding);
    } catch {
      decoder = new TextDecoder();
    }
    return decoder.decode(bytes).replace(/^<\?xml\s[^>]*\?>/, '');
  }

  // Where a DOCTYPE that starts at `at` ends, or -1. Its own declarations may
  // hold quotes, comments and more ">".
  function endOfDoctype(text, at) {
    let isInside = false;
    for (let i = at + 2; i < text.length; i++) {
      const char = text[i];
      if (char === '"' || char === "'") {
        i = text.indexOf(char, i + 1);
        if (i < 0) return -1;
      } else if (text.startsWith('<!--', i)) {
        i = text.indexOf('-->', i + 4) + 2;
        if (i < 2) return -1;
      } else if (char === '[') isInside = true;
      else if (char === ']') isInside = false;
      else if (char === '>' && !isInside) return i + 1;
    }
    return -1;
  }

  // The start tag of the first element: { name, start, end, attributes, isEmpty },
  // or null when it is not a well-formed <svg>. With `isStart`, only that the
  // element begins, as the text may be cut off.
  function findRoot(text, isStart = false) {
    let at = 0;
    for (;;) {
      while (/[\s\uFEFF]/.test(text[at] ?? '')) at++;
      let end;
      if (text.startsWith('<?', at)) end = text.indexOf('?>', at) + 2;
      else if (text.startsWith('<!--', at)) end = text.indexOf('-->', at + 4) + 3;
      else if (/^<!doctype/i.test(text.slice(at, at + 9))) end = endOfDoctype(text, at);
      else break;
      if (end <= at) return null;
      at = end;
    }
    const start = at;
    const open = /<((?:[A-Za-z_][\w.-]*:)?svg)(?=[\s/>])/y;
    open.lastIndex = at;
    const name = open.exec(text)?.[1];
    if (!name) return null;
    if (isStart) return { name, start };

    const attribute = /\s+([^\s=<>"'/]+)\s*=\s*("[^"<]*"|'[^'<]*')/y;
    const attributes = [];
    at = attribute.lastIndex = open.lastIndex;
    for (let match; (match = attribute.exec(text)); at = attribute.lastIndex) attributes.push({ name: match[1], quoted: match[2] });
    const close = /\s*(\/?)>/y;
    close.lastIndex = at;
    const closed = close.exec(text);
    return closed && { name, start, end: close.lastIndex, attributes, isEmpty: closed[1] === '/' };
  }

  function readLength(text) {
    const match = text?.match(LENGTH);
    const value = match ? Number(match[1]) * UNITS[(match[2] ?? 'px').toLowerCase()] : 0;
    return value > 0 && Number.isFinite(value) ? value : null;
  }

  function readViewBox(text) {
    const numbers = text?.trim().split(/\s*,\s*|\s+/).map(Number) ?? [];
    const [, , width, height] = numbers;
    return numbers.length === 4 && numbers.every(Number.isFinite) && width > 0 && height > 0 ? { width, height } : null;
  }

  // The size in pixels, before rounding. A size in percent is no size.
  function measure(attributes) {
    const get = (name) => attributes.find((each) => each.name === name)?.quoted.slice(1, -1);
    const [width, height] = [readLength(get('width')), readLength(get('height'))];
    const box = readViewBox(get('viewBox'));
    if (width && height) return { width, height, box: box ?? { width, height } };
    const shape = box ?? { width: width ?? 300, height: height ?? 150 }; // As browsers do.
    if (width) return { width, height: (width * shape.height) / shape.width, box: shape };
    if (height) return { width: (height * shape.width) / shape.height, height, box: shape };
    const scale = LONG_SIDE / Math.max(shape.width, shape.height);
    return { width: shape.width * scale, height: shape.height * scale, box: shape };
  }

  // The file as text with its size in whole pixels, or null when it can't be
  // read. Browsers don't agree on how to draw a file without a size.
  function prepare(bytes) {
    const text = readText(bytes);
    const root = findRoot(text);
    if (!root) return null;
    const { width: exactWidth, height: exactHeight, box } = measure(root.attributes);
    const [width, height] = [exactWidth, exactHeight].map((side) => Math.max(1, Math.round(side)));
    const has = (name) => root.attributes.some((each) => each.name === name);
    const kept = root.attributes.filter(({ name }) => name !== 'width' && name !== 'height').map(({ name, quoted }) => ` ${name}=${quoted}`);
    if (!has('viewBox') || !readViewBox(root.attributes.find(({ name }) => name === 'viewBox').quoted.slice(1, -1))) {
      const at = kept.findIndex((each) => each.startsWith(' viewBox='));
      if (at >= 0) kept.splice(at, 1);
      kept.push(` viewBox="0 0 ${box.width} ${box.height}"`);
    }
    // Code copied out of a web page often lacks it.
    if (root.name === 'svg' && !has('xmlns')) kept.push(' xmlns="http://www.w3.org/2000/svg"');
    const tag = `<${root.name}${kept.join('')} width="${width}" height="${height}"${root.isEmpty ? '/' : ''}>`;
    return { text: text.slice(0, root.start) + tag + text.slice(root.end), width, height };
  }

  const isSvg = (bytes) => findRoot(readText(bytes), true) !== null;

  return { isSvg, prepare, source: `const SvgFile = (${build})();` };
})();
