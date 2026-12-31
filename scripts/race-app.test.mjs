import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RELEASE_META,
  isRelease,
  isStandaloneDisplay,
  isIOSDevice,
  isIOSSafari,
  canRegisterServiceWorker,
  registerServiceWorker,
  installMode,
  installGuidance,
  orientationHint,
  createInstallController,
  createDisplayControl,
  initRaceApp,
} from '../src/race-app.js';

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const ANDROID_FIREFOX = 'Mozilla/5.0 (Android 15; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

function makeEnv(overrides = {}) {
  const listeners = new Map();
  return Object.assign({
    navigator: {},
    location: { protocol: 'https:' },
    isSecureContext: true,
    Event: class { constructor(type) { this.type = type; } },
    addEventListener(type, handler) {
      const list = listeners.get(type) ?? [];
      list.push(handler);
      listeners.set(type, list);
    },
    dispatchEvent(event) {
      this.events = [...(this.events ?? []), event.type];
      for (const handler of listeners.get(event.type) ?? []) handler(event);
    },
    fire(type, event = {}) {
      for (const handler of listeners.get(type) ?? []) handler(event);
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  }, overrides);
}

function makeButton() {
  const label = { textContent: '' };
  const listeners = new Map();
  return {
    label,
    attrs: {},
    title: '',
    setAttribute(name, value) { this.attrs[name] = value; },
    querySelector(selector) { return selector === '.race-app-label' ? label : null; },
    addEventListener(type, handler) { listeners.set(type, handler); },
    click() { listeners.get('click')?.({ preventDefault() {} }); },
  };
}

test('release meta gates the worker and uses the page-relative scope', async () => {
  const meta = { getAttribute: name => (name === 'content' ? '1' : null) };
  const doc = { querySelector: selector => (selector === `meta[name="${RELEASE_META}"]` ? meta : null) };
  assert.equal(isRelease(doc), true);
  assert.equal(isRelease({ querySelector: () => null }), false);
  assert.equal(isRelease({ querySelector: () => ({ getAttribute: () => '0' }) }), false);

  assert.equal(canRegisterServiceWorker({ release: true, env: makeEnv({ navigator: { serviceWorker: {} } }) }), true);
  assert.equal(canRegisterServiceWorker({ release: false, env: makeEnv({ navigator: { serviceWorker: {} } }) }), false);
  assert.equal(canRegisterServiceWorker({ release: true, env: makeEnv({ navigator: {} }) }), false);
  assert.equal(canRegisterServiceWorker({ release: true, env: makeEnv({ navigator: { serviceWorker: {} }, isSecureContext: false }) }), false);
  assert.equal(canRegisterServiceWorker({ release: true, env: makeEnv({ navigator: { serviceWorker: {} }, location: { protocol: 'file:' } }) }), false);
  assert.equal(canRegisterServiceWorker({ release: true, env: makeEnv({ navigator: { serviceWorker: {} }, location: { protocol: 'http:' }, isSecureContext: false }) }), false);

  const calls = [];
  const env = makeEnv({
    document: doc,
    navigator: { serviceWorker: { register: async (...args) => { calls.push(args); return { scope: './' }; } } },
  });
  assert.deepEqual(await registerServiceWorker(env), { scope: './' });
  assert.deepEqual(calls, [['./sw.js', { scope: './' }]]);

  const devCalls = [];
  const dev = makeEnv({
    document: { querySelector: () => null },
    navigator: { serviceWorker: { register: async (...args) => { devCalls.push(args); } } },
  });
  assert.equal(await registerServiceWorker(dev), null);
  assert.deepEqual(devCalls, []);

  const failing = makeEnv({
    document: doc,
    navigator: { serviceWorker: { register: async () => { throw new Error('blocked'); } } },
  });
  assert.equal(await registerServiceWorker(failing), null);
});

test('install mode hides in dev and installed apps and picks phone guidance', () => {
  const iosSafari = makeEnv({ navigator: { userAgent: IPHONE_SAFARI, maxTouchPoints: 5 } });
  const iosChrome = makeEnv({ navigator: { userAgent: IPHONE_CHROME, maxTouchPoints: 5 } });
  const ipadDesktopUa = makeEnv({ navigator: { userAgent: MAC_SAFARI, platform: 'MacIntel', maxTouchPoints: 5 } });
  const android = makeEnv({ navigator: { userAgent: ANDROID_CHROME } });
  const firefox = makeEnv({ navigator: { userAgent: ANDROID_FIREFOX } });
  const macSafari = makeEnv({ navigator: { userAgent: MAC_SAFARI, platform: 'MacIntel', maxTouchPoints: 0 } });

  assert.equal(isIOSDevice(iosSafari), true);
  assert.equal(isIOSDevice(ipadDesktopUa), true);
  assert.equal(isIOSSafari(iosSafari), true);
  assert.equal(isIOSSafari(iosChrome), false);

  assert.equal(installMode({ release: false, env: android }), 'hidden');
  assert.equal(installMode({ release: true, standalone: true, env: android }), 'hidden');
  assert.equal(installMode({ release: true, hasPrompt: true, env: iosSafari }), 'native');
  assert.equal(installMode({ release: true, env: iosSafari }), 'ios');
  assert.equal(installMode({ release: true, env: android }), 'manual');

  assert.equal(installGuidance('ios', iosSafari), 'Tap Share > Add to Home Screen. If shown, turn on Open as Web App.');
  assert.equal(installGuidance('ios', iosChrome), 'Open this page in Safari, then Share > Add to Home Screen. If shown, turn on Open as Web App.');
  assert.match(installGuidance('manual', android), /Install app/);
  assert.match(installGuidance('manual', firefox), /Add to Home screen/);
  assert.match(installGuidance('manual', firefox), /Install/);
  assert.match(installGuidance('manual', macSafari), /Add to Dock/);

  assert.match(orientationHint('lock-denied', false), /Turn your phone sideways/);
  assert.match(orientationHint('fullscreen-denied', false), /Full screen was blocked/);
  assert.match(orientationHint('lock-denied', true), /Rotation Lock/);
});

test('standalone detection covers display-mode and iOS navigator.standalone', () => {
  assert.equal(isStandaloneDisplay(makeEnv()), false);
  assert.equal(isStandaloneDisplay(makeEnv({ matchMedia: () => ({ matches: true }) })), true);
  assert.equal(isStandaloneDisplay(makeEnv({ navigator: { standalone: true } })), true);
});

test('install controller captures beforeinstallprompt and clears it after one use', async () => {
  const env = makeEnv({ navigator: { userAgent: ANDROID_CHROME } });
  const modes = [];
  const install = createInstallController({ env, release: true, onChange: mode => modes.push(mode) });
  assert.equal(install.mode(), 'manual');
  assert.deepEqual(modes, ['manual']);

  let prevented = false;
  let prompted = 0;
  const promptEvent = {
    preventDefault() { prevented = true; },
    prompt() { prompted += 1; return Promise.resolve(); },
    userChoice: Promise.resolve({ outcome: 'dismissed' }),
  };
  env.fire('beforeinstallprompt', promptEvent);
  assert.equal(prevented, true);
  assert.equal(install.mode(), 'native');

  const hint = { textContent: '', hidden: true };
  assert.equal(await install.prompt(hint), 'dismissed');
  assert.equal(prompted, 1);
  assert.equal(install.mode(), 'manual');
  assert.equal(hint.hidden, true);

  // Used prompt is gone; the next tap shows browser guidance instead.
  assert.equal(await install.prompt(hint), 'guidance');
  assert.equal(prompted, 1);
  assert.equal(hint.hidden, false);
  assert.match(hint.textContent, /Install app/);

  // A fresh prompt can be accepted; appinstalled then hides install.
  const accepted = {
    preventDefault() {},
    prompt() { prompted += 1; return Promise.resolve(); },
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  };
  env.fire('beforeinstallprompt', accepted);
  assert.equal(await install.prompt(hint), 'accepted');
  assert.equal(install.mode(), 'hidden');
  env.fire('appinstalled');
  assert.equal(install.mode(), 'hidden');
});

test('install controller ignores the native prompt in dev and standalone', async () => {
  const dev = makeEnv({ navigator: { userAgent: ANDROID_CHROME } });
  const devInstall = createInstallController({ env: dev, release: false });
  let prevented = false;
  dev.fire('beforeinstallprompt', { preventDefault() { prevented = true; } });
  assert.equal(prevented, false);
  assert.equal(devInstall.mode(), 'hidden');
  assert.equal(await devInstall.prompt({ textContent: '', hidden: true }), 'hidden');

  const standalone = makeEnv({
    navigator: { userAgent: ANDROID_CHROME },
    matchMedia: () => ({ matches: true, addEventListener() {} }),
  });
  const standaloneInstall = createInstallController({ env: standalone, release: true });
  assert.equal(standaloneInstall.mode(), 'hidden');
  standalone.fire('beforeinstallprompt', { preventDefault() { prevented = true; } });
  assert.equal(prevented, false);
});

test('iOS install tap shows Safari Share guidance without a fake prompt', async () => {
  const env = makeEnv({ navigator: { userAgent: IPHONE_SAFARI, maxTouchPoints: 5 } });
  const install = createInstallController({ env, release: true });
  assert.equal(install.mode(), 'ios');
  const hint = { textContent: '', hidden: true };
  assert.equal(await install.prompt(hint), 'guidance');
  assert.equal(hint.hidden, false);
  assert.equal(hint.textContent, 'Tap Share > Add to Home Screen. If shown, turn on Open as Web App.');
});

test('rejected install prompt falls back to guidance without awaiting a stalled userChoice', async () => {
  const env = makeEnv({ navigator: { userAgent: ANDROID_CHROME } });
  const install = createInstallController({ env, release: true });
  env.fire('beforeinstallprompt', {
    preventDefault() {},
    prompt() { return Promise.reject(new Error('prompt denied')); },
    userChoice: new Promise(() => {}),
  });
  const hint = { textContent: '', hidden: true };
  const result = await Promise.race([
    install.prompt(hint),
    new Promise((_, reject) => setTimeout(() => reject(new Error('hung on userChoice')), 200)),
  ]);
  assert.equal(result, 'guidance');
  assert.equal(hint.hidden, false);
  assert.match(hint.textContent, /Install app/);
  assert.equal(install.mode(), 'manual');
});

test('rejected userChoice after a shown prompt resolves as dismissed', async () => {
  const env = makeEnv({ navigator: { userAgent: ANDROID_CHROME } });
  const install = createInstallController({ env, release: true });
  env.fire('beforeinstallprompt', {
    preventDefault() {},
    prompt() { return Promise.resolve(); },
    userChoice: Promise.reject(new Error('dismissed')),
  });
  const hint = { textContent: 'old', hidden: false };
  assert.equal(await install.prompt(hint), 'dismissed');
  assert.equal(hint.textContent, 'old');
});

test('desktop pause mounts install app directly before the keyboard hint', () => {
  const doc = makeFakeDocument({ release: true, pause: true });
  const env = makeEnv({ document: doc, navigator: { userAgent: ANDROID_CHROME } });
  const app = initRaceApp({ env, doc });
  assert.equal(app.groups.length, 1);
  const group = app.groups[0];
  assert.equal(group.kind, 'pause');
  assert.equal(group.landscapeButton, null);
  assert.equal(group.installButton.hidden, false);
  assert.equal(group.root.hidden, false);
  const card = doc.querySelector('.race-pause-card');
  const hint = card.querySelector('.race-pause-hint');
  assert.ok(card.children.includes(group.root));
  assert.ok(card.children.indexOf(group.root) < card.children.indexOf(hint));
});

test('desktop non-release and standalone hide install without leaving empty controls', () => {
  for (const release of [false, true]) {
    const doc = makeFakeDocument({ release, pause: true });
    const env = makeEnv({
      document: doc,
      navigator: { userAgent: ANDROID_CHROME },
      matchMedia: () => ({ matches: release, addEventListener() {} }),
    });
    const app = initRaceApp({ env, doc });
    const group = app.groups[0];
    assert.equal(group.kind, 'pause');
    assert.equal(group.installButton.hidden, true);
    assert.equal(group.root.hidden, true);
  }
});

test('touch menu mounts Landscape and Install app into mobile-display-actions', () => {
  const doc = makeFakeDocument({ release: true, touch: true });
  const env = makeEnv({ document: doc, navigator: { userAgent: ANDROID_CHROME } });
  const app = initRaceApp({ env, doc });
  assert.equal(app.groups.length, 1);
  const group = app.groups[0];
  assert.equal(group.kind, 'touch');
  assert.ok(doc.querySelector('#mobile-display-actions').children.includes(group.root));
  assert.equal(group.landscapeButton.hidden, false);
  assert.equal(group.installButton.hidden, false);
  assert.equal(group.root.hidden, false);
  assert.ok(app.display);
  assert.equal(group.landscapeButton.attrs['aria-pressed'], 'false');
  assert.equal(group.landscapeButton.querySelector('.race-app-label').textContent, 'Landscape');
  assert.equal(group.installButton.querySelector('.race-app-label').textContent, 'Install app');
});

test('touch standalone keeps Landscape but removes install control', () => {
  const doc = makeFakeDocument({ release: true, touch: true });
  const env = makeEnv({
    document: doc,
    navigator: { userAgent: ANDROID_CHROME },
    matchMedia: () => ({ matches: true, addEventListener() {} }),
  });
  const app = initRaceApp({ env, doc });
  const group = app.groups[0];
  assert.equal(group.landscapeButton.hidden, false);
  assert.equal(group.installButton.hidden, true);
  assert.equal(group.root.hidden, false);
});

test('touch non-release keeps Landscape but hides install', () => {
  const doc = makeFakeDocument({ release: false, touch: true });
  const env = makeEnv({ document: doc, navigator: { userAgent: ANDROID_CHROME } });
  const app = initRaceApp({ env, doc });
  const group = app.groups[0];
  assert.equal(group.landscapeButton.hidden, false);
  assert.equal(group.installButton.hidden, true);
  assert.equal(group.root.hidden, false);
});

test('landscape control requests fullscreen then locks, exits cleanly and unlocks on native exit', async () => {
  const calls = [];
  const orientation = {
    lock: async value => { calls.push(['lock', value]); },
    unlock: () => { calls.push(['unlock']); },
  };
  const doc = {
    documentElement: {
      requestFullscreen: async options => {
        calls.push(['requestFullscreen', options]);
        doc.fullscreenElement = doc.documentElement;
      },
    },
    fullscreenElement: null,
    addEventListener(type, handler) { (doc.listeners ??= {})[type] = handler; },
    exitFullscreen: async () => {
      calls.push(['exitFullscreen']);
      doc.fullscreenElement = null;
      doc.listeners?.fullscreenchange?.();
    },
  };
  const env = makeEnv({
    document: doc,
    screen: { orientation },
    navigator: { userAgent: ANDROID_CHROME },
  });
  const button = makeButton();
  const hint = { textContent: '', hidden: true };
  const control = createDisplayControl({ env, button, hint });
  assert.equal(button.attrs['aria-pressed'], 'false');
  assert.equal(button.label.textContent, 'Landscape');

  await control.toggle();
  assert.deepEqual(calls.slice(0, 2), [['requestFullscreen', { navigationUI: 'hide' }], ['lock', 'landscape']]);
  assert.equal(button.attrs['aria-pressed'], 'true');
  assert.equal(button.label.textContent, 'Exit landscape');
  assert.equal(hint.hidden, true);
  assert.ok(env.events?.includes('orientationchange'));

  // Exiting our mode unlocks orientation and leaves fullscreen.
  await control.toggle();
  assert.ok(calls.some(call => call[0] === 'unlock'));
  assert.ok(calls.some(call => call[0] === 'exitFullscreen'));
  assert.equal(doc.fullscreenElement, null);
  assert.equal(button.attrs['aria-pressed'], 'false');
  assert.equal(button.label.textContent, 'Landscape');

  // Enter again, then simulate the browser's native fullscreen exit.
  await control.toggle();
  assert.equal(button.attrs['aria-pressed'], 'true');
  const before = calls.filter(call => call[0] === 'unlock').length;
  doc.fullscreenElement = null;
  doc.listeners.fullscreenchange();
  assert.ok(calls.filter(call => call[0] === 'unlock').length > before);
  assert.equal(button.attrs['aria-pressed'], 'false');
  assert.equal(button.label.textContent, 'Landscape');
});

test('landscape denial stays out of fullscreen and shows a short rotation hint', async () => {
  const attempts = [];
  const doc = {
    documentElement: {
      requestFullscreen: async () => { attempts.push('fullscreen'); throw new Error('denied'); },
    },
    fullscreenElement: null,
    addEventListener() {},
    exitFullscreen: async () => {},
  };
  const env = makeEnv({
    document: doc,
    screen: { orientation: { lock: async value => { attempts.push('lock:' + value); throw new Error('denied'); }, unlock() {} } },
    navigator: { userAgent: ANDROID_CHROME },
  });
  const button = makeButton();
  const hint = { textContent: '', hidden: true };
  const control = createDisplayControl({ env, button, hint });
  await control.toggle();
  assert.deepEqual(attempts, ['fullscreen', 'lock:landscape']);
  assert.equal(button.attrs['aria-pressed'], 'false');
  assert.equal(button.label.textContent, 'Landscape');
  assert.equal(hint.hidden, false);
  assert.match(hint.textContent, /Full screen was blocked/);
});

test('missing orientation API on iPhone gives Rotation Lock guidance', async () => {
  const doc = {
    documentElement: {},
    fullscreenElement: null,
    addEventListener() {},
  };
  const env = makeEnv({
    document: doc,
    screen: {},
    navigator: { userAgent: IPHONE_SAFARI, maxTouchPoints: 5 },
  });
  const button = makeButton();
  const hint = { textContent: '', hidden: true };
  const control = createDisplayControl({ env, button, hint });
  await control.toggle();
  assert.equal(button.attrs['aria-pressed'], 'false');
  assert.equal(button.label.textContent, 'Landscape');
  assert.equal(hint.hidden, false);
  assert.match(hint.textContent, /Rotation Lock/);
  assert.match(hint.textContent, /sideways/);
});

class FakeElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.parentElement = null;
    this.attrs = {};
    this.dataset = {};
    this.className = '';
    this.id = '';
    this.hidden = false;
    this.textContent = '';
    this.listeners = {};
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === 'id') this.id = String(value);
    if (name === 'class') this.className = String(value);
  }
  getAttribute(name) { return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null; }
  append(...nodes) { for (const node of nodes) this.insertBefore(node, null); }
  insertBefore(node, ref) {
    if (node.parentElement) {
      node.parentElement.children = node.parentElement.children.filter(child => child !== node);
    }
    const index = ref ? this.children.indexOf(ref) : -1;
    if (index < 0) this.children.push(node);
    else this.children.splice(index, 0, node);
    node.parentElement = this;
    return node;
  }
  insertAdjacentHTML() {}
  querySelector(selector) { return findFake(this, selector); }
  addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); }
}

