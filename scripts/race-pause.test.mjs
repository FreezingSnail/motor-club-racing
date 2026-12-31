import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_STORAGE_KEYS, audioGain, createPauseController,
  readAudioPreferences, writeAudioPreferences,
} from '../src/race-pause.js';

class FakeTarget {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (list) this.listeners.set(type, list.filter(entry => entry !== fn));
  }
  dispatch(type, event = {}) {
    const value = {
      type, target: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      ...event,
    };
    for (const fn of [...(this.listeners.get(type) || [])]) fn(value);
    return value;
  }
}

class FakeInput extends FakeTarget {
  constructor(value) { super(); this.value = value; this.checked = Boolean(value); }
}

class FakeButton extends FakeTarget {
  constructor() {
    super();
    this.attrs = {};
    this.focused = 0;
    this.className = '';
    this.classList = { toggle() {} };
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name]; }
  focus() { this.focused++; }
}

class FakeDialog extends FakeTarget {
  constructor() {
    super();
    this.open = false;
    this.attrs = {};
    this.showCount = 0;
    this.closeCount = 0;
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  showModal() { if (this.open) throw new Error('dialog already open'); this.open = true; this.showCount++; }
  close() { if (!this.open) return; this.open = false; this.closeCount++; this.dispatch('close'); }
}

class FakeStorage {
  constructor(values = {}) { this.values = new Map(Object.entries(values)); }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
}

function keydown(doc, key, extra = {}) {
  let prevented = false;
  const event = {
    key, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
    target: doc, preventDefault() { prevented = true; },
    ...extra,
  };
  doc.dispatch('keydown', event);
  return prevented;
}

function setup({ touchMode = false, storage = new FakeStorage(), phase = 'countdown', mode = 'Drift', reducedMotion = false } = {}) {
  const viewer = {
    paused: false,
    pausedCalls: [],
    volumeCalls: [],
    feedbackCalls: [],
    canvas: { focused: 0, focus() { this.focused++; } },
    eventSnapshot: () => ({ phase: state.phase }),
    setPaused(value) { this.paused = value; this.pausedCalls.push(value); },
    setMasterVolume(value) { this.lastVolume = value; this.volumeCalls.push(value); },
    setFeedbackSettings(value) { this.lastFeedback = value; this.feedbackCalls.push(value); },
  };
  const state = { phase, mode, vehicle: 'The Roadliner', course: 'Portside Circuit' };
  const pad = { connected: true, buttons: Array.from({ length: 10 }, () => ({ pressed: false })) };
  state.pad = pad;
  const win = new FakeTarget();
  win.navigator = {
    vibrateCalls: 0,
    vibrated: null,
    vibrate(value) { this.vibrated = value; this.vibrateCalls++; },
    getGamepads: () => [pad],
  };
  win.matchMedia = () => ({ matches: reducedMotion });
  const doc = new FakeTarget();
  doc.hidden = false;
  doc.dialogs = [];
  doc.body = { classList: { value: false, toggle(name, on) { if (name === 'race-paused') this.value = Boolean(on); } } };
  doc.querySelectorAll = selector => selector === 'dialog[open]' ? doc.dialogs.filter(dialog => dialog.open) : [];
  const garage = { open: false };
  const resetButton = { clicks: 0, click() { this.clicks++; } };
  const summary = { mode: { textContent: '' }, course: { textContent: '' }, vehicle: { textContent: '' } };
  const root = {
    querySelector(selector) {
      if (selector === '.event-modes button[aria-pressed="true"]') return { textContent: state.mode };
      if (selector === '.drive-vehicle') return { selectedOptions: [{ textContent: state.vehicle }] };
      if (selector === '.drive-course') return { selectedOptions: [{ textContent: state.course }] };
      return null;
    },
  };
  let dialog = null, toggleButton = null, resumeButton = null, restartButton = null;
  let touch = null, touchMenu = null;
  let controller;
  if (touchMode) {
    let open = false;
    touch = {
      clearCount: 0,
      openMenuCount: 0,
      closeMenuCount: 0,
      clear() { this.clearCount++; },
      openMenu() {
        this.openMenuCount++;
        if (open) return;
        open = true;
        controller.touchOpened();
      },
      closeMenu() {
        this.closeMenuCount++;
        if (!open) return;
        open = false;
        controller.touchClosed();
      },
      isOpen: () => open,
    };
    touchMenu = {
      get open() { return open; },
      close() { open = false; },
      showModal() { open = true; },
    };
  } else {
    dialog = new FakeDialog();
    toggleButton = new FakeButton();
    resumeButton = new FakeButton();
    restartButton = new FakeButton();
    doc.dialogs.push(dialog, win.otherDialog = new FakeDialog());
  }
  controller = createPauseController({
    viewer, doc, win, dialog, toggleButton, resumeButton, restartButton,
    touch, touchMenu, garage, resetButton, root, storage,
    isTouch: touchMode, summary,
  });
  return {
    viewer, state, win, doc, garage, resetButton, summary, dialog, toggleButton,
    resumeButton, restartButton, touch, touchMenu, controller, storage,
  };
}

test('volume preferences default to 100, clamp values and survive broken storage', () => {
  const defaults={ volume:100,muted:false,engine:100,effects:100,wind:100,motion:70 };
  assert.deepEqual(readAudioPreferences(new FakeStorage()), defaults);
  assert.deepEqual(readAudioPreferences(new FakeStorage({
    [AUDIO_STORAGE_KEYS.volume]: '250', [AUDIO_STORAGE_KEYS.muted]: 'true',
  })), { ...defaults, volume:100, muted:true });
  assert.deepEqual(readAudioPreferences(new FakeStorage({
    [AUDIO_STORAGE_KEYS.volume]: '-8', [AUDIO_STORAGE_KEYS.muted]: '0',
  })), { ...defaults, volume:0, muted:false });
  assert.deepEqual(readAudioPreferences(new FakeStorage({
    [AUDIO_STORAGE_KEYS.volume]: '62.4', [AUDIO_STORAGE_KEYS.muted]: 'false',
  })), { ...defaults, volume:62, muted:false });
  assert.deepEqual(readAudioPreferences(new FakeStorage({
    [AUDIO_STORAGE_KEYS.volume]: 'loud', [AUDIO_STORAGE_KEYS.muted]: 'yes',
  })), defaults);
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.deepEqual(readAudioPreferences(broken), defaults);
  assert.deepEqual(readAudioPreferences(new FakeStorage(),{reducedMotion:true}),{...defaults,motion:0});
  assert.deepEqual(writeAudioPreferences(broken, { volume: 140, muted: true }), { ...defaults,volume:100,muted:true });
  assert.equal(audioGain({ volume: 65, muted: false }), 0.65);
  assert.equal(audioGain({ volume: 65, muted: true }), 0);
  assert.equal(audioGain({ volume: 0, muted: false }), 0);
});

test('master volume applies before audio unlock, follows slider/mute and persists across mounts', () => {
  const storage = new FakeStorage();
  const first = setup({ storage });
  assert.deepEqual(first.viewer.volumeCalls, [1]);
  const slider = new FakeInput('100');
  const mute = new FakeInput(false);
  const output = { textContent: '' };
  first.controller.registerAudioControls({ slider, mute, output });
  assert.equal(slider.value, '100');
  assert.equal(output.textContent, '100%');
  assert.equal(mute.checked, false);

  slider.value = '40';
  slider.dispatch('input');
  assert.equal(first.viewer.lastVolume, 0.4);
  assert.equal(output.textContent, '40%');
  assert.equal(storage.getItem(AUDIO_STORAGE_KEYS.volume), '40');
  assert.equal(storage.getItem(AUDIO_STORAGE_KEYS.muted), '0');

  mute.checked = true;
  mute.dispatch('change');
  assert.equal(first.viewer.lastVolume, 0);
  assert.equal(storage.getItem(AUDIO_STORAGE_KEYS.muted), '1');

  const second = setup({ storage });
  assert.deepEqual(second.viewer.volumeCalls, [0]);
  assert.deepEqual(second.controller.preferences, { volume:40,muted:true,engine:100,effects:100,wind:100,motion:70 });
  const secondSlider = new FakeInput('0');
  const secondMute = new FakeInput(false);
  const secondOutput = { textContent: '' };
  second.controller.registerAudioControls({ slider: secondSlider, mute: secondMute, output: secondOutput });
  assert.equal(secondSlider.value, '40');
  assert.equal(secondMute.checked, true);
  assert.equal(secondOutput.textContent, '40%');

  // Raising the slider while muted is an explicit unmute.
  secondSlider.value = '55';
  secondSlider.dispatch('input');
  assert.deepEqual(second.controller.preferences, { volume:55,muted:false,engine:100,effects:100,wind:100,motion:70 });
  assert.equal(second.viewer.lastVolume, 0.55);
  assert.equal(secondMute.checked, false);
  assert.equal(storage.getItem(AUDIO_STORAGE_KEYS.muted), '0');

  secondMute.checked = true;
  secondMute.dispatch('change');
  secondMute.checked = false;
  secondMute.dispatch('change');
  assert.equal(second.viewer.lastVolume, 0.55);
  assert.equal(second.controller.preferences.muted, false);
});

test('feedback sliders persist as normalized engine, effects, wind and motion levels',()=>{
  const storage=new FakeStorage({[AUDIO_STORAGE_KEYS.engine]:'45',[AUDIO_STORAGE_KEYS.motion]:'0'});
  const env=setup({storage});
  assert.deepEqual(env.viewer.lastFeedback,{engine:.45,effects:1,wind:1,motion:0});
  const levels={engine:new FakeInput('100'),effects:new FakeInput('100'),wind:new FakeInput('100'),motion:new FakeInput('100')};
  const outputs=Object.fromEntries(Object.keys(levels).map(key=>[key,{textContent:''}]));
  env.controller.registerAudioControls({levels,outputs});
  assert.equal(levels.engine.value,'45');
  assert.equal(outputs.engine.textContent,'45%');
  levels.wind.value='25';levels.wind.dispatch('input');
  assert.equal(env.viewer.lastFeedback.wind,.25);
  assert.equal(storage.getItem(AUDIO_STORAGE_KEYS.wind),'25');
  levels.motion.value='150';levels.motion.dispatch('input');
  assert.equal(env.viewer.lastFeedback.motion,1);
  assert.equal(storage.getItem(AUDIO_STORAGE_KEYS.motion),'100');
});

test('keyboard and button pause toggle, guard dialogs/editing, restore focus and restart', () => {
  const env = setup({ phase: 'countdown', mode: 'Drift' });
  const { doc, viewer, controller, dialog, toggleButton, resumeButton, restartButton, resetButton, summary, win } = env;
  const other = win.otherDialog;
  doc.dialogs = [dialog, other];
  assert.equal(controller.paused, false);
  assert.equal(toggleButton.getAttribute('aria-expanded'), 'false');

  // Modifiers, repeat and editing controls never hijack input.
  assert.equal(keydown(doc, 'p', { ctrlKey: true }), false);
  assert.equal(keydown(doc, 'p', { metaKey: true }), false);
  assert.equal(keydown(doc, 'p', { altKey: true }), false);
  assert.equal(keydown(doc, 'p', { repeat: true }), false);
  assert.equal(keydown(doc, 'p', { target: { tagName: 'INPUT' } }), false);
  assert.equal(controller.paused, false);

  // Garage and unrelated modal dialogs are left alone.
  env.garage.open = true;
  assert.equal(keydown(doc, 'p'), false);
  assert.equal(keydown(doc, 'Escape'), false);
  env.garage.open = false;
  other.showModal();
  assert.equal(keydown(doc, 'p'), false);
  assert.equal(keydown(doc, 'Escape'), false);
  other.close();
  assert.equal(controller.paused, false);

  assert.equal(keydown(doc, 'P'), true);
  assert.equal(controller.paused, true);
  assert.equal(controller.surface, 'desktop');
  assert.equal(viewer.paused, true);
  assert.deepEqual(viewer.pausedCalls, [true]);
  assert.equal(dialog.open, true);
  assert.equal(dialog.showCount, 1);
  assert.equal(toggleButton.getAttribute('aria-expanded'), 'true');
  assert.equal(resumeButton.focused, 1);
  assert.equal(summary.mode.textContent, 'Drift');
  assert.equal(summary.course.textContent, 'Portside Circuit');
  assert.equal(summary.vehicle.textContent, 'The Roadliner');
  assert.equal(win.navigator.vibrated, 0);
  assert.equal(env.doc.body.classList.value, true);

  // Held P/repeat does not double-toggle; a fresh P resumes and restores focus.
  assert.equal(keydown(doc, 'p', { repeat: true }), false);
  assert.equal(controller.paused, true);
  assert.equal(keydown(doc, 'p'), true);
  assert.equal(controller.paused, false);
  assert.equal(viewer.paused, false);
  assert.deepEqual(viewer.pausedCalls, [true, false]);
  assert.equal(dialog.open, false);
  assert.equal(toggleButton.getAttribute('aria-expanded'), 'false');
  assert.ok(viewer.canvas.focused >= 1);
  assert.equal(env.doc.body.classList.value, false);

  // Escape opens and the dialog cancel action resumes.
  assert.equal(keydown(doc, 'Escape'), true);
  assert.equal(controller.paused, true);
  let prevented = false;
  dialog.dispatch('cancel', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(controller.paused, false);
  assert.equal(dialog.open, false);

  // The header button toggles and Restart resets the current race then focuses canvas.
  toggleButton.dispatch('click');
  assert.equal(controller.paused, true);
  resumeButton.dispatch('click');
  assert.equal(controller.paused, false);
  toggleButton.dispatch('click');
  assert.equal(controller.paused, true);
  restartButton.dispatch('click');
  assert.equal(controller.paused, false);
  assert.equal(viewer.paused, false);
  assert.equal(resetButton.clicks, 1);
  assert.ok(viewer.canvas.focused >= 2);

  // A dialog closed directly must still release the viewer pause.
  toggleButton.dispatch('click');
  dialog.close();
  assert.equal(controller.paused, false);
  assert.equal(viewer.paused, false);
});

test('auto-pause is limited to active countdown/running, stays paused and ignores garage/ready/finish', () => {
  for (const phase of ['ready', 'finished']) {
    const env = setup({ phase });
    env.doc.hidden = true;
    env.doc.dispatch('visibilitychange');
    env.win.dispatch('blur');
    env.win.dispatch('pagehide');
    assert.equal(env.controller.paused, false, phase);
    env.doc.hidden = false;
    env.doc.dispatch('visibilitychange');
    assert.equal(env.controller.paused, false, phase);
  }

  const env = setup({ phase: 'running' });
  const { doc, win, garage, controller, dialog, viewer, resumeButton } = env;
  garage.open = true;
  win.dispatch('blur');
  assert.equal(controller.paused, false);
  garage.open = false;

  doc.hidden = true;
  doc.dispatch('visibilitychange');
  assert.equal(controller.paused, true);
  assert.equal(controller.auto, true);
  assert.equal(controller.reason, 'visibility');
  assert.equal(dialog.open, true);
  assert.equal(viewer.paused, true);
  assert.equal(win.navigator.vibrateCalls, 1);

  // Returning to the tab does not resume implicitly.
  doc.hidden = false;
  doc.dispatch('visibilitychange');
  assert.equal(controller.paused, true);
  assert.equal(dialog.open, true);
  resumeButton.dispatch('click');
  assert.equal(controller.paused, false);

  env.state.phase = 'countdown';
  win.dispatch('blur');
  assert.equal(controller.paused, true);
  assert.equal(controller.reason, 'blur');
  resumeButton.dispatch('click');
  assert.equal(controller.paused, false);

  env.state.phase = 'running';
  win.dispatch('pagehide');
  assert.equal(controller.paused, true);
  assert.equal(controller.reason, 'pagehide');
});

test('gamepad Start button 9 is an edge toggle including while paused', () => {
  const env = setup({ phase: 'running' });
  const start = env.state.pad.buttons[9];
  let pad = env.state.pad;
  env.win.navigator.getGamepads = () => [pad];
  env.controller.pollGamepad();
  assert.equal(env.controller.paused, false);

  start.pressed = true;
  assert.equal(env.controller.pollGamepad(), true);
  assert.equal(env.controller.paused, true);
  assert.equal(env.dialog.open, true);

  // Held Start does not repeat.
  assert.equal(env.controller.pollGamepad(), false);
  assert.equal(env.controller.paused, true);
  start.pressed = false;
  env.controller.pollGamepad();
  start.pressed = true;
  assert.equal(env.controller.pollGamepad(), true);
  assert.equal(env.controller.paused, false);
  assert.equal(env.dialog.open, false);

  // Unrelated dialogs still block Start.
  start.pressed = false;
  env.controller.pollGamepad();
  env.win.otherDialog.showModal();
  start.pressed = true;
  env.controller.pollGamepad();
  assert.equal(env.controller.paused, false);
});

test('touch menu pauses/resumes through the shared controller and clears held pointers', () => {
  const env = setup({ touchMode: true, phase: 'running' });
  const { controller, touch, viewer, doc, resumeButton, dialog, toggleButton } = env;
  assert.equal(controller.touchMode, true);
  assert.equal(dialog, null);
  assert.equal(toggleButton, null);

  assert.equal(controller.pause('manual'), true);
  assert.equal(touch.openMenuCount, 1);
  assert.equal(controller.paused, true);
  assert.equal(controller.surface, 'touch');
  assert.equal(viewer.paused, true);
  assert.ok(touch.clearCount >= 1);

  assert.equal(controller.resume('button'), true);
  assert.equal(touch.closeMenuCount, 1);
  assert.equal(controller.paused, false);
  assert.equal(viewer.paused, false);
  assert.ok(viewer.canvas.focused >= 1);

  controller.touchOpened();
  assert.equal(controller.paused, true);
  controller.touchClosed();
  assert.equal(controller.paused, false);

  // Visibility blur opens the existing touch menu, keeps it open on return and
  // clears actual held pointers on the shortcut/visibility path.
  const clearsBefore = touch.clearCount;
  doc.hidden = true;
  doc.dispatch('visibilitychange');
  assert.equal(controller.paused, true);
  assert.equal(touch.openMenuCount, 2);
  assert.ok(touch.clearCount > clearsBefore);
  doc.hidden = false;
  doc.dispatch('visibilitychange');
  assert.equal(controller.paused, true);
  controller.resume('button');
  assert.equal(controller.paused, false);

  // Phone keyboard shortcuts are not a second pause surface; Start still toggles.
  assert.equal(resumeButton, null);
});

test('touch hybrids honor P and Escape outside editing/select and foreign dialogs', () => {
  const env = setup({ touchMode: true, phase: 'running' });
  const { doc, garage, controller, touch } = env;

  assert.equal(keydown(doc, 'p', { target: { tagName: 'INPUT' } }), false);
  assert.equal(keydown(doc, 'Escape', { target: { tagName: 'SELECT' } }), false);
  assert.equal(keydown(doc, 'p', { target: { tagName: 'TEXTAREA' } }), false);
  assert.equal(controller.paused, false);

  garage.open = true;
  assert.equal(keydown(doc, 'p'), false);
  assert.equal(keydown(doc, 'Escape'), false);
  garage.open = false;
  assert.equal(controller.paused, false);

  // P opens and closes the existing touch pause menu.
  assert.equal(keydown(doc, 'P'), true);
  assert.equal(controller.paused, true);
  assert.equal(controller.surface, 'touch');
  assert.equal(touch.isOpen(), true);
  assert.equal(keydown(doc, 'p'), true);
  assert.equal(controller.paused, false);
  assert.equal(touch.isOpen(), false);

  // Escape opens the touch menu, then stays native while the dialog is open so
  // the browser's cancel/close flow resumes through touchClosed().
  assert.equal(keydown(doc, 'Escape'), true);
  assert.equal(controller.paused, true);
  assert.equal(touch.isOpen(), true);
  assert.equal(keydown(doc, 'Escape'), false);
  assert.equal(controller.paused, true);

  // Editing controls inside the open dialog still ignore P and keep Escape native.
  assert.equal(keydown(doc, 'p', { target: { tagName: 'INPUT' } }), false);
  assert.equal(keydown(doc, 'Escape', { target: { tagName: 'SELECT' } }), false);
  assert.equal(controller.paused, true);
  touch.closeMenu();
  assert.equal(controller.paused, false);
  assert.equal(env.viewer.paused, false);
});

test('stale queued native close events do not unpause a rapid reopen', () => {
  const desktop = setup({ phase: 'running' });
  desktop.controller.pause('key');
  assert.equal(desktop.dialog.open, true);
  desktop.controller.resume('key');
  desktop.controller.pause('key');
  assert.equal(desktop.dialog.open, true);
  assert.equal(desktop.controller.paused, true);
  // The queued close from the first close arrives while the dialog is open.
  desktop.dialog.dispatch('close');
  assert.equal(desktop.controller.paused, true);
  assert.equal(desktop.viewer.paused, true);
  assert.equal(desktop.dialog.open, true);
  assert.equal(desktop.viewer.canvas.focused, 1);
  // A real close (dialog already closed) still releases the viewer.
  desktop.dialog.open = false;
  desktop.dialog.dispatch('close');
  assert.equal(desktop.controller.paused, false);
  assert.equal(desktop.viewer.paused, false);

  const touch = setup({ touchMode: true, phase: 'running' });
  touch.controller.pause('key');
  assert.equal(touch.touch.isOpen(), true);
  touch.controller.resume('key');
  touch.controller.pause('key');
  assert.equal(touch.touch.isOpen(), true);
  assert.equal(touch.controller.paused, true);
  // Stale native close notification while the reopened menu is still open.
  touch.controller.touchClosed();
  assert.equal(touch.controller.paused, true);
  assert.equal(touch.viewer.paused, true);
  // Closing the menu for real releases the viewer.
  touch.touch.closeMenu();
  assert.equal(touch.controller.paused, false);
  assert.equal(touch.viewer.paused, false);
});
