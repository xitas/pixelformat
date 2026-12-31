'use strict';

// Page UI: two photos beside each other, detail by detail, in the place of the report.
//
//   create(host, { detailsOf, openPicture, onOpen })   detailsOf(image, result) promises the
//                       details as PhotoCompare has them, openPicture(image, urls) an element
//                       with the picture, or null, and onOpen(isOpen) is told when the view
//                       opens and closes. Returns
//     node              the view
//     ask(image)        lets people choose the second image
//     show(image, result)   after every change of the chosen image
const CompareView = (() => {
  const STEP = 300; // Rows on the page at a time.

  function create(host, { detailsOf, openPicture, onOpen }) {
    const { make } = Dom;
    let image = null; // The chosen one.
    let other = null; // What it is compared with, while the view is open.
    let shown = null; // { image, result, other, theirs } on the page.
    let rows = [];
    let urls = [];
    let count = STEP;

    const button = (text, action, more = {}) => {
      const node = make('button', { type: 'button', class: 'button', ...more }, text);
      node.addEventListener('click', action);
      return node;
    };

    // ===== The view =====

    const title = make('h3', { tabindex: -1 });
    const back = button('Back to the report', () => close());
    const pictures = make('div', { class: 'pair' });
    const all = make('input', { type: 'checkbox' });
    const summary = make('p', { class: 'note', role: 'status' });
    const heads = [make('th', { scope: 'col', role: 'columnheader' }), make('th', { scope: 'col', role: 'columnheader' })];
    const body = make('tbody', { role: 'rowgroup' });
    const further = button('', () => {
      count += STEP;
      fill();
    });
    const node = make('section', { class: 'comparison', 'aria-label': 'Comparison', tabindex: 0, hidden: true },
      make('div', { class: 'comparison-head' }, title, back), pictures,
      make('div', { class: 'comparison-head' }, summary, make('label', { class: 'check' }, all, 'Show all details')),
      make('table', { class: 'comparison-table', role: 'table' }, make('thead', { role: 'rowgroup' }, make('tr', { role: 'row' }, make('th', { scope: 'col', role: 'columnheader' }, 'Detail'), ...heads)), body), further);
    all.addEventListener('change', () => {
      count = STEP;
      fill();
    });

    function fill() {
      const wanted = all.checked ? rows : rows.filter(({ differs }) => differs);
      const names = [image, other].map(({ name }) => name);
      const lines = [];
      let last = null;
      for (const { part, name, values, differs } of wanted.slice(0, count)) {
        if (part !== last) lines.push(make('tr', { role: 'row', class: 'comparison-part' }, make('th', { colspan: 3, scope: 'colgroup', role: 'columnheader' }, part)));
        last = part;
        // On phones, where the head can't be seen, each value has the name of its file.
        lines.push(make('tr', { role: 'row', class: differs && all.checked ? 'is-different' : null }, make('th', { scope: 'row', role: 'rowheader' }, Labels.visible(name), ...(differs && all.checked ? [make('span', { class: 'note' }, ' differs')] : [])),
          ...values.map((value, i) => make('td', { role: 'cell' }, make('span', { class: 'phone-only note small', 'aria-hidden': 'true' }, names[i]), make('span', { class: value === null ? 'note' : null }, value === null ? 'not there' : Labels.visible(value))))));
      }
      body.replaceChildren(...lines);
      further.hidden = wanted.length <= count;
      Dom.setText(further, `Show ${Math.min(STEP, wanted.length - count)} more`);
      const different = rows.filter(({ differs }) => differs).length;
      Dom.setText(summary, different ? `${different} of ${Labels.count(rows.length, 'detail')} differ` : `All ${rows.length} details are the same`);
    }

    function letGo() {
      for (const url of urls) URL.revokeObjectURL(url);
      urls = [];
      shown = null;
      rows = [];
      body.replaceChildren();
      pictures.replaceChildren();
    }

    async function build() {
      const own = { image, result: host.resultOf(image), other, theirs: host.resultOf(other) };
      if (shown && Object.keys(own).every((key) => own[key] === shown[key])) return;
      letGo();
      shown = own;
      [image, other].forEach(({ name }, i) => Dom.setText(heads[i], name));
      Dom.setText(title, `${image.name} and ${other.name}`);
      further.hidden = true;
      Dom.setText(summary, 'Reading…');
      if (!own.result || !own.theirs) return; // It comes back when they are read.
      for (const each of [image, other]) {
        const place = make('div', { class: 'comparison-picture' });
        pictures.append(make('figure', {}, place, make('figcaption', {}, each.name)));
        openPicture(each, urls).then((picture) => shown === own && place.replaceChildren(picture ?? make('p', { class: 'note' }, 'The picture can’t be shown.')));
      }
      const [mine, theirs] = await Promise.all([detailsOf(image, own.result), detailsOf(other, own.theirs)]);
      if (shown !== own) return;
      rows = PhotoCompare.rows(mine, theirs);
      count = STEP;
      fill();
    }

    function open(chosen) {
      other = chosen;
      all.checked = false;
      node.hidden = false;
      onOpen(true);
      build();
      node.scrollTop = 0;
      title.focus();
    }

    function close() {
      if (!other) return;
      other = null;
      node.hidden = true;
      letGo();
      onOpen(false);
    }

    function show(next) {
      image = next;
      if (!other) return;
      if (!image || image === other || !host.images().includes(other)) close();
      else build();
    }

    // ===== Choosing the second image =====

    const list = make('ul', { class: 'choose-list' });
    const lead = make('p', { class: 'note' });
    const dialog = make('dialog', { class: 'dialog', 'aria-labelledby': 'choose-title' },
      make('div', { class: 'dialog-head' }, make('h2', { id: 'choose-title' }, 'Compare with…'), button('×', () => dialog.close(), { class: 'icon-button', 'aria-label': 'Close', title: 'Close' })),
      make('div', { class: 'dialog-body' }, lead, list, button('Add images', () => {
        dialog.close();
        host.add();
      })));
    let small = []; // The addresses of its pictures.
    dialog.addEventListener('close', () => {
      for (const url of small) URL.revokeObjectURL(url);
      small = [];
      list.replaceChildren();
    });
    dialog.addEventListener('click', ({ target }) => {
      if (target === dialog) dialog.close(); // Beside it.
    });
    document.body.append(dialog);

    function ask() {
      const others = host.images().filter((each) => each !== image);
      Dom.setText(lead, others.length ? `Choose what to compare ${image.name} with.` : `Add a second image to compare ${image.name} with.`);
      list.replaceChildren(...others.map((each) => {
        const picture = make('span', { class: 'choose-picture' });
        if (each.thumbnail) {
          const url = URL.createObjectURL(each.thumbnail);
          small.push(url);
          picture.append(make('img', { alt: '', src: url, loading: 'lazy' }));
        }
        const choice = make('button', { type: 'button', class: 'button' }, picture, make('span', {}, each.folder ? `${each.folder}/${each.name}` : each.name));
        choice.addEventListener('click', () => {
          dialog.close();
          open(each);
        });
        return make('li', {}, choice);
      }));
      dialog.showModal();
    }

    return { node, ask, show, close };
  }

  return { create };
})();
