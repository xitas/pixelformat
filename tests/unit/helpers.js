'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

// The file in assets/js that defines each global.
const FILES = {
  Cleaner: 'cleaner.js',
  Colors: 'colors.js',
  Compare: 'compare.js',
  Compress: 'compress.js',
  CompressTool: 'compress-tool.js',
  ConvertTool: 'convert-tool.js',
  Crop: 'crop.js',
  CropView: 'crop-view.js',
  Cut: 'cut.js',
  Decode: 'decode.js',
  Dom: 'dom.js',
  Downloads: 'downloads.js',
  Encode: 'encode.js',
  Engine: 'engine.js',
  Fit: 'fit.js',
  Folders: 'folders.js',
  Formats: 'formats.js',
  Images: 'images.js',
  Intake: 'intake.js',
  Labels: 'labels.js',
  Metadata: 'metadata.js',
  Names: 'names.js',
  PngPack: 'png-pack.js',
  Pool: 'pool.js',
  Pwa: 'pwa.js',
  Queue: 'queue.js',
  Resize: 'resize.js',
  ResizeChoices: 'resize-choices.js',
  ResizeTool: 'resize-tool.js',
  Resolution: 'resolution.js',
  Settings: 'settings.js',
  SharedImages: 'shared-images.js',
  Shell: 'shell.js',
  Shortcuts: 'shortcuts.js',
  SmallPictures: 'small-pictures.js',
  Steps: 'steps.js',
  Strip: 'strip.js',
  Support: 'support.js',
  SvgFile: 'svg-file.js',
  SwCore: 'sw-core.js',
  Theme: 'theme.js',
  TiffRead: 'tiff-read.js',
  ToolParts: 'tool-parts.js',
  Tools: 'tools.js',
  Undo: 'undo.js',
  Views: 'views.js',
  Writers: 'writers.js',
  Zip: 'zip.js',
};

// Those that know nothing of the page or the app, in the order they load.
const ENGINE = ['SvgFile', 'Formats', 'Metadata', 'Resolution', 'Names', 'Zip', 'Cleaner', 'PngPack', 'Writers', 'TiffRead', 'Support', 'Decode', 'Resize', 'Encode', 'Fit', 'Colors', 'Compress', 'Crop', 'Cut', 'Pool', 'Engine'];

// Runs page scripts together, the way <script> tags share globals, and returns
// their globals.
function loadScripts(names, { window = {}, document = {} } = {}) {
  const source = names
    .map((name) => fs.readFileSync(path.join(ROOT, 'assets', 'js', FILES[name]), 'utf8'))
    .join('\n');
  return new Function('window', 'document', `${source}\nreturn { ${names.join(', ')} };`)(window, document);
}

const readFixture = (name) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', name)));

function fakeStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => void items.set(key, String(value)),
    removeItem: (key) => void items.delete(key),
  };
}

module.exports = { ROOT, FILES, ENGINE, loadScripts, readFixture, fakeStorage };
