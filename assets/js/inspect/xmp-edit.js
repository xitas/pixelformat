'use strict';

// Lists the entries of an XMP packet, and cuts some of them out of its text. What stays is
// not touched. The packet is taken apart as XML by this code: nothing in it is run,
// loaded or shown as markup. The time it takes grows with its length only.
//
//   list(xml)             [{ name, value, groups }]. The groups of an entry are those of
//                         everything around it too, as it goes with any of these
//   remove(xml, chosen)   { xml, isChanged }: without what goes with these Groups, or
//                         with `xml` null when nothing is left
// Both fail with an Error where the packet is damaged.
const XmpEdit = (function build() {
  const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
  const META = 'adobe:ns:meta/';
  const XML = 'http://www.w3.org/XML/1998/namespace';
  const MAX_DEPTH = 60;
  const MAX_NODES = 200_000;
  const MOST_KEPT = 200; // Letters that something about how to show a picture can have.
  const NAME = /[^\s<>/="']/;
  const isBlank = (text) => !/[^\s\0\ufeff]/.test(text);

  function damaged(what) {
    throw new Error(`damaged XMP data (${what})`);
  }

  // { roots, loose }: the elements as { space, prefix, name, start, end, attributes,
  // children, text }, and [start, end] of all that is no part of them: comments, notes to
  // programs and stray text.
  function parse(xml) {
    const roots = [];
    const loose = [];
    const open = [];
    let nodes = 0;
    let at = 0;
    const spaceOf = (scope, prefix) => {
      if (prefix === 'xml') return XML;
      for (let each = scope; each; each = each.outer) if (each.names.has(prefix)) return each.names.get(prefix);
      return null;
    };
    const split = (name) => (name.includes(':') ? [name.slice(0, name.indexOf(':')), name.slice(name.indexOf(':') + 1)] : ['', name]);
    const until = (mark, from) => {
      const found = xml.indexOf(mark, from);
      return found < 0 ? damaged('no end') : found + mark.length;
    };
    const skip = (test, from) => {
      while (from < xml.length && test.test(xml[from])) from++;
      return from;
    };
    const addText = (start, end, isPlain) => {
      if (start === end) return;
      const parent = open.at(-1);
      if (parent) parent.texts.push({ start, end, isPlain });
      else if (!isPlain || !isBlank(xml.slice(start, end))) loose.push([start, end]);
    };

    while (at < xml.length) {
      const start = xml.indexOf('<', at);
      addText(at, start < 0 ? xml.length : start, true);
      if (start < 0) break;
      if (++nodes > MAX_NODES) damaged('too many entries');
      if (xml.startsWith('<!--', start)) {
        at = until('-->', start + 4);
        loose.push([start, at]);
      } else if (xml.startsWith('<![CDATA[', start)) {
        at = until(']]>', start + 9);
        addText(start, at, false);
      } else if (xml.startsWith('<?', start)) {
        at = until('?>', start + 2);
        const isPacket = /^<\?xpacket\s+(?:begin=["']\ufeff?["']\s+id=["']W5M0MpCehiHzreSzNTczkc9d["']|end=["'][wr]["'])\s*\?>$/.test(xml.slice(start, Math.min(at, start + 120)));
        if (!isPacket) loose.push([start, at]);
      } else if (xml[start + 1] === '!') damaged('a document type');
      else if (xml[start + 1] === '/') {
        at = until('>', start);
        const node = open.pop();
        if (!node || xml.slice(start + 2, at - 1).trimEnd() !== node.tag) damaged('a wrong end');
        node.end = at;
      } else {
        at = skip(NAME, start + 1);
        const tag = xml.slice(start + 1, at);
        if (!tag) damaged('an element without a name');
        const attributes = [];
        let isEmpty = false;
        for (;;) {
          const from = at;
          at = skip(/\s/, at);
          if (xml[at] === '>') break;
          if (xml[at] === '/' && xml[at + 1] === '>') {
            isEmpty = true;
            at++;
            break;
          }
          const nameAt = at;
          at = skip(NAME, at);
          const name = xml.slice(nameAt, at);
          at = skip(/\s/, at);
          if (!name || xml[at] !== '=') damaged('an attribute without a value');
          at = skip(/\s/, at + 1);
          if (xml[at] !== '"' && xml[at] !== "'") damaged('an attribute without a value');
          const end = until(xml[at], at + 1);
          if (++nodes > MAX_NODES) damaged('too many entries');
          attributes.push({ tag: name, start: from, end, value: xml.slice(at + 1, end - 1) });
          at = end;
        }
        at++;
        const outer = open.at(-1);
        const names = new Map(attributes.filter((each) => /^xmlns(?::|$)/.test(each.tag)).map((each) => [each.tag.slice(6), Xmp.decodeEntities(each.value)]));
        const scope = names.size ? { names, outer: outer?.scope ?? null } : outer?.scope ?? null;
        const own = (name) => {
          const [prefix, local] = split(name);
          return { prefix, name: local, space: spaceOf(scope, prefix) ?? { x: META, rdf: RDF }[prefix] ?? null };
        };
        const node = { tag, ...own(tag), scope, start, inside: at, end: at, texts: [], children: [], attributes: attributes.filter((each) => !/^xmlns(?::|$)/.test(each.tag)).map((each) => ({ ...each, ...own(each.tag) })) };
        (outer ? outer.children : roots).push(node);
        if (!isEmpty) {
          if (open.length >= MAX_DEPTH) damaged('too many levels');
          open.push(node);
        }
      }
    }
    if (open.length) damaged('no end');
    return { roots, loose };
  }

  const isRdf = (node, ...names) => node.space === RDF && (!names.length || names.includes(node.name));
  const wordsOf = (xml, text) => (text.isPlain ? Xmp.decodeEntities(xml.slice(text.start, text.end)) : xml.slice(text.start + 9, text.end - 3));

  // Tells of every entry by tell({ node, name, value, groups, start, end }): of each value,
  // and before that of each element with something inside. When that returns true, what is
  // inside is left out.
  function walk(xml, tell) {
    const { roots, loose } = parse(xml);
    const visit = (entry) => tell(entry.groups.length === 1 && entry.groups[0] === 'keep' && entry.value?.length > MOST_KEPT ? { ...entry, groups: ['mixed'] } : entry);
    // The kinds of something unknown: those of what is around it, if that says anything.
    const unknown = (around) => (around && !around.includes('keep') ? [] : ['mixed']);
    for (const [start, end] of loose) visit({ name: 'Other text', value: xml.slice(start, end), groups: ['mixed'], start, end });
    const union = (known, around) => [...new Set([...around, ...known])];

    function element(node, path, around) {
      const isStructure = isRdf(node) || (node.space === META && /^x[am]pmeta$/.test(node.name));
      const known = isStructure ? null : Groups.xmp(node.space, node.prefix, node.name) ?? unknown(around);
      const groups = known ? union(known, around ?? []) : around;
      const name = isStructure ? path : [path, node.tag].filter(Boolean).join('/');
      const { start, end } = node;
      if (known && visit({ isParent: true, name, groups, start, end })) return;
      const text = node.texts.map((each) => wordsOf(xml, each)).join('');
      const isValue = groups && !node.children.length;
      if (isValue && !isBlank(text)) {
        if (visit({ name, value: text, groups, start: node.texts[0].start, end: node.texts.at(-1).end })) return;
      } else {
        for (const each of node.texts) if (!isBlank(wordsOf(xml, each))) visit({ name: 'Other text', value: wordsOf(xml, each), groups: ['mixed'], start: each.start, end: each.end });
      }
      for (const attribute of node.attributes) {
        const { space, value } = attribute;
        if (space === XML || (space === RDF && ['parseType', 'datatype'].includes(attribute.name)) || (!value && space === RDF)) continue;
        const own = space === RDF ? unknown(groups) : space === META ? ['camera'] : Groups.xmp(space, attribute.prefix, attribute.name) ?? unknown(groups);
        visit({ name: [name, attribute.tag].filter(Boolean).join('/'), value: Xmp.decodeEntities(value), groups: union(own, groups ?? []), start: attribute.start, end: attribute.end });
      }
      const isList = isRdf(node, 'Seq', 'Bag', 'Alt') && node.children.length > 1;
      node.children.forEach((child, i) => element(child, isList ? `${name}[${i + 1}]` : name, groups));
    }
    for (const root of roots) element(root, '', null);
  }

  function list(xml) {
    const entries = [];
    walk(xml, ({ isParent, name, value, groups }) => {
      if (!isParent) entries.push({ name, value: Bytes.cleanText(value), groups });
      return false;
    });
    return entries;
  }

  function remove(xml, chosen) {
    const cuts = [];
    let isPersonalLeft = false;
    walk(xml, ({ isParent, groups, start, end }) => {
      if (Groups.goes(groups, chosen)) {
        cuts.push([start, end]);
        return true;
      }
      if (!isParent && !groups.includes('keep')) isPersonalLeft = true;
      return false;
    });
    if (!isPersonalLeft && (cuts.length || Groups.isAll(chosen))) return { xml: null, isChanged: true };
    if (!cuts.length) return { xml, isChanged: false };
    let at = 0;
    const kept = [];
    for (const [start, end] of cuts.sort((a, b) => a[0] - b[0])) {
      kept.push(xml.slice(at, start));
      at = Math.max(at, end);
    }
    const result = [...kept, xml.slice(at)].join('');
    parse(result); // It still is a sound packet.
    return { xml: result, isChanged: true };
  }

  return { list, remove, source: `const XmpEdit = (${build})();` };
})();
