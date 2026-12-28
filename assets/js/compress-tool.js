'use strict';

// The tool that makes image files smaller. Each keeps its format and its size in
// pixels. See tools.js for what a tool is.
const CompressTool = (() => {
  const DEFAULTS = { quality: 75 };
  const THUMBNAIL = 160;
  // Until the tool is released, only on the computer of whoever works on it.
  const HOSTS = ['localhost', '127.0.0.1'];

  const LOSSLESS = ['png', 'tiff'];
  const NEEDS_BROWSER = ['webp', 'avif'];
  const REASONS = {
    gif: 'GIF images can’t be compressed without losing colors or their animation. Another format can be smaller.',
    svg: 'SVG images are made of shapes, not of pixels, so there is no picture data to compress.',
    bmp: 'BMP images have no compression worth the name. Another format can be much smaller.',
    ico: 'ICO files hold small icons in several sizes, so there is little to compress.',
    jxl: 'Browsers can’t save JPEG XL images, so this one can’t be compressed.',
    heic: 'Browsers can’t save HEIC photos, so this one can’t be compressed.',
  };
  const KEPT = 'Already small, kept as it was';

  // ===== Without the page =====

  const isOffered = (hostname) => HOSTS.includes(hostname);

  function clean(saved) {
    const { quality } = saved;
    return { quality: Number.isInteger(quality) && quality >= 1 && quality <= 100 ? quality : DEFAULTS.quality };
  }

  // Why images of a type are left out, or null when they are not.
  function whyNot(type, writable) {
    if (NEEDS_BROWSER.includes(type) && !writable[type]) return `This browser can’t save ${Formats.TYPES[type].name} images, so this one can’t be compressed.`;
    return REASONS[type] ?? null;
  }

  // What a file still has, as only its picture could be kept as it was; or null.
  function leftInside({ isCleaned, metadata, original }) {
    if (isCleaned) return null;
    const { name } = Formats.TYPES[original.type];
    if (metadata.isChecked && original.type !== 'tiff') return 'This file is damaged, so hidden information can’t be removed from it. It may still have some.';
    if (!metadata.isChecked) return `Hidden information can’t be removed from ${name} files that are kept. This one may still have some.`;
    const found = Labels.information(Metadata.kinds(metadata));
    return !found ? null : `Hidden information can’t be removed from ${name} files that are kept. This one still has ${found === 'hidden information' ? 'some' : `its ${found}`}.`;
  }

  // Results that no setting changes, for as long as their files are open.
  const lasting = new WeakMap();

  async function process(image, { quality }, { signal } = {}) {
    const reason = whyNot(image.type, await Support.writable());
    if (reason) throw new Formats.ImageError('left-out', reason);
    if (lasting.has(image.file)) return lasting.get(image.file);
    const made = await Engine.compress(image.file, { quality, suffix: '-compressed', thumbnail: image.thumbnail ? 0 : THUMBNAIL, signal });
    const inside = leftInside(made);
    const notes = inside ? [...made.notes, { code: 'information-left', text: inside }] : made.notes;
    const result = { ...made, notes, nameInZip: image.name, view: viewOf(image, made) };
    if (LOSSLESS.includes(made.original.type)) lasting.set(image.file, result);
    return result;
  }

  // The pixels of these are those of the original, which has to be shown another way
  // in some browsers.
  function viewOf(image, { blob, isRedrawn, original: { type }, metadata, notes }) {
    if (isRedrawn) return null;
    if (type === 'tiff') return async () => ((await Support.canOpen('tiff')) ? blob : Views.pixels(image.file));
    const facts = { metadata, isAnimated: notes.some(({ code }) => code === 'animated') };
    return async () => ((await Views.differs({ type, facts })) ? Views.pixels(image.file) : blob);
  }

  function describeResult(image, { original, blob, isKept }) {
    const size = Labels.size(blob.size);
    if (isKept) return { label: `${KEPT} · ${size}`, spoken: `${image.name}: ${KEPT.toLowerCase()}, ${size}` };
    return {
      label: `${Formats.TYPES[original.type].name} · ${size} · ${Labels.change(image.size, blob.size)}`,
      spoken: `${image.name} compressed, ${size}, ${Labels.changeInWords(image.size, blob.size)}`,
    };
  }

  // "3 images · 5.2 MB → 1.8 MB · 3.4 MB saved · 1 kept as it was".
  function totals(entries) {
    const done = entries.filter(({ state }) => state === 'done');
    const saved = done.reduce((sum, { before, after }) => sum + before - after, 0);
    const kept = done.filter(({ result }) => result.isKept).length;
    const words = [Labels.totals(entries)];
    if (saved > 0) words.push(`${Labels.size(saved)} saved`);
    if (kept) words.push(`${kept} kept as ${kept === 1 ? 'it was' : 'they were'}`);
    return words.join(' · ');
  }

  // ===== The panel =====

  function settingsPanel(host) {
    const { make } = Dom;
    const choice = clean({ quality: host.get('quality') });
    const settings = () => ({ quality: choice.quality / 100 });

    const range = make('input', { type: 'range', id: 'compress-quality', min: 1, max: 100, step: 1, value: choice.quality });
    const output = make('output', { for: 'compress-quality' }, String(choice.quality));
    const quality = make('div', { class: 'part' },
      make('div', { class: 'part-head' }, make('label', { for: 'compress-quality' }, 'Quality'), output), range,
      make('div', { class: 'range-ends small' }, make('span', {}, 'Smaller file'), make('span', {}, 'Better picture')),
      make('p', { class: 'note small sheet-more' }, 'For JPEG, WebP and AVIF. PNG and TIFF files get smaller without any loss, so the quality doesn’t change them.'));

    const summary = make('p', { class: 'privacy-summary', id: 'compress-removed' });
    const privacy = make('section', { class: 'part box sheet-more', 'aria-label': 'Hidden information' },
      make('p', {}, 'Hidden information such as location, camera and date is removed, also from files that are kept as they were.'), summary);

    function save(options) {
      choice.quality = range.valueAsNumber;
      Dom.setText(output, String(choice.quality));
      host.set('quality', choice.quality);
      host.change(settings(), options);
    }
    range.addEventListener('input', () => save({ isMoving: true }));
    range.addEventListener('change', () => save());

    function show(image, result, error, isPaused) {
      if (result) Dom.setText(summary, leftInside(result) ?? Labels.removed(result));
      else Dom.setText(summary, error || isPaused || !image ? '' : 'Looking at this image…');
      summary.hidden = !summary.textContent;
    }

    show(null, null, null);
    return { node: make('div', { class: 'parts' }, quality, privacy), settings: settings(), show };
  }

  return {
    id: 'compress', name: 'Compress', busyText: 'Compressing…', zoomNote: 'check quality', elsewhere: 'convert',
    settingsPanel, process, describeResult, totals, isOffered, clean, whyNot, leftInside,
  };
})();

if (CompressTool.isOffered(window.location?.hostname)) Tools.register(CompressTool);
