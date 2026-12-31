// Motor Club release shell: scoped PWA install prompt, service worker
// registration and sideways fullscreen controls. The rules stay DOM-light so
// the lifecycle can be tested in node without a browser.

export const RELEASE_META = 'motor-club-pwa';
export const STANDALONE_QUERY = '(display-mode: standalone)';

export function isRelease(doc = globalThis.document) {
  const meta = doc?.querySelector?.('meta[name="motor-club-pwa"]');
  return meta?.getAttribute?.('content') === '1';
}

export function isStandaloneDisplay(env = globalThis) {
  try {
    if (env.matchMedia?.(STANDALONE_QUERY)?.matches) return true;
  } catch { /* matchMedia unavailable */ }
  return env.navigator?.standalone === true;
}

export function isIOSDevice(env = globalThis) {
  const nav = env.navigator ?? {};
  const ua = String(nav.userAgent ?? '');
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS reports a desktop Mac user agent with touch points.
  return nav.platform === 'MacIntel' && Number(nav.maxTouchPoints) > 1;
}

export function isIOSSafari(env = globalThis) {
  if (!isIOSDevice(env)) return false;
  const ua = String(env.navigator?.userAgent ?? '');
  return /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA|Instagram|FBAN|Line\//i.test(ua);
}

// Only the standalone distribution (release meta), on a secure non-file
// origin, may register the page-scoped worker.
export function canRegisterServiceWorker({ release = false, env = globalThis } = {}) {
  if (!release) return false;
  if (String(env.location?.protocol ?? '') === 'file:') return false;
  if (!env.navigator || !('serviceWorker' in env.navigator)) return false;
  return env.isSecureContext === true;
}

export async function registerServiceWorker(env = globalThis) {
  if (!canRegisterServiceWorker({ release: isRelease(env.document), env })) return null;
  try {
    return (await env.navigator.serviceWorker.register('./sw.js', { scope: './' })) ?? null;
  } catch { return null; }
}

export function installMode({ release = false, standalone = false, hasPrompt = false, env = globalThis } = {}) {
  if (!release || standalone) return 'hidden';
  if (hasPrompt) return 'native';
  return isIOSDevice(env) ? 'ios' : 'manual';
}

export function installGuidance(mode, env = globalThis) {
  if (mode === 'ios') {
    const steps = 'Share > Add to Home Screen. If shown, turn on Open as Web App.';
    return isIOSSafari(env)
      ? 'Tap ' + steps
      : 'Open this page in Safari, then ' + steps;
  }
  const ua = String(env.navigator?.userAgent ?? '');
  if (/Firefox/i.test(ua)) {
    return 'Open the Firefox menu and choose Add to Home screen (or Install).';
  }
  if (/Edg\/|Chrome|Chromium/i.test(ua)) {
    return 'Open the browser menu and choose Install app (or Add to Home screen).';
  }
  if (/Safari/i.test(ua)) {
    return 'Choose File > Add to Dock, or Share > Add to Home Screen.';
  }
  return 'Open your browser menu and choose Install app or Add to Home Screen.';
}

export function orientationHint(reason, ios = false) {
  if (ios) return 'Turn Rotation Lock off in Control Center, then turn your phone sideways.';
  if (reason === 'fullscreen-denied') {
    return 'Full screen was blocked. Turn your phone sideways and turn off rotation lock if needed.';
  }
  return 'Turn your phone sideways and turn off rotation lock if needed.';
}

