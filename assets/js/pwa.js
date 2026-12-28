'use strict';

// The installable app: the manifest, the service worker with its update bar,
// the offer to install, and files that the system opens with the installed app or
// shares with it.
const Pwa = (() => {
  const DISMISSED_KEY = 'installDismissed';
  // Those with web apps in their Share menu. Only browsers that offer it tell the system
  // this way, and nothing else tells whether they do.
  const SHARING_SYSTEMS = ['Android', 'Chrome OS'];
  const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

  // Whether the page runs as an installed app, with a window of its own.
  const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  // nodes: { updateBar, updateNote, updateReload, installOffer, installHeader,
  // installDismiss, installItem, sharingNote }.
  // - sharedId: the id of shared images in the address, or null.
  // - isBusy(): images are being worked on or results are not downloaded, so an
  //   update has to wait.
  // - getLoss(): what a reload would lose, as a sentence, or ''.
  // - onOffline(): the app is saved and works offline.
  // - onInstall(), onDismiss(): a button of the offer was pressed.
  // - onFiles(files, note): files were opened with the installed app or shared with
  //   it, and what there is to say about them.
  // - onMessage(text): something went wrong with them.
  // Returns { refresh }, to call when one of the answers may have changed.
  function create(nodes, { sharedId, isBusy, getLoss, onOffline, onInstall, onDismiss, onFiles, onMessage }) {
    const { protocol, hostname } = window.location;
    const served = protocol === 'http:' || protocol === 'https:';
    const serviceWorker = served && (protocol === 'https:' || LOCAL.includes(hostname)) ? window.navigator.serviceWorker : undefined;

    // ===== Offline and updates =====

    let waitingWorker = null;
    let reloading = false;

    function offerUpdate() {
      nodes.updateBar.hidden = !waitingWorker || isBusy();
      nodes.updateNote.textContent = getLoss();
    }

    function watchWorker(registration) {
      const offer = (worker) => {
        waitingWorker = worker;
        offerUpdate();
      };
      const waitFor = (worker) =>
        worker?.addEventListener('statechange', () => {
          // The first worker has no older version to replace.
          if (worker.state === 'installed' && serviceWorker.controller) offer(worker);
        });
      if (registration.waiting && serviceWorker.controller) offer(registration.waiting);
      waitFor(registration.installing);
      registration.addEventListener('updatefound', () => waitFor(registration.installing));
    }

    if (serviceWorker) {
      serviceWorker.addEventListener('controllerchange', () => {
        onOffline();
        // Only after the person pressed Reload.
        if (reloading) window.location.reload();
      });
      if (serviceWorker.controller) onOffline();
      ensureWorker();
      // Not earlier: the worker keeps shared images from being sent to the server, so
      // nobody should install the app without it.
      serviceWorker.ready.then(() => {
        linkManifest();
        nodes.sharingNote.hidden = !SHARING_SYSTEMS.includes(window.navigator.userAgentData?.platform);
      });
      if (isInstalled()) keepData();
    }

    // At every start: registers the worker again if it is missing, as after the
    // site's data was cleared, and sees that it becomes active. Without it the app
    // doesn't work offline, and the browser may send a shared image to the server.
    async function ensureWorker() {
      const tryAgain = () => window.addEventListener('online', ensureWorker, { once: true });
      try {
        const registration = await serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' });
        const { installing } = registration;
        watchWorker(registration);
        if (registration.active) return;
        installing?.addEventListener('statechange', () => {
          if (installing.state === 'redundant' && !registration.active) tryAgain();
        });
      } catch {
        tryAgain();
      }
    }

    // Asks the browser not to delete the worker and the saved app when space runs low.
    // It may say no, which changes nothing else.
    async function keepData() {
      try {
        const { storage } = window.navigator;
        if (!(await storage.persisted())) await storage.persist();
      } catch {
        // Not every browser can be asked.
      }
    }

    nodes.updateReload.addEventListener('click', () => {
      if (isBusy()) return;
      reloading = true;
      // Another window may already have switched to the new version.
      if (waitingWorker.state === 'installed') waitingWorker.postMessage({ type: 'skip-waiting' });
      else window.location.reload();
    });

    // ===== Install =====

    function linkManifest() {
      const manifest = document.createElement('link');
      manifest.rel = 'manifest';
      manifest.href = 'manifest.webmanifest';
      document.head.append(manifest);
    }

    let installEvent = null;
    function showInstall(event) {
      installEvent = event;
      nodes.installItem.hidden = !event;
      nodes.installOffer.hidden = !event || Settings.get(DISMISSED_KEY) === true;
    }

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      showInstall(event);
    });
    window.addEventListener('appinstalled', () => showInstall(null));
    for (const button of [nodes.installItem, nodes.installHeader]) {
      button.addEventListener('click', () => {
        const event = installEvent;
        // The browser allows one answer for each event.
        showInstall(null);
        onInstall();
        event.prompt();
      });
    }
    nodes.installDismiss.addEventListener('click', () => {
      Settings.set(DISMISSED_KEY, true);
      showInstall(installEvent);
      onDismiss();
    });

    // ===== Files from the system =====

    // Chromium on computers. The window that is open gets them.
    window.launchQueue?.setConsumer(async ({ files, targetURL }) => {
      if (files.length) {
        const opened = (await Promise.all(files.map((handle) => handle.getFile().catch(() => null)))).filter(Boolean);
        const lost = files.length - opened.length;
        onFiles(opened, lost ? `${Labels.count(lost, 'file')} could not be read.` : '');
      } else if (targetURL && new URL(targetURL).pathname.endsWith('/share')) {
        // ChromeOS shows the open window but does not hand it the shared images.
        onMessage('Images can’t be shared with PixelStudio while it is open. Close it and share them again, or add them here.');
      }
    });

    async function takeShared() {
      const shared = await SharedImages.take(window.caches, sharedId);
      if (shared?.files.length) {
        const limit = `Up to ${SharedImages.MAX_FILES} images with ${Labels.size(SharedImages.MAX_BYTES).replace('.0', '')} in total can be shared at a time.`;
        onFiles(shared.files, shared.leftOut ? `${limit} ${shared.leftOut} ${shared.leftOut === 1 ? 'was' : 'were'} left out.` : '');
      } else if (shared?.leftOut) onMessage(`The shared images are too large. Up to ${Labels.size(SharedImages.MAX_BYTES).replace('.0', '')} in total can be shared at a time.`);
      else if (sharedId) onMessage('The shared images did not arrive. There may be too little free space on this device. Share fewer at a time, or add them here.');
    }
    if (served) takeShared();

    return { refresh: offerUpdate };
  }

  return { create, isInstalled };
})();
