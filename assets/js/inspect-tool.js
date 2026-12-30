'use strict';

// Page UI: the Inspect tool, as far as the app has to know it before it is opened. Its
// code is large, so the rest is loaded then, and the map only for a photo with a
// location. For now it is offered on this computer only: by "npm run serve", or opened
// from a file on disk.
const InspectTool = (() => {
  const FOLDER = 'assets/js/inspect/';
  const STYLE = 'assets/css/inspect.css';
  // In the order they need each other.
  const CODE = [
    'bytes', 'tiff', 'exif', 'icc', 'xmp', 'iptc', 'isobmff', 'jpeg-info', 'png-info', 'gif-info', 'webp-info', 'tiff-info', 'heif-info', 'file-info',
    'part-reader', 'previews', 'hidden-data', 'file-parts',
    'groups', 'exif-edit', 'xmp-edit', 'iptc-edit', 'photo-parts', 'inventory', 'remover',
    'photo-reader', 'geo', 'photo-details', 'findings', 'photo-compare', 'photo-export',
    'map-view', 'everything-view', 'remove-panel', 'compare-view', 'export-dialog', 'inspect-view',
  ].map((name) => `${FOLDER}${name}.js`);
  const WORLD = `${FOLDER}world.js`;
  const READS = ['jpeg', 'png', 'webp', 'avif', 'gif', 'tiff', 'heic'];

  const isOffered = ({ protocol, hostname } = {}) => protocol === 'file:' || ['localhost', '127.0.0.1'].includes(hostname);

  const loaded = new Map(); // Promises, by address.

  function attach(node) {
    return new Promise((resolve, reject) => {
      node.onload = resolve;
      node.onerror = () => {
        node.remove();
        reject(new Error(`${node.src || node.href} could not be loaded`));
      };
      document.head.append(node);
    });
  }

  // Loads a script or a style sheet once. What failed can be tried again.
  function load(address) {
    if (!loaded.has(address)) {
      const work = attach(address.endsWith('.css') ? Dom.make('link', { rel: 'stylesheet', href: address }) : Dom.make('script', { src: address }));
      loaded.set(address, work);
      work.catch(() => loaded.delete(address));
    }
    return loaded.get(address);
  }

  // All are fetched at once, but each runs only after those that it needs.
  async function loadCode() {
    const style = load(STYLE);
    style.catch(() => {}); // Also when a script fails first.
    for (const href of CODE) if (!loaded.has(href)) document.head.append(Dom.make('link', { rel: 'preload', as: 'script', href }));
    for (const address of CODE) await load(address);
    await style;
  }

  async function settingsPanel(host) {
    await loadCode();
    return InspectView.settingsPanel(host);
  }

  return {
    id: 'inspect', name: 'Inspect', isReport: true, busyText: 'Reading…', saveTexts: ['Remove and save', 'Remove from all (.zip)'],
    intro: { note: 'Shows what a photo reveals, such as where, when and with which camera it was taken.', formats: () => [['Reads', READS]] },
    shortcuts: [['Zoom the map, when it is focused', 'Plus', 'Minus', '0']],
    isOffered, load, settingsPanel, loadWorld: () => load(WORLD), CODE, WORLD, STYLE,
    makeFile: (...all) => InspectView.makeFile(...all),
    process: (...all) => InspectView.process(...all),
    describeResult: (...all) => InspectView.describeResult(...all),
    about: (...all) => InspectView.about(...all),
    totals: (...all) => InspectView.totals(...all),
  };
})();

if (InspectTool.isOffered(window.location)) Tools.register(InspectTool);
