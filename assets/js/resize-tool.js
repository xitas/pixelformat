'use strict';

// The tool that crops, turns, straightens and resizes images. The shape and the size
// are settings for all images. The frame, turns and angle belong to one image and are
// kept while it is open. See tools.js for what a tool is, and crop.js for the math.
const ResizeTool = (() => {
  // Until it is released.
  const HOSTS = ['localhost', '127.0.0.1'];
  const isOffered = (hostname) => HOSTS.includes(hostname);

  const SHAPES = ['free', 'original', '1:1', '4:3', '3:2', '16:9', '9:16', 'other'];
  const DEFAULTS = { shape: 'free', isSwapped: false, otherWidth: 5, otherHeight: 4, size: 'keep', by: 'width', side: 1080, percent: 50, mayEnlarge: false };
  const CHOICES = { shape: SHAPES, size: ['keep', 'pixels', 'percent'], by: ['width', 'height'] };
  const [MOST_SIDE, MOST_PERCENT, MOST_PART] = [65_535, 1000, 100_000];
  const THUMBNAIL = 160;
  const SHOWN = 2000; // The longest side of the copy that is shown, in pixels.
  const COPIES = 3; // How many of these are kept.
  const CALM_MS = 500; // After the last change, until it is read out.

  // ===== Without the page =====

  const isPart = (value) => typeof value === 'number' && value > 0 && value <= MOST_PART;
  const isSide = (value) => Number.isInteger(value) && value >= 1 && value <= MOST_SIDE;
  const isPercent = (value) => typeof value === 'number' && value > 0 && value <= MOST_PERCENT;

  // Saved choices can be damaged.
  function clean(saved) {
    const choice = { ...DEFAULTS };
    for (const [key, values] of Object.entries(CHOICES)) if (values.includes(saved[key])) choice[key] = saved[key];
    for (const key of ['isSwapped', 'mayEnlarge']) if (typeof saved[key] === 'boolean') choice[key] = saved[key];
    for (const [key, isGood] of [['otherWidth', isPart], ['otherHeight', isPart], ['side', isSide], ['percent', isPercent]]) if (isGood(saved[key])) choice[key] = saved[key];
    return choice;
  }

  // As Crop takes it.
  function shapeOf({ shape, isSwapped, otherWidth, otherHeight }) {
    if (shape === 'free') return null;
    if (shape === 'original') return isSwapped ? 'swapped' : 'original';
    if (shape === 'other') return { width: otherWidth, height: otherHeight };
    const [width, height] = shape.split(':').map(Number);
    return isSwapped && ['4:3', '3:2'].includes(shape) ? { width: height, height: width } : { width, height };
  }

  function wantedOf({ size, by, side, percent, mayEnlarge }) {
    if (size === 'keep') return null;
    return size === 'percent' ? { percent, mayEnlarge } : { [by]: side, mayEnlarge };
  }

  const settingsOf = (choice) => ({ shape: shapeOf(choice), wanted: wantedOf(choice) });

  // The choice with wide and tall changed. Free has no shape to change.
  function swapped(choice) {
    const { shape, isSwapped, otherWidth, otherHeight } = choice;
    if (shape === 'other') return { ...choice, otherWidth: otherHeight, otherHeight: otherWidth };
    if (shape === '16:9' || shape === '9:16') return { ...choice, shape: shape === '16:9' ? '9:16' : '16:9' };
    return ['original', '4:3', '3:2'].includes(shape) ? { ...choice, isSwapped: !isSwapped } : choice;
  }

  const sizeText = ({ width, height }) => `${width} × ${height}`;

  // The names for one file and for the ZIP file, which has those of the originals.
  function namesOf(name, { format, width, height, original }) {
    const { extension } = Formats.TYPES[format];
    return { name: Names.output(name, extension, { suffix: `-${width}x${height}` }), nameInZip: format === original.type ? name : Names.output(name, extension) };
  }

  const intro = {
    note: 'Images are cut and resized on this device. The app never uploads them.',
    formats: ({ readable, writable }) => [
      ['Opens', Object.keys(readable).filter((type) => readable[type])],
      ['Saves', Object.keys(Formats.TYPES).filter((type) => Cut.formatFor(type, writable) === type)],
    ],
  };

  // What was done to each image. Images that are brought back still have it.
  const edits = new WeakMap();
  const editOf = (image) => edits.get(image) ?? Crop.START;

  async function process(image, settings, { signal } = {}) {
    const edit = editOf(image);
    const made = await Engine.crop(image.file, { ...settings, edit, thumbnail: image.thumbnail ? 0 : THUMBNAIL, signal });
    const inside = Labels.leftInside(made);
    const notes = inside ? [...made.notes, { code: 'information-left', text: inside }] : made.notes;
    return { ...made, ...namesOf(image.name, made), notes, frame: Crop.plan(made.original, edit, settings.shape, settings.wanted).frame, madeWith: { edit, settings } };
  }

  function describeResult(image, { format, width, height, blob, frame, isKept }) {
    const size = Labels.size(blob.size);
    const { name } = Formats.TYPES[format];
    return {
      label: `${name} · ${sizeText({ width, height })} · ${size}`,
      spoken: isKept ? `${image.name}: kept as it was, ${sizeText({ width, height })}, ${size}` : `${image.name}: crop ${sizeText(frame)}, saved as ${sizeText({ width, height })}, ${name}, ${size}`,
    };
  }

  // Sizes would say nothing, as most images are only made when they are downloaded.
  function totals(entries) {
    const failed = entries.filter(({ state }) => state === 'failed').length;
    return [Labels.count(entries.length, 'image'), failed && `${failed} failed`].filter(Boolean).join(' · ');
  }

  // "Crop 3143 × 3143, saved as 1080 × 1080", and what became of it.
  function lineOf({ frame, size, isUntouched }, result) {
    const words = [`Crop ${sizeText(frame)}, ${isUntouched ? 'kept as it was' : `saved as ${sizeText(size)}`}`];
    if (result) words.push(Formats.TYPES[result.format].name, Labels.size(result.blob.size));
    return words.join(' · ');
  }

  const placeText = ({ x, y, width, height }) => `Crop ${width} by ${height} pixels, ${x} from the left and ${y} from the top`;

  // ===== Copies to show =====

  // A small, upright copy of any file that can be opened, on a canvas: a promise of
  // { canvas, width, height, isClear }, with the size of the file itself.
  function makeCopies() {
    const copies = new Map(); // By the file, the last used one at the end.

    function of(file) {
      const copy = copies.get(file) ?? { controller: new AbortController(), promise: null };
      copies.delete(file);
      copies.set(file, copy);
      copy.promise ??= (async () => {
        const { blob, original } = await Engine.convert(file, 'png', { resize: { width: SHOWN, height: SHOWN }, isUrgent: true, signal: copy.controller.signal });
        return { canvas: await Views.canvas(blob), width: original.width, height: original.height, isClear: original.hasTransparency };
      })();
      copy.promise.catch(() => copies.get(file) === copy && copies.delete(file));
      for (const old of [...copies.keys()].slice(0, -COPIES)) drop(old);
      return copy.promise;
    }

    function drop(file) {
      copies.get(file)?.controller.abort();
      copies.delete(file);
    }

    return { of, clear: () => [...copies.keys()].forEach(drop) };
  }

  // The result at once, from the copy of the picture. The real one follows.
  function sketch(copy, { frame, matrix: [a, b, c, d, e, f], size }) {
    const part = Math.min(1, SHOWN / Math.max(size.width, size.height));
    const canvas = Support.makeCanvas(Math.max(1, Math.round(size.width * part)), Math.max(1, Math.round(size.height * part)));
    const [x, y] = [canvas.width / frame.width, canvas.height / frame.height];
    const [u, v] = [copy.width / copy.canvas.width, copy.height / copy.canvas.height];
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.setTransform(a * u * x, b * u * y, c * v * x, d * v * y, (e - frame.x) * x, (f - frame.y) * y);
    context.drawImage(copy.canvas, 0, 0);
    return canvas;
  }

  // ===== The page =====

  function settingsPanel(host) {
    const { make } = Dom;
    let choice = clean(Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, host.get(key)])));
    let settings = settingsOf(choice);
    let isLocked = true; // The width and height of the result to the shape.

    const copies = makeCopies();
    let image = null;
    let copy = null; // Of the image, when it is ready.
    let latest = {}; // { result, error, isPaused }
    let isPreview = false;

    const field = (id, label, more = {}) => {
      const input = make('input', { type: 'number', id: `resize-${id}`, min: 1, step: 1, inputmode: 'numeric', autocomplete: 'off', ...more });
      return { input, node: make('div', { class: 'field' }, make('label', { for: `resize-${id}` }, label), input) };
    };
    const iconButton = (icon, label, action) => {
      const button = make('button', { type: 'button', class: 'icon-button', 'aria-label': label, 'data-tip': label }, Dom.icon(icon));
      button.addEventListener('click', action);
      return button;
    };
    const textButton = (text, action, more = {}) => {
      const button = make('button', { type: 'button', class: 'button small', ...more }, text);
      button.addEventListener('click', action);
      return button;
    };

    // ===== The picture =====

    const view = CropView.create({ onFrame: setFrame });
    const preview = textButton('Preview', () => {
      isPreview = !isPreview;
      render();
    }, { 'aria-pressed': 'false' });
    const tools = make('div', { class: 'crop-tools', role: 'group', 'aria-label': 'Turn and flip' },
      iconButton('turn-left', 'Turn left', () => turn(-1, 'Turned left')),
      iconButton('turn-right', 'Turn right', () => turn(1, 'Turned right')),
      iconButton('flip', 'Flip', () => copy && setEdit(Crop.flip(copy, editOf(image)), 'Flipped')),
      textButton('Reset', () => copy && setEdit(Crop.START, 'Reset')), preview);
    const line = make('p', { class: 'crop-line' });
    const stage = make('div', { class: 'crop' }, tools, view.node, line);

    // ===== The settings =====

    const radios = (key, values, more = '') => make('div', { class: `segmented wide ${more}` }, ...values.map(([value, text]) => make('label', {},
      make('input', { type: 'radio', name: `resize-${key}`, value, checked: choice[key] === value }), make('span', {}, text))));
    const shapes = radios('shape', SHAPES.map((shape) => [shape, { free: 'Free', original: 'Original', other: 'Other' }[shape] ?? shape]), 'shapes');
    const swap = textButton('', swapShape, { class: 'button small sheet-more' });
    swap.append(Dom.icon('swap'), 'Swap wide and tall');
    const [otherWidth, otherHeight] = [field('other-width', 'Wide', { min: 0, step: 'any', inputmode: 'decimal' }), field('other-height', 'Tall', { min: 0, step: 'any', inputmode: 'decimal' })];
    const other = make('div', { class: 'fields' }, otherWidth.node, otherHeight.node);
    const shape = make('fieldset', { class: 'part' }, make('legend', {}, 'Shape'), shapes, other, swap);

    const range = make('input', { type: 'range', min: -Crop.MOST_ANGLE, max: Crop.MOST_ANGLE, step: 0.1, value: 0, 'aria-label': 'Straighten' });
    const angle = make('input', { type: 'number', id: 'resize-angle', min: -Crop.MOST_ANGLE, max: Crop.MOST_ANGLE, step: 0.1, autocomplete: 'off' });
    const straighten = make('div', { class: 'part sheet-more' }, make('div', { class: 'part-head' }, make('label', { for: 'resize-angle' }, 'Straighten, in degrees'), angle), range);

    const [width, height] = [field('width', 'Width'), field('height', 'Height')];
    const lock = make('button', { type: 'button', class: 'icon-button lock' });
    const pixels = make('div', { class: 'fields' }, width.node, lock, height.node);
    const percent = field('percent', 'Percent', { min: 0, step: 'any', inputmode: 'decimal' });
    const mayEnlarge = make('input', { type: 'checkbox', checked: choice.mayEnlarge });
    const enlarge = make('label', { class: 'check' }, mayEnlarge, 'Allow enlarging');
    const sizeNote = make('p', { class: 'note small', role: 'status' });
    const size = make('fieldset', { class: 'part sheet-more' }, make('legend', {}, 'Size'),
      radios('size', [['keep', 'Keep'], ['pixels', 'Pixels'], ['percent', 'Percent']]), pixels, percent.node, enlarge, sizeNote);

    const exact = { x: field('x', 'X', { min: 0 }), y: field('y', 'Y', { min: 0 }), width: field('crop-width', 'Crop width'), height: field('crop-height', 'Crop height') };
    const exactPart = make('details', { class: 'part sheet-more' }, make('summary', {}, 'Exact'), make('div', { class: 'fields' }, ...Object.values(exact).map(({ node }) => node)));

    const summary = make('p', { class: 'privacy-summary' });
    const privacy = make('section', { class: 'part box sheet-more', 'aria-label': 'Hidden information' },
      make('p', {}, 'Hidden information such as location, camera and date is removed, also from files that are kept as they were.'), summary);

    // ===== Showing it all =====

    const planOf = () => Crop.plan(copy, editOf(image), settings.shape, settings.wanted);
    // Not one that is about to be made again.
    const isFresh = ({ madeWith }) => madeWith.edit === editOf(image) && JSON.stringify(madeWith.settings) === JSON.stringify(settings);

    // A field that is being typed in is left alone.
    function fill(input, value, isForced = false) {
      if ((isForced || document.activeElement !== input) && input.value !== String(value)) input.value = value;
    }

    function render({ isForced = false } = {}) {
      const plan = image && copy ? planOf() : null;
      const result = latest.result && isFresh(latest.result) ? latest.result : null;

      shapes.querySelector(`[value="${choice.shape}"]`).checked = true;
      for (const [value, text] of [['4:3', '3:4'], ['3:2', '2:3']]) Dom.setText(shapes.querySelector(`[value="${value}"] + span`), choice.isSwapped && choice.shape !== 'original' ? text : value);
      swap.disabled = choice.shape === '1:1';
      other.hidden = choice.shape !== 'other';
      fill(otherWidth.input, choice.otherWidth, isForced);
      fill(otherHeight.input, choice.otherHeight, isForced);

      const degrees = image ? editOf(image).angle : 0;
      range.disabled = angle.disabled = Boolean(copy) && !Crop.canStraighten(copy);
      range.value = degrees;
      range.setAttribute('aria-valuetext', `${degrees} degrees`);
      fill(angle, degrees, isForced);

      pixels.hidden = choice.size !== 'pixels';
      percent.node.hidden = choice.size !== 'percent';
      enlarge.hidden = choice.size === 'keep';
      const wanted = plan?.size.wanted;
      const [driver, follower] = choice.by === 'width' ? [width, height] : [height, width];
      fill(driver.input, choice.side, isForced);
      fill(follower.input, wanted && choice.size === 'pixels' ? wanted[choice.by === 'width' ? 'height' : 'width'] : '', isForced);
      fill(percent.input, choice.percent, isForced);
      lock.setAttribute('aria-pressed', String(isLocked));
      lock.setAttribute('aria-label', 'Keep the shape');
      lock.dataset.tip = isLocked ? 'Width and height keep the shape' : 'Width and height change the shape';
      if (lock.dataset.icon !== String(isLocked)) lock.replaceChildren(Dom.icon(isLocked ? 'locked' : 'unlocked'));
      lock.dataset.icon = isLocked;
      Dom.setText(sizeNote, choice.size === 'keep' ? '' : plan?.size.isLimited
        ? `The crop is smaller than ${sizeText(plan.size.wanted)}, so it will be saved as ${sizeText(plan.size)}.`
        : choice.mayEnlarge ? '' : 'Small images are not enlarged.');

      for (const [key, { input }] of Object.entries(exact)) {
        input.disabled = !plan;
        fill(input, plan ? plan.frame[key] : '', isForced);
      }
      Dom.setText(summary, latest.result ? Labels.leftInside(latest.result) ?? Labels.removed(latest.result) : '');
      summary.hidden = !summary.textContent;

      for (const button of tools.children) button.disabled = !plan;
      preview.setAttribute('aria-pressed', String(isPreview));
      const text = latest.error ? latest.error.message : plan ? lineOf(plan, result) + (latest.isPaused ? ' · Stopped' : '') : '';
      Dom.setText(line, text);
      if (!plan) return;
      view.show({ canvas: copy.canvas, picture: copy, plan, shape: Crop.resolve(plan.turned, settings.shape), isClear: copy.isClear });
      if (isPreview) showPreview(plan, result);
      else {
        shownKey = null;
        view.showResult(null);
      }
    }

    let shownKey = null; // What the preview shows: a result, or a sketch of a plan.
    function showPreview(plan, result) {
      const key = result ?? JSON.stringify([plan.frame, plan.size, plan.matrix]);
      if (shownKey === key) return;
      // After a sketch of the same, only the real one is missing.
      if (!result || shownKey === null) view.showResult({ canvas: sketch(copy, plan), ...plan.size });
      shownKey = key;
      if (!result) return;
      copies.of(result.blob).then(({ canvas }) => shownKey === result && view.showResult({ canvas, ...plan.size }), () => {});
    }

    // The panel is told of every change of the image, of its result, or of both.
    function show(next, result, error, isPaused) {
      latest = { result, error, isPaused };
      if (next !== image) {
        clearTimeout(timer);
        image = next;
        copy = null;
        shownKey = null;
        view.clear({ isOpening: Boolean(image) });
        if (image) open(image);
        else copies.clear();
      }
      render();
    }

    async function open(opened) {
      let found = null;
      try {
        found = await copies.of(opened.file);
      } catch {
        // Working on it says what is wrong.
      }
      if (image !== opened) return;
      copy = found;
      if (!found) view.clear();
      render();
    }

    // ===== Changing it =====

    let timer = 0;
    function announceSoon(before = '') {
      clearTimeout(timer);
      timer = setTimeout(() => copy && Dom.announce(`${before && `${before}. `}${placeText(planOf().frame)}`), CALM_MS);
    }

    function setEdit(edit, said) {
      edits.set(image, edit);
      render({ isForced: true });
      host.redo(image);
      announceSoon(said);
    }

    function setFrame(frame) {
      const before = planOf().frame;
      if (['x', 'y', 'width', 'height'].some((key) => frame[key] !== before[key])) setEdit(Crop.withFrame(copy, editOf(image), settings.shape, frame));
    }

    function turn(quarters, said) {
      if (copy) setEdit(Crop.turn(copy, editOf(image), quarters), said);
    }

    function setChoice(changed, { isMoving = false, isForced = false } = {}) {
      // Free leaves the frame of the open image as it is.
      if (changed.shape === 'free' && choice.shape !== 'free' && copy) edits.set(image, Crop.withFrame(copy, editOf(image), null, planOf().frame));
      for (const [key, value] of Object.entries(changed)) if (choice[key] !== value) host.set(key, value);
      choice = { ...choice, ...changed };
      settings = settingsOf(choice);
      render({ isForced });
      host.change(settings, { isMoving });
    }

    function swapShape() {
      if (choice.shape !== 'free') setChoice(swapped(choice), { isForced: true });
      else if (copy) {
        const { frame } = planOf();
        const edit = editOf(image);
        setEdit(Crop.withFrame(copy, edit, null, Crop.frameOf(copy, Crop.withFrame(copy, edit, null, frame), { width: frame.height, height: frame.width })), 'Swapped');
      }
    }

    // The last number that made sense stays in use.
    function check(input, isGood) {
      input.setAttribute('aria-invalid', String(!isGood(input.valueAsNumber)));
      return isGood(input.valueAsNumber);
    }

    // While typing, and once more when it is done, to put back what made no sense.
    function onNumber(input, isGood, use) {
      input.addEventListener('input', () => check(input, isGood) && use(input.valueAsNumber, { isMoving: true }));
      input.addEventListener('change', () => {
        if (check(input, isGood)) use(input.valueAsNumber);
        input.removeAttribute('aria-invalid');
        render({ isForced: true });
      });
    }

    shapes.addEventListener('change', ({ target }) => setChoice({ shape: target.value, ...(target.value === 'original' && { isSwapped: false }) }));
    onNumber(otherWidth.input, isPart, (value, options) => setChoice({ otherWidth: value }, options));
    onNumber(otherHeight.input, isPart, (value, options) => setChoice({ otherHeight: value }, options));

    range.addEventListener('input', () => copy && setEdit(Crop.straighten(copy, editOf(image), range.valueAsNumber)));
    onNumber(angle, (value) => Math.abs(value) <= Crop.MOST_ANGLE, (value) => {
      if (!copy || Crop.straighten(copy, editOf(image), value).angle === editOf(image).angle) return;
      edits.set(image, Crop.straighten(copy, editOf(image), value));
      render();
      host.redo(image);
      announceSoon();
    });

    size.addEventListener('change', ({ target }) => target.type === 'radio' && setChoice({ size: target.value }));
    for (const [by, { input }, { input: opposite }] of [['width', width, height], ['height', height, width]]) {
      onNumber(input, isSide, (value, options) => {
        const pair = by === 'width' ? { otherWidth: value, otherHeight: opposite.valueAsNumber } : { otherWidth: opposite.valueAsNumber, otherHeight: value };
        setChoice({ by, side: value, ...(!isLocked && isSide(opposite.valueAsNumber) && { shape: 'other', ...pair }) }, options);
      });
    }
    lock.addEventListener('click', () => {
      isLocked = !isLocked;
      render();
    });
    onNumber(percent.input, isPercent, (value, options) => setChoice({ percent: value }, options));
    mayEnlarge.addEventListener('change', () => setChoice({ mayEnlarge: mayEnlarge.checked }));

    // Only when a number is complete, as each one limits the others.
    for (const [key, { input }] of Object.entries(exact)) {
      input.addEventListener('change', () => {
        const value = input.valueAsNumber;
        if (copy && Number.isFinite(value)) {
          const { turned, angle: degrees, frame } = planOf();
          if (key === 'x' || key === 'y') setFrame(Crop.move(turned, degrees, frame, ...(key === 'x' ? [value, frame.y] : [frame.x, value])));
          else setFrame(Crop.resize(turned, degrees, frame, { [key]: value }, Crop.resolve(turned, settings.shape)));
        }
        render({ isForced: true });
      });
    }

    render();
    return { node: make('div', { class: 'parts' }, shape, straighten, size, exactPart, privacy), stage, settings, show };
  }

  return {
    id: 'resize', name: 'Resize & Crop', isLazy: true, busyText: 'Working…', intro,
    settingsPanel, process, describeResult, totals, isOffered, clean, settingsOf, swapped, namesOf, lineOf,
  };
})();

if (ResizeTool.isOffered(window.location?.hostname)) Tools.register(ResizeTool);
