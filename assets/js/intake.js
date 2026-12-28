'use strict';

// Takes in files and folders that are chosen, dropped or pasted. Shared by every
// tool.
const Intake = (() => {
  const canPickFolders = () => 'webkitdirectory' in HTMLInputElement.prototype;

  // `buttons` open the file picker, and `folderButtons` the one for folders. look and
  // room() are those of Folders.pick. onItems({ items, skipped, isOver, isFolder })
  // gets what comes in; onReading() tells that a folder is being read. Returns
  // { giveFiles(files, note) } for files that come in another way.
  function start({ input, folderInput, buttons, folderButtons, look, room, onItems, onReading }) {
    // Files that are given one by one are all taken, to say what is wrong with them.
    function giveFiles(files, note = '') {
      const free = room();
      onItems({ items: files.slice(0, free).map((file) => ({ file })), skipped: 0, isOver: files.length > free, isFolder: false, note });
    }

    async function giveFolder(files) {
      onReading();
      onItems({ ...(await Folders.pick(files, { look, room: room() })), isFolder: true });
    }

    function take(transfer) {
      // The entries can only be asked for before anything is waited for.
      const entries = [...(transfer.items ?? [])].filter(({ kind }) => kind === 'file').map((item) => item.webkitGetAsEntry?.() ?? null);
      const files = [...transfer.files];
      if (!entries.some((entry) => entry?.isDirectory)) {
        if (files.length) giveFiles(files);
        return;
      }
      giveFolder(Folders.walk(entries.filter(Boolean)));
    }

    for (const button of buttons) button.addEventListener('click', () => input.click());
    for (const button of folderButtons) {
      button.hidden = !canPickFolders();
      button.addEventListener('click', () => folderInput.click());
    }
    for (const [node, give] of [[input, giveFiles], [folderInput, (files) => giveFolder(Folders.fromPicker(files))]]) {
      node.addEventListener('change', () => {
        const files = [...node.files];
        node.value = ''; // So that the same can be chosen again.
        if (files.length) give(files);
      });
    }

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
    return { giveFiles };
  }

  return { start };
})();
