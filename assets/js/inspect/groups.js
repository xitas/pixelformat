'use strict';

// Which kind of detail each entry of a file is, wherever it is stored. A detail can be
// of several kinds, such as the time of a GPS position, and goes with any of them. What
// is not known here is "mixed": it can hold anything, so it goes with any personal kind.
// What says how to show the picture is "keep".
//
//   KEYS, PRESETS          the kinds that can be removed, and choices of them
//   presetOf(chosen)       the preset with just these kinds, or null
//   goes(groups, chosen)   whether something of these kinds goes when `chosen` are removed
//   isPersonal(chosen), isAll(chosen)   whether anything of the content of a file goes, or
//                          all of it. The rest is what follows the picture and the profile
//   exif(directory, tag, size), xmp(space, prefix, name), iptc(id), photoshop(id),
//   png(keyword)           the kinds of such an entry. xmp() gives null for unknown names
//   isTrack(keyword)       whether a text in a PNG file is an ID of the file or its history
const Groups = (function build() {
  const CONTENT = ['location', 'names', 'previews', 'dates', 'camera', 'text'];
  const KEYS = [...CONTENT, 'trailing', 'profile'];
  const PRESETS = {
    location: ['location'],
    personal: ['location', 'names', 'previews', 'dates', 'text', 'trailing'],
    all: KEYS.filter((key) => key !== 'profile'),
  };
  const isPersonal = (chosen) => CONTENT.some((key) => chosen.includes(key));
  const isAll = (chosen) => CONTENT.every((key) => chosen.includes(key));
  const goes = (groups, chosen) => groups.some((group) => chosen.includes(group) || (group === 'mixed' && isPersonal(chosen)));
  const presetOf = (chosen) => Object.keys(PRESETS).find((name) => KEYS.every((key) => PRESETS[name].includes(key) === chosen.includes(key))) ?? null;

  const KEEP = ['keep'];
  const MIXED = ['mixed'];
  // From { 'location dates': [tags] } to a map of each to its kinds.
  const byItem = (lists) => new Map(Object.entries(lists).flatMap(([groups, items]) => items.map((item) => [item, groups.split(' ')])));

  // ===== EXIF =====

  const MAIN = byItem({
    keep: [0x0100, 0x0101, 0x0102, 0x0103, 0x0106, 0x0112, 0x0115, 0x011a, 0x011b, 0x011c, 0x0128, 0x013e, 0x013f, 0x0211, 0x0212, 0x0213, 0x0214],
    names: [0x013b, 0x8298, 0x9c9d, 0xc62f],
    dates: [0x0132],
    camera: [0x000b, 0x010f, 0x0110, 0x0131, 0x013c],
    text: [0x010d, 0x010e, 0x4746, 0x4749, 0x9c9b, 0x9c9c, 0x9c9e, 0x9c9f],
    'profile mixed': [0x8773],
  });
  const DETAILS = byItem({
    keep: [0x9000, 0x9101, 0xa000, 0xa001, 0xa002, 0xa003, 0xa500],
    names: [0xa420, 0xa430, 0xa431, 0xa435, 0xa437, 0xa438],
    dates: [0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x9290, 0x9291, 0x9292],
    camera: [
      0x829a, 0x829d, 0x8822, 0x8824, 0x8827, 0x8830, 0x8831, 0x8832, 0x8833, 0x8834, 0x8835, 0x9102, 0x9201, 0x9202, 0x9203, 0x9204, 0x9205,
      0x9206, 0x9207, 0x9208, 0x9209, 0x920a, 0x9214, 0xa20e, 0xa20f, 0xa210, 0xa214, 0xa215, 0xa217, 0xa300, 0xa301, 0xa302, 0xa401, 0xa402, 0xa403,
      0xa404, 0xa405, 0xa406, 0xa407, 0xa408, 0xa409, 0xa40a, 0xa40c, 0xa432, 0xa433, 0xa434, 0xa439, 0xa43a, 0xa43b, 0xa43c, 0xa460, 0xa461, 0xa462,
    ],
    text: [0x9286, 0xa436],
    'camera mixed': [0x927c],
  });
  const GPS_TIMES = [0x07, 0x1d];
  const MOST_KEPT = 64; // Bytes that something about how to show a picture can have.

  function exif(directory, tag, size) {
    if (directory === 'gps') return GPS_TIMES.includes(tag) ? ['location', 'dates'] : ['location'];
    const groups = directory === 'interop' ? (tag <= 2 ? KEEP : MIXED) : (directory === 'exif' ? DETAILS : MAIN).get(tag) ?? MIXED;
    return groups.includes('keep') && size > MOST_KEPT ? MIXED : groups;
  }

  // ===== XMP =====

  const SPACES = {
    'http://ns.adobe.com/xap/1.0/': 'xmp', 'http://purl.org/dc/elements/1.1/': 'dc', 'http://ns.adobe.com/tiff/1.0/': 'tiff',
    'http://ns.adobe.com/exif/1.0/': 'exif', 'http://cipa.jp/exif/1.0/': 'exifEX', 'http://ns.adobe.com/exif/1.0/aux/': 'aux',
    'http://ns.adobe.com/photoshop/1.0/': 'photoshop', 'http://ns.adobe.com/xap/1.0/rights/': 'xmpRights', 'http://ns.adobe.com/xap/1.0/mm/': 'xmpMM',
    'http://ns.adobe.com/xap/1.0/sType/ResourceEvent#': 'stEvt', 'http://ns.adobe.com/xap/1.0/sType/ResourceRef#': 'stRef',
    'http://ns.adobe.com/camera-raw-settings/1.0/': 'crs', 'http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/': 'Iptc4xmpCore',
    'http://iptc.org/std/Iptc4xmpExt/2008-02-29/': 'Iptc4xmpExt', 'http://ns.useplus.org/ldf/xmp/1.0/': 'plus',
    'http://www.metadataworkinggroup.com/schemas/regions/': 'mwg-rs', 'http://www.metadataworkinggroup.com/schemas/keywords/': 'mwg-kw',
    'http://ns.microsoft.com/photo/1.2/': 'MP', 'http://ns.microsoft.com/photo/1.0/': 'MicrosoftPhoto', 'http://ns.adobe.com/lightroom/1.0/': 'lr',
    'http://ns.google.com/photos/1.0/panorama/': 'GPano', 'http://ns.google.com/photos/1.0/image/': 'GImage', 'http://ns.google.com/photos/1.0/depthmap/': 'GDepth',
    'http://ns.google.com/photos/1.0/container/': 'Container', 'http://ns.google.com/photos/1.0/container/item/': 'Item',
    'http://ns.adobe.com/hdr-gain-map/1.0/': 'hdrgm', 'http://ns.adobe.com/xap/1.0/g/img/': 'xmpGImg',
  };
  const PREFIXES = new Set(Object.values(SPACES));
  // Of names in no list: the kind of the whole space, or mixed.
  const SPACE = byItem({
    // The IDs of a file and its history tell which files belong together, as a serial number does.
    names: ['xmpRights', 'plus', 'xmpMM', 'stRef', 'stEvt'],
    camera: ['exif', 'exifEX', 'aux', 'crs', 'GPano'],
    'names text': ['mwg-rs', 'MP'],
    text: ['mwg-kw', 'lr'],
    'previews mixed': ['GImage', 'GDepth', 'Container', 'Item', 'hdrgm', 'xmpGImg'],
  });
  const PROPERTY = byItem({
    keep: [
      'tiff:Orientation', 'tiff:XResolution', 'tiff:YResolution', 'tiff:ResolutionUnit', 'tiff:ImageWidth', 'tiff:ImageLength', 'tiff:BitsPerSample', 'tiff:Compression',
      'tiff:PhotometricInterpretation', 'tiff:SamplesPerPixel', 'tiff:PlanarConfiguration', 'tiff:YCbCrPositioning', 'tiff:YCbCrSubSampling',
      'exif:ColorSpace', 'exif:PixelXDimension', 'exif:PixelYDimension', 'exif:ExifVersion', 'exif:FlashpixVersion', 'exif:ComponentsConfiguration', 'exifEX:Gamma',
      'photoshop:ColorMode', 'photoshop:ICCProfile', 'dc:format',
    ],
    location: ['photoshop:City', 'photoshop:State', 'photoshop:Country', 'Iptc4xmpCore:Location', 'Iptc4xmpCore:CountryCode', 'Iptc4xmpExt:LocationCreated', 'Iptc4xmpExt:LocationShown'],
    'location dates': ['exif:GPSTimeStamp', 'exif:GPSDateStamp'],
    'names location': ['Iptc4xmpCore:CreatorContactInfo'],
    'names text': ['Iptc4xmpExt:PersonInImage', 'Iptc4xmpExt:PersonInImageWDetails', 'Iptc4xmpExt:ArtworkOrObject'],
    names: [
      'dc:creator', 'dc:rights', 'dc:contributor', 'dc:publisher', 'photoshop:Credit', 'photoshop:Source', 'photoshop:AuthorsPosition', 'photoshop:CaptionWriter',
      'tiff:Artist', 'tiff:Copyright', 'aux:SerialNumber', 'aux:LensSerialNumber', 'aux:OwnerName', 'aux:ImageNumber', 'exif:ImageUniqueID', 'exifEX:BodySerialNumber',
      'exifEX:LensSerialNumber', 'exifEX:CameraOwnerName', 'exifEX:Photographer', 'exifEX:ImageEditor', 'photoshop:DocumentAncestors',
    ],
    dates: [
      'xmp:CreateDate', 'xmp:ModifyDate', 'xmp:MetadataDate', 'photoshop:DateCreated', 'exif:DateTimeOriginal', 'exif:DateTimeDigitized', 'tiff:DateTime', 'dc:date',
      'stEvt:when', 'stRef:lastModifyDate', 'GPano:FirstPhotoDate', 'GPano:LastPhotoDate', 'Iptc4xmpExt:CircaDateCreated',
    ],
    camera: ['tiff:Make', 'tiff:Model', 'tiff:Software', 'xmp:CreatorTool'],
    text: [
      'dc:title', 'dc:description', 'dc:subject', 'photoshop:Headline', 'photoshop:Instructions', 'photoshop:Category', 'photoshop:SupplementalCategories',
      'photoshop:TransmissionReference', 'photoshop:Urgency', 'photoshop:TextLayers', 'tiff:ImageDescription', 'exif:UserComment', 'exifEX:ImageTitle',
      'xmp:Label', 'xmp:Rating', 'xmp:Nickname', 'Iptc4xmpCore:Scene', 'Iptc4xmpCore:SubjectCode', 'Iptc4xmpCore:IntellectualGenre',
      'Iptc4xmpCore:AltTextAccessibility', 'Iptc4xmpCore:ExtDescrAccessibility',
    ],
    'previews mixed': ['xmp:Thumbnails'],
    // Names of files and folders, which often have the name of a person, and free text.
    'camera names': ['crs:RawFileName'],
    // Which program did it.
    'names camera': ['stEvt:softwareAgent', 'stEvt:parameters'],
    'names camera mixed': ['photoshop:History'],
    'camera mixed': ['exif:MakerNote', 'exif:DeviceSettingDescription'],
  });

  // Some programs forget to say which space a prefix stands for, and readers go by the
  // prefix alone. So the usual meaning counts where there is no other.
  function xmp(space, prefix, name) {
    const known = SPACES[space] ?? (space === null && PREFIXES.has(prefix) ? prefix : null);
    if (known === null) return null;
    if (/^gps/i.test(name) && !PROPERTY.has(`${known}:${name}`)) return ['location'];
    return PROPERTY.get(`${known}:${name}`) ?? SPACE.get(known) ?? null;
  }

  // ===== IPTC and the data of Photoshop =====

  const FIELD = byItem({
    keep: ['1:0', '1:90', '2:0'],
    location: ['2:26', '2:27', '2:90', '2:92', '2:95', '2:100', '2:101'],
    names: ['1:100', '2:80', '2:85', '2:110', '2:115', '2:116', '2:118', '2:122', '2:184', '2:185', '2:186', '2:187', '2:188', '2:231'],
    dates: ['1:70', '1:80', '2:30', '2:35', '2:37', '2:38', '2:47', '2:55', '2:60', '2:62', '2:63'],
    camera: ['2:65', '2:70'],
    text: ['2:4', '2:5', '2:7', '2:10', '2:12', '2:15', '2:20', '2:22', '2:25', '2:40', '2:103', '2:105', '2:120', '2:121'],
    'previews mixed': ['2:200', '2:201', '2:202'],
  });
  const RESOURCE = byItem({
    keep: [0x03ed, 0x03f3, 0x0406, 0x040d, 0x0411, 0x0419, 0x2710],
    names: [0x040a, 0x040b],
    camera: [0x0421],
    previews: [0x0409, 0x040c],
    'profile mixed': [0x040f],
  });
  const iptc = (id) => FIELD.get(id) ?? MIXED;
  const photoshop = (id) => RESOURCE.get(id) ?? MIXED;

  // ===== Text in PNG files =====

  // The IDs of a file and its history, as some programs copy them from other places.
  const isTrack = (keyword) => /(?:Document|Instance|ImageUnique)ID$|DerivedFrom|\b(?:xmpMM|stRef|stEvt):/i.test(keyword);
  const KEYWORDS = [
    [/^(?:author|copyright|creator|artist|owner|disclaimer|photographer|rights)$/i, ['names']],
    [/^(?:creation time|modification time|date|datetime|modify date|date:\w+|timestamp)$/i, ['dates']],
    [/^(?:software|source|camera|make|model)$/i, ['camera']],
    [/gps|latitude|longitude|location/i, ['location', 'mixed']],
    [/^raw profile type|[:=]/i, MIXED],
  ];
  const png = (keyword) => (isTrack(keyword) ? ['names'] : KEYWORDS.find(([pattern]) => pattern.test(keyword))?.[1] ?? ['text']);

  return { CONTENT, KEYS, PRESETS, presetOf, goes, isPersonal, isAll, exif, xmp, iptc, photoshop, png, isTrack, source: `const Groups = (${build})();` };
})();
