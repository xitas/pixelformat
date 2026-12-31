'use strict';

// Two photos detail by detail. Pure.
//
//   detailsOf(image, result, entries, findings)   [{ part, name, value }] of all that is
//                       known of a photo: the file, what it reveals, the picture and the
//                       camera, and all its `entries`, [{ place, name, value }]
//   rows(a, b)          [{ part, name, values, differs }] of two such lists, part by part.
//                       `values` has null where one of them has no such detail
const PhotoCompare = (() => {
  const PARTS = { file: 'File', reveals: 'What it reveals', camera: 'Picture and camera' };

  function detailsOf(image, { report }, entries, findings) {
    return [
      { part: PARTS.file, name: 'Name', value: image.name },
      { part: PARTS.file, name: 'Format', value: report.format },
      { part: PARTS.file, name: 'Size', value: `${Labels.size(image.size)} (${image.size.toLocaleString('en')} bytes)` },
      ...findings.map(({ title, text }) => ({ part: PARTS.reveals, name: title, value: text })),
      ...PhotoDetails.rows(report).map(({ name, value }) => ({ part: PARTS.camera, name, value })),
      ...entries.map(({ place, name, value }) => ({ part: place, name, value })),
    ];
  }

  // The same name again is another detail: "Comment", then "Comment, number 2".
  function byKey(details) {
    const seen = new Map();
    return new Map(details.map(({ part, name, value }) => {
      const key = `${part}\n${name}`;
      const number = (seen.get(key) ?? 0) + 1;
      seen.set(key, number);
      return [`${key}\n${number}`, { part, name: number > 1 ? `${name}, number ${number}` : name, value: String(value) }];
    }));
  }

  function rows(a, b) {
    const [first, second] = [a, b].map(byKey);
    const parts = new Map(); // Each with its rows, in the order they first appear.
    for (const [key, { part, name }] of [...first, ...second]) {
      if (!parts.has(part)) parts.set(part, new Map());
      const values = [first, second].map((map) => map.get(key)?.value ?? null);
      parts.get(part).set(key, { part, name, values, differs: values[0] !== values[1] });
    }
    return [...parts.values()].flatMap((own) => [...own.values()]);
  }

  return { PARTS, detailsOf, rows };
})();
