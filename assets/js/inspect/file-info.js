'use strict';

// Format detection and the public entry point. The parsers live in
// bytes.js, tiff.js, exif.js, icc.js, xmp.js, iptc.js, isobmff.js and the *-info.js files, which must
// be loaded first. Everything here operates on an in-memory ArrayBuffer.
// Nothing performs any network access, and nothing is persisted anywhere.
//
//   analyze(buffer, { onStep, pause })   a promise of what the file says. Fails with a
//     Formats.ImageError where the format can't be read: "left-out" or "unknown"
//   detectFormat(bytes)                  its kind, or null
const FileInfo = (function build() {
  const { ascii, fmtInt, round, MAX_TEXT_ENTRIES } = Bytes;
  const { interpretExif, interpretGps, formatDms } = Exif;
  const { parseXmp, xmpPosition } = Xmp;
  const { getTag } = Tiff;
  const { parseIptc, iptcInResources } = Iptc;
  const { parse: parseJpeg } = JpegInfo;
  const { parse: parsePng } = PngInfo;
  const { parse: parseGif } = GifInfo;
  const { parse: parseWebp } = WebpInfo;
  const { parse: parseTiffFile } = TiffInfo;
  const { parse: parseHeif, heifKind } = HeifInfo;

  // ===== Format detection =====

  function detectFormat(bytes) {
    if (bytes.length < 12) return null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
    if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG' && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'png';
    const sig = ascii(bytes, 0, 6);
    if (sig === 'GIF87a' || sig === 'GIF89a') return 'gif';
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
    const heif = heifKind(bytes);
    if (heif) return heif;
    if ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
        (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)) return 'tiff';
    return null;
  }

  function identifyUnsupported(bytes) {
    const ftyp = ascii(bytes, 4, 4) === 'ftyp' ? ascii(bytes, 8, 4) : '';
    // HEIC, HEIF and AVIF are read (see heifKind); other brands are video.
    if (ftyp) return 'Video and other MP4-type';
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'BMP';
    if (bytes[0] === 0 && bytes[1] === 0 && (bytes[2] === 1 || bytes[2] === 2) && bytes[3] === 0) return 'ICO/CUR';
    if (ascii(bytes, 0, 4) === '8BPS') return 'Photoshop (PSD)';
    if ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2b) || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[3] === 0x2b)) return 'BigTIFF';
    if (ascii(bytes, 0, 4) === '%PDF') return 'PDF';
    const head = ascii(bytes, 0, 512).trimStart().toLowerCase();
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'SVG';
    return null;
  }

  // ===== Public entry point =====

  // A step reporter that tells each step only once.
  function reportOnce(onStep) {
    const told = new Set();
    return (name) => {
      if (!onStep || told.has(name)) return;
      told.add(name);
      onStep(name);
    };
  }

  // How often long loops offer to pause (see the `pause` option of analyze).
  const PAUSE_EVERY = 1024;

  const FORMATS = {
    jpeg: { name: 'JPEG', mime: 'image/jpeg', parse: parseJpeg },
    png: { name: 'PNG', mime: 'image/png', parse: parsePng },
    gif: { name: 'GIF', mime: 'image/gif', parse: parseGif },
    webp: { name: 'WebP', mime: 'image/webp', parse: parseWebp },
    tiff: { name: 'TIFF', mime: 'image/tiff', parse: parseTiffFile },
    heic: { name: 'HEIC', mime: 'image/heic', parse: parseHeif },
    avif: { name: 'AVIF', mime: 'image/avif', parse: parseHeif },
  };

  const NAMES = 'JPEG, PNG, WebP, GIF, TIFF, HEIC, HEIF and AVIF images';

  // Analyze an image file's bytes.
  // @param {ArrayBuffer} buffer
  // @param {object} [options]
  // @param {(step: string) => void} [options.onStep] told each step once, as it starts:
  //   "structure", then any of "exif", "icc", "xmp", "iptc" and "text"
  // @param {() => (Promise|undefined)} [options.pause] awaited every so often in long
  //   loops, so work on the page's own thread can let the page respond
  // @param {boolean} [options.keepsRaw] adds `raw`: { xmp, iptc }, the text of the XMP packet
  //   and the bytes of the IPTC fields, or null
  // @returns {Promise<object>} structured metadata result
  async function analyze(buffer, { onStep = null, pause = null, keepsRaw = false } = {}) {
    const bytes = new Uint8Array(buffer);
    const kind = detectFormat(bytes);
    if (!kind) {
      const other = identifyUnsupported(bytes);
      throw new Formats.ImageError(
        other ? 'left-out' : 'unknown',
        other
          ? `The hidden information of ${other} files can’t be read. That works for ${NAMES}.`
          : `This file is not an image that can be read. That works for ${NAMES}.`,
      );
    }

    const fmt = FORMATS[kind];
    const out = {
      kind,
      format: fmt.name,
      mime: fmt.mime,
      width: null,
      height: null,
      colorModel: null,
      colorDepth: null,
      bitsPerPixel: null,
      alpha: null,
      alphaDetail: null,
      encoding: [],
      animation: null,
      icc: null,
      xmp: null,
      iptc: null,
      text: [],
      exif: null,
      gps: null,
      resolution: null,
      warnings: [],
      tiff: null,
      xmpString: null,
      thumbnails: [],
      multiPicture: null,
      step: reportOnce(onStep),
      pause,
    };
    out.step('structure');

    try {
      await fmt.parse(buffer, bytes, out);
    } catch (err) {
      if (err instanceof Formats.ImageError) throw err; // A pause stopped the work.
      out.warnings.push(`Part of the ${fmt.name} structure could not be read (${err.message}).`);
    }

    if (out.textSkipped) out.warnings.push(`Only the first ${fmtInt(MAX_TEXT_ENTRIES)} text entries are shown.`);

    if (out.tiff) {
      out.step('exif');
      out.warnings.push(...out.tiff.warnings);
      try {
        // In a TIFF file IFD1 is the second page; elsewhere it describes the EXIF thumbnail.
        if (kind !== 'tiff' && out.tiff.thumbnail) out.thumbnails.unshift({ source: 'EXIF', bytes: out.tiff.thumbnail.bytes });
        out.exif = interpretExif(out.tiff);
        out.gps = interpretGps(out.tiff.gps, out.tiff.littleEndian);
        if (kind === 'jpeg' && out.exif.thumbnailBytes) {
          out.encoding.push(['Embedded EXIF thumbnail', `Yes (${(out.exif.thumbnailBytes / 1024).toFixed(1)} KB)`]);
        }
        if (out.exif.hasMakerNote) out.encoding.push(['Maker notes', 'Present (proprietary, not decoded)']);
      } catch (err) {
        out.warnings.push(`EXIF data was found but could not be interpreted (${err.message}).`);
      }
    }

    if (out.xmpString) {
      out.step('xmp');
      try {
        out.xmp = parseXmp(out.xmpString);
        if (out.xmp.thumbnail) out.thumbnails.push({ source: 'XMP', bytes: out.xmp.thumbnail });
        delete out.xmp.thumbnail;
        const position = xmpPosition(out.xmpString);
        if (position && !(out.gps && out.gps.coordinates)) {
          const { latitude, longitude } = position;
          out.gps = {
            ...out.gps, latitude: round(latitude, 6), longitude: round(longitude, 6), latitudeDms: formatDms(latitude, 'N', 'S'),
            longitudeDms: formatDms(longitude, 'E', 'W'), coordinates: `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`,
          };
        }
      } catch {
        out.xmp = { size: out.xmpString.length, fields: [] };
      }
    }

    // TIFF files (and, rarely, EXIF blocks) keep IPTC in a tag, or in Photoshop resources.
    if (out.tiff && !out.iptcBytes) {
      const naa = getTag(out.tiff.ifd0, 0x83bb);
      const photoshop = getTag(out.tiff.ifd0, 0x8649);
      if (naa instanceof Uint8Array) out.iptcBytes = naa;
      else if (photoshop instanceof Uint8Array) out.iptcBytes = iptcInResources(photoshop);
    }
    if (out.iptcBytes) {
      out.step('iptc');
      const { fields, ids, hasHistory, charset, count, damaged, skipped } = parseIptc(out.iptcBytes);
      out.iptc = { charset, count, fields, ids, hasHistory };
      if (damaged) out.warnings.push(`The IPTC data is damaged (${damaged}); only part of it was read.`);
      if (skipped) out.warnings.push(`Only the first ${fmtInt(count)} IPTC fields were read.`);
    }

    out.resolution = (out.exif && out.exif.fields.resolution) || out.jfifResolution || out.pngResolution || null;

    if (out.width === 0 || out.height === 0) {
      out.width = out.width || null;
      out.height = out.height || null;
    }

    if (keepsRaw) out.raw = { xmp: out.xmpString, iptc: out.iptcBytes ?? null };
    // Internal parse state is not part of the public result.
    delete out.textSkipped;
    delete out.step;
    delete out.pause;
    delete out.tiff;
    delete out.xmpString;
    delete out.iptcBytes;
    delete out.jfifResolution;
    delete out.pngResolution;
    return out;
  }

  return {
    analyze,
    detectFormat,
    PAUSE_EVERY,
    SUPPORTED_FORMATS: Object.values(FORMATS).map((f) => f.name),
    source: `const FileInfo = (${build})();`,
  };
})();