// Captures beforeinstallprompt once, hands it to the user's tap and clears it.
export function createInstallController({ env = globalThis, release = false, onChange } = {}) {
  let deferred = null;
  let installed = isStandaloneDisplay(env);

  const standalone = () => installed || isStandaloneDisplay(env);
  const mode = () => installMode({ release, standalone: standalone(), hasPrompt: Boolean(deferred), env });
  function refresh() { onChange?.(mode()); }

  env.addEventListener?.('beforeinstallprompt', event => {
    if (!release || standalone()) return;
    event.preventDefault?.();
    deferred = event;
    refresh();
  });
  env.addEventListener?.('appinstalled', () => {
    deferred = null;
    installed = true;
    refresh();
  });
  try {
    env.matchMedia?.(STANDALONE_QUERY)?.addEventListener?.('change', refresh);
  } catch { /* older Safari */ }

  function guided(hintHost) {
    const message = installGuidance(isIOSDevice(env) ? 'ios' : 'manual', env);
    if (hintHost) {
      hintHost.textContent = message;
      hintHost.hidden = false;
    }
    return 'guidance';
  }

  async function prompt(hintHost) {
    if (!release || standalone()) {
      refresh();
      return 'hidden';
    }
    if (deferred) {
      const event = deferred;
      deferred = null;
      let shown = true;
      try {
        if (typeof event.prompt !== 'function') shown = false;
        else await event.prompt();
      } catch { shown = false; }
      if (!shown) {
        // A rejected prompt never settles userChoice; fall back to guidance.
        refresh();
        return guided(hintHost);
      }
      let outcome = 'dismissed';
      try {
        const choice = await event.userChoice;
        outcome = choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
      } catch { outcome = 'dismissed'; }
      if (outcome === 'accepted') installed = true;
      refresh();
      return outcome;
    }
    refresh();
    return guided(hintHost);
  }

  refresh();
  return { mode, prompt, refresh, standalone };
}

// Fullscreen + native landscape lock, with a safe exit and fallback hint.
export function createDisplayControl({ env = globalThis, button, hint = null, ios } = {}) {
  const doc = env?.document;
  if (!doc || !button) return null;
  const root = doc.documentElement;
  const orientation = env.screen?.orientation;
  const label = button.querySelector?.('.race-app-label') ?? button;
  const iosDevice = ios ?? isIOSDevice(env);
  const fullscreenElement = () => doc.fullscreenElement || doc.webkitFullscreenElement || null;
  let locked = false;
  let busy = false;

  const active = () => Boolean(fullscreenElement()) || locked;
  function paint() {
    const on = active();
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'Exit full screen and unlock rotation' : 'Full screen, sideways';
    if (label) label.textContent = on ? 'Exit landscape' : 'Landscape';
  }
  function showHint(message) {
    if (!hint) return;
    hint.textContent = message || '';
    hint.hidden = !message;
  }
  async function tryLock() {
    if (typeof orientation?.lock !== 'function') return false;
    try {
      await orientation.lock('landscape');
      locked = true;
      return true;
    } catch { return false; }
  }
  function unlock() {
    const was = locked;
    locked = false;
    if (was || typeof orientation?.unlock === 'function') {
      try { orientation.unlock?.(); } catch { /* not locked */ }
    }
  }
  // Reuse the touch handlers' existing orientationchange reset.
  function clearTouches() {
    try { env.dispatchEvent(new env.Event('orientationchange')); } catch { /* optional */ }
  }
  async function enter() {
    if (busy) return false;
    busy = true;
    showHint('');
    const requestFullscreen = root.requestFullscreen || root.webkitRequestFullscreen;
    const canRequest = typeof requestFullscreen === 'function';
    let fullscreen = Boolean(fullscreenElement());
    if (!fullscreen && canRequest) {
      try {
        await requestFullscreen.call(root, { navigationUI: 'hide' });
        fullscreen = Boolean(fullscreenElement());
      } catch { fullscreen = Boolean(fullscreenElement()); }
    }
    const lockedOk = await tryLock();
    busy = false;
    if (!lockedOk) {
      const reason = fullscreen ? 'lock-denied'
        : canRequest ? 'fullscreen-denied' : 'fullscreen-unavailable';
      showHint(orientationHint(reason, iosDevice));
    }
    paint();
    clearTouches();
    return lockedOk || fullscreen;
  }
  async function exit() {
    if (busy) return;
    busy = true;
    showHint('');
    unlock();
    const exitFullscreen = doc.exitFullscreen || doc.webkitExitFullscreen;
    if (fullscreenElement() && typeof exitFullscreen === 'function') {
      try { await exitFullscreen.call(doc); } catch { /* already left */ }
    }
    busy = false;
    paint();
    clearTouches();
  }
  const toggle = () => (active() ? exit() : enter());
  function onFullscreenChange() {
    if (!fullscreenElement()) unlock();
    paint();
    clearTouches();
  }

  button.addEventListener('click', event => {
    event?.preventDefault?.();
    toggle();
  });
  doc.addEventListener('fullscreenchange', onFullscreenChange);
  doc.addEventListener('webkitfullscreenchange', onFullscreenChange);
  paint();
  return { toggle, enter, exit, paint, active, showHint, clearHint: () => showHint('') };
}

