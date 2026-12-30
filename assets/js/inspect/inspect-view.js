'use strict';

// Page UI: the report of the Inspect tool. The picture and the map, what the photo
// reveals, and the details. The functions are those of a tool, see tools.js.
const InspectView = (() => {
  const THUMBNAIL = 160;
  const CALM_MS = 400; // Reading that takes less shows no message.
  const PARTS = { picture: 'Picture', previews: 'Small previews', information: 'Hidden information', profile: 'Color profile', other: 'Other data' };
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

  function about(image, result) {
    const sides = result ? PhotoDetails.sides(result.report) : image.sides;
    const format = result?.report.format ?? Formats.TYPES[image.type]?.name;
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
    Dom.toast(`Copied: ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`);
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
    : `This browser can’t show ${Formats.TYPES[type]?.name ?? 'these'} pictures. The report is complete without it.`);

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
    const [camera, size] = [fold('camera'), fold('size')];
    const report = make('div', { class: 'report', role: 'region', 'aria-label': 'Report', tabindex: 0 }, make('div', { class: 'report-top' }, picture, map.node), reveals, make('div', { class: 'report-more' }, camera.node, size.node));
    const busy = make('p', { class: 'report-busy', hidden: true }, 'Reading…');
    const stage = make('div', { class: 'report-stage' }, report, busy);

    // A part that is closed at first. Which ones are open is remembered.
    function fold(id) {
      const title = make('h3');
      const body = make('div', { class: 'fold-body' });
      const node = make('details', { class: 'card', 'data-part': id, open: host.get('open', []).includes?.(id) ?? false }, make('summary', {}, title), body);
      node.addEventListener('toggle', () => host.set('open', [camera, size].filter((each) => each.node.open).map((each) => each.node.dataset.part)));
      return { node, title, body };
    }

    const isShown = (own) => shown === own;

    async function showPicture(own) {
      picture.classList.remove('is-text');
      picture.replaceChildren();
      const node = await openPicture(own.image, own.result.report, own.urls);
      if (!isShown(own)) return;
      own.picture = node;
      picture.classList.toggle('is-text', !node);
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
      shown = null;
      picture.replaceChildren();
      list.replaceChildren();
    }

    function show(image, result) {
      clearTimeout(timer);
      report.hidden = !result;
      if (result) busy.hidden = true;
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
    }

    return { node: make('div'), settings: {}, stage, show };
  }

  return { settingsPanel, process, describeResult, about, totals };
})();
