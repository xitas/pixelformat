'use strict';

// What all tools share: the images, the row of tools, the comparison, the row of
// small pictures and the downloads. Knows the tools only as tools.js describes
// them.
const Shell = (() => {
  const MOVING_MS = 250; // How long a slider has to rest before images are redone.
  const CALM_MS = 400; // Work that takes less shows no progress bar.
  const TOAST_MS = 8000;

  // onChange() is called when isBusy() or hasImages() may have changed. With
  // `beginsWithLast`, an address without a tool leads to the one used last. Returns
  // what the installable app needs, see Pwa.
  function start({ onChange = () => {}, beginsWithLast = false } = {}) {
    const { $ } = Dom;
    const LAST = 'tool'; // The setting with the tool used last.
    const sessions = new Map(); // By the id of the tool: { tool, queue, panel }.
    let session = null;
    let status = '';
    const savedBlobs = new WeakSet(); // The results that were downloaded.
    const capacity = Pool.capacity();

    const images = Images.create(() => {
      for (const { queue } of sessions.values()) queue.setImages(images.all(), images.chosen()?.id ?? null);
      Views.forget(images.all().map(({ file }) => file));
      renderSoon();
    });
    const compare = Compare.create($('compare'));
    const strip = Strip.create($('strip-scroll'), $('strip'), {
      onChoose: images.choose,
      onRemove: (id) => remove(id),
      onView: (seen) => session?.panel?.tiles?.inView(seen),
    });
    const downloads = Downloads.create({
      images,
      onStatus(text) {
        status = text;
        if (text) Dom.announce(text);
        renderSoon();
      },
      onSaved(blobs) {
        for (const blob of blobs) savedBlobs.add(blob);
        renderSoon();
      },
      onParts: offerParts,
    });

    // ===== The tools =====

    async function run(tool, image, settings, options) {
      try {
        const result = await tool.process(image, settings, options);
        images.learn(image, result);
        return result;
      } catch (error) {
        if (error instanceof Formats.ImageError || options.signal.aborted) throw error;
        console.warn(error);
        throw new Formats.ImageError('failed', 'This image could not be worked on. It may be too large for this device.');
      }
    }

    function makeSession(tool) {
      const told = new WeakSet(); // The images whose first result was read out.
      const queue = Queue.create({
        process: (image, settings, options) => run(tool, image, settings, options),
        slots: capacity.workers,
        budget: capacity.megapixels * 1e6,
        costOf: ({ pixels }) => pixels,
        isLazy: Boolean(tool.isLazy),
        givesWay: Boolean(tool.isReadOnly),
        canRetry: ({ code }) => ['crashed', 'failed'].includes(code),
        onChange(image, entry) {
          // Of many images, only the chosen one is worth listening to.
          if (image && image === images.chosen()) {
            // A tool with steps tells of each change itself.
            if (entry.state === 'done' && !(tool.hasSteps && told.has(image))) {
              const { spoken, announced = spoken } = tool.describeResult(image, entry.result);
              Dom.announce(announced);
            }
            if (entry.state === 'done') told.add(image);
            if (entry.state === 'failed') Dom.announce(`${image.name}: ${entry.error.message}`);
          }
          hideParts();
          renderSoon();
        },
      });
      queue.setImages(images.all(), images.chosen()?.id ?? null);
      let timer = 0;
      let newest = null;
      const changed = new Set(); // The images to work on again.
      const settle = () => {
        clearTimeout(timer);
        if (newest) queue.setSettings(newest);
        newest = null;
        for (const id of changed) queue.renew(id);
        changed.clear();
      };
      const settleSoon = () => {
        status = '';
        clearTimeout(timer);
        timer = setTimeout(settle, MOVING_MS);
        renderSoon();
      };
      const host = {
        get: (key, fallback = null) => Settings.get(`${tool.id}.${key}`, fallback),
        set: (key, value) => Settings.set(`${tool.id}.${key}`, value),
        change(settings, { isMoving = false } = {}) {
          newest = settings;
          settleSoon();
          if (!isMoving) settle();
        },
        renew({ id }) {
          changed.add(id);
          settleSoon();
        },
        images: images.all,
        learn: images.learn,
        refresh: () => renderSoon(),
        isResting: () => session === made && !isBusyElsewhere(made) && !queue.open().length,
        hasRoom({ pixels }) {
          const open = queue.open();
          if (session !== made || isBusyElsewhere(made) || open.length > 1) return false;
          const other = images.all().find(({ id }) => id === open[0]);
          return !other || (capacity.workers > 1 && other.pixels + pixels <= capacity.megapixels * 1e6);
        },
        steps: {
          add(step) {
            undo.drop(); // Its turn would come later now.
            steps.add(step);
          },
          end: steps.end,
          next: steps.next,
          back: () => go('undo'),
          forth: () => go('redo'),
        },
      };
      const made = { tool, queue, settle, prepare, panel: null, ready: null, message: '', hasFailed: false };

      // Some tools load their code first. `ready` promises whether it is there.
      function prepare() {
        made.hasFailed = false;
        made.message = '';
        const say = (message) => {
          made.message = message;
          renderSoon();
        };
        const slow = setTimeout(say, CALM_MS, `Loading ${tool.name}…`);
        made.ready = Promise.resolve(tool.settingsPanel(host)).then((panel) => {
          made.panel = panel;
          queue.setSettings(panel.settings);
          say('');
          return true;
        }).catch((error) => {
          console.warn(error);
          made.hasFailed = true;
          say(`${tool.name} couldn’t be loaded. Check the connection, then try again.`);
          return false;
        }).finally(() => clearTimeout(slow));
      }
      prepare();
      return made;
    }

    // Work that a tool had begun when it was left.
    const isBusyElsewhere = (own) => [...sessions.values()].some((each) => each !== own && each.queue.progress().working);

    async function openTool(id) {
      if (session?.tool.id === id) return;
      session?.queue.setActive(false);
      session?.panel?.tiles?.inView([]);
      if (!sessions.has(id)) sessions.set(id, makeSession(Tools.get(id)));
      session = sessions.get(id);
      if (session.hasFailed) session.prepare(); // It may work now.
      status = '';
      $('app').classList.toggle('is-wide', Boolean(session.tool.isReadOnly));
      if (session.tool.isReadOnly) $('stage').replaceChildren(); // Until its own is there.
      renderRow();
      showIntro(session.tool);
      await fillPage();
    }

    async function fillPage() {
      const opened = session;
      renderSoon();
      if (!(await opened.ready)) {
        if (session === opened) Dom.announce(opened.message);
        return;
      }
      if (session !== opened) return; // Another one was opened meanwhile.
      $('tool-settings').replaceChildren(opened.panel.node);
      $('stage').replaceChildren(...(opened.panel.stage ? [opened.panel.stage] : []));
      $('panel').setAttribute('aria-label', `${opened.tool.name} settings`);
      $('panel').classList.toggle('has-tabs', Boolean(opened.panel.hasTabs));
      if (opened.panel.hasTabs) openSheet(false);
      const { zoomNote } = opened.tool;
      Dom.setText($('zoom-real'), zoomNote ? `100% · ${zoomNote}` : '100%');
      $('zoom-real').classList.toggle('is-advised', Boolean(zoomNote));
      opened.queue.setActive(true);
      renderSoon();
    }

    // Again, after its code could not be loaded.
    $('load-again').addEventListener('click', async () => {
      session.prepare();
      $('main').focus();
      await fillPage();
    });

    // What the tool is for and which formats it takes in this browser, on the page
    // without images.
    async function showIntro(tool) {
      const { note, formats } = tool.intro ?? { note: 'The app never uploads your images.', formats: ({ readable }) => [['Opens', Object.keys(readable).filter((type) => readable[type])]] };
      Dom.setText($('intro-note'), note);
      const [readable, writable] = await Promise.all([Support.readable(), Support.writable()]);
      if (session.tool !== tool) return;
      const rows = formats({ readable, writable });
      for (const [i, id] of ['can-open', 'can-save'].entries()) {
        const [name, types] = rows[i] ?? ['', []];
        Dom.setText($(id).previousElementSibling, name);
        Dom.setText($(id), Labels.list(Object.keys(Formats.TYPES).filter((type) => types.includes(type)).map((type) => Formats.TYPES[type].name)));
        $(id).parentElement.hidden = !rows[i];
      }
    }

    function followAddress() {
      const { id, missing } = Tools.resolve(window.location.hash, beginsWithLast ? Settings.get(LAST) : null);
      if (missing) Dom.toast(missing.reason);
      // Without a new step for the Back button.
      if (window.location.hash !== `#${id}`) window.location.replace(`#${id}`);
      // Opening the app is no use of a tool yet. Going to another one is.
      if (session && session.tool.id !== id) Settings.set(LAST, id);
      openTool(id);
    }

    function renderRow() {
      $('tools').replaceChildren(...Tools.row().map(({ id, name, isReady, reason }) => {
        if (isReady) return Dom.make('li', {}, Dom.make('a', { href: `#${id}`, class: 'tool', 'aria-current': session?.tool.id === id && 'page' }, name));
        // Can be focused, to hear why it can't be used.
        const button = Dom.make('button', { type: 'button', class: 'tool', 'aria-disabled': 'true', 'aria-label': `${name} soon. ${reason}`, 'data-tip': reason }, `${name} `, Dom.make('span', { class: 'soon' }, 'soon'));
        button.addEventListener('click', () => Dom.toast(reason));
        return Dom.make('li', { class: 'not-phone' }, button);
      }));
    }

    // An image the tool can't take. Nothing is wrong with it, and trying again is of no
    // use; another tool may take it.
    const isLeftOut = (entry) => entry?.state === 'failed' && entry.error.code === 'left-out';

    // ===== Progress =====

    let busyTimer = null;
    let isBusyShown = false;
    let isBatch = false; // Whether it was about more than the chosen image.

    function renderProgress() {
      const { total, done, failed: unfit, outdated, isStopped, isBusy } = session.queue.progress();
      const leftOut = images.all().filter(({ id }) => isLeftOut(session.queue.entry(id))).length;
      const failed = unfit - leftOut;
      isBatch ||= session.queue.open().length > 1;
      if (isBusy && busyTimer === null) {
        busyTimer = setTimeout(() => {
          isBusyShown = true;
          renderSoon();
        }, CALM_MS);
      } else if (!isBusy) {
        clearTimeout(busyTimer);
        busyTimer = null;
        if (isBusyShown && total > 1 && !isStopped && (isBatch || !session.tool.isLazy) && !session.tool.isReadOnly) Dom.announce(`${Labels.count(done, 'image')} done${failed ? `, ${failed} failed` : ''}${leftOut ? `, ${leftOut} left out` : ''}`);
        isBusyShown = isBatch = false;
      }
      const isRunning = isBusy && isBusyShown;
      const box = $('progress');
      const pressed = box.contains(document.activeElement) ? document.activeElement : null;
      box.hidden = !(isRunning || isStopped || failed);
      const finished = done + unfit;
      const text = isRunning || isStopped ? `${finished} of ${total} done${outdated ? `, ${outdated} out of date` : ''}` : `${Labels.count(failed, 'image')} failed`;
      Dom.setText($('progress-text'), isStopped ? `Stopped. ${text}` : text);
      $('progress-stop').hidden = !(isRunning || isStopped);
      Dom.setText($('progress-stop'), isStopped ? 'Continue' : 'Cancel');
      $('retry-all').hidden = !failed || isRunning || isStopped;
      const bar = $('progress-bar');
      bar.hidden = !(isRunning || isStopped);
      bar.setAttribute('aria-valuemax', total);
      bar.setAttribute('aria-valuenow', finished);
      bar.setAttribute('aria-valuetext', text);
      bar.firstElementChild.style.width = `${(finished / (total || 1)) * 100}%`;
      // It may be gone now, and some browsers have already taken the focus off it.
      if (pressed?.closest('[hidden]')) $('download-all').focus();
    }

    // ===== A ZIP file in parts =====

    function hideParts() {
      $('parts').hidden = true;
      $('parts').replaceChildren(); // These hold on to the results.
    }

    function offerParts(parts, bytes) {
      const text = `The images have ${Labels.size(bytes)}, which is more than one ZIP file can hold. Save them in ${parts.length} parts:`;
      $('parts').replaceChildren(Dom.make('p', {}, text), ...parts.map(({ label, save }) => {
        const button = Dom.make('button', { type: 'button', class: 'button small' }, label);
        button.addEventListener('click', save);
        return button;
      }));
      $('parts').hidden = false;
      Dom.announce(text);
      $('parts').querySelector('button').focus();
    }

    // ===== Leaving the page =====

    const askBeforeLeaving = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };

    // Only asks where something would be lost, as browsers keep pages that never do
    // ready for the Back button.
    let isLosing = false;
    function watchLeaving() {
      isLosing = [...sessions.values()].filter(({ tool }) => !tool.isReadOnly).some(({ queue }) => queue.progress().isBusy
        || images.all().some(({ id }) => queue.entry(id)?.state === 'done' && !savedBlobs.has(queue.entry(id).result.blob)));
      if (isLosing) window.addEventListener('beforeunload', askBeforeLeaving);
      else window.removeEventListener('beforeunload', askBeforeLeaving);
      onChange();
    }

    // ===== Removing images, and bringing them back =====

    const undo = Undo.create((text) => {
      $('undo-bar').hidden = text === null;
      Dom.setText($('undo-text'), text ?? '');
    });

    // Of the tools that have steps, and of images that were removed. Those are only
    // kept once such a tool was opened; before that there is just the offer.
    const steps = Steps.create({ onChange: () => renderSoon() });
    const hasSteps = () => [...sessions.values()].some(({ tool }) => tool.hasSteps);

    // Their results are kept only by the offer, and when there are no images left, all
    // the rest is too.
    function takeAway(text, ids) {
      let step = null;
      let saved = null;
      let work = [];
      const takeOut = () => {
        undo.drop();
        saved = images.save();
        work = [...sessions.values()].map(({ queue }) => [queue, queue.save()]);
        images.remove(...ids);
        undo.show(text, () => {
          if (steps.has(step)) go('undo');
          else {
            bringBack();
            Dom.announce('Undone');
          }
          strip.focus(images.chosen().id);
        }, () => {
          work = [];
          if (images.all().length) return;
          steps.clear();
          for (const { panel } of sessions.values()) panel?.forget?.();
        });
      };
      const bringBack = () => {
        for (const [queue, done] of work) queue.restore(done);
        images.restore(saved);
        undo.drop();
        work = [];
        status = '';
        render();
      };
      takeOut();
      if (hasSteps()) step = steps.add({ text, undo: bringBack, redo: takeOut });
      Dom.announce(`${text}. Can be undone${step ? '' : ' for 10 seconds'}.`);
      afterRemoving();
    }

    const remove = (id) => takeAway(`${images.all().find((image) => image.id === id).name} removed`, [id]);
    const clear = () => takeAway(`${Labels.count(images.all().length, 'image')} cleared`, images.all().map(({ id }) => id));

    // One step back or forth: "undo" or "redo".
    function go(way) {
      const step = steps[way]();
      if (!step) {
        Dom.announce(`Nothing to ${way}`);
        return;
      }
      for (const { settle } of sessions.values()) settle();
      const said = way === 'undo' ? 'Undone' : 'Redone';
      const { image } = step;
      if (image && image !== images.chosen() && images.all().includes(image)) {
        images.choose(image.id);
        Dom.toast(`${said} in ${image.name}: ${step.text}`);
      } else Dom.announce(`${said}: ${step.text}`);
      // What had the focus may be gone now.
      render();
      const { activeElement } = document;
      if (activeElement !== document.body && !activeElement.closest('[hidden]')) return;
      if (images.chosen()) strip.focus(images.chosen().id);
      else $('choose').focus();
    }

    // ===== The page =====

    function afterRemoving() {
      status = '';
      render();
      if (!images.all().length) $('choose').focus();
      else if (document.activeElement === document.body) strip.focus(images.chosen().id);
    }

    // Whether it waits until the user continues.
    const isPaused = ({ id }) => session.queue.isPaused(id);

    // Where the tool has a view of its own, that is shown instead of the comparison. Only
    // the comparison can say why a file can't be opened.
    const hasStage = (image, entry) => (session.tool.isReadOnly ? entry?.state !== 'failed' : Boolean(session.panel?.stage) && !(entry?.state === 'failed' && !image.facts));

    function describe(image) {
      const about = session.panel?.tiles?.of(image);
      const { state, label, badge = null } = stateOf(image);
      return about ? { state, label: about.text ? `${label.replace(/\.$/, '')}, ${about.text}` : label, picture: about.picture, badge: about.isMarked ? 'own' : null } : { state, label, badge };
    }

    function stateOf(image) {
      const { state = 'waiting', result, error, isOutdated } = session.queue.entry(image.id) ?? {};
      if (state === 'done') {
        const { spoken, badge } = session.tool.describeResult(image, result);
        // A tick would look like a promise in a report.
        return { state: session.tool.isReadOnly ? 'read' : state, label: spoken, badge };
      }
      if (state === 'failed') return { state: isLeftOut(session.queue.entry(image.id)) ? 'left-out' : state, label: `${image.name}: ${error.message}` };
      if (isOutdated && isPaused(image)) return { state: 'outdated', label: `${image.name}, out of date until you continue` };
      const isLater = session.tool.isLazy && !session.queue.open([image.id]).length && !isPaused(image);
      return { state, label: `${image.name}, ${state === 'working' ? 'in progress' : isLater ? 'made when you download it' : 'waiting'}` };
    }

    // The tool to open an image in that this one can't take.
    const elsewhere = (entry) => (isLeftOut(entry) ? Tools.get(session.tool.elsewhere) : null);

    // One time for many changes in a row.
    let isPlanned = false;
    function renderSoon() {
      if (isPlanned) return;
      isPlanned = true;
      queueMicrotask(() => isPlanned && render());
    }

    function render() {
      isPlanned = false;
      const all = images.all();
      const image = images.chosen();
      $('app').dataset.view = image ? 'images' : 'empty';
      const message = session?.message ?? '';
      $('load').hidden = !message;
      Dom.setText($('load-text'), message);
      $('load-again').hidden = !session?.hasFailed;
      $('empty').hidden = Boolean(image || message);
      $('workspace').hidden = !image || Boolean(message);
      $('menu-clear').hidden = !image;
      if (!session) return;
      watchLeaving();
      if (!image) {
        hideParts();
        compare.clear();
        strip.show([], null, describe);
        if (session.panel?.stage) session.panel.show(null, null, null, false);
        return;
      }
      const entry = session.queue.entry(image.id);
      const result = entry?.result ?? null;
      Dom.setText($('image-name'), image.name);
      $('image-name').title = image.folder ? `${image.folder}/${image.name}` : image.name;
      const { facts } = image;
      const about = session.tool.isReadOnly ? [session.panel && session.tool.about(image, result)] : facts && [
        `${facts.width} × ${facts.height} pixels`,
        facts.hasTransparency && 'transparent background',
        facts.metadata?.hasLocation && 'has location',
      ];
      Dom.setText($('image-about'), [...(about || []), image.folder && `in ${image.folder}`].filter(Boolean).join(' · '));
      Dom.setText($('image-notes'), (result?.notes ?? []).map(({ text }) => text).join(' '));
      $('image-notes').hidden = !$('image-notes').textContent;
      $('remove').setAttribute('aria-label', `Remove ${image.name}`);
      $('remove').dataset.tip = 'Remove this image';
      const pausedText = isPaused(image) && (entry.isOutdated ? 'Out of date' : 'Stopped');
      Dom.setText(document.querySelector('.compare-busy'), pausedText || (session.tool.busyText ?? 'Working…'));
      const isStaged = hasStage(image, entry);
      $('compare').hidden = $('zoom').hidden = isStaged;
      $('stage').hidden = !isStaged;
      if (isStaged) compare.clear();
      else compare.show(image, entry, result && session.tool.describeResult(image, result).label);
      strip.show(all, image.id, describe);
      session.panel?.show?.(image, result, entry?.error ?? null, isPaused(image));

      const entries = all.map(({ id, size }) => {
        const own = session.queue.entry(id);
        return { state: isLeftOut(own) ? 'left-out' : own?.state, before: size, after: own?.result?.blob?.size, result: own?.result };
      });
      // Lines may break only between the parts.
      const totals = session.tool.isReadOnly && !session.panel ? '' : (session.tool.totals ?? Labels.totals)(entries);
      for (const node of document.querySelectorAll('.totals')) {
        if (node.textContent !== totals) node.replaceChildren(...totals.split(/(?<= · )/).map((part) => Dom.make('span', {}, part)));
      }
      Dom.setText($('retry'), elsewhere(entry) ? `Open in ${elsewhere(entry).name}` : 'Retry');
      $('retry').hidden = isLeftOut(entry) && !elsewhere(entry);
      $('panel').hidden = Boolean(session.tool.isReadOnly);
      $('download-one').disabled = entry?.state === 'failed' || $('panel').hidden;
      const { done, waiting, isBusy } = session.queue.progress();
      $('download-all').disabled = $('panel').hidden || !done && !isBusy && !(session.tool.isLazy && waiting);
      renderProgress();
      Dom.setText($('download-status'), status);
    }

    // ===== What can be done =====

    const intake = Intake.start({
      input: $('files'),
      folderInput: $('folder'),
      buttons: [$('choose'), $('add'), $('add-tile')],
      folderButtons: [$('choose-folder'), $('menu-folder')],
      look: Images.look,
      room: () => Images.MAX - images.all().length,
      onReading: () => Dom.toast('Looking for images in the folder…', 600_000),
      onItems({ items, skipped, isOver, isFolder, note }) {
        // Meanwhile others may have been added.
        const added = items.slice(0, Images.MAX - images.all().length);
        if (added.length) {
          status = '';
          undo.drop();
          images.add(added);
          Settings.set(LAST, session.tool.id);
        }
        const words = [added.length || !isFolder ? `${Labels.count(added.length, 'image')} added.` : 'No images were found.'];
        if (skipped) words.push(`${Labels.count(skipped, 'file')} skipped, as ${skipped === 1 ? 'it is no image' : 'they are no images'}.`);
        if (isOver || added.length < items.length) words.push(`There can be ${Images.MAX.toLocaleString('en')} images at a time. The others were left out.`);
        if (note) words.push(note);
        if (isFolder || words.length > 1) Dom.toast(words.join(' '), TOAST_MS);
        else Dom.announce(words[0]);
      },
    });
    $('menu-folder').addEventListener('click', () => openMenu(false));
    $('progress-stop').addEventListener('click', () => {
      const { queue } = session;
      if (queue.progress().isStopped) {
        isBusyShown = true; // At once, so that the button keeps the focus.
        queue.resume();
      }
      else {
        queue.stop();
        const { done, failed, total } = queue.progress();
        Dom.announce(`Stopped. ${done + failed} of ${total} done.`);
      }
    });
    $('retry').addEventListener('click', () => {
      const other = elsewhere(session.queue.entry(images.chosen().id));
      if (other) window.location.hash = `#${other.id}`; // The image stays chosen.
      else session.queue.want([images.chosen().id]);
      strip.focus(images.chosen().id);
    });
    $('retry-all').addEventListener('click', () => {
      isBusyShown = true;
      session.queue.want(images.all().map(({ id }) => id).filter((id) => session.queue.entry(id).state === 'failed' && !isLeftOut(session.queue.entry(id))));
    });
    $('remove').addEventListener('click', () => remove(images.chosen().id));
    for (const id of ['clear', 'menu-clear']) $(id).addEventListener('click', () => {
      openMenu(false);
      clear();
    });
    $('undo').addEventListener('click', undo.use);
    for (const [reason, begin, end] of [['pointer', 'pointerenter', 'pointerleave'], ['focus', 'focusin', 'focusout']]) {
      $('undo-bar').addEventListener(begin, () => undo.hold(reason, true));
      $('undo-bar').addEventListener(end, () => undo.hold(reason, false));
    }
    // By the keys as well.
    const setZoom = (value) => {
      if ($('zoom').hidden) return;
      const input = document.querySelector(`#zoom [value="${value}"]`);
      input.checked = true;
      compare.setZoom(value === 'fit' ? 'fit' : Number(value));
    };
    function move(by) {
      const all = images.all();
      const to = all[all.indexOf(images.chosen()) + by];
      if (to) images.choose(to.id);
    }
    const ACTIONS = {
      previous: () => move(-1),
      next: () => move(1),
      remove: () => remove(images.chosen().id),
      add: () => $('add').click(),
      download: () => $('download-one').click(),
      'download-all': () => $('download-all').click(),
      'zoom-fit': () => setZoom('fit'),
      'zoom-1': () => setZoom('1'),
      'zoom-2': () => setZoom('2'),
      undo: () => go('undo'),
      redo: () => go('redo'),
      help: openShortcuts,
    };
    Shortcuts.start({
      hasLetters: () => Settings.get('shortcuts', true) !== false,
      onAction(name) {
        const isStep = ['undo', 'redo'].includes(name);
        // Until there was one, these belong to the browser.
        if (isStep && !(session?.tool.hasSteps && Object.values(steps.next()).some(Boolean))) return false;
        if (!images.chosen() && !isStep && !['add', 'help'].includes(name)) return false;
        ACTIONS[name]();
        return true;
      },
    });
    function openShortcuts() {
      $('shortcuts-list').replaceChildren(Shortcuts.table(session.tool.shortcuts));
      $('shortcuts-on').checked = Settings.get('shortcuts', true) !== false;
      $('shortcuts-dialog').showModal();
    }
    $('shortcuts-on').addEventListener('change', ({ target }) => Settings.set('shortcuts', target.checked));
    $('shortcuts-close').addEventListener('click', () => $('shortcuts-dialog').close());
    $('shortcuts-dialog').addEventListener('click', ({ target }) => {
      if (target === $('shortcuts-dialog')) target.close(); // Beside it.
    });
    $('menu-shortcuts').addEventListener('click', () => {
      openMenu(false);
      $('more').focus();
      openShortcuts();
    });

    $('zoom').addEventListener('change', ({ target }) => setZoom(target.value));
    $('download-one').addEventListener('click', () => {
      session.settle();
      downloads.one(session.queue, images.chosen());
    });
    $('download-all').addEventListener('click', () => {
      session.settle();
      downloads.all(session.queue);
    });

    // On phones the panel is a sheet, which shows the rest when it is opened.
    function openSheet(isOpen) {
      $('panel').classList.toggle('is-open', isOpen);
      $('sheet-toggle').setAttribute('aria-expanded', String(isOpen));
      Dom.setText($('sheet-toggle-text'), isOpen ? 'Fewer settings' : 'More settings');
    }
    $('sheet-toggle').addEventListener('click', () => openSheet(!$('panel').classList.contains('is-open')));

    // The ⋯ menu.
    function openMenu(isOpen) {
      $('more-menu').hidden = !isOpen;
      $('more').setAttribute('aria-expanded', String(isOpen));
    }
    $('more').addEventListener('click', () => {
      openMenu($('more-menu').hidden);
      $('more').focus(); // Safari doesn't focus a clicked button, and Escape needs it.
    });
    document.addEventListener('pointerdown', ({ target }) => {
      if (!$('more-holder').contains(target)) openMenu(false);
    });
    // Wherever the focus is, as Safari gives none to a button that is clicked.
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || $('more-menu').hidden) return;
      openMenu(false);
      $('more').focus();
    });
    $('more-holder').addEventListener('focusout', ({ relatedTarget }) => {
      if (relatedTarget && !$('more-holder').contains(relatedTarget)) openMenu(false);
    });

    // The address belongs to the tools, so the skip link leaves it alone.
    document.querySelector('.skip-link').addEventListener('click', (event) => {
      event.preventDefault();
      $('main').focus();
    });

    Dom.startTips();
    Tools.onRegister(renderRow);
    window.addEventListener('hashchange', followAddress);
    followAddress();
    render();
    return {
      addFiles: intake.giveFiles,
      isBusy: () => isLosing,
      hasImages: () => images.all().length > 0,
      say: (text) => Dom.toast(text, TOAST_MS),
      // After a button in the header or the menu that is gone now.
      focusMenu() {
        openMenu(false);
        $('more').focus();
      },
    };
  }

  return { start };
})();
