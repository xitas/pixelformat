'use strict';

// What the service worker (sw.js) caches and how it answers. No caches and no
// DOM here, so it is tested in Node.
const SwCore = (() => {
  // Written by tools/sw-version.js: do not edit by hand.
  const VERSION = '03b0121709f9';
  const SHELL = [
    'index.html',
    'manifest.webmanifest',
    'assets/css/inspect.css',
    'assets/css/style.css',
    'assets/css/tokens.css',
    'assets/js/app.js',
    'assets/js/cleaner.js',
    'assets/js/colors.js',
    'assets/js/compare.js',
    'assets/js/compress-tool.js',
    'assets/js/compress.js',
    'assets/js/convert-tool.js',
    'assets/js/crop-view.js',
    'assets/js/crop.js',
    'assets/js/cut.js',
    'assets/js/decode.js',
    'assets/js/dom.js',
    'assets/js/downloads.js',
    'assets/js/encode.js',
    'assets/js/engine.js',
    'assets/js/fit.js',
    'assets/js/folders.js',
    'assets/js/formats.js',
    'assets/js/images.js',
    'assets/js/inspect-tool.js',
    'assets/js/intake.js',
    'assets/js/labels.js',
    'assets/js/metadata.js',
    'assets/js/names.js',
    'assets/js/own-choices.js',
    'assets/js/png-pack.js',
    'assets/js/pool.js',
    'assets/js/pwa.js',
    'assets/js/queue.js',
    'assets/js/resize-choices.js',
    'assets/js/resize-tool.js',
    'assets/js/resize.js',
    'assets/js/resolution.js',
    'assets/js/settings.js',
    'assets/js/shared-images.js',
    'assets/js/shell.js',
    'assets/js/shortcuts.js',
    'assets/js/small-pictures.js',
    'assets/js/steps.js',
    'assets/js/strip.js',
    'assets/js/support.js',
    'assets/js/svg-file.js',
    'assets/js/sw-core.js',
    'assets/js/theme.js',
    'assets/js/tiff-read.js',
    'assets/js/tool-parts.js',
    'assets/js/tools.js',
    'assets/js/undo.js',
    'assets/js/views.js',
    'assets/js/writers.js',
    'assets/js/zip.js',
    'assets/js/inspect/bytes.js',
    'assets/js/inspect/compare-view.js',
    'assets/js/inspect/everything-view.js',
    'assets/js/inspect/exif-edit.js',
    'assets/js/inspect/exif.js',
    'assets/js/inspect/export-dialog.js',
    'assets/js/inspect/file-info.js',
    'assets/js/inspect/file-parts.js',
    'assets/js/inspect/findings.js',
    'assets/js/inspect/geo.js',
    'assets/js/inspect/gif-info.js',
    'assets/js/inspect/groups.js',
    'assets/js/inspect/heif-info.js',
    'assets/js/inspect/hidden-data.js',
    'assets/js/inspect/icc.js',
    'assets/js/inspect/inspect-view.js',
    'assets/js/inspect/inventory.js',
    'assets/js/inspect/iptc-edit.js',
    'assets/js/inspect/iptc.js',
    'assets/js/inspect/isobmff.js',
    'assets/js/inspect/jpeg-info.js',
    'assets/js/inspect/map-view.js',
    'assets/js/inspect/part-reader.js',
    'assets/js/inspect/photo-compare.js',
    'assets/js/inspect/photo-details.js',
    'assets/js/inspect/photo-export.js',
    'assets/js/inspect/photo-parts.js',
    'assets/js/inspect/photo-reader.js',
    'assets/js/inspect/png-info.js',
    'assets/js/inspect/previews.js',
    'assets/js/inspect/remove-panel.js',
    'assets/js/inspect/remover.js',
    'assets/js/inspect/tiff-info.js',
    'assets/js/inspect/tiff.js',
    'assets/js/inspect/webp-info.js',
    'assets/js/inspect/world.js',
    'assets/js/inspect/xmp-edit.js',
    'assets/js/inspect/xmp.js',
    'assets/icons/apple-touch-icon.png',
    'assets/icons/favicon-32.png',
    'assets/icons/favicon.svg',
    'assets/icons/icon-192.png',
    'assets/icons/icon-512.png',
    'assets/icons/icon-maskable-512.png',
  ];
  // End of what tools/sw-version.js writes.

  // Caches are shared with every other app on the same origin.
  const PREFIX = 'pixelstudio-';
  const SHELL_CACHE = `${PREFIX}shell-${VERSION}`;
  const PAGE = 'index.html';
  // Where phones send shared images, as the manifest says. SharedImages keeps them.
  const SHARE = 'share';
  const SHARED_CACHE = `${PREFIX}shared`;

  // An address inside the app's folder as { path, query }, or null outside it.
  function inScope(url, scope) {
    if (!URL.canParse(url) || !URL.canParse(scope)) return null;
    const { origin, pathname, search } = new URL(url);
    const home = new URL(scope);
    if (origin !== home.origin || !pathname.startsWith(home.pathname)) return null;
    return { path: pathname.slice(home.pathname.length), query: search };
  }

  // How to answer a request: 'page' (network first), 'shell' (saved copy first),
  // 'share' (keeps the images, never the network) or null, which leaves it to the
  // browser.
  function route(method, url, scope) {
    const target = inScope(url, scope);
    if (target && method === 'POST' && target.path === SHARE) return 'share';
    if (!target || method !== 'GET') return null;
    if (target.path === '' || target.path === PAGE) return 'page';
    return !target.query && SHELL.includes(target.path) ? 'shell' : null;
  }

  // The key of the saved copy: only the path, so never a query.
  function keyFor(url, scope) {
    const target = inScope(url, scope);
    return target && (target.path || PAGE);
  }

  // The caches to delete: old ones of this app only. A page may be about to read the
  // shared images.
  const stale = (names) => names.filter((name) => name.startsWith(PREFIX) && ![SHELL_CACHE, SHARED_CACHE].includes(name));

  // The version of the files that a page was made for.
  const pageVersion = (html) => /<meta name="pixelstudio-version" content="([^"]*)">/.exec(html)?.[1] ?? '';

  return { VERSION, SHELL, SHELL_CACHE, SHARED_CACHE, PAGE, SHARE, route, keyFor, stale, pageVersion };
})();
