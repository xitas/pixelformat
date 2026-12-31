'use strict';

// Page UI: saves what was read as a file, after saying what will be in it.
//
//   create(host, { listOf, lookUp })   listOf(image) promises the entries of an image, and
//                        lookUp(result) gives { place, findings }. Returns { ask(image) }
const ExportDialog = (() => {
  const CSV_NAME = 'pixelstudio-details.csv';

  function create(host, { listOf, lookUp }) {
    const { make } = Dom;
    let image = null;
    const status = make('p', { class: 'note', role: 'status' });
    const button = (text, note, action) => {
      const node = make('button', { type: 'button', class: 'button export-choice' }, make('strong', {}, text), note);
      node.addEventListener('click', () => save(action));
      return node;
    };
    const many = make('span');
    const buttons = [
      button('JSON', make('span', {}, 'All details of this image'), async () => {
        const result = host.resultOf(image);
        const text = PhotoExport.json(image, result, { ...lookUp(result), ...(await listOf(image)) });
        return [PhotoExport.fileName(image.name), new Blob([text], { type: 'application/json' })];
      }),
      button('CSV', many, async () => {
        await host.whenRead();
        const photos = host.images().map((each) => {
          const result = host.resultOf(each);
          return { image: each, result, error: host.errorOf(each), ...(result && lookUp(result)) };
        });
        return [CSV_NAME, new Blob([PhotoExport.csv(photos)], { type: 'text/csv' })];
      }),
    ];
    const dialog = make('dialog', { class: 'dialog', 'aria-labelledby': 'export-title', 'aria-describedby': 'export-warning' },
      make('div', { class: 'dialog-head' }, make('h2', { id: 'export-title' }, 'Export the details'), make('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', title: 'Close' }, '×')),
      make('div', { class: 'dialog-body' },
        make('p', { id: 'export-warning' }, make('strong', {}, 'The file will contain the location, names and everything else that was found.'), ' Whoever gets it can read all of that, so share it with care.'),
        ...buttons, status));
    dialog.querySelector('.icon-button').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', ({ target }) => {
      if (target === dialog) dialog.close(); // Beside it.
    });
    document.body.append(dialog);

    async function save(make) {
      Dom.setText(status, 'Reading…');
      for (const each of buttons) each.disabled = true;
      try {
        const [name, blob] = await make();
        if (!dialog.open) return; // It was closed meanwhile.
        Dom.download(name, blob);
        dialog.close();
        Dom.toast(`${name} saved.`);
      } catch (error) {
        console.warn(error);
        Dom.setText(status, 'The file could not be made. The image may be too large for this device.');
      } finally {
        for (const each of buttons) each.disabled = false;
      }
    }

    function ask(chosen) {
      image = chosen;
      Dom.setText(status, '');
      Dom.setText(many, `A table with one row for each image (${host.images().length})`);
      buttons[0].disabled = !host.resultOf(image);
      dialog.showModal();
    }

    return { ask };
  }

  return { create };
})();
