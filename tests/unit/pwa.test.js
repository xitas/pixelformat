'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts, fakeStorage } = require('./helpers.js');

const settled = () => new Promise((resolve) => setImmediate(resolve));

// Starts the app's part for installing with stand-ins for the browser. register()
// answers each try to register the service worker.
async function start({ register, isInstalled = false, storage, platform }) {
  const page = new EventTarget();
  const serviceWorker = Object.assign(new EventTarget(), { controller: null, register, ready: new Promise(() => {}) });
  const window = Object.assign(page, {
    location: { protocol: 'https:', hostname: 'example.com' },
    navigator: { serviceWorker, storage, userAgentData: platform && { platform } },
    localStorage: fakeStorage(),
    matchMedia: (query) => ({ matches: isInstalled && query === '(display-mode: standalone)' }),
  });
  const links = [];
  const document = { createElement: () => ({}), head: { append: (link) => links.push(link) } };
  const node = () => Object.assign(new EventTarget(), { hidden: true });
  const nodes = Object.fromEntries(['updateBar', 'updateNote', 'updateReload', 'installOffer', 'installHeader', 'installDismiss', 'installItem', 'sharingNote'].map((name) => [name, node()]));
  if (platform) serviceWorker.ready = Promise.resolve({});
  const { Pwa } = loadScripts(['Settings', 'Labels', 'SharedImages', 'Pwa'], { window, document });
  Pwa.create(nodes, { sharedId: null, isBusy: () => false, getLoss: () => '' });
  await settled();
  return { window, nodes, links };
}

function fakeRegistration(state) {
  const worker = Object.assign(new EventTarget(), { state });
  return Object.assign(new EventTarget(), { installing: state === 'installing' ? worker : null, waiting: null, active: state === 'activated' ? worker : null });
}

test('every start registers the service worker, and once is enough when it is active', async () => {
  let tries = 0;
  const { window } = await start({ register: async (address, options) => {
    tries++;
    assert.deepEqual([address, options], ['sw.js', { scope: './', updateViaCache: 'none' }]);
    return fakeRegistration('activated');
  } });
  window.dispatchEvent(new Event('online'));
  await settled();
  assert.equal(tries, 1);
});

test('tries again with a connection when the service worker could not be registered or installed', async () => {
  const results = [null, fakeRegistration('installing'), fakeRegistration('activated')];
  let tries = 0;
  const { window } = await start({ register: async () => {
    const result = results[tries++];
    if (!result) throw new TypeError('offline');
    return result;
  } });
  const online = async () => {
    window.dispatchEvent(new Event('online'));
    await settled();
  };
  assert.equal(tries, 1);
  await online();
  assert.equal(tries, 2);
  await online();
  assert.equal(tries, 2, 'it is still being installed');
  const { installing } = results[1];
  installing.state = 'redundant';
  installing.dispatchEvent(new Event('statechange'));
  await online();
  assert.equal(tries, 3);
  await online();
  assert.equal(tries, 3);
});

test('the installed app asks the browser to keep its data, and takes no for an answer', async () => {
  const ask = async (isInstalled, storage) => {
    const calls = [];
    const spy = storage && Object.fromEntries(Object.entries(storage).map(([name, answer]) => [name, async () => {
      calls.push(name);
      return answer();
    }]));
    await start({ register: async () => fakeRegistration('activated'), isInstalled, storage: spy });
    return calls;
  };
  const no = () => false;
  const fail = () => { throw new TypeError('no'); };
  assert.deepEqual(await ask(true, { persisted: no, persist: no }), ['persisted', 'persist']);
  assert.deepEqual(await ask(true, { persisted: () => true, persist: no }), ['persisted'], 'already kept');
  assert.deepEqual(await ask(true, { persisted: no, persist: fail }), ['persisted', 'persist']);
  assert.deepEqual(await ask(true, undefined), []);
  assert.deepEqual(await ask(false, { persisted: no, persist: no }), [], 'not in a browser tab');
});

test('the note on sharing is shown where the system has web apps in its Share menu', async () => {
  const register = async () => fakeRegistration('activated');
  for (const [platform, isShown] of [['Android', true], ['Chrome OS', true], ['Windows', false], ['macOS', false]]) {
    const { nodes, links } = await start({ register, platform });
    assert.equal(!nodes.sharingNote.hidden, isShown, platform);
    assert.equal(links.length, 1);
  }
  const { nodes, links } = await start({ register });
  assert.deepEqual([nodes.sharingNote.hidden, links.length], [true, 0], 'without an active worker');
});
