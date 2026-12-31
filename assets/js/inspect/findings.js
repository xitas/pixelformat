'use strict';

// What a file reveals about the people behind it: a list of findings, each High,
// Medium or Info, with a title and a sentence with the real values. It never calls a
// file safe, as only the usual places are looked at. Pure.
//
//   list(report, { hidden, thumbnails, place })   [{ level, id, title, text }]. `report`
//                            is that of FileInfo, `hidden` that of HiddenData,
//                            `thumbnails` those of Previews and `place` that of Geo
//   counts(findings)         "3 High, 2 Medium", or ""
//   spoken(findings)         "3 high, 2 medium findings"
//   isPartlyRead(report, { hidden })   whether there may be more, as part of the file
//                            could not be read
const Findings = (() => {
  const LEVELS = { high: 'High', medium: 'Medium', info: 'Info' };
  const NOTHING_FOUND = 'No personal details found in the usual places';
  const NO_GUARANTEE = 'This is no guarantee. A file can have details in places that are not looked at, and the picture itself can show a lot.';
  const NAME_KEYS = /^(author|copyright|creator|artist|owner)$/i;
  const MAX_VALUE = 80; // Letters of one value.
  const MAX_VALUES = 4;
  // Names of countries that need "the".
  const WITH_ARTICLE = /^(?:United |Netherlands|Philippines|Bahamas|Gambia|Maldives|Czech Republic|Dominican Republic|Central African|Democratic Republic|Republic of|Vatican)|(?:Islands|Territory|Territories|Emirates|Lands)$/;

  const short = (text) => {
    const line = Labels.visible(String(text)).replace(/\s+/g, ' ').trim();
    const letters = [...line];
    return letters.length > MAX_VALUE ? `${letters.slice(0, MAX_VALUE).join('').trimEnd()}…` : line;
  };
  const quoted = (text) => `“${short(text)}”`;
  const capital = (text) => text[0].toUpperCase() + text.slice(1);
  const some = (values, max = MAX_VALUES) => [...values.slice(0, max), ...(values.length > max ? [`and ${values.length - max} more`] : [])].join(', ');
  const inXmp = (report, key) => report.xmp?.fields.find((field) => field.key === key)?.value;

  // [[what, value]] with each value once, under its first name.
  function unique(pairs) {
    const seen = new Set();
    return pairs.filter(([, value]) => value && !seen.has(String(value).trim()) && seen.add(String(value).trim()));
  }

  function location(gps, place) {
    const country = place?.country && `${WITH_ARTICLE.test(place.country.name) ? 'the ' : ''}${place.country.name}`;
    const where = country ? `${place.reason === 'near' ? 'Near' : 'In'} ${country}` : `At ${gps.coordinates}`;
    return `${where}. Anyone with the file can look up the exact spot.`;
  }

  function names(report) {
    const { cameraOwner, artist, copyright } = report.exif?.fields ?? {};
    const iptc = report.iptc?.fields ?? {};
    return unique([
      ['owner', cameraOwner], ['artist', artist], ['copyright', copyright],
      ['creator', inXmp(report, 'dc:creator')], ['credit', inXmp(report, 'photoshop:Credit')], ['rights', inXmp(report, 'dc:rights')],
      ['creator', iptc.creator && [iptc.creator].flat().join(', ')], ['credit', iptc.credit], ['copyright', iptc.copyright],
      ...report.text.filter(({ key }) => NAME_KEYS.test(key)).map(({ key, value }) => [key.toLowerCase(), value]),
    ]).map(([what, value]) => `${what} ${quoted(value)}`);
  }

  function date(report) {
    const { dateTaken, dateDigitized, dateModified } = report.exif?.fields ?? {};
    const taken = dateTaken ?? dateDigitized ?? inXmp(report, 'exif:DateTimeOriginal') ?? inXmp(report, 'photoshop:DateCreated') ?? report.iptc?.fields.dateCreated ?? report.gps?.timestamp;
    if (taken) return short(PhotoDetails.dateInWords(taken));
    return dateModified ? `Last changed on ${short(PhotoDetails.dateInWords(dateModified))}` : '';
  }

  function texts(report) {
    const { description, userComment, keywords } = report.exif?.fields ?? {};
    const iptc = report.iptc?.fields ?? {};
    return unique([
      ['description', description], ['comment', userComment], ['keywords', keywords],
      ['title', inXmp(report, 'dc:title')], ['description', inXmp(report, 'dc:description')], ['keywords', inXmp(report, 'dc:subject')],
      ['title', iptc.title], ['caption', iptc.caption], ['keywords', iptc.keywords && [iptc.keywords].flat().join(', ')], ['instructions', iptc.instructions],
      ...report.text.filter(({ key }) => !NAME_KEYS.test(key) && !/^Raw profile type/i.test(key))
        .map(({ key, value }) => [/ comment$/.test(key) ? 'comment' : short(key), value]),
    ]).map(([what, value]) => `${what} ${quoted(value)}`);
  }

  function camera(report) {
    const { lensModel, hostComputer } = report.exif?.fields ?? {};
    const device = PhotoDetails.camera(report) || (lensModel ? `lens ${lensModel}` : '');
    const programs = PhotoDetails.software(report);
    const all = [device && short(device), programs && `saved with ${short(programs)}`, hostComputer && hostComputer !== report.exif.fields.model && `on ${quoted(hostComputer)}`].filter(Boolean);
    return { hasDevice: Boolean(device), text: all.length ? capital(all.join(', ')) : '' };
  }

  function list(report, { hidden = null, thumbnails = [], place = null } = {}) {
    const found = { high: [], medium: [], info: [] };
    const add = (level, id, title, text) => found[level].push({ level, id, title, text });
    const { exif, gps } = report;

    if (gps?.coordinates) add('high', 'location', 'Location', location(gps, place));
    const people = names(report);
    const serials = [['camera', exif?.fields.bodySerialNumber], ['lens', exif?.fields.lensSerialNumber]].filter(([, value]) => value).map(([what, value]) => `${what} ${short(value)}`);
    if (people.length || serials.length) {
      add('high', 'names', people.length && serials.length ? 'Names and serial numbers' : people.length ? 'Names' : 'Serial numbers', capital([some(people, MAX_VALUES - serials.length), ...serials].filter(Boolean).join(', ')));
    }
    const { location: spot, city, region, country } = report.iptc?.fields ?? {};
    const places = [spot, city, region, country].filter(Boolean);
    if (places.length) add('high', 'places', 'Place names', places.map(short).join(', '));
    const isOther = thumbnails?.some(({ same }) => same === false);
    if (isOther) add('high', 'preview', 'An older version of the picture', 'The small preview inside the file differs from the picture. It may show what was cut off or covered later.');

    if (date(report)) add('medium', 'date', 'Date and time', date(report));
    const device = camera(report);
    if (device.text) add('medium', 'camera', device.hasDevice ? (/saved with/i.test(device.text) ? 'Camera and software' : 'Camera') : 'Software', device.text);
    if (gps && !gps.coordinates) add('medium', 'gps', 'GPS data without a position', capital([gps.altitude, gps.direction && `direction ${gps.direction}`, gps.timestamp, gps.speed].filter(Boolean).join(', ') || 'It may tell where the photo was taken.'));
    if (exif?.hasMakerNote) add('medium', 'maker-notes', 'Notes of the camera', 'This app can’t read them. They often have serial numbers.');
    const written = texts(report);
    if (written.length) add('medium', 'text', 'Comments and text', capital(some(written)));
    const pictures = (report.multiPicture ?? []).slice(1);
    if (pictures.length) add('medium', 'pictures', 'More pictures in the file', capital(some(pictures.map(({ type, size }) => `${type}, ${Labels.size(size)}`))));
    const { trailing = null, unknown = [] } = hidden ?? {};
    const isPadding = /padding/.test(trailing?.type);
    if (trailing && !isPadding) add('medium', 'trailing', 'Data after the end of the picture', `${Labels.size(trailing.size)}, by its first bytes: ${trailing.type}. Most programs that show the picture ignore it.`);
    if (unknown.length) add('medium', 'unknown', 'Unknown parts', `${some(unknown.map(({ name, size }) => `${short(name)}, ${Labels.size(size)}`))}. They can hold anything.`);

    if (report.thumbnails.length && !isOther) add('info', 'same-preview', 'Small preview', thumbnails?.length && thumbnails.every(({ same }) => same) ? 'It looks the same as the picture.' : 'It could not be compared with the picture.');
    const linked = tracks(report);
    if (linked) add('info', 'history', 'Unique IDs and history', linked);
    if (report.icc) add('info', 'profile', 'Color profile', report.icc.description ? `${capital(quoted(report.icc.description))}. It tells how to show the colors.` : 'It tells how to show the colors.');
    if (isPadding) add('info', 'padding', 'Empty bytes after the end of the picture', `${Labels.size(trailing.size)} of zeros.`);
    return Object.values(found).flat();
  }

  // What tells which files belong together. The same ID can be in several places.
  function tracks(report) {
    const { events = 0, photoshopHistory = false, ids = [] } = report.xmp?.history ?? {};
    const texts = report.text.map(({ key }) => key).filter(Groups.isTrack);
    const all = new Set([...ids, ...(report.iptc?.ids ?? []), ...texts, ...(report.exif?.fields.uniqueId ? ['ImageUniqueID'] : [])].map((name) => name.replace(/^.*:/, '')));
    const isHistory = (name) => /^(?:History|action|when|changed|parameters|softwareAgent)$/i.test(name);
    const count = [...all].filter((name) => !isHistory(name)).length;
    const hasList = photoshopHistory || report.iptc?.hasHistory || (!events && [...all].some(isHistory));
    const found = [count && `${Labels.count(count, 'ID')} that this picture can share with its copies and other versions`, events && `a history of ${Labels.count(events, 'editing step')}`, hasList && 'a written history of what was done to it'].filter(Boolean);
    return found.length ? `${capital(found.join(', and '))}. This can show which files belong together.` : '';
  }

  const countOf = (findings, level) => findings.filter((finding) => finding.level === level).length;
  const levels = (findings) => ['high', 'medium'].map((level) => [level, countOf(findings, level)]).filter(([, count]) => count);

  const counts = (findings) => levels(findings).map(([level, count]) => `${count} ${LEVELS[level]}`).join(', ');

  function spoken(findings) {
    const found = levels(findings);
    if (!found.length) return NOTHING_FOUND;
    return `${found.map(([level, count]) => `${count} ${level}`).join(', ')} ${found.at(-1)[1] === 1 ? 'finding' : 'findings'}`;
  }

  const isPartlyRead = (report, { hidden = null } = {}) => hidden === null || report.warnings.length > 0;

  return { LEVELS, NOTHING_FOUND, NO_GUARANTEE, list, counts, spoken, isPartlyRead };
})();
