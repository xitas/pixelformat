'use strict';

// The tool that crops, turns, straightens and resizes images. The shape and the size
// are settings for all images, or for one of them. The frame, turns and angle always
// belong to one image. What belongs to one is kept while it is open. See tools.js for
// what a tool is, resize-choices.js for the settings, and crop.js for the math.
const ResizeTool = (() => {
  const SHOWN = 2000; // The longest side of the copy that is shown, in pixels.
  const COPIES = 3; // How many of these are kept.
  const CALM_MS = 500; // After the last change by keys, until it is read out and is a step.
  const SMALL = 320; // The longest side of the copies for the small pictures,
  const TILE = 128; // and of what is shown there, for screens with twice the pixels.

  // ===== Without the page =====

  const { SHAPES, DEFAULTS, COMMON, isPart, isSide, isPercent, clean, settingsOf, swapped, withCommon, entryOf, choiceOf } = ResizeChoices;
  const sizeText = ({ width, height }) => `${width} × ${height}`;

  // The names for one file and for the ZIP file, which has those of the originals.
  function namesOf(name, { format, width, height, original }) {
    const { extension } = Formats.TYPES[format];
    return { name: Names.output(name, extension, { suffix: `-${width}x${height}` }), nameInZip: format === original.type ? name : Names.output(name, extension) };
  }

  const intro = {
    note: 'Images are cut and resized on this device. The app never uploads them.',
    formats: ({ readable, writable }) => [
      ['Opens', ToolParts.typesIn(readable)],
      ['Saves', Object.keys(Formats.TYPES).filter((type) => Cut.formatFor(type, writable) === type)],
    ],
  };

  // Everything that is chosen. Images that are brought back still have what is theirs.
  let state = ResizeChoices.start(clean({}));
  const editOf = (image) => entryOf(state, image).edit;

  // `shared` are the settings for all images.
  async function process(image, shared, { signal } = {}) {
    const { edit, own } = entryOf(state, image);
    const settings = own ? settingsOf(own) : shared;
    const made = await Engine.crop(image.file, { ...settings, edit, thumbnail: ToolParts.thumbnail(image), signal });
    return { ...ToolParts.withNote(made), ...namesOf(image.name, made), frame: Crop.plan(made.original, edit, settings.shape, settings.wanted).frame, madeWith: { edit, settings } };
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

  // How many of the images are smaller than what they are to become, as far as it is
  // known: { count, total, isCertain }. Kept by the image, as it is asked for often.
  const known = new WeakMap();
  function isSmaller(image, choice) {
    const sides = image.facts ?? image.sides;
    if (!sides) return null;
    const { edit } = entryOf(state, image);
    let found = known.get(image);
    if (found?.edit !== edit || found.choice !== choice || found.sides !== sides) {
      const { shape, wanted } = settingsOf(choice);
      found = { edit, choice, sides, isIt: Crop.plan({ width: sides.width, height: sides.height }, edit, shape, wanted && { ...wanted, mayEnlarge: false }).size.isLimited };
      known.set(image, found);
    }
    return found.isIt;
  }

  // "3 of 12 images are smaller than this size, so they keep the size of their crop."
  function smallerText({ count, total, isCertain }, { mayEnlarge }) {
    if (!count) return '';
    const [are, they, their] = count === 1 ? ['is', 'it', 'its'] : ['are', 'they', 'their'];
    const what = mayEnlarge ? `${they} will be enlarged` : `${they} ${count === 1 ? 'keeps' : 'keep'} the size of ${their} crop`;
    return `${isCertain ? '' : 'At least '}${count} of ${Labels.count(total, 'image')} ${are} smaller than this size, so ${what}.`;
  }

  // For screen readers: "Crop 3143 by 3143 pixels, saved as 1080 by 1080".
  function outcomeOf({ frame, size }, hasPlace) {
    const words = [`Crop ${frame.width} by ${frame.height} pixels`];
    if (hasPlace) words.push(`${frame.x} from the left and ${frame.y} from the top`);
    else if (size.width !== frame.width || size.height !== frame.height) words.push(`saved as ${size.width} by ${size.height}`);
    return words.join(', ');
  }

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
  function sketch(copy, { frame, matrix: [a, b, c, d, e, f], size }, most = SHOWN) {
    const part = Math.min(1, most / Math.max(size.width, size.height));
    const canvas = Support.makeCanvas(Math.max(1, Math.round(size.width * part)), Math.max(1, Math.round(size.height * part)));
    const [x, y] = [canvas.width / frame.width, canvas.height / frame.height];
    const [u, v] = [copy.width / copy.canvas.width, copy.height / copy.canvas.height];
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.setTransform(a * u * x, b * u * y, c * v * x, d * v * y, (e - frame.x) * x, (f - frame.y) * y);
    context.drawImage(copy.canvas, 0, 0);
    return canvas;
  }

  // The same picture with at most `most` pixels on its longest side.
  function shrink({ canvas, ...size }, most) {
    const part = Math.min(1, most / Math.max(canvas.width, canvas.height));
    const small = Support.makeCanvas(Math.max(1, Math.round(canvas.width * part)), Math.max(1, Math.round(canvas.height * part)));
    const context = small.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(canvas, 0, 0, small.width, small.height);
    return { ...size, canvas: small };
  }

  // ===== The page =====

  const SIZES = { keep: 'Keep', percent: 'Percent', pixels: 'Pixels', longest: 'Longest side' };
  const SHAPE_NAMES = { free: 'Free', original: 'Original', other: 'Other' };
  const shapeName = ({ shape, isSwapped }) => (isSwapped ? { '4:3': '3:4', '3:2': '2:3' }[shape] : null) ?? SHAPE_NAMES[shape] ?? shape;

  function settingsPanel(host) {
    const { make } = Dom;
    state = ResizeChoices.start(clean(ToolParts.saved(host, DEFAULTS)));
    let choice = state.shared; // Of the open image, and as the engine takes it.
    let settings = settingsOf(choice);
    let isLocked = true; // The width and height of the result to the shape.

    const copies = makeCopies();
    let image = null;
    let copy = null; // Of the image, when it is ready.
    let isOpening = false;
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
    const stepButtons = { undo: iconButton('undo', 'Undo', () => host.steps.back()), redo: iconButton('redo', 'Redo', () => host.steps.forth()) };
    // With an icon for narrow phones.
    const wordButton = (icon, text, action, more) => {
      const button = textButton('', action, more);
      button.append(Dom.icon(icon), make('span', {}, text));
      button.setAttribute('aria-label', text);
      return button;
    };
    const reset = wordButton('reset', 'Reset', () => copy && setEdit(Crop.START, 'Reset'), { class: 'button small crop-word crop-reset' });
    const preview = wordButton('preview', 'Preview', () => {
      isPreview = !isPreview;
      render();
    }, { class: 'button small crop-word', 'aria-pressed': 'false' });
    const imageButtons = [iconButton('turn-left', 'Turn left', () => turn(-1, 'Turned left')), iconButton('turn-right', 'Turn right', () => turn(1, 'Turned right')),
      iconButton('flip', 'Flip', () => copy && setEdit(Crop.flip(copy, editOf(image)), 'Flipped'))];
    const tools = make('div', { class: 'crop-tools', role: 'group', 'aria-label': 'Turn, flip and undo' }, ...imageButtons, stepButtons.undo, stepButtons.redo, reset, preview);
    imageButtons.push(reset, preview);
    const line = make('p', { class: 'crop-line' });
    const stage = make('div', { class: 'crop' });

    // ===== The settings =====

    const radios = (key, values, look) => ToolParts.radios(`resize-${key}`, values, null, look);
    const check = (group, value) => (group.querySelector(`[value="${value}"]`).checked = true);
    const shapes = radios('shape', SHAPES.map((shape) => [shape, SHAPE_NAMES[shape] ?? shape]), 'shapes');
    const swap = textButton('', swapShape);
    swap.append(Dom.icon('swap'), 'Swap wide and tall');
    const [otherWidth, otherHeight] = [field('other-width', 'Wide', { min: 0, step: 'any', inputmode: 'decimal' }), field('other-height', 'Tall', { min: 0, step: 'any', inputmode: 'decimal' })];
    const other = make('div', { class: 'fields' }, otherWidth.node, otherHeight.node);
    const shape = make('fieldset', { class: 'part' }, make('legend', {}, 'Shape'), shapes, other, swap);

    const range = make('input', { type: 'range', min: -Crop.MOST_ANGLE, max: Crop.MOST_ANGLE, step: 0.1, value: 0, 'aria-label': 'Straighten' });
    const angle = make('input', { type: 'number', id: 'resize-angle', min: -Crop.MOST_ANGLE, max: Crop.MOST_ANGLE, step: 0.1, autocomplete: 'off' });
    const straighten = make('div', { class: 'part' }, make('div', { class: 'part-head' }, make('label', { for: 'resize-angle' }, 'Straighten, in degrees'), angle), range);

    const exact = { x: field('x', 'X', { min: 0 }), y: field('y', 'Y', { min: 0 }), width: field('crop-width', 'Crop width'), height: field('crop-height', 'Crop height') };
    const exactPart = make('details', { class: 'part' }, make('summary', {}, 'Exact frame'), make('div', { class: 'fields' }, ...Object.values(exact).map(({ node }) => node)));

    const [width, height] = [field('width', 'Width'), field('height', 'Height')];
    const lock = make('button', { type: 'button', class: 'icon-button lock' });
    const pixels = make('div', { class: 'fields' }, width.node, lock, height.node);
    const longest = field('longest', 'Longest side, in pixels');
    const percent = field('percent', 'Percent', { min: 0, step: 'any', inputmode: 'decimal' });
    const common = makeCommon();
    const mayEnlarge = make('input', { type: 'checkbox' });
    const enlarge = make('label', { class: 'check' }, mayEnlarge, 'Allow enlarging');
    const sizeNote = make('p', { class: 'note small', id: 'resize-size-note' });
    for (const { input } of [width, height, longest, percent]) input.setAttribute('aria-describedby', sizeNote.id);
    mayEnlarge.setAttribute('aria-describedby', sizeNote.id);
    const sizes = radios('size', Object.entries(SIZES), 'halves');
    const size = make('fieldset', { class: 'part' }, make('legend', {}, 'Size'), sizes, pixels, longest.node, percent.node, common.node, enlarge, sizeNote);

    const uses = radios('use', [['own', 'This image'], ['all', '']]);
    const useNote = make('p', { class: 'note small' });
    const share = textButton('Use these for all images', () => {
      if (image) commit(ResizeChoices.shareOwn(state, image), { text: 'Shape and size used for all images', isSpoken: true });
      uses.querySelector('[value="all"]').focus(); // The button is gone now.
    });
    const use = make('fieldset', { class: 'part use' }, make('legend', {}, 'Use this for'), uses, make('p', { class: 'note small' }, 'Each image keeps its own frame. Drag to move it.'), useNote, share);

    const privacy = ToolParts.hiddenInformation('resize-removed', 'Hidden information such as location, camera and date is removed, also from files that are kept as they were.');

    // The common sizes: a button that opens a list below it.
    function makeCommon() {
      const options = COMMON.map(({ id, name, text }) => make('li', { role: 'option', id: `resize-common-${id}`, tabindex: -1, 'data-id': id }, make('span', {}, name), make('span', { class: 'note' }, text)));
      const list = make('ul', { class: 'common-list', id: 'resize-common', role: 'listbox', 'aria-label': 'Common sizes', hidden: true }, ...options);
      const button = textButton('Common sizes', () => open(list.hidden), { class: 'button small', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': 'resize-common' });
      function open(isOpen) {
        list.hidden = !isOpen;
        button.setAttribute('aria-expanded', String(isOpen));
        if (isOpen) (options.find((option) => option.getAttribute('aria-selected') === 'true') ?? options[0]).focus();
        else button.focus();
      }
      function pick(option) {
        const { id, name } = COMMON[options.indexOf(option)];
        open(false);
        setChoice(withCommon(choice, id), { text: `Common size ${name}`, isForced: true });
      }
      list.addEventListener('click', ({ target }) => target.closest('li') && pick(target.closest('li')));
      list.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const at = options.indexOf(document.activeElement);
        const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: options.length - 1 }[event.key];
        if (to !== undefined) options[to]?.focus();
        else if (event.key === 'Enter' || event.key === ' ') pick(options[at]);
        else if (event.key === 'Escape') open(false);
        // These would open another image.
        else if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        event.stopPropagation();
      });
      return {
        node: make('div', { class: 'common' }, button, list),
        show(chosen) {
          options.forEach((option, i) => option.setAttribute('aria-selected', String(COMMON[i].id === chosen)));
          const name = COMMON.find(({ id }) => id === chosen)?.name;
          Dom.setText(button, name ? `Common size: ${name}` : 'Common sizes');
        },
      };
    }

    // ===== Tabs, on phones =====

    const groups = [['shape', 'Shape', [shape, straighten, exactPart]], ['size', 'Size', [size, privacy.node]], ['use', 'Use for', [use]]].map(([id, name, nodes]) => {
      const tab = make('button', { type: 'button', class: 'tab', id: `resize-tab-${id}` }, name);
      tab.addEventListener('click', () => {
        openTab(id);
        tabs.scrollIntoView({ block: 'start' }); // Right below the picture.
      });
      return { id, tab, node: make('div', { class: 'tab-group', id: `resize-group-${id}` }, ...nodes) };
    });
    const tabs = make('div', { class: 'tabs phone-only', role: 'tablist', 'aria-label': 'Settings' }, ...groups.map(({ tab }) => tab));
    const narrow = window.matchMedia('(max-width: 40rem)');
    let openId = 'shape';

    function openTab(id) {
      openId = id;
      for (const each of groups) {
        const isOpen = each.id === id;
        each.node.classList.toggle('is-shown', isOpen);
        each.tab.setAttribute('aria-selected', String(isOpen));
        each.tab.tabIndex = isOpen ? 0 : -1;
      }
    }
    tabs.addEventListener('keydown', (event) => {
      const shown = groups.filter(({ tab }) => !tab.hidden);
      const at = shown.findIndex(({ tab }) => tab === event.target);
      const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: shown.length - 1 }[event.key];
      if (to === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault(); // Also of the keys that open another image.
      const { id, tab } = shown[(to + shown.length) % shown.length];
      openTab(id);
      tab.focus();
    });

    // On phones the buttons are below the picture, also for the Tab key.
    function layOut() {
      stage.append(...(narrow.matches ? [view.node, tools, line] : [tools, view.node, line]));
      for (const { tab, id, node } of groups) {
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', node.id);
        if (narrow.matches) {
          node.setAttribute('role', 'tabpanel');
          node.setAttribute('aria-labelledby', `resize-tab-${id}`);
        } else for (const name of ['role', 'aria-labelledby']) node.removeAttribute(name);
      }
    }
    narrow.addEventListener('change', layOut);
    layOut();
    openTab(openId);

    // ===== Showing it all =====

    const planOf = () => Crop.plan(copy, editOf(image), settings.shape, settings.wanted);
    // Not one that is about to be made again.
    const isFresh = ({ madeWith }) => madeWith.edit === editOf(image) && JSON.stringify(madeWith.settings) === JSON.stringify(settings);

    // A field that is being typed in is left alone.
    function fill(input, value, isForced = false) {
      if ((isForced || document.activeElement !== input) && input.value !== String(value)) input.value = value;
    }

    // What becomes of images that are smaller. For all of them it is counted.
    function noteOf(plan) {
      if (choice.size === 'keep') return '';
      const others = image && !entryOf(state, image).own ? host.images().filter((each) => !entryOf(state, each).own) : [];
      if (others.length > 1) {
        const answers = others.map((each) => isSmaller(each, choice));
        const text = smallerText({ count: answers.filter(Boolean).length, total: others.length, isCertain: !answers.includes(null) }, choice);
        if (text) return text;
      } else if (plan?.size.isLimited) return `The crop is smaller than ${sizeText(plan.size.wanted)}, so it will be saved as ${sizeText(plan.size)}.`;
      return choice.mayEnlarge ? '' : 'Small images are not enlarged.';
    }

    function renderUse() {
      const { length } = host.images();
      const isOwn = Boolean(image && entryOf(state, image).own);
      use.hidden = groups[2].tab.hidden = length < 2;
      if (use.hidden && openId === 'use') openTab('shape');
      check(uses, isOwn ? 'own' : 'all');
      Dom.setText(uses.querySelector('[value="all"] + span'), `All ${length} images`);
      const others = host.images().filter((each) => each !== image && entryOf(state, each).own).length;
      Dom.setText(useNote, isOwn ? 'This image has its own shape and size.' : others ? `${Labels.count(others, 'image')} ${others === 1 ? 'has its' : 'have their'} own shape and size.` : '');
      share.hidden = !isOwn;
    }

    function renderSteps() {
      for (const [name, text] of Object.entries(host.steps.next())) {
        const button = stepButtons[name];
        const label = `${name === 'undo' ? 'Undo' : 'Redo'}${text ? `: ${text}` : ''}`;
        // Still there for the focus.
        button.setAttribute('aria-disabled', String(!text));
        button.setAttribute('aria-label', label);
        button.dataset.tip = label;
      }
    }

    function render({ isForced = false } = {}) {
      const before = choice;
      choice = image ? choiceOf(state, image) : state.shared;
      if (before !== choice) settings = settingsOf(choice);
      const plan = image && copy ? planOf() : null;
      const result = latest.result && isFresh(latest.result) ? latest.result : null;

      check(shapes, choice.shape);
      for (const value of ['4:3', '3:2']) Dom.setText(shapes.querySelector(`[value="${value}"] + span`), choice.isSwapped && choice.shape !== 'original' ? shapeName({ shape: value, isSwapped: true }) : value);
      swap.disabled = choice.shape === '1:1';
      other.hidden = choice.shape !== 'other';
      fill(otherWidth.input, choice.otherWidth, isForced);
      fill(otherHeight.input, choice.otherHeight, isForced);

      const degrees = image ? editOf(image).angle : 0;
      range.disabled = angle.disabled = Boolean(copy) && !Crop.canStraighten(copy);
      range.value = degrees;
      range.setAttribute('aria-valuetext', `${degrees} degrees`);
      fill(angle, degrees, isForced);

      check(sizes, choice.size);
      pixels.hidden = choice.size !== 'pixels';
      longest.node.hidden = choice.size !== 'longest';
      percent.node.hidden = choice.size !== 'percent';
      enlarge.hidden = choice.size === 'keep';
      mayEnlarge.checked = choice.mayEnlarge;
      common.show(choice.common);
      const wanted = plan?.size.wanted;
      const [driver, follower] = choice.by === 'width' ? [width, height] : [height, width];
      fill(driver.input, choice.side, isForced);
      fill(follower.input, wanted && choice.size === 'pixels' ? wanted[choice.by === 'width' ? 'height' : 'width'] : '', isForced);
      fill(longest.input, choice.longest, isForced);
      fill(percent.input, choice.percent, isForced);
      lock.setAttribute('aria-pressed', String(isLocked));
      lock.setAttribute('aria-label', 'Keep the shape');
      lock.dataset.tip = isLocked ? 'Width and height keep the shape' : 'Width and height change the shape';
      if (lock.dataset.icon !== String(isLocked)) lock.replaceChildren(Dom.icon(isLocked ? 'locked' : 'unlocked'));
      lock.dataset.icon = isLocked;
      Dom.setText(sizeNote, noteOf(plan));

      for (const [key, { input }] of Object.entries(exact)) {
        input.disabled = !plan;
        fill(input, plan ? plan.frame[key] : '', isForced);
      }
      privacy.show(latest.result);
      renderUse();
      renderSteps();

      for (const button of imageButtons) button.disabled = !plan;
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
        rest();
        small.stop();
        image = next;
        copy = null;
        shownKey = null;
        view.clear({ isOpening: Boolean(image) });
        if (image) open(image);
        else copies.clear();
      }
      render();
      tendSmall();
    }

    async function open(opened) {
      let found = null;
      isOpening = true;
      try {
        found = await copies.of(opened.file);
      } catch {
        // Working on it says what is wrong.
      }
      if (image !== opened) return;
      isOpening = false;
      copy = found;
      if (!found) view.clear();
      else if (!small.of(image)) putSmall(image, found);
      render();
      host.refresh();
    }

    // ===== The small pictures =====

    const small = SmallPictures.create({
      async make(each, { signal }) {
        // Photos stay small as JPEG files, and others may be transparent.
        const { blob, ...facts } = await Engine.convert(each.file, each.type === 'jpeg' ? 'jpeg' : 'png', { resize: { width: SMALL, height: SMALL }, thumbnail: ToolParts.thumbnail(each), signal });
        host.learn(each, facts);
        const { original } = facts;
        return { blob, width: original.width, height: original.height, isClear: original.hasTransparency };
      },
      open: Views.canvas,
      canBegin: ({ pixels: count }) => !isOpening && !isMoving && count !== null && host.isResting(),
      onReady: host.refresh,
    });

    // Of the open image there is a copy already.
    function putSmall(each, large) {
      const made = shrink(large, SMALL);
      small.put(each, made, Support.toBlob(made.canvas, large.isClear ? 'image/png' : 'image/jpeg', 0.8).catch(() => null));
    }

    function tendSmall() {
      const working = small.working();
      if (working && !host.hasRoom(working)) small.stop();
      small.next();
    }

    const drawn = new WeakMap(); // By the image: { canvas, edit, choice, picture }.
    const tiles = {
      inView(seen) {
        if (!seen.length) small.stop();
        small.want(seen);
      },
      of(each) {
        const { edit, own } = entryOf(state, each);
        const theirs = own ?? state.shared;
        const from = small.of(each);
        let last = drawn.get(each);
        if (from && (last?.canvas !== from.canvas || last.edit !== edit || last.choice !== theirs)) {
          const { shape: wantedShape, wanted } = settingsOf(theirs);
          const picture = sketch(from, Crop.plan(from, edit, wantedShape, wanted), TILE);
          picture.className = 'thumb-result';
          drawn.set(each, (last = { canvas: from.canvas, edit, choice: theirs, picture }));
        }
        return { picture: last?.picture ?? null, text: own ? 'with its own shape and size' : null, isMarked: Boolean(own) };
      },
    };

    // ===== Changing it =====

    let timer = 0;
    let keyGroup = {}; // For steps by keys and on sliders, until there is a pause.
    let isMoving = false; // Until there is a pause as well.
    let lastOutcome = null; // Before the first change since the last pause.
    function rest() {
      clearTimeout(timer);
      keyGroup = {};
      isMoving = false;
      lastOutcome = null;
    }

    // One message for all changes until there is a pause: `text` for what no control
    // says itself, and what became of the crop, if anything did.
    function announceSoon(text, hasPlace) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const outcome = copy ? outcomeOf(planOf(), hasPlace) : null;
        const words = [text, outcome !== lastOutcome && outcome].filter(Boolean);
        rest();
        if (words.length) Dom.announce(words.join('. '));
        small.next();
      }, CALM_MS);
    }

    // Everything that was chosen, as it was then or as it is now.
    function restore(next, { isMoving = false, isForced = true } = {}) {
      const before = state;
      state = next;
      for (const key of Object.keys(DEFAULTS)) if (next.shared[key] !== before.shared[key]) host.set(key, next.shared[key]);
      if (next.shared !== before.shared) host.change(settingsOf(next.shared), { isMoving });
      for (const each of new Set([...before.images.keys(), ...next.images.keys()])) if (entryOf(before, each) !== entryOf(next, each)) host.renew(each);
      render({ isForced });
      host.refresh();
    }

    // What belongs to images that are gone for good.
    function forget() {
      state = ResizeChoices.start(state.shared);
      small.clear();
    }

    // One step. Those with the same `group` are one together. `isSpoken` is for buttons,
    // as what they did is said by nothing else, and `hasPlace` for a frame that moved.
    function commit(next, { text, group = null, isMoving = false, isForced = true, isSpoken = false, hasPlace = false }) {
      if (next === state) return;
      const before = state;
      if (copy) lastOutcome ??= outcomeOf(planOf(), hasPlace);
      restore(next, { isMoving, isForced });
      const goTo = (then) => {
        rest(); // The step is read out instead.
        restore(then);
      };
      host.steps.add({ text, image: next.shared === before.shared ? image : null, group, undo: () => goTo(before), redo: () => goTo(next) });
      renderSteps();
      announceSoon(isSpoken ? text : '', hasPlace);
    }

    function setEdit(edit, text, { group = null, ...options } = {}) {
      if (JSON.stringify(edit) === JSON.stringify(editOf(image))) return;
      // In some browsers opening a large file holds up the page for a moment.
      if (group && !isMoving) small.stop();
      isMoving = Boolean(group);
      commit(ResizeChoices.withEdit(state, image, edit), { text, group, isSpoken: !group, ...options });
    }

    // A drag brings its own group.
    function setFrame(frame, group = keyGroup) {
      const before = planOf().frame;
      if (['x', 'y', 'width', 'height'].every((key) => frame[key] === before[key])) return;
      setEdit(Crop.withFrame(copy, editOf(image), settings.shape, frame), frame.width === before.width && frame.height === before.height ? 'Frame moved' : 'Frame resized', { group, isSpoken: false, hasPlace: true });
    }

    function turn(quarters, text) {
      if (copy) setEdit(Crop.turn(copy, editOf(image), quarters), text);
    }

    function setChoice(changed, { text, ...options }) {
      let next = ResizeChoices.withChoice(state, image, changed);
      // Free leaves the frame of the open image as it is.
      if (changed.shape === 'free' && choice.shape !== 'free' && copy) next = ResizeChoices.withEdit(next, image, Crop.withFrame(copy, editOf(image), null, planOf().frame));
      commit(next, { text, ...options });
    }

    function swapShape() {
      const text = 'Wide and tall swapped';
      if (choice.shape !== 'free') setChoice(swapped(choice), { text, isSpoken: true });
      else if (copy) {
        const { frame } = planOf();
        const edit = editOf(image);
        setEdit(Crop.withFrame(copy, edit, null, Crop.frameOf(copy, Crop.withFrame(copy, edit, null, frame), { width: frame.height, height: frame.width })), text);
      }
    }

    // The last number that made sense stays in use.
    function isRight(input, isGood) {
      input.setAttribute('aria-invalid', String(!isGood(input.valueAsNumber)));
      return isGood(input.valueAsNumber);
    }

    // While typing, all as one step, and once more when it is done, to put back what
    // made no sense.
    function onNumber(input, isGood, use) {
      input.addEventListener('input', () => isRight(input, isGood) && use(input.valueAsNumber, { group: input, isMoving: true, isForced: false }));
      input.addEventListener('change', () => {
        if (isRight(input, isGood)) use(input.valueAsNumber, { group: input });
        input.removeAttribute('aria-invalid');
        host.steps.end();
        render({ isForced: true });
      });
    }

    shapes.addEventListener('change', ({ target: { value } }) => setChoice({ shape: value, ...(value === 'original' && { isSwapped: false }) }, { text: `Shape ${shapeName({ ...choice, shape: value })}`, isForced: false }));
    for (const [key, { input }] of [['otherWidth', otherWidth], ['otherHeight', otherHeight]]) {
      onNumber(input, isPart, (value, options) => setChoice({ [key]: value }, { text: `Shape ${key === 'otherWidth' ? value : choice.otherWidth}:${key === 'otherHeight' ? value : choice.otherHeight}`, ...options }));
    }

    const setAngle = (value, options) => copy && setEdit(Crop.straighten(copy, editOf(image), value), `Straightened by ${value} degrees`, options);
    range.addEventListener('pointerdown', () => (keyGroup = {}));
    range.addEventListener('input', () => setAngle(range.valueAsNumber, { group: keyGroup }));
    onNumber(angle, (value) => Math.abs(value) <= Crop.MOST_ANGLE, setAngle);

    sizes.addEventListener('change', ({ target: { value } }) => setChoice({ size: value }, { text: `Size: ${SIZES[value]}`, isForced: false }));
    for (const [by, { input }, { input: opposite }] of [['width', width, height], ['height', height, width]]) {
      onNumber(input, isSide, (value, options) => {
        const pair = by === 'width' ? { otherWidth: value, otherHeight: opposite.valueAsNumber } : { otherWidth: opposite.valueAsNumber, otherHeight: value };
        setChoice({ by, side: value, ...(!isLocked && isSide(opposite.valueAsNumber) && { shape: 'other', ...pair }) }, { text: `${by === 'width' ? 'Width' : 'Height'} ${value}`, ...options });
      });
    }
    lock.addEventListener('click', () => {
      isLocked = !isLocked;
      render();
    });
    onNumber(longest.input, isSide, (value, options) => setChoice({ longest: value }, { text: `Longest side ${value}`, ...options }));
    onNumber(percent.input, isPercent, (value, options) => setChoice({ percent: value }, { text: `${value} percent`, ...options }));
    mayEnlarge.addEventListener('change', () => setChoice({ mayEnlarge: mayEnlarge.checked }, { text: mayEnlarge.checked ? 'Enlarging allowed' : 'Enlarging not allowed' }));
    uses.addEventListener('change', ({ target: { value } }) => image && commit(ResizeChoices.withOwn(state, image, value === 'own'), { text: value === 'own' ? 'Own shape and size' : 'Shape and size of all images' }));

    // Only when a number is complete, as each one limits the others.
    for (const [key, { input }] of Object.entries(exact)) {
      input.addEventListener('change', () => {
        const value = input.valueAsNumber;
        if (copy && Number.isFinite(value)) {
          const { turned, angle: degrees, frame } = planOf();
          if (key === 'x' || key === 'y') setFrame(Crop.move(turned, degrees, frame, ...(key === 'x' ? [value, frame.y] : [frame.x, value])), null);
          else setFrame(Crop.resize(turned, degrees, frame, { [key]: value }, Crop.resolve(turned, settings.shape)), null);
        }
        render({ isForced: true });
      });
    }

    render({ isForced: true });
    return { node: make('div', { class: 'parts' }, tabs, ...groups.map(({ node }) => node)), stage, settings, show, tiles, forget, hasTabs: true };
  }

  return {
    id: 'resize', name: 'Resize & Crop', isLazy: true, hasSteps: true, busyText: 'Working…', intro,
    shortcuts: [
      ['Undo in Resize & Crop', 'Ctrl+Z'],
      ['Redo in Resize & Crop', 'Ctrl+Shift+Z', 'Ctrl+Y'],
      ['Move the frame, when it is focused', '←', '→', '↑', '↓'],
      ['Resize the frame', 'Alt+←', 'Alt+→', 'Alt+↑', 'Alt+↓'],
      ['By 10 pixels', 'Shift'],
      ['Open or close the common sizes, when focused', 'Enter', 'Esc'],
      ['Move in the list of common sizes', '↑', '↓', 'Home', 'End'],
    ],
    settingsPanel, process, describeResult, totals, namesOf, lineOf, smallerText,
  };
})();

Tools.register(ResizeTool);
