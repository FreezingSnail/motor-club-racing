// Pause lifecycle, master volume/mute and shared audio preferences for Motor Club.
// Rules live here so the race viewer only exposes setPaused()/setMasterVolume().

export const AUDIO_STORAGE_KEYS = {
  volume: 'motor-club-master-volume',
  muted: 'motor-club-muted',
  engine: 'motor-club-engine-volume',
  effects: 'motor-club-effects-volume',
  wind: 'motor-club-wind-volume',
  motion: 'motor-club-motion-volume',
};

const DEFAULT_PREFS = { volume: 100, muted: false };

function clampVolume(value, fallback = DEFAULT_PREFS.volume) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(100, Math.max(0, Math.round(number)));
}

export function readAudioPreferences(storage, { reducedMotion = false } = {}) {
  let volume = DEFAULT_PREFS.volume;
  let muted = DEFAULT_PREFS.muted;
  const feedback={engine:100,effects:100,wind:100,motion:reducedMotion?0:70};
  try {
    const rawVolume = storage?.getItem?.(AUDIO_STORAGE_KEYS.volume);
    if (rawVolume !== null && rawVolume !== undefined && rawVolume !== '') {
      const parsed = Number(rawVolume);
      if (Number.isFinite(parsed)) volume = clampVolume(parsed);
    }
    const rawMuted = storage?.getItem?.(AUDIO_STORAGE_KEYS.muted);
    if (rawMuted === '1' || rawMuted === 'true') muted = true;
    else if (rawMuted === '0' || rawMuted === 'false') muted = false;
    for(const key of Object.keys(feedback)) {
      const raw=storage?.getItem?.(AUDIO_STORAGE_KEYS[key]);
      if(raw!==null&&raw!==undefined&&raw!=='') {
        const value=Number(raw);
        if(Number.isFinite(value))feedback[key]=clampVolume(value,feedback[key]);
      }
    }
  } catch { /* private mode, disabled storage or malformed data */ }
  return { volume, muted, ...feedback };
}

export function writeAudioPreferences(storage, preferences) {
  const volume = clampVolume(preferences?.volume);
  const muted = Boolean(preferences?.muted);
  const feedback={};
  for(const key of ['engine','effects','wind','motion'])feedback[key]=clampVolume(preferences?.[key],key==='motion'?70:100);
  try {
    storage?.setItem?.(AUDIO_STORAGE_KEYS.volume, String(volume));
    storage?.setItem?.(AUDIO_STORAGE_KEYS.muted, muted ? '1' : '0');
    for(const key of Object.keys(feedback))storage?.setItem?.(AUDIO_STORAGE_KEYS[key],String(feedback[key]));
  } catch { /* session only */ }
  return { volume, muted, ...feedback };
}

export function audioGain(preferences) {
  const prefs = preferences || DEFAULT_PREFS;
  if (prefs.muted) return 0;
  return clampVolume(prefs.volume) / 100;
}

export function isEditingTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.isContentEditable) return true;
  const tag = String(target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'option') return true;
  try {
    return Boolean(target.closest?.('input,textarea,select,[contenteditable=""],[contenteditable="true"]'));
  } catch { return false; }
}

export function stopHaptics(nav) {
  try { nav?.vibrate?.(0); } catch { /* no vibration motor */ }
  try {
    const pads = nav?.getGamepads?.();
    if (!pads) return;
    for (const pad of pads) {
      const actuator = pad?.vibrationActuator;
      if (actuator && typeof actuator.reset === 'function') {
        try {
          const result = actuator.reset();
          if (result && typeof result.catch === 'function') result.catch(() => {});
        } catch { /* actuator rejected reset */ }
      }
    }
  } catch { /* no gamepad API */ }
}

function applyViewerPaused(viewer, paused) {
  if (typeof viewer?.setPaused === 'function') viewer.setPaused(paused);
  else if (typeof viewer?.setTouchMenuOpen === 'function') viewer.setTouchMenuOpen(paused);
}