const ICON_LANDSCAPE = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2.5" y="7" width="19" height="10" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 4.4a7.5 7.5 0 0 1 8 0m0 0-.7-1.9m.7 1.9-1.9.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_INSTALL = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3v11m0 0 4-4m-4 4-4-4M5 17v3h14v-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function setHint(group, message) {
  if (!group?.hint) return;
  group.hint.textContent = message || '';
  group.hint.hidden = !message;
}

function makeButton(doc, className, icon, label) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'race-app-button ' + className;
  button.insertAdjacentHTML('afterbegin', icon);
  const text = doc.createElement('span');
  text.className = 'race-app-label';
  text.textContent = label;
  button.append(text);
  return button;
}

function createGroup(doc, { kind, landscape = false, hintId }) {
  const root = doc.createElement('div');
  root.className = 'race-app-actions';
  root.dataset.raceApp = kind;
  const hint = doc.createElement('p');
  hint.className = 'race-app-hint';
  hint.id = hintId;
  hint.setAttribute('role', 'status');
  hint.setAttribute('aria-live', 'polite');
  hint.hidden = true;
  let landscapeButton = null;
  if (landscape) {
    landscapeButton = makeButton(doc, 'race-app-landscape', ICON_LANDSCAPE, 'Landscape');
    landscapeButton.setAttribute('aria-pressed', 'false');
    landscapeButton.setAttribute('aria-describedby', hintId);
    root.append(landscapeButton);
  }
  const installButton = makeButton(doc, 'race-app-install', ICON_INSTALL, 'Install app');
  installButton.setAttribute('aria-describedby', hintId);
  root.append(installButton, hint);
  return { root, hint, landscapeButton, installButton, kind };
}

function syncGroup(group, installVisible) {
  group.installButton.hidden = !installVisible;
  const any = Boolean(group.landscapeButton && !group.landscapeButton.hidden) ||
    Boolean(group.installButton && !group.installButton.hidden);
  group.root.hidden = !any;
}

// race.js mounts #touch-menu/#mobile-display-actions and #race-pause/.race-pause-card
// synchronously before this module runs, so the controls can mount directly.
export function initRaceApp({ env = globalThis.window, doc = env?.document } = {}) {
  if (!env || !doc) return null;
  const release = isRelease(doc);
  void registerServiceWorker(env);

  const groups = [];
  let display = null;

  const install = createInstallController({
    env,
    release,
    onChange: mode => {
      for (const group of groups) syncGroup(group, mode !== 'hidden');
    },
  });

  const bindInstall = group => {
    group.installButton.addEventListener('click', async () => {
      setHint(group, '');
      display?.clearHint();
      await install.prompt(group.hint);
    });
  };

  const touchMenu = doc.querySelector('#touch-menu');
  const touchHost = touchMenu?.querySelector('#mobile-display-actions');
  if (touchMenu && touchHost) {
    const group = createGroup(doc, { kind: 'touch', landscape: true, hintId: 'race-app-hint-touch' });
    touchHost.append(group.root);
    groups.push(group);
    bindInstall(group);
    touchMenu.addEventListener('close', () => setHint(group, ''));
    display = createDisplayControl({
      env,
      button: group.landscapeButton,
      hint: group.hint,
      ios: isIOSDevice(env),
    });
  }

  const pauseDialog = doc.querySelector('#race-pause');
  const pauseHost = pauseDialog?.querySelector('.race-pause-card');
  if (pauseDialog && pauseHost) {
    const hintBefore = pauseHost.querySelector('.race-pause-hint');
    const group = createGroup(doc, { kind: 'pause', landscape: false, hintId: 'race-app-hint-pause' });
    if (hintBefore) pauseHost.insertBefore(group.root, hintBefore);
    else pauseHost.append(group.root);
    groups.push(group);
    bindInstall(group);
    pauseDialog.addEventListener('close', () => setHint(group, ''));
  }

  for (const group of groups) syncGroup(group, install.mode() !== 'hidden');
  return { install, display, groups };
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  initRaceApp();
}
