'use strict';

// Page UI: the report of the Inspect tool. The picture and the map, what the photo
// reveals, and the details. The functions are those of a tool, see tools.js.
const InspectView = (() => {
  const THUMBNAIL = 160;
  const CALM_MS = 400; // Reading that takes less shows no message.
  const PARTS = { picture: 'Picture', previews: 'Small previews', information: 'Hidden information', profile: 'Color profile', other: 'Other data' };
  const PICTURE_DATA = 'Picture data';
  const LIST_MS = 150; // How long an image is shown before its entries are listed.
  const LISTS = 3; // How many lists are kept.
  const TOOLS = { compress: 'Compress', resize: 'Resize & Crop' };

  let countries = null; // Of the map, as soon as it is loaded.

  // ===== What was read =====

  // Not where a file leaves out which side of the equator it is on.
  const isOnMap = ({ report: { gps } }) => Number.isFinite(gps?.latitude) && Number.isFinite(gps?.longitude);

  async function loadCountries() {
    await InspectTool.loadWorld();
    countries ??= Geo.decodeWorld(World);
  }

  // These are kept, as they are needed for each small picture. The country is missing
  // until the map is there.
  const known = new WeakMap(); // By the result: { place, findings }.
  function lookUp(result) {
    let own = known.get(result);
    if (!own || (!own.place && countries && isOnMap(result))) {
      const { report: { gps }, hidden, previews } = result;
      const place = countries && isOnMap(result) ? Geo.countryAt(gps.longitude, gps.latitude, countries) : null;
      own = { place, findings: Findings.list(result.report, { hidden, thumbnails: previews, place }) };
      known.set(result, own);
    }
    return own;
  }

  async function process(image, settings, { signal }) {
    const side = image.thumbnail ? 0 : THUMBNAIL;
    const result = await PhotoReader.read(image.file, { side, signal });
    // Without the map, the report has the coordinates and says what is missing.
    if (isOnMap(result) && !countries) await loadCountries().catch(() => {});
    if (side && !result.thumbnail && result.report.kind === 'tiff') {
      const small = await Engine.convert(image.file, 'png', { resize: { width: side, height: side }, signal }).catch(() => null);
      if (signal.aborted) throw new Formats.ImageError('stopped', 'The reading of this file was stopped.');
      return { ...result, thumbnail: small?.blob ?? null };
    }
    return result;
  }

  function describeResult(image, result) {
    const { findings } = lookUp(result);
    const announced = Findings.spoken(findings);
    return { label: '', spoken: `${image.name}, ${announced}`, announced, badge: findings.some(({ level }) => level === 'high') ? 'high' : null };
  }

  // Shorter on phones, where the place in the row of images is told as well.
  function about(image, result, { number = 1, count = 1 } = {}) {
    const sides = result ? PhotoDetails.sides(result.report) : image.sides;
    const format = result?.report.format ?? Formats.TYPES[image.type]?.name;
    if (window.matchMedia?.('(max-width: 40rem)').matches) return [format, Labels.size(image.size), count > 1 && `${number} of ${count}`].filter(Boolean).join(' · ');
    return [format, sides && `${sides.width} × ${sides.height} pixels`, Labels.size(image.size)].filter(Boolean).join(' · ');
  }

  function totals(entries) {
    const of = (state) => entries.filter((entry) => entry.state === state);
    const [read, failed, leftOut] = [of('done'), of('failed').length, of('left-out').length];
    const finished = read.length + failed + leftOut;
    const words = [finished < entries.length ? `${finished} of ${entries.length} read` : Labels.count(entries.length, 'image')];
    if (failed) words.push(`${failed} failed`);
    if (leftOut) words.push(`${leftOut} left out`);
    const places = read.filter(({ result }) => result.report.gps?.coordinates).length;
    if (places) words.push(`${places} with a location`);
    return words.join(' · ');
  }

  // ===== The page =====

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Where the browser has no such thing, as on pages opened from a file.
      const field = Dom.make('textarea', { class: 'sr-only', readonly: true, 'aria-hidden': 'true' });
      const { activeElement } = document;
      field.value = text;
      document.body.append(field);
      field.select();
      const isCopied = document.execCommand('copy');
      field.remove();
      activeElement?.focus();
      if (!isCopied) {
        Dom.toast('The browser didn’t allow copying.');
        return;
      }
    }
    const seen = Labels.visible(text);
    Dom.toast(`Copied: ${seen.length > 60 ? `${seen.slice(0, 60)}…` : seen}`);
  }

  // An <img> or a canvas of a blob, or null if this browser can't show it.
  async function pictureOf(blob, alt, urls) {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    const image = Dom.make('img', { alt, draggable: 'false' });
    image.src = url;
    try {
      await image.decode();
      return image;
    } catch {
      if (await Support.showsImages()) return null;
    }
    const canvas = await Views.canvas(blob).catch(() => null);
    canvas?.setAttribute('role', 'img');
    canvas?.setAttribute('aria-label', alt);
    return canvas;
  }

  // The picture of a file, upright and still.
  async function openPicture({ file, size, type }, report, urls) {
    const orientation = ['heic', 'avif'].includes(type) ? 1 : report.exif?.orientation ?? 1;
    try {
      const blob = type === 'tiff' ? await Views.pixels(file) : await Views.original({ file, size, type, facts: { metadata: { orientation } } });
      return await pictureOf(blob, 'The picture', urls);
    } catch {
      return null;
    }
  }

  const noPicture = (type, readable) => (readable[type]
    ? 'The picture can’t be shown, as the file is damaged. The report has what could be read.'
    : `This browser can’t show ${Formats.TYPES[type]?.name ?? 'these'} pictures. The report doesn’t need it.`);

  async function settingsPanel(host) {
    const { make, icon } = Dom;
    const readable = await Support.readable();
    let shown = null; // { image, result, urls } of the report on the page.
    let timer = null;

    const picture = make('div', { class: 'report-picture' });
    const map = MapView.create({ onCopy: copyText });
    const counts = make('span', { class: 'report-counts' });
    const list = make('ul', { class: 'findings' });
    const note = make('p', { class: 'note' });
    const reveals = make('section', { class: 'card', 'aria-labelledby': 'reveals-title' }, make('div', { class: 'card-head' }, make('h3', { id: 'reveals-title' }, 'What this photo reveals'), counts), list, note);
    const [camera, size, everything] = [fold('camera'), fold('size'), fold('everything')];
    const entryCount = make('span', { class: 'entry-count' });
    const actions = make('div', { class: 'report-actions' }, textButton('Compare with…', () => compare.ask(shown?.image ?? image)), textButton('Export', () => shown && exporting.ask(shown.image)));
    const steps = make('div', { class: 'report-steps' }, ...[['previous', 'Previous image', -1], ['next', 'Next image', 1]].map(([name, label, by]) => {
      const button = make('button', { type: 'button', class: 'button', 'aria-label': label }, Dom.icon(name));
      button.addEventListener('click', () => host.move(by));
      return button;
    }));
    const head = { start: make('div', { class: 'report-small' }), end: make('div', { class: 'report-head' }) };
    const top = make('div', { class: 'report-top' }, map.node);
    const more = make('div', { class: 'report-more' }, camera.node, size.node, everything.node);
    const remove = RemovePanel.create(host, { readable, groupsOf, findingsOf: (result) => lookUp(result).findings });
    const tabs = ToolParts.tabs('inspect', [['report', 'Report', [top, reveals]], ['details', 'Details', [more]], ['remove', 'Remove', [remove.node]]], {
      label: 'Parts of the page',
      onOpen: () => document.getElementById('main').scrollTo(0, 0),
      // On phones the picture is beside the name, and what is done there is with the details.
      onLayout(isNarrow) {
        placePicture(isNarrow);
        head.end.append(isNarrow ? steps : actions);
        if (isNarrow) more.before(actions);
        else steps.remove();
        host.refresh();
      },
    });
    const report = make('div', { class: 'report', role: 'region', 'aria-label': 'Report', tabindex: 0 }, tabs.nodes.report, tabs.nodes.details);
    const busy = make('p', { class: 'report-busy', hidden: true }, 'Reading…');
    const compare = CompareView.create(host, { detailsOf, openPicture: (each, urls) => openPicture(each, host.resultOf(each).report, urls), onOpen: onComparing });
    const exporting = ExportDialog.create(host, { lookUp, listOf: (each) => listOf(each, host.resultOf(each)) });
    const stage = make('div', { class: 'report-stage' }, report, compare.node, busy);
    let image = null;

    // A part that is closed at first. Which ones are open is remembered.
    function fold(id) {
      const title = make('h3');
      const body = make('div', { class: 'fold-body' });
      const node = make('details', { class: 'card', 'data-part': id, open: host.get('open', []).includes?.(id) ?? false }, make('summary', {}, title), body);
      node.addEventListener('toggle', () => host.set('open', [camera, size, everything].filter((each) => each.node.open).map((each) => each.node.dataset.part)));
      return { node, title, body };
    }

    // Words need more room than beside the name.
    function placePicture(isNarrow) {
      if (isNarrow && !picture.classList.contains('is-text')) head.start.append(picture);
      else top.prepend(picture);
    }

    function textButton(text, action) {
      const button = make('button', { type: 'button', class: 'button' }, text);
      button.addEventListener('click', action);
      return button;
    }

    // The report keeps its place while two images are compared.
    function onComparing(isOpen) {
      report.hidden = isOpen || !shown;
      if (!isOpen) actions.firstChild.focus();
    }

    // ===== Every entry =====

    const lists = new Map(); // Promises, by the result, the last used one at the end.
    const exact = new WeakMap(); // The kinds of details by the list of a result.

    function listOf(each, result, signal = null) {
      const known = lists.get(result);
      const list = known ?? PhotoReader.list(each.file, { signal });
      lists.delete(result);
      lists.set(result, list);
      if (known) return list;
      for (const old of [...lists.keys()].slice(0, -LISTS)) lists.delete(old);
      list.then(({ entries }) => {
        const found = Inventory.groupsOf(entries);
        exact.set(result, Groups.KEYS.filter((key) => found.includes(key) || result.groups.includes(key)));
        host.refresh();
      }, () => lists.delete(result));
      return list;
    }

    function groupsOf(each) {
      const result = host.resultOf(each);
      return result ? exact.get(result) ?? result.groups : host.errorOf(each) ? [] : null;
    }

    const pictureData = ({ report: { encoding } }) => encoding.map(([name, value]) => ({ place: PICTURE_DATA, name, value: String(value) }));

    async function detailsOf(each, result) {
      const { entries } = await listOf(each, result).catch(() => ({ entries: [] }));
      return PhotoCompare.detailsOf(each, result, [...entries, ...pictureData(result)], lookUp(result).findings);
    }

    // The entries are listed as soon as an image stays for a moment, to say how many
    // there are, and are only put on the page when that part is open.
    async function showEverything(own) {
      const { image: each, result } = own;
      Dom.setText(entryCount, '');
      Dom.setText(everything.title, 'Everything');
      everything.body.replaceChildren(make('p', { class: 'note' }, 'Reading…'));
      own.controller = new AbortController();
      if (!lists.has(result)) await new Promise((resolve) => setTimeout(resolve, LIST_MS));
      if (!isShown(own)) return;
      try {
        const { entries, ...rest } = await listOf(each, result, own.controller.signal);
        if (!isShown(own)) return;
        own.entries = { ...rest, entries: [...entries, ...pictureData(result)] };
        const total = own.entries.entries.length + rest.more;
        Dom.setText(entryCount, `${total.toLocaleString('en')} ${total === 1 ? 'entry' : 'entries'}`);
        fillEverything();
      } catch {
        if (isShown(own)) everything.body.replaceChildren(make('p', { class: 'note' }, 'The entries of this file could not be listed.'));
      }
    }

    function fillEverything() {
      if (!shown?.entries || shown.isListed || !everything.node.open) return;
      shown.isListed = true;
      const { urls } = shown;
      EverythingView.fill(everything.body, shown.entries, { onCopy: copyText, show: (blob, alt) => pictureOf(blob, alt, urls) });
    }
    everything.title.after(entryCount);
    everything.node.addEventListener('toggle', fillEverything);

    const isShown = (own) => shown === own;

    async function showPicture(own) {
      picture.classList.remove('is-text');
      picture.replaceChildren();
      const node = await openPicture(own.image, own.result.report, own.urls);
      if (!isShown(own)) return;
      own.picture = node;
      picture.classList.toggle('is-text', !node);
      placePicture(tabs.isNarrow());
      picture.replaceChildren(node ?? make('p', {}, noPicture(own.image.type, readable)));
    }

    function showMap({ result }) {
      map.node.hidden = !isOnMap(result);
      if (map.node.hidden) return;
      if (countries) map.draw(countries);
      map.show(result.report.gps, lookUp(result).place);
      if (!countries) map.setTrouble(async () => {
        await loadCountries().catch(() => Dom.announce('The map couldn’t be loaded.'));
        if (!countries || !shown) return;
        showMap(shown);
        showFindings(shown);
        map.node.querySelector('.map-picture').focus();
        host.refresh();
      });
    }

    // The small preview and the picture beside each other.
    function previewButton(own, item) {
      const { blob } = own.result.previews.find(({ same }) => same === false);
      const button = make('button', { type: 'button', class: 'button small', 'aria-label': 'Show the older version beside the picture' }, 'Show');
      let pair = null;
      button.addEventListener('click', async () => {
        if (!pair) {
          const figure = (node, text) => make('figure', {}, node ?? make('p', {}, 'It can’t be shown.'), make('figcaption', {}, text));
          pair = make('div', { class: 'pair' });
          item.append(pair);
          const [before, now] = [await pictureOf(blob, 'The small preview', own.urls), await openPicture(own.image, own.result.report, own.urls)];
          pair.replaceChildren(figure(before, 'Small preview in the file'), figure(now, 'The picture'));
        } else pair.hidden = !pair.hidden;
        const word = pair.hidden ? 'Show' : 'Hide';
        Dom.setText(button, word);
        button.setAttribute('aria-label', `${word} the older version beside the picture`);
      });
      return button;
    }

    function showFindings(own) {
      const { report: read, hidden } = own.result;
      const { findings } = lookUp(own.result);
      const isPersonal = findings.some(({ level }) => level !== 'info');
      Dom.setText(counts, Findings.counts(findings));
      list.replaceChildren(...findings.map(({ level, id, title, text }) => {
        const item = make('li', { 'data-finding': id });
        item.append(make('span', { class: `level level-${level}` }, icon(level), Findings.LEVELS[level]), make('div', { class: 'finding-text' }, make('strong', {}, title), make('p', {}, text)));
        if (id === 'preview') item.append(previewButton(own, item));
        return item;
      }));
      if (!isPersonal) list.prepend(make('li', { class: 'nothing' }, make('div', { class: 'finding-text' }, make('strong', {}, Findings.NOTHING_FOUND), make('p', {}, Findings.NO_GUARANTEE))));
      Dom.setText(note, Findings.isPartlyRead(read, { hidden }) ? 'Something in this file could not be read, so there may be more.' : '');
      note.hidden = !note.textContent;
    }

    function showCamera({ result }) {
      Dom.setText(camera.title, 'Picture and camera');
      camera.body.replaceChildren(make('dl', { class: 'values' }, ...PhotoDetails.rows(result.report).map(({ name, value }) => {
        const button = make('button', { type: 'button', class: 'button small', 'aria-label': `Copy ${name}: ${value}` }, 'Copy');
        button.addEventListener('click', () => copyText(value));
        return make('div', {}, make('dt', {}, name), make('dd', {}, make('span', {}, value), button));
      })));
    }

    function showSize({ image, result: { report: read, parts } }) {
      const bytes = (number) => `${number.toLocaleString('en')} bytes`;
      Dom.setText(size.title, `Why ${Labels.size(image.size)}?`);
      const rows = parts.filter((part) => part.size).map((part) => {
        const bar = make('div', { class: 'bar', 'aria-hidden': 'true' }, make('div'));
        bar.firstChild.style.width = `${(part.size / image.size) * 100}%`;
        return make('li', {}, make('span', {}, PARTS[part.id]), bar, make('span', { class: 'part-size' }, bytes(part.size)));
      });
      rows.push(make('li', { class: 'part-sum' }, make('span', {}, 'Together'), make('span', { class: 'part-size' }, bytes(image.size))));
      // Only for files that the other tools can open here.
      const help = (readable[image.type] ? PhotoDetails.advice(read, parts) : []).map(({ text, tool }) => {
        const button = make('button', { type: 'button', class: 'button small' }, `Open in ${TOOLS[tool]}`);
        button.addEventListener('click', () => (window.location.hash = `#${tool}`)); // The image stays chosen.
        return make('li', {}, make('span', {}, text), button);
      });
      size.body.replaceChildren(make('ul', { class: 'file-parts', 'aria-label': 'Parts of the file' }, ...rows), ...(help.length ? [make('h4', {}, 'What would help'), make('ul', { class: 'advice' }, ...help)] : []));
    }

    function clear() {
      for (const url of shown?.urls ?? []) URL.revokeObjectURL(url);
      shown?.controller?.abort(); // A list that nobody waits for any more.
      shown = null;
      picture.replaceChildren();
      list.replaceChildren();
    }

    function show(next, result, error, isPaused, file) {
      image = next;
      clearTimeout(timer);
      remove.show(image, result, file);
      compare.show(image);
      renderSteps();
      report.hidden = !result || !compare.node.hidden;
      if (result || !image || !compare.node.hidden) busy.hidden = true;
      else if (image) timer = setTimeout(() => (busy.hidden = false), CALM_MS);
      if (shown?.result === result && shown?.image === image) return;
      clear();
      if (!result) return;
      shown = { image, result, urls: [] };
      report.scrollTop = 0;
      showPicture(shown);
      showMap(shown);
      showFindings(shown);
      showCamera(shown);
      showSize(shown);
      showEverything(shown);
    }

    function renderSteps() {
      const all = host.images();
      steps.hidden = all.length < 2;
      const at = all.indexOf(image);
      [...steps.children].forEach((button, i) => button.setAttribute('aria-disabled', String(!all[at + (i ? 1 : -1)])));
      for (const button of actions.children) button.disabled = !host.resultOf(image ?? {});
    }

    function forget() {
      RemovePanel.forget();
      lists.clear();
    }

    return { node: tabs.nodes.remove, settings: RemovePanel.settings(), stage, show, forget, tabs: tabs.node, head, hasTabs: true };
  }

  return { settingsPanel, process, makeFile: RemovePanel.makeFile, describeResult, about, totals };
})();