function applyViewerVolume(viewer, gain) {
  if (typeof viewer?.setMasterVolume === 'function') viewer.setMasterVolume(gain);
}
function applyViewerFeedback(viewer, prefs) {
  if (typeof viewer?.setFeedbackSettings === 'function') {
    viewer.setFeedbackSettings({engine:prefs.engine/100,effects:prefs.effects/100,wind:prefs.wind/100,motion:prefs.motion/100});
  }
}

function selectedLabel(select) {
  if (!select) return '';
  const selected = select.selectedOptions?.[0] || select.options?.[select.selectedIndex] || null;
  if (selected?.textContent) return selected.textContent.trim();
  if (typeof select.value === 'string' && select.value) return select.value;
  return '';
}

function resolveStorage(win) {
  try { return win?.localStorage ?? null; } catch { return null; }
}

// Shared controller used by mountRacePause and headless tests. Elements are
// injected so pause rules can be verified without a browser DOM.
export function createPauseController(config = {}) {
  const {
    viewer, doc = null, win = null, dialog = null, toggleButton = null,
    resumeButton = null, restartButton = null, touch = null, touchMenu = null,
    garage = null, resetButton = null, root = doc, storage = null,
    isTouch = Boolean(touch || touchMenu), summary = null,
  } = config;
  const nav = win?.navigator ?? globalThis.navigator;
  const garageDialog = typeof garage === 'function' ? garage() : garage;
  const state = {
    paused: false,
    surface: null,
    reason: null,
    auto: false,
    prefs: readAudioPreferences(storage, { reducedMotion: Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) }),
  };
  const audioControls = [];
  let startHeld = false;
  let pendingTouch = null;

  const garageOpen = () => Boolean(garageDialog?.open);
  const touchMenuIsOpen = () => Boolean(touch?.isOpen ? touch.isOpen() : touchMenu?.open);
  const touchMode = Boolean(isTouch);

  function openDialogList() {
    try { return Array.from(doc?.querySelectorAll?.('dialog[open]') || []); } catch { return []; }
  }
  function foreignDialogOpen() {
    if (garageOpen()) return true;
    return openDialogList().some(element => element !== dialog && element !== touchMenu);
  }
  function syncToggle() {
    if (!toggleButton) return;
    const open = state.paused && state.surface === 'desktop';
    toggleButton.setAttribute?.('aria-expanded', String(open));
    toggleButton.classList?.toggle?.('is-paused', open);
  }

  function syncSummary() {
    if (!summary) return;
    const mode = root?.querySelector?.('.event-modes button[aria-pressed="true"]')
      ?? doc?.querySelector?.('.event-modes button[aria-pressed="true"]');
    const vehicle = root?.querySelector?.('.drive-vehicle') ?? doc?.querySelector?.('.drive-vehicle');
    const course = root?.querySelector?.('.drive-course') ?? doc?.querySelector?.('.drive-course');
    if (summary.mode) summary.mode.textContent = (mode?.textContent || '').trim() || 'Race';
    if (summary.vehicle) summary.vehicle.textContent = selectedLabel(vehicle) || 'Current car';
    if (summary.course) summary.course.textContent = selectedLabel(course) || 'Current course';
  }

  function applyAudio() {
    applyViewerVolume(viewer, audioGain(state.prefs));
    applyViewerFeedback(viewer,state.prefs);
  }
  function persistAudio() {
    writeAudioPreferences(storage, state.prefs);
  }
  function syncAudioControls() {
    for (const control of audioControls) {
      if (control.slider) control.slider.value = String(state.prefs.volume);
      if (control.output) control.output.textContent = state.prefs.volume + '%';
      if (control.mute) control.mute.checked = state.prefs.muted;
      for(const key of ['engine','effects','wind','motion']) {
        if(control.levels?.[key])control.levels[key].value=String(state.prefs[key]);
        if(control.outputs?.[key])control.outputs[key].textContent=state.prefs[key]+'%';
      }
    }
  }
  function setVolume(value) {
    const next = clampVolume(value, state.prefs.volume);
    const wasMuted = state.prefs.muted;
    state.prefs.volume = next;
    // Raising the slider while muted is an explicit request to hear it again.
    if (wasMuted && next > 0) state.prefs.muted = false;
    persistAudio();
    applyAudio();
    syncAudioControls();
  }
  function setMuted(value) {
    const next = Boolean(value);
    if (state.prefs.muted === next) {
      syncAudioControls();
      return;
    }
    state.prefs.muted = next;
    persistAudio();
    applyAudio();
    syncAudioControls();
  }
  function setFeedback(key,value) {
    if(!['engine','effects','wind','motion'].includes(key))return;
    state.prefs[key]=clampVolume(value,state.prefs[key]);
    persistAudio();applyViewerFeedback(viewer,state.prefs);syncAudioControls();
  }
  function registerAudioControls(controlOrList) {
    const list = Array.isArray(controlOrList) ? controlOrList : [controlOrList];
    for (const control of list) {
      if (!control || audioControls.includes(control)) continue;
      audioControls.push(control);
      control.slider?.addEventListener?.('input', () => setVolume(control.slider.value));
      control.mute?.addEventListener?.('change', () => setMuted(Boolean(control.mute.checked)));
      for(const key of ['engine','effects','wind','motion']) {
        control.levels?.[key]?.addEventListener?.('input',()=>setFeedback(key,control.levels[key].value));
      }
    }
    syncAudioControls();
    return controlOrList;
  }

  function activate(surface, reason = 'manual', auto = false) {
    if (state.paused) return false;
    state.paused = true;
    state.surface = surface;
    state.reason = reason;
    state.auto = Boolean(auto);
    // Release real touch pointers before freezing the viewer.
    try { touch?.clear?.(); } catch { /* touch not mounted */ }
    applyViewerPaused(viewer, true);
    stopHaptics(nav);
    try { doc?.body?.classList?.toggle?.('race-paused', true); } catch { /* no body */ }
    syncToggle();
    return true;
  }

  function focusCanvas() {
    if (garageOpen()) return;
    try { viewer?.canvas?.focus?.({ preventScroll: true }); }
    catch { try { viewer?.canvas?.focus?.(); } catch { /* no canvas */ } }
  }

  function deactivate(surface, options = {}) {
    if (!state.paused) return false;
    if (surface && state.surface !== surface) return false;
    state.paused = false;
    state.surface = null;
    state.reason = null;
    state.auto = false;
    applyViewerPaused(viewer, false);
    try { doc?.body?.classList?.toggle?.('race-paused', false); } catch { /* no body */ }
    syncToggle();
    if (options.focus !== false) focusCanvas();
    return true;
  }

  function touchOpened(reason = 'touch', auto = false) {
    const pending = pendingTouch;
    pendingTouch = null;
    if (state.paused) return;
    activate('touch', pending?.reason ?? reason, pending?.auto ?? auto);
  }

  function touchClosed() {
    // Ignore a queued native close notification if the dialog was reopened.
    if (touchMenuIsOpen()) return;
    if (state.paused && state.surface === 'touch') deactivate('touch');
  }

  function pause(reason = 'manual', options = {}) {
    const auto = Boolean(options.auto);
    if (garageOpen()) return false;
    if (!state.paused && foreignDialogOpen()) return false;
    if (state.paused) return true;
    if (touchMode) {
      if (touch?.openMenu) {
        pendingTouch = { reason, auto };
        touch.openMenu();
        // If the menu stub did not call touchOpened synchronously, activate now.
        if (!state.paused) touchOpened(reason, auto);
        pendingTouch = null;
      } else {
        touchOpened(reason, auto);
        if (touchMenu && !touchMenu.open) touchMenu.showModal?.();
      }
      return state.paused;
    }
    if (!dialog) return false;
    syncSummary();
    activate('desktop', reason, auto);
    if (!dialog.open) dialog.showModal?.();
    try { resumeButton?.focus?.({ preventScroll: true }); }
    catch { try { resumeButton?.focus?.(); } catch { /* skipped */ } }
    return true;
  }

  function resume(reason = 'manual', options = {}) {
    if (!state.paused) {
      if (touchMode && touchMenuIsOpen()) {
        if (touch?.closeMenu) touch.closeMenu();
        else touchMenu?.close?.();
      }
      return false;
    }
    if (state.surface === 'desktop') {
      if (dialog?.open) dialog.close?.();
      deactivate('desktop', options);
    } else if (state.surface === 'touch') {
      if (touchMenuIsOpen()) {
        if (touch?.closeMenu) touch.closeMenu();
        else touchMenu?.close?.();
      }
      if (state.paused) deactivate('touch', options);
    }
    syncToggle();
    return true;
  }

  function toggle(reason = 'manual') {
    if (state.paused) return resume(reason);
    if (garageOpen() || foreignDialogOpen()) return false;
    return pause(reason);
  }

  function restart() {
    resume('restart', { focus: false });
    try { resetButton?.click?.(); } catch { /* reset hook unavailable */ }
    focusCanvas();
  }

  function readStartPressed() {
    try {
      const pads = nav?.getGamepads?.();
      if (!pads) return false;
      for (const pad of pads) {
        if (pad?.connected && pad.buttons?.[9]?.pressed) return true;
      }
    } catch { /* no gamepad API */ }
    return false;
  }
  function syncGamepadBaseline() {
    startHeld = readStartPressed();
  }
  function pollGamepad() {
    const pressed = readStartPressed();
    const edge = pressed && !startHeld;
    startHeld = pressed;
    if (edge) toggle('gamepad');
    return edge;
  }

  function canAutoPause() {
    if (state.paused) return false;
    if (garageOpen() || touchMenuIsOpen() || foreignDialogOpen()) return false;
    const phase = viewer?.eventSnapshot?.()?.phase;
    return phase === 'countdown' || phase === 'running';
  }
  function autoPause(reason = 'auto') {
    if (!canAutoPause()) return false;
    // Do not treat a Start button held across backgrounding as a fresh edge.
    syncGamepadBaseline();
    return pause(reason, { auto: true });
  }

  function onKeydown(event) {
    if (!event || event.defaultPrevented) return;
    if (event.repeat) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const key = String(event.key ?? '').toLowerCase();
    if (key !== 'p' && key !== 'escape') return;
    if (isEditingTarget(event.target)) return;
    if (foreignDialogOpen()) return;
    if (touchMode) {
      if (state.paused) {
        if (state.surface !== 'touch') return;
        if (key === 'p') {
          event.preventDefault?.();
          resume('key');
        }
        // Leave Escape on the open native touch dialog to the browser; its
        // close notification resumes through touchClosed().
        return;
      }
      if (key === 'p' || key === 'escape') {
        event.preventDefault?.();
        pause('key');
      }
      return;
    }
    if (state.paused) {
      if (state.surface !== 'desktop') return;
      if (key === 'p' || key === 'escape') {
        event.preventDefault?.();
        resume('key');
      }
      return;
    }
    if (key === 'p' || key === 'escape') {
      event.preventDefault?.();
      pause('key');
    }
  }
  function onToggleClick() { toggle('button'); }
  function onResumeClick() { resume('button'); }
  function onRestartClick() { restart(); }
  function onDialogCancel(event) {
    event?.preventDefault?.();
    resume('cancel');
  }
  function onDialogClose() {
    // close events are queued; a close followed by a rapid reopen can deliver
    // the previous close while the dialog is already open again.
    if (dialog?.open) return;
    if (state.paused && state.surface === 'desktop') deactivate('desktop');
  }
  function onVisibilityChange() {
    if (doc?.hidden) autoPause('visibility');
  }
  function onWindowBlur() { autoPause('blur'); }
  function onPageHide() { autoPause('pagehide'); }

  doc?.addEventListener?.('keydown', onKeydown);
  doc?.addEventListener?.('visibilitychange', onVisibilityChange);
  win?.addEventListener?.('blur', onWindowBlur);
  win?.addEventListener?.('pagehide', onPageHide);
  toggleButton?.addEventListener?.('click', onToggleClick);
  resumeButton?.addEventListener?.('click', onResumeClick);
  restartButton?.addEventListener?.('click', onRestartClick);
  dialog?.addEventListener?.('cancel', onDialogCancel);
  dialog?.addEventListener?.('close', onDialogClose);
  if (config.audioControls) registerAudioControls(config.audioControls);
  // Apply the persisted setting immediately, before any audio context unlocks.
  applyAudio();
  syncAudioControls();
  syncToggle();

  function destroy() {
    doc?.removeEventListener?.('keydown', onKeydown);
    doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
    win?.removeEventListener?.('blur', onWindowBlur);
    win?.removeEventListener?.('pagehide', onPageHide);
    toggleButton?.removeEventListener?.('click', onToggleClick);
    resumeButton?.removeEventListener?.('click', onResumeClick);
    restartButton?.removeEventListener?.('click', onRestartClick);
    dialog?.removeEventListener?.('cancel', onDialogCancel);
    dialog?.removeEventListener?.('close', onDialogClose);
  }

  return {
    get paused() { return state.paused; },
    get surface() { return state.surface; },
    get reason() { return state.reason; },
    get auto() { return state.auto; },
    get preferences() { return { ...state.prefs }; },
    get touchMode() { return touchMode; },
    pause, resume, toggle, restart,
    touchOpened, touchClosed,
    autoPause, canAutoPause, pollGamepad, syncGamepadBaseline,
    setVolume, setMuted, setFeedback, registerAudioControls,
    readSummary: () => {
      const mode = root?.querySelector?.('.event-modes button[aria-pressed="true"]')
        ?? doc?.querySelector?.('.event-modes button[aria-pressed="true"]');
      const vehicle = root?.querySelector?.('.drive-vehicle') ?? doc?.querySelector?.('.drive-vehicle');
      const course = root?.querySelector?.('.drive-course') ?? doc?.querySelector?.('.drive-course');
      return {
        mode: (mode?.textContent || '').trim() || 'Race',
        vehicle: selectedLabel(vehicle) || 'Current car',
        course: selectedLabel(course) || 'Current course',
      };
    },
    destroy,
  };
}

