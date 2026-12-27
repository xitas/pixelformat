'use strict';

// The tool that saves images in another format. See tools.js for what a tool is.
const ConvertTool = (() => {
  const MAIN = ['webp', 'jpeg', 'png'];
  const MORE = ['bmp', 'ico', 'tiff', 'avif'];
  const DEFAULTS = { format: 'webp', quality: 80, lossless: false, background: '#ffffff', iconSizes: [16, 32, 48, 256] };
  const THUMBNAIL = 160;

  const HAS_QUALITY = ['webp', 'jpeg', 'avif'];
  const NEEDS_BACKGROUND = ['jpeg', 'bmp'];
  const REMOVED = { location: 'location', camera: 'camera', date: 'date', software: 'software' };
  const OTHER_REMOVED = ['exif', 'xmp', 'iptc', 'text'];

  // ===== Without the page =====

  // [{ format, name, isMore, reason }], with a reason for what can't be saved.
  function formats(writable) {
    return [...MAIN, ...MORE].map((format) => {
      const { name } = Formats.TYPES[format];
      return { format, name, isMore: MORE.includes(format), reason: writable[format] ? null : `This browser can’t save ${name} images.` };
    });
  }

  // Saved choices can be damaged, or made in another browser.
  function clean(saved, writable) {
    const choice = { ...DEFAULTS };
    const usable = formats(writable).filter(({ reason }) => !reason).map(({ format }) => format);
    choice.format = [saved.format, ...MAIN].find((format) => usable.includes(format));
    if (Number.isInteger(saved.quality) && saved.quality >= 1 && saved.quality <= 100) choice.quality = saved.quality;
    choice.lossless = saved.lossless === true && writable.webpLossless;
    if (typeof saved.background === 'string' && /^#[0-9a-f]{6}$/i.test(saved.background)) choice.background = saved.background;
    const sizes = Array.isArray(saved.iconSizes) ? Encode.ICON_SIZES.filter((size) => saved.iconSizes.includes(size)) : [];
    if (sizes.length) choice.iconSizes = sizes;
    return choice;
  }

  // Only what matters for the format, so that nothing else makes results again.
  function settingsOf({ format, quality, lossless, background, iconSizes }) {
    const options = {};
    if (format === 'webp' && lossless) options.lossless = true;
    else if (HAS_QUALITY.includes(format)) options.quality = quality / 100;
    if (NEEDS_BACKGROUND.includes(format)) options.background = background;
    if (format === 'ico') options.sizes = iconSizes;
    return { format, options };
  }

  // "Location, camera and date removed".
  function removedText({ removed, metadata }) {
    if (!metadata.isChecked) return 'Only the picture itself is kept.';
    const words = Object.keys(REMOVED).filter((kind) => removed.includes(kind)).map((kind) => REMOVED[kind]);
    if (!words.length) return removed.some((kind) => OTHER_REMOVED.includes(kind)) ? 'Hidden information removed' : 'No hidden information found';
    const text = `${Labels.list(words)} removed`;
    return text[0].toUpperCase() + text.slice(1);
  }

  async function process(image, { format, options }, { signal } = {}) {
    const result = await Engine.convert(image.file, format, { ...options, thumbnail: image.thumbnail ? 0 : THUMBNAIL, signal });
    return { ...result, format, view: viewOf(image, result, format) };
  }

  // Not every browser shows these. Nothing is lost in either, so a PNG file has the
  // same pixels.
  function viewOf(image, result, format) {
    if (format === 'tiff') return async () => ((await Support.canOpen('tiff')) ? result.blob : Views.pixels(image.file));
    if (format !== 'ico') return null;
    return async () => {
      const bytes = new Uint8Array(await result.blob.arrayBuffer());
      const { start, end } = Formats.largestIcon(bytes);
      return new Blob([bytes.subarray(start, end)], { type: Formats.TYPES.png.mime });
    };
  }

  function describeResult(image, { format, blob }) {
    return {
      label: `${Formats.TYPES[format].name} · ${Labels.size(blob.size)} · ${Labels.change(image.size, blob.size)}`,
      spoken: `${image.name} converted, ${Labels.size(blob.size)}, ${Labels.changeInWords(image.size, blob.size)}`,
    };
  }

  // ===== The panel =====

  async function settingsPanel(host) {
    const { make } = Dom;
    const writable = await Support.writable();
    const offered = formats(writable);
    const choice = clean(Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, host.get(key)])), writable);

    // The formats. All are one group of radio buttons, on two rows.
    const radio = ({ format, name, reason }) => make('label', { title: reason },
      make('input', { type: 'radio', name: 'convert-format', value: format, checked: format === choice.format, disabled: reason !== null, 'aria-describedby': reason && 'convert-reasons' }),
      make('span', {}, name));
    const more = make('button', { type: 'button', class: 'segment', id: 'convert-more', 'aria-controls': 'convert-more-formats' }, 'More');
    const mainRow = make('div', { class: 'segmented wide' }, ...offered.filter(({ isMore }) => !isMore).map(radio), more);
    const moreRow = make('div', { class: 'segmented wide', id: 'convert-more-formats' }, ...offered.filter(({ isMore }) => isMore).map(radio));
    const reasonsOf = (isMore) => offered.filter((each) => each.reason && (isMore || !each.isMore)).map(({ reason }) => reason).join(' ');
    const reasons = make('p', { class: 'note small', id: 'convert-reasons' });
    const formatPart = make('fieldset', { class: 'part' }, make('legend', {}, 'Convert to'), mainRow, moreRow, reasons);
    let isMoreOpen = MORE.includes(choice.format);

    // The quality.
    const range = make('input', { type: 'range', id: 'convert-quality', min: 1, max: 100, step: 1, value: choice.quality });
    const output = make('output', { for: 'convert-quality' });
    const slider = make('div', {}, make('div', { class: 'part-head' }, make('label', { for: 'convert-quality' }, 'Quality'), output), range);
    const lossless = make('input', { type: 'checkbox', checked: choice.lossless, disabled: !writable.webpLossless });
    const losslessPart = make('label', { class: 'check' }, lossless, writable.webpLossless ? 'Lossless' : 'Lossless (this browser can’t save WebP without loss)');
    const qualityPart = make('div', { class: 'part' }, slider, losslessPart);

    const color = make('input', { type: 'color', id: 'convert-background', value: choice.background });
    const colorPart = make('div', { class: 'part sheet-more' }, make('div', { class: 'part-head' }, make('label', { for: 'convert-background' }, 'Background color'), color),
      make('p', { class: 'note small' }, 'Fills transparent parts, which this format can’t have.'));

    const sizeBoxes = Encode.ICON_SIZES.map((size) => make('input', { type: 'checkbox', value: size, checked: choice.iconSizes.includes(size) }));
    const sizeNote = make('p', { class: 'note small', role: 'status' });
    const iconPart = make('fieldset', { class: 'part sheet-more' }, make('legend', {}, 'Icon sizes'),
      make('div', { class: 'checks' }, ...sizeBoxes.map((box) => make('label', { class: 'check' }, box, box.value))), sizeNote);

    const summary = make('p', { class: 'privacy-summary', id: 'convert-removed' });
    const privacy = make('section', { class: 'part box sheet-more', 'aria-label': 'Hidden information' },
      make('p', {}, 'Hidden information such as location, camera and date is removed from every file.'), summary);

    function render() {
      const isMore = MORE.includes(choice.format);
      moreRow.hidden = !isMoreOpen;
      more.setAttribute('aria-expanded', String(isMoreOpen));
      Dom.setText(reasons, reasonsOf(isMoreOpen));
      reasons.hidden = !reasons.textContent;
      qualityPart.hidden = !HAS_QUALITY.includes(choice.format);
      losslessPart.hidden = choice.format !== 'webp';
      // Folded away on phones, except where it takes the place of the slider.
      losslessPart.classList.toggle('sheet-more', !choice.lossless);
      slider.hidden = choice.format === 'webp' && choice.lossless;
      Dom.setText(output, String(choice.quality));
      colorPart.hidden = !NEEDS_BACKGROUND.includes(choice.format);
      iconPart.hidden = choice.format !== 'ico';
      // While one of them is chosen, its row has to stay.
      more.disabled = isMore;
    }

    function save(key, value, options) {
      choice[key] = value;
      render();
      host.set(key, value);
      host.change(settingsOf(choice), options);
    }

    formatPart.addEventListener('change', ({ target }) => save('format', target.value));
    more.addEventListener('click', () => {
      isMoreOpen = !isMoreOpen;
      render();
    });
    range.addEventListener('input', () => save('quality', range.valueAsNumber, { isMoving: true }));
    range.addEventListener('change', () => save('quality', range.valueAsNumber));
    lossless.addEventListener('change', () => save('lossless', lossless.checked));
    color.addEventListener('input', () => save('background', color.value, { isMoving: true }));
    color.addEventListener('change', () => save('background', color.value));
    iconPart.addEventListener('change', ({ target }) => {
      const sizes = sizeBoxes.filter((box) => box.checked).map((box) => Number(box.value));
      if (!sizes.length) target.checked = true;
      Dom.setText(sizeNote, sizes.length ? '' : 'An icon needs at least one size.');
      if (sizes.length) save('iconSizes', sizes);
    });

    function show(image, result, error, isPaused) {
      if (result) Dom.setText(summary, removedText(result));
      else Dom.setText(summary, error || isPaused || !image ? '' : 'Looking at this image…');
      summary.hidden = !summary.textContent;
    }

    render();
    show(null, null, null);
    return { node: make('div', { class: 'parts' }, formatPart, qualityPart, colorPart, iconPart, privacy), settings: settingsOf(choice), show };
  }

  return { id: 'convert', name: 'Convert', busyText: 'Converting…', settingsPanel, process, describeResult, formats, clean, settingsOf, removedText };
})();

Tools.register(ConvertTool);