class FakeDocument extends FakeElement {
  constructor() {
    super('#document', null);
    this.ownerDocument = this;
    this.documentElement = new FakeElement('html', this);
  }
  createElement(tag) { return new FakeElement(tag, this); }
}

function matchesFake(element, selector) {
  if (selector.startsWith('#')) return element.id === selector.slice(1);
  if (selector.startsWith('.')) return element.className.split(/\s+/).includes(selector.slice(1));
  const meta = selector.match(/^meta\[name="([^"]+)"\]$/);
  if (meta) return element.tagName === 'META' && element.getAttribute('name') === meta[1];
  return false;
}

function findFake(root, selector) {
  for (const child of root.children) {
    if (matchesFake(child, selector)) return child;
    const nested = findFake(child, selector);
    if (nested) return nested;
  }
  return null;
}

function makeFakeDocument({ release = false, touch = false, pause = false } = {}) {
  const doc = new FakeDocument();
  if (release) {
    const meta = doc.createElement('meta');
    meta.setAttribute('name', 'motor-club-pwa');
    meta.setAttribute('content', '1');
    doc.append(meta);
  }
  if (touch) {
    const menu = doc.createElement('dialog');
    menu.id = 'touch-menu';
    const host = doc.createElement('div');
    host.id = 'mobile-display-actions';
    menu.append(host);
    doc.append(menu);
  }
  if (pause) {
    const dialog = doc.createElement('dialog');
    dialog.id = 'race-pause';
    const card = doc.createElement('div');
    card.className = 'race-pause-card';
    const hint = doc.createElement('p');
    hint.className = 'race-pause-hint';
    card.append(hint);
    dialog.append(card);
    doc.append(dialog);
  }
  return doc;
}
