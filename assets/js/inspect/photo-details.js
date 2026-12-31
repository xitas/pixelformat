'use strict';

// What a report says about the picture and the camera, in words, and what would make
// the file smaller. Pure.
//
//   cameraName(make, model)      "Nikon D850" from "NIKON CORPORATION" and "NIKON D850"
//   dateInWords(text)            "21 June 2026, 18:42:10" from the dates of a report
//   camera(report), software(report)   by EXIF or XMP, or ""
//   sides(report)                { width, height } as the picture is shown, or null
//   rows(report)                 [{ name, value }], only those with a value
//   advice(report, parts)        [{ text, tool }]: what would help, and where. `parts`
//                                are those of FileParts
const PhotoDetails = (() => {
  // Brands as people write them, by the first word of the camera's make or model.
  const BRANDS = new Map(
    ['Apple', 'Canon', 'Casio', 'DJI', 'Fujifilm', 'Google', 'GoPro', 'Hasselblad', 'HTC', 'Huawei', 'Kodak', 'Konica', 'Leica', 'LG', 'Minolta', 'Motorola',
      'Nikon', 'Nokia', 'Olympus', 'OnePlus', 'Panasonic', 'Pentax', 'Ricoh', 'Samsung', 'Sigma', 'Sony', 'Xiaomi'].map((brand) => [brand.toLowerCase(), brand]),
  );
  const COMPANY_SUFFIX = /[\s,]+(?:corporation|corp|company|co|ltd|limited|inc|gmbh|ag|imaging|optical|camera|electronics|techwin|digital)\b\.?/gi;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const LARGE_SIDE = 2560; // Pixels. More than most screens show.
  const LOW_QUALITY = 60; // Of a JPEG file. Saving it again helps little.
  const NOTABLE = 0.05; // Of a file.

  function cameraName(make, model) {
    const words = (text) => (text || '').split(/\s+/).filter(Boolean);
    const modelWords = words(model);
    const ownBrand = modelWords.length > 0 && BRANDS.get(modelWords[0].toLowerCase());
    if (ownBrand) return [ownBrand, ...modelWords.slice(1)].join(' ');
    const brand = BRANDS.get((words(make)[0] || '').replace(/,$/, '').toLowerCase()) || words((make || '').replace(COMPANY_SUFFIX, '')).join(' ');
    const name = modelWords.join(' ');
    if (!brand || name.toLowerCase().startsWith(brand.toLowerCase())) return name;
    return [brand, name].filter(Boolean).join(' ');
  }

  // Anything else stays as it is.
  function dateInWords(text) {
    const known = String(text).replace(/ \(time zone unknown\)$/, '');
    const [, year, month, day, time = '', zone = ''] = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d:\d\d(?::\d\d)?)(?:\.\d+)?)?\s*(.*)$/.exec(known) ?? [];
    if (!MONTHS[month - 1] || Number(day) < 1 || Number(day) > 31) return known;
    const date = `${Number(day)} ${MONTHS[month - 1]} ${year}${time && `, ${time}`}`;
    const of = zone.replace(/^\((.*)\)$/, '$1').replace(/^Z$/, 'UTC').replace(/^[+-]\d\d:\d\d$/, 'UTC$&');
    return of ? `${date} (${of})` : date;
  }

  const inXmp = (report, key) => report.xmp?.fields.find((field) => field.key === key)?.value;
  const fieldsOf = (report) => report.exif?.fields ?? {};

  function camera(report) {
    const { make = inXmp(report, 'tiff:Make'), model = inXmp(report, 'tiff:Model') } = fieldsOf(report);
    return cameraName(make, model);
  }

  function software(report) {
    const names = [fieldsOf(report).software, inXmp(report, 'xmp:CreatorTool')].filter(Boolean);
    return [...new Set(names)].join(' and ');
  }

  const encoded = (report, name) => report.encoding.find(([key]) => key === name)?.[1];

  // HEIC and AVIF files have a turn of their own in the place of the one in EXIF.
  function sides(report) {
    const { width, height } = report;
    if (!width || !height) return null;
    const isHeif = ['heic', 'avif'].includes(report.kind);
    const isOnItsSide = isHeif ? /\b(?:90|270)\b/.test(encoded(report, 'Rotation (irot)')) : report.exif?.orientation >= 5;
    return isOnItsSide ? { width: height, height: width } : { width, height };
  }

  const quality = (report) => Number(/\d+/.exec(encoded(report, 'Estimated quality'))?.[0]) || null;

  function animation({ frames, durationMs, loop }) {
    const words = [`${frames} ${frames === 1 ? 'picture' : 'pictures'}`];
    if (durationMs > 0) words.push(`${Number((durationMs / 1000).toFixed(2))} s`);
    if (loop) words.push({ Infinite: 'repeats without end', 'Plays once': 'plays once' }[loop] ?? `plays ${loop}`);
    return words.join(', ');
  }

  function rows(report) {
    const fields = fieldsOf(report);
    const size = sides(report);
    const megapixels = size && (size.width * size.height) / 1e6;
    const date = (value) => value && dateInWords(value);
    return [
      ['Camera', camera(report)],
      ['Lens', fields.lensModel ?? inXmp(report, 'exifEX:LensModel') ?? inXmp(report, 'aux:Lens') ?? fields.lensSpecification],
      ['Exposure', [fields.shutterSpeed, fields.aperture, fields.exposureCompensation].filter(Boolean).join(', ')],
      ['Focal length', fields.focalLength],
      ['ISO', fields.iso],
      ['Flash', fields.flash],
      ['Taken', date(fields.dateTaken ?? inXmp(report, 'exif:DateTimeOriginal'))],
      ['Last changed', date(fields.dateModified ?? inXmp(report, 'xmp:ModifyDate'))],
      ['Size', size && `${size.width} × ${size.height} pixels${megapixels >= 0.1 ? `, ${megapixels.toFixed(1)} megapixels` : ''}`],
      ['Color profile', report.icc && (report.icc.description || 'Yes, without a name')],
      ['Bits', report.colorDepth],
      ['Transparency', report.alphaDetail && (report.alpha ? 'Yes' : 'No')],
      ['JPEG quality', quality(report) && `About ${quality(report)} of 100, estimated`],
      ['Animation', report.animation && animation(report.animation)],
    ].filter(([, value]) => value).map(([name, value]) => ({ name, value: Labels.visible(String(value)) }));
  }

  // Numbers only where they were measured.
  function advice(report, parts) {
    const total = parts.reduce((sum, { size }) => sum + size, 0);
    const of = (...ids) => parts.filter(({ id }) => ids.includes(id)).reduce((sum, { size }) => sum + size, 0);
    const size = sides(report);
    const found = [];
    if (size && Math.max(size.width, size.height) > LARGE_SIDE && !report.animation) {
      found.push({ text: `The picture has ${size.width} × ${size.height} pixels, which is more than most screens show. Fewer pixels make a smaller file.`, tool: 'resize' });
    }
    if (!['jpeg', 'png', 'webp'].includes(report.kind)) return found;
    if (of('picture') > total / 2 && !(quality(report) <= LOW_QUALITY)) {
      found.push({ text: `Most of the file is the picture itself. ${report.kind === 'png' ? 'Fewer colors' : 'A lower quality'} can make it smaller.`, tool: 'compress' });
    }
    if (of('previews', 'information') > total * NOTABLE) {
      found.push({ text: `Hidden information and small previews take ${Labels.size(of('previews', 'information'))}. Compress leaves them out.`, tool: 'compress' });
    }
    return found;
  }

  return { cameraName, dateInWords, camera, software, sides, rows, advice };
})();
