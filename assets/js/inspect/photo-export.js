'use strict';

// What was read of photos, as text for a file. Pure.
//
//   json(image, result, { place, findings, entries, pictures, more })   all of one photo
//   csv(photos)            a table with a row for each of [{ image, result, error, place,
//                          findings }], where `result` is null for one that can't be read
//   cell(value)            a value of such a table. What a spreadsheet would run as a
//                          formula is made plain text by a ' before it
//   fileName(name)         "lake-details.json"
const PhotoExport = (() => {
  const LEVELS = ['high', 'medium', 'info'];

  // Programs may also begin a new cell after a semicolon, a tab or a line break.
  const defused = (text) => text.replace(/(^|[;\t\r\n])(\s*)(?=[=+\-@\uff1d\uff0b\uff0d\uff20])/g, "$1'$2");

  function cell(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return String(value);
    const shown = Labels.visible(String(value));
    const text = defused(/^[\t\r]/.test(shown) ? `'${shown}` : shown);
    return /[",;\t\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }

  const countryOf = (place) => place?.country?.name ?? null;
  const highest = (findings) => Findings.LEVELS[LEVELS.find((level) => findings.some((finding) => finding.level === level))] ?? null;
  const finding = (...ids) => ({ findings }) => findings.filter(({ id }) => ids.includes(id)).map(({ text }) => text).join(' ') || null;

  const COLUMNS = [
    ['File name', ({ image }) => image.name],
    ['Folder', ({ image }) => image.folder],
    ['Format', ({ result }) => result?.report.format],
    ['Size (bytes)', ({ image }) => image.size],
    ['Width', ({ result }) => result && PhotoDetails.sides(result.report)?.width],
    ['Height', ({ result }) => result && PhotoDetails.sides(result.report)?.height],
    ['Highest level', ({ findings }) => highest(findings)],
    ['Latitude', ({ result }) => result?.report.gps?.latitude],
    ['Longitude', ({ result }) => result?.report.gps?.longitude],
    ['Country, by the map in the app', ({ place }) => countryOf(place)],
    ['Place names', finding('places')],
    ['Names and serial numbers', finding('names')],
    ['Date and time', finding('date')],
    ['Camera and software', finding('camera')],
    ['Comments and text', finding('text')],
    ['Other findings', ({ findings }) => findings.filter(({ id, level }) => (level !== 'info' || id === 'history') && !['location', 'places', 'names', 'date', 'camera', 'text'].includes(id)).map(({ title }) => title).join(', ')],
    ['Problem', ({ error }) => error?.message],
  ];

  // With a mark at the start, by which spreadsheets know how the letters are stored.
  function csv(photos) {
    const line = (values) => values.map(cell).join(',');
    return `\ufeff${[line(COLUMNS.map(([name]) => name)), ...photos.map((photo) => line(COLUMNS.map(([, of]) => of({ findings: [], place: null, error: null, ...photo }))))].join('\r\n')}\r\n`;
  }

  function json(image, { report, hidden, parts }, { place = null, findings = [], entries = [], pictures = [], more = 0 }) {
    const { trailing = null, unknown = [] } = hidden ?? {};
    const all = {
      note: 'Made by PixelStudio on the device of its user. It can contain the location, names and other personal details of the photo.',
      file: { name: image.name, folder: image.folder || null, sizeBytes: image.size, lastChanged: image.file.lastModified ? new Date(image.file.lastModified).toISOString() : null },
      picture: { format: report.format, ...PhotoDetails.sides(report), details: Object.fromEntries(PhotoDetails.rows(report).map(({ name, value }) => [name, value])), encoding: Object.fromEntries(report.encoding) },
      location: report.gps && { ...report.gps, country: countryOf(place) },
      findings: findings.map(({ level, title, text }) => ({ level, title, text })),
      colorProfile: report.icc,
      partsBytes: Object.fromEntries(parts.map(({ id, size }) => [id, size])),
      afterTheEnd: trailing && { sizeBytes: trailing.size, firstBytes: trailing.type },
      unknownParts: unknown.map(({ name, size }) => ({ name, sizeBytes: size })),
      picturesInside: pictures.map(({ place: where, name, size, mime }) => ({ place: where, name, sizeBytes: size, type: mime })),
      entries: entries.map(({ place: where, name, value }) => ({ place: where, name, value })),
      entriesLeftOut: more || null,
      warnings: report.warnings,
    };
    // Letters that can't be seen are written by their numbers, which means the same.
    return `${JSON.stringify(all, null, 2).replace(/[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|\udb40[\udc00-\udc7f]/g, (found) => [...Array(found.length).keys()].map((i) => `\\u${found.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''))}\n`;
  }

  const fileName = (name) => `${name.replace(/\.[^.]*$/, '') || 'image'}-details.json`;

  return { cell, csv, json, fileName };
})();