function makeAudioControls(doc) {
  const element = doc.createElement('div');
  element.className = 'race-audio-controls';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Sound');
  element.innerHTML = `
    <label class="race-audio-volume">
      <span>Volume</span>
      <input type="range" class="race-volume" min="0" max="100" step="1" value="100" aria-label="Master volume">
      <output class="race-volume-value">100%</output>
    </label>
    <label class="race-audio-mute">
      <input type="checkbox" class="race-mute" role="switch">
      <span>Mute</span>
    </label>
    <div class="race-feedback-controls" role="group" aria-label="Feedback levels">
      ${[['engine','Engine'],['effects','Effects'],['wind','Wind'],['motion','Motion']].map(([key,label])=>`
        <label class="race-feedback-level"><span>${label}</span>
          <input type="range" class="race-level-${key}" min="0" max="100" step="1" value="${key==='motion'?70:100}" aria-label="${label} level">
          <output class="race-level-${key}-value">${key==='motion'?70:100}%</output>
        </label>`).join('')}
    </div>`;
  const levels={},outputs={};
  for(const key of ['engine','effects','wind','motion']){
    levels[key]=element.querySelector('.race-level-'+key);
    outputs[key]=element.querySelector('.race-level-'+key+'-value');
  }
  return {
    element,
    slider: element.querySelector('.race-volume'),
    output: element.querySelector('.race-volume-value'),
    mute: element.querySelector('.race-mute'),
    levels,outputs,
  };
}

