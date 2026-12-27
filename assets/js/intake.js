'use strict';

// Takes in files that are chosen, dropped or pasted. Shared by every tool.
const Intake = (() => {
  // Folders come as files that can't be read.
  function filesOf(transfer) {
    const items = [...(transfer.items ?? [])].filter(({ kind }) => kind === 'file');
    const isFolder = items.map((item) => item.webkitGetAsEntry?.()?.isDirectory ?? false);
    const files = [...transfer.files];
    if (items.length !== files.length) return { files, hasFolder: false };
    return { files: files.filter((_, i) => !isFolder[i]), hasFolder: isFolder.includes(true) };
  }

  // `buttons` open the file picker. onFiles(files) gets what comes in.
  function start({ input, buttons, onFiles }) {
    function take(transfer) {
      const { files, hasFolder } = filesOf(transfer);
      if (hasFolder) Dom.toast('Folders can’t be opened. Drop the images that are in them.');
      if (files.length) onFiles(files);
    }

    for (const button of buttons) button.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const files = [...input.files];
      input.value = ''; // So that the same file can be chosen again.
      if (files.length) onFiles(files);
    });

    const hasFiles = ({ dataTransfer }) => dataTransfer?.types.includes('Files') ?? false;
    const mark = (isOver) => document.body.classList.toggle('is-drop-target', isOver);
    // Without this a browser leaves the page and shows the file.
    document.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      mark(true);
    });
    document.addEventListener('dragleave', ({ relatedTarget }) => relatedTarget || mark(false));
    document.addEventListener('drop', (event) => {
      mark(false);
      if (!hasFiles(event)) return;
      event.preventDefault();
      take(event.dataTransfer);
    });
    document.addEventListener('paste', (event) => {
      if (!event.clipboardData?.files.length) return;
      event.preventDefault();
      take(event.clipboardData);
    });
  }

  return { start };
})();
