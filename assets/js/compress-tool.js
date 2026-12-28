'use strict';

// The tool that makes image files smaller, with a quality or into a file size. Each
// keeps its format, and its size in pixels unless that may change. See tools.js for
// what a tool is.
const CompressTool = (() => {
  const DEFAULTS = { aim: 'quality', quality: 75, size: 200, unit: 'KB', mayShrink: false, colors: 'reduce', isDithered: true };
  const CHOICES = { aim: ['quality', 'size'], unit: ['KB', 'MB'], colors: ['reduce', 'lossless'] };
  // Decimal, so a result also fits where 1 KB counts as 1,024 bytes.
  const UNITS = { KB: 1000, MB: 1_000_000 };
  const [LEAST_LIMIT, MOST_LIMIT] = [1000, 1_000_000_000];
  const THUMBNAIL = 160;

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
  const FITS = 'Already fits, kept as it was';

  // ===== Without the page =====

  // "200" and "KB" as bytes, or null when that makes no sense.
  function limitOf({ size, unit }) {
    const bytes = typeof size === 'number' ? Math.round(size * UNITS[unit]) : NaN;
    return bytes >= LEAST_LIMIT && bytes <= MOST_LIMIT ? bytes : null;
  }

  // Saved choices can be damaged.
  function clean(saved) {
    const choice = { ...DEFAULTS };
    for (const [key, values] of Object.entries(CHOICES)) if (values.includes(saved[key])) choice[key] = saved[key];
    for (const key of ['mayShrink', 'isDithered']) if (typeof saved[key] === 'boolean') choice[key] = saved[key];
    if (Number.isInteger(saved.quality) && saved.quality >= 1 && saved.quality <= 100) choice.quality = saved.quality;
    if (limitOf({ ...choice, size: saved.size })) choice.size = saved.size;
    else if (!limitOf(choice)) choice.unit = DEFAULTS.unit;
    return choice;
  }

  // Only what matters now, so that nothing else makes results again.
  function settingsOf(choice) {
    const { aim, quality, mayShrink, colors, isDithered } = choice;
    return {
      ...(aim === 'size' ? { limit: limitOf(choice), mayShrink } : { quality: quality / 100 }),
      colors, ...(colors === 'reduce' && { isDithered }),
    };
  }

  // And of these what matters for a type.
  function optionsFor(type, { quality, limit, mayShrink, colors, isDithered }) {
    const options = limit ? { limit, mayShrink } : {};
    if (!limit && (!LOSSLESS.includes(type) || (type === 'png' && colors === 'reduce'))) options.quality = quality;
    if (type !== 'png') return options;
    return { ...options, colors, ...(colors === 'reduce' && { isDithered }) };
  }

  // Why images of a type are left out, or null when they are not.
  function whyNot(type, writable) {
    if (NEEDS_BROWSER.includes(type) && !writable[type]) return `This browser can’t save ${Formats.TYPES[type].name} images, so this one can’t be compressed.`;
    return REASONS[type] ?? null;
  }

  const intro = {
    note: 'Images get smaller on this device and keep their format. The app never uploads them.',
    formats: ({ readable, writable }) => [['Makes smaller', Object.keys(Formats.TYPES).filter((type) => readable[type] && !whyNot(type, writable))]],
  };

  // What a file still has, as only its picture could be kept as it was; or null.
  function leftInside({ isCleaned, metadata, original }) {
    if (isCleaned) return null;
    const { name } = Formats.TYPES[original.type];
    if (metadata.isChecked && original.type !== 'tiff') return 'This file is damaged, so hidden information can’t be removed from it. It may still have some.';
    if (!metadata.isChecked) return `Hidden information can’t be removed from ${name} files that are kept. This one may still have some.`;
    const found = Labels.information(Metadata.kinds(metadata));
    return !found ? null : `Hidden information can’t be removed from ${name} files that are kept. This one still has ${found === 'hidden information' ? 'some' : `its ${found}`}.`;
  }

  // The last results of files that take long, with the options they were made with, as
  // many settings don't change them.
  const lasting = new WeakMap();

  async function process(image, settings, { signal } = {}) {
    const reason = whyNot(image.type, await Support.writable());
    if (reason) throw new Formats.ImageError('left-out', reason);
    const options = optionsFor(image.type, settings);
    const key = JSON.stringify(options);
    if (lasting.get(image.file)?.key === key) return lasting.get(image.file).result;
    const made = await Engine.compress(image.file, { ...options, suffix: '-compressed', thumbnail: image.thumbnail ? 0 : THUMBNAIL, signal });
    const inside = leftInside(made);
    const notes = inside ? [...made.notes, { code: 'information-left', text: inside }] : made.notes;
    const result = { ...made, notes, limit: options.limit ?? null, nameInZip: image.name, view: viewOf(image, made) };
    if (LOSSLESS.includes(made.original.type)) lasting.set(image.file, { key, result });
    return result;
  }

  const isResized = ({ width, height, original }) => Boolean(width) && (width !== original.width || height !== original.height);

  // The pixels of most of these are those of the original, which has to be shown
  // another way in some browsers.
  function viewOf(image, made) {
    const { blob, isRedrawn, isReduced, original: { type }, metadata, notes } = made;
    if (isRedrawn) return null;
    const shown = isReduced || isResized(made) ? blob : image.file;
    if (type === 'tiff') return async () => ((await Support.canOpen('tiff')) ? blob : Views.pixels(shown));
    const facts = { metadata, isAnimated: notes.some(({ code }) => code === 'animated') };
    return async () => ((await Views.differs({ type, facts })) ? Views.pixels(shown) : blob);
  }

  // What was given up for the size: "quality 68", "64 colors", "1600 × 1200".
  function pricesOf(result) {
    const { quality, colors, isReduced, limit, width, height } = result;
    return [
      limit && quality && `quality ${Math.round(quality * 100)}`,
      isReduced && Labels.count(colors, 'color'),
      isResized(result) && `${width} × ${height}`,
    ].filter(Boolean);
  }

  function describeResult(image, result) {
    const { original, blob, isKept, isOver, limit } = result;
    const size = Labels.size(blob.size);
    const prices = pricesOf(result);
    if (isOver) return {
      label: [`Smallest possible: ${size}`, ...prices].join(' · '),
      spoken: `${image.name}: ${['smallest possible', size, 'larger than asked', ...prices].join(', ')}`,
    };
    if (isKept) {
      const text = limit ? FITS : KEPT;
      return { label: `${text} · ${size}`, spoken: `${image.name}: ${text.toLowerCase()}, ${size}` };
    }
    // The size was asked for, so the change says less than the price.
    const hasChange = !limit || !prices.length;
    return {
      label: [Formats.TYPES[original.type].name, size, hasChange && Labels.change(image.size, blob.size), ...prices].filter(Boolean).join(' · '),
      spoken: [`${image.name} compressed`, size, Labels.changeInWords(image.size, blob.size), ...prices].join(', '),
    };
  }

  // What to do about a file that is larger than asked, or null.
  function adviceFor({ isOver, blob, original: { type } }, { mayShrink }) {
    if (!isOver) return null;
    const words = [`Smallest possible: ${Labels.size(blob.size)}.`];
    if (LOSSLESS.includes(type)) words.push('As JPEG or WebP it can be much smaller.');
    if (!mayShrink) words.push(`With fewer pixels it can${LOSSLESS.includes(type) ? ' too' : ' be smaller'}.`);
    return words.join(' ');
  }

  // "3 images · 5.2 MB → 1.8 MB · 3.4 MB saved · 1 kept as it was · 1 larger than asked".
  function totals(entries) {
    const done = entries.filter(({ state }) => state === 'done');
    const saved = done.reduce((sum, { before, after }) => sum + before - after, 0);
    const over = done.filter(({ result }) => result.isOver).length;
    const kept = done.filter(({ result }) => result.isKept && !result.isOver).length;
    const words = [Labels.totals(entries)];
    if (saved > 0) words.push(`${Labels.size(saved)} saved`);
    if (kept) words.push(`${kept} kept as ${kept === 1 ? 'it was' : 'they were'}`);
    if (over) words.push(`${over} larger than asked`);
    return words.join(' · ');
  }

  // ===== The panel =====

  function settingsPanel(host) {
    const { make } = Dom;
    const choice = clean(Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, host.get(key)])));
    const radios = (key, values) => make('div', { class: 'segmented wide' }, ...values.map(([value, text]) => make('label', {},
      make('input', { type: 'radio', name: `compress-${key}`, value, checked: choice[key] === value }), make('span', {}, text))));

    const aim = make('fieldset', { class: 'part' }, make('legend', {}, 'Aim for'), radios('aim', [['quality', 'Quality'], ['size', 'File size']]));

    const range = make('input', { type: 'range', id: 'compress-quality', min: 1, max: 100, step: 1, value: choice.quality });
    const output = make('output', { for: 'compress-quality' });
    const qualityNote = make('p', { class: 'note small sheet-more' });
    const quality = make('div', { class: 'part' },
      make('div', { class: 'part-head' }, make('label', { for: 'compress-quality' }, 'Quality'), output), range,
      make('div', { class: 'range-ends small' }, make('span', {}, 'Smaller file'), make('span', {}, 'Better picture')), qualityNote);

    const amount = make('input', { type: 'number', id: 'compress-size', min: 0, step: 'any', inputmode: 'decimal', value: choice.size, autocomplete: 'off', 'aria-describedby': 'compress-size-note' });
    const units = radios('unit', [['KB', 'KB'], ['MB', 'MB']]);
    units.setAttribute('role', 'radiogroup');
    units.setAttribute('aria-label', 'Unit');
    const sizeNote = make('p', { class: 'note small', id: 'compress-size-note', role: 'status' });
    const shrink = make('input', { type: 'checkbox', checked: choice.mayShrink });
    const advice = make('p', { role: 'status' });
    const convert = make('button', { type: 'button', class: 'button' }, 'Open in Convert');
    const over = make('div', { class: 'box over' }, advice, convert);
    const shrinkPart = make('label', { class: 'check' }, shrink, 'Also make the picture smaller in pixels if needed');
    const size = make('div', { class: 'part' },
      make('div', { class: 'part-head size-head' }, make('label', { for: 'compress-size' }, 'At most, for each image')),
      make('div', { class: 'size-row' }, amount, units), sizeNote,
      shrinkPart, over);

    const dither = make('input', { type: 'checkbox', checked: choice.isDithered });
    const ditherPart = make('label', { class: 'check' }, dither, 'Dithering, for smooth slopes');
    const colors = make('fieldset', { class: 'part sheet-more' }, make('legend', {}, 'PNG files'),
      radios('colors', [['reduce', 'Reduce colors'], ['lossless', 'Lossless']]), ditherPart);

    const summary = make('p', { class: 'privacy-summary', id: 'compress-removed' });
    const privacy = make('section', { class: 'part box sheet-more', 'aria-label': 'Hidden information' },
      make('p', {}, 'Hidden information such as location, camera and date is removed, also from files that are kept as they were.'), summary);

    function render() {
      quality.hidden = choice.aim !== 'quality';
      size.hidden = choice.aim !== 'size';
      Dom.setText(output, String(choice.quality));
      Dom.setText(qualityNote, choice.colors === 'reduce'
        ? 'For JPEG, WebP and AVIF, and for how much the colors of PNG files may change. TIFF files get smaller without any loss.'
        : 'For JPEG, WebP and AVIF. PNG and TIFF files get smaller without any loss, so the quality doesn’t change them.');
      ditherPart.hidden = choice.colors !== 'reduce';
    }

    function save(key, value, options) {
      choice[key] = value;
      render();
      host.set(key, value);
      host.change(settingsOf(choice), options);
    }

    // The number and the unit go together. The last ones that made sense stay in use.
    function saveSize(options) {
      const wanted = { size: amount.valueAsNumber, unit: units.querySelector(':checked').value };
      const isGood = limitOf(wanted) !== null;
      Dom.setText(sizeNote, isGood ? '' : `Enter a size from 1 KB to 1,000 MB. Until then it stays at ${choice.size} ${choice.unit}.`);
      amount.setAttribute('aria-invalid', String(!isGood));
      if (!isGood) return;
      choice.unit = wanted.unit;
      host.set('unit', wanted.unit);
      save('size', wanted.size, options);
    }

    aim.addEventListener('change', ({ target }) => save('aim', target.value));
    range.addEventListener('input', () => save('quality', range.valueAsNumber, { isMoving: true }));
    range.addEventListener('change', () => save('quality', range.valueAsNumber));
    amount.addEventListener('input', () => saveSize({ isMoving: true }));
    amount.addEventListener('change', () => saveSize());
    units.addEventListener('change', () => saveSize());
    shrink.addEventListener('change', () => save('mayShrink', shrink.checked));
    dither.addEventListener('change', () => save('isDithered', dither.checked));
    colors.addEventListener('change', ({ target }) => target !== dither && save('colors', target.value));
    convert.addEventListener('click', () => (window.location.hash = '#convert')); // The image stays chosen.

    function show(image, result, error, isPaused) {
      if (result) Dom.setText(summary, leftInside(result) ?? Labels.removed(result));
      else Dom.setText(summary, error || isPaused || !image ? '' : 'Looking at this image…');
      summary.hidden = !summary.textContent;
      Dom.setText(advice, (result && adviceFor(result, choice)) ?? '');
      over.hidden = !advice.textContent;
      // On phones only while it is of use.
      shrinkPart.classList.toggle('sheet-more', over.hidden && !choice.mayShrink);
      convert.hidden = !result || !LOSSLESS.includes(result.original.type);
    }

    render();
    show(null, null, null);
    return { node: make('div', { class: 'parts' }, aim, quality, size, colors, privacy), settings: settingsOf(choice), show };
  }

  return {
    id: 'compress', name: 'Compress', busyText: 'Compressing…', intro, zoomNote: 'check quality', elsewhere: 'convert',
    settingsPanel, process, describeResult, totals, clean, limitOf, settingsOf, optionsFor, adviceFor, whyNot, leftInside,
  };
})();

Tools.register(CompressTool);