export function mountRacePause({ viewer, root, touch = null, touchMenu = null, garage = null, resetButton = null } = {}) {
  const doc = root?.ownerDocument ?? document;
  const win = doc.defaultView ?? window;
  const touchMode = Boolean(touch) || Boolean(doc.body?.classList?.contains?.('race-touch'));
  const storage = resolveStorage(win);
  const menu = touchMenu ?? doc.querySelector('#touch-menu') ?? null;
  const audioControls = [];

  let toggleButton = null;
  let dialog = null;
  let resumeButton = null;
  let restartButton = null;
  let summary = null;

  if (!touchMode) {
    const tools = doc.querySelector('.race-header .race-tools') ?? doc.querySelector('.race-tools');
    if (tools && !tools.querySelector('.race-pause-toggle')) {
      toggleButton = doc.createElement('button');
      toggleButton.type = 'button';
      toggleButton.id = 'race-pause-toggle';
      toggleButton.className = 'race-pause-toggle';
      toggleButton.setAttribute('aria-haspopup', 'dialog');
      toggleButton.setAttribute('aria-controls', 'race-pause');
      toggleButton.setAttribute('aria-expanded', 'false');
      toggleButton.setAttribute('aria-label', 'Pause race (P)');
      toggleButton.title = 'Pause (P)';
      toggleButton.innerHTML = '<i aria-hidden="true"></i><span>Pause</span><kbd aria-hidden="true">P</kbd>';
      const garageButton = tools.querySelector('#open-garage');
      if (garageButton?.before) garageButton.before(toggleButton);
      else tools.append(toggleButton);
    }

    if (!doc.querySelector('#race-pause')) {
      dialog = doc.createElement('dialog');
      dialog.id = 'race-pause';
      dialog.className = 'race-pause-dialog';
      dialog.setAttribute('aria-labelledby', 'race-pause-title');
      dialog.innerHTML = `
        <div class="race-pause-card">
          <div class="race-pause-head">
            <p class="race-pause-kicker">Motor Club</p>
            <h2 id="race-pause-title">Paused</h2>
            <dl class="race-pause-summary">
              <div><dt>Mode</dt><dd data-pause-mode>Race</dd></div>
              <div><dt>Course</dt><dd data-pause-course>Current course</dd></div>
              <div><dt>Car</dt><dd data-pause-vehicle>Current car</dd></div>
            </dl>
          </div>
          <div class="race-pause-actions">
            <button type="button" class="race-pause-resume" autofocus>Resume</button>
            <button type="button" class="race-pause-restart" title="Restart current mode, car and course">Restart</button>
          </div>
          <div class="race-pause-sound" data-pause-sound></div>
          <p class="race-pause-hint"><kbd>P</kbd> or <kbd>Esc</kbd> to resume · Start on a controller</p>
        </div>`;
      (doc.body ?? root)?.append(dialog);
      resumeButton = dialog.querySelector('.race-pause-resume');
      restartButton = dialog.querySelector('.race-pause-restart');
      summary = {
        mode: dialog.querySelector('[data-pause-mode]'),
        course: dialog.querySelector('[data-pause-course]'),
        vehicle: dialog.querySelector('[data-pause-vehicle]'),
      };
      const sound = dialog.querySelector('[data-pause-sound]');
      const controls = makeAudioControls(doc);
      sound?.append(controls.element);
      audioControls.push(controls);
    }
  }

  if (menu) {
    const controls = makeAudioControls(doc);
    const guide = menu.querySelector('.touch-guide');
    if (guide?.before) guide.before(controls.element);
    else menu.append(controls.element);
    audioControls.push(controls);
  }

  return createPauseController({
    viewer, doc, win, root,
    dialog, toggleButton, resumeButton, restartButton,
    touch, touchMenu: menu,
    garage,
    resetButton: resetButton ?? root?.querySelector?.('.drive-reset') ?? doc.querySelector('.drive-reset'),
    storage,
    isTouch: touchMode,
    summary,
    audioControls,
  });
}
