'use strict';

// Connects the page's controls to the modules behind them.
(() => {
  const PUBLIC_URL = 'https://xitas.github.io/pixelstudio/';

  // Another site could lay its own page over this one to catch clicks. GitHub
  // Pages can't send the header that forbids that, and a policy in the page
  // can't say it either, so inside a frame the app does not start.
  if (window.top !== window.self) {
    refuseFrame();
    return;
  }

  function refuseFrame() {
    const message = document.createElement('p');
    message.textContent = 'PixelStudio can’t run inside another page.';
    const link = document.createElement('a');
    link.textContent = 'Open PixelStudio in its own tab';
    const { protocol, href } = window.location;
    link.href = protocol === 'file:' ? PUBLIC_URL : href.replace(/#[^]*$/, '');
    link.target = '_blank';
    link.rel = 'noopener';
    const box = document.createElement('main');
    box.className = 'framed';
    box.append(message, link);
    document.body.replaceChildren(box);
  }

  const themeButtons = [...document.querySelectorAll('[data-theme-choice]')];

  function showTheme() {
    for (const button of themeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === Theme.current()));
    }
  }

  for (const button of themeButtons) {
    button.addEventListener('click', () => {
      Theme.choose(button.dataset.themeChoice);
      showTheme();
    });
  }
  showTheme();

  const { $ } = Dom;
  const PRIVACY = 'The app never uploads your images.';
  const sharedId = SharedImages.idFrom(window.location.hash); // Before the tools use the address.
  let pwa = null;
  // A tab begins with the first tool. The installed app, and with it files that were
  // opened or shared, goes on with the tool used last.
  const shell = Shell.start({ onChange: () => pwa?.refresh(), beginsWithLast: Pwa.isInstalled() || sharedId !== null });
  pwa = Pwa.create(
    {
      updateBar: $('update-bar'),
      updateNote: $('update-note'),
      updateReload: $('update-reload'),
      installOffer: $('install-offer'),
      installHeader: $('install-header'),
      installDismiss: $('install-dismiss'),
      installItem: $('menu-install'),
      sharingNote: $('menu-sharing'),
    },
    {
      sharedId,
      isBusy: shell.isBusy,
      getLoss: () => (shell.hasImages() ? 'This takes the images off the page.' : ''),
      onOffline() {
        $('pill-offline').hidden = false;
        $('privacy-pill').title = `${PRIVACY} Works offline.`;
        Dom.setText($('menu-privacy'), `${PRIVACY} Works offline.`);
      },
      onInstall: shell.focusMenu,
      onDismiss: shell.focusMenu,
      onFiles: shell.addFiles,
      onMessage: shell.say,
    },
  );
})();
