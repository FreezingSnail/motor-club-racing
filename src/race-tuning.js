// Setup, assists and race HUD widgets for Motor Club. Data lives in
// race-setup.js / race-dynamics.js; this module only renders drafts and
// forwards explicit Apply actions to the shared dynamics instance.
import {
  TUNE_FIELDS, tunePreset, sanitizeTune, defaultAids, sanitizeAids,
} from './race-setup.js';
import { handlingProfile } from './driving.js';

const TUNE_PRESET_DEFS = [
  ['factory', 'Factory'],
  ['attack', 'Time Attack'],
  ['drift', 'Drift'],
  ['rally', 'Rally'],
];
const AID_PRESET_DEFS = [
  ['auto', 'Sport'],
  ['minimal', 'Simulation'],
  ['drift', 'Arcade'],
];
const AID_ORDER = ['abs', 'traction', 'stability', 'steering', 'counter', 'drift', 'momentum'];
const GEARBOX_KEY = 'automatic';
const AID_INFO = {
  abs: ['ABS', 'Modulates brakes to avoid locking a wheel.'],
  traction: ['Traction control', 'Reduces drive when a driven wheel spins up.'],
  stability: ['Stability control', 'Damps yaw slip before the car rotates.'],
  steering: ['Steering assist', 'Shapes lock and return for easier control.'],
  counter: ['Countersteer assist', 'Helps catch the tail when it steps out.'],
  drift: ['Drift controller', 'Holds a target slide angle. Sport uses it only in Drift events. Custom follows this switch.'],
  momentum: ['Momentum aid', 'Reduces speed loss while sliding.'],
  automatic: ['Automatic gears', 'Works with every preset. Switch off to shift with Q / E, LB / Y or the touch buttons.'],
};
const FIELD_HINTS = {
  ride: 'Height offset in mm. Positive values raise the centre of gravity.',
};
const COMPOUNDS = [
  ['slick', 'Slick'],
  ['road', 'Road'],
  ['gravel', 'Gravel'],
  ['snow', 'Snow'],
];
const MODE_LABELS = { auto: 'Sport', minimal: 'Simulation', drift: 'Arcade', custom: 'Custom' };

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function decimalsForStep(step) {
  const text = String(step ?? 1);
  if (text.includes('e-')) return Math.min(6, Number(text.split('e-')[1]) || 0);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

function trimNumber(value, minDecimals, maxDecimals) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const places = Math.max(minDecimals, maxDecimals);
  let text = number.toFixed(places);
  let decimals = places;
  while (decimals > minDecimals && text.endsWith('0')) {
    text = text.slice(0, -1);
    decimals--;
  }
  if (text.endsWith('.') && decimals >= minDecimals) text = text.slice(0, -1);
  if (/^-0(?:\.0+)?$/.test(text)) text = text.slice(1);
  return text;
}

function formatFieldValue(field, value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const stepDecimals = decimalsForStep(field.step);
  if (field.key === 'balance' || field.key === 'brakeBias') {
    return Math.round(number * 100) + '% front';
  }
  if (field.key === 'diff' || field.key === 'coast') {
    return Math.round(number * 100) + '% lock';
  }
  if (field.key === 'frontAero' || field.key === 'rearAero') {
    return (number * 100).toFixed(1) + '%';
  }
  if (field.key === 'ride') {
    return Math.round(number * 1000) + ' mm';
  }
  if (field.key === 'psi') {
    return trimNumber(number, 0, 1) + ' psi';
  }
  const text = trimNumber(number, stepDecimals, Math.max(stepDecimals, 4));
  const unit = field.unit === 'x' ? '×' : String(field.unit ?? '');
  if (!unit) return text;
  return ['°', '%', '×'].includes(unit) ? text + unit : text + ' ' + unit;
}

function formatGearValue(value) {
  return trimNumber(value, 2, 2) + '×';
}

function settingsFor(dynamics, id) {
  try {
    const settings = dynamics?.settings?.(id);
    if (settings && typeof settings === 'object') return settings;
  } catch { /* Fall through to the local shape. */ }
  return { mode: 'auto', tune: {}, aids: {} };
}

function sanitizeTuneSafe(id, raw) {
  if (!raw || typeof raw !== 'object') return null;
  try {
    const clean = sanitizeTune(id, clone(raw));
    return clean && typeof clean === 'object' ? clone(clean) : clone(raw);
  } catch { return clone(raw); }
}

function sanitizeAidsSafe(raw) {
  if (!raw || typeof raw !== 'object') return {};
  try {
    const clean = sanitizeAids(clone(raw));
    return clean && typeof clean === 'object' ? clone(clean) : clone(raw);
  } catch { return clone(raw); }
}

function sameAids(a, b) {
  if (!a || !b) return false;
  return AID_ORDER.every(key => Boolean(a[key]) === Boolean(b[key]));
}

function sameNumber(a, b) {
  const left = Number(a);
  const right = Number(b);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return String(a) === String(b);
  return Math.abs(left - right) <= 1e-9;
}

function sameTune(a, b) {
  if (!a || !b) return false;
  if (String(a.compound ?? '') !== String(b.compound ?? '')) return false;
  const gearsA = Array.isArray(a.gears) ? a.gears : [];
  const gearsB = Array.isArray(b.gears) ? b.gears : [];
  if (gearsA.length !== gearsB.length) return false;
  for (let i = 0; i < gearsA.length; i++) {
    if (!sameNumber(gearsA[i], gearsB[i])) return false;
  }
  const keys = new Set(TUNE_FIELDS.map(field => field.key));
  for (const source of [a, b]) {
    for (const key of Object.keys(source)) {
      if (key !== 'gears' && key !== 'compound') keys.add(key);
    }
  }
  for (const key of keys) {
    if (!sameNumber(a[key], b[key])) return false;
  }
  return true;
}

function selectionName(vehicles, id) {
  if (!vehicles) return id || '';
  const options = vehicles.options ? Array.from(vehicles.options) : [];
  return options.find(option => option.value === id)?.textContent ?? id;
}

function vehicleHasSetup(id) {
  if (!id) return false;
  try { return handlingProfile(id)?.frontPower !== undefined; } catch { return false; }
}

// ---------------------------------------------------------------------------
// Garage: Overview / Setup / Assists tabs, shared by the existing vehicle list.

export function createGarageTuning({ dialog, dynamics, vehicles, onApply }) {
  if (!dialog || !dynamics) return null;
  const detail = dialog.querySelector('.garage-detail');
  if (!detail) return null;

  const overviewNodes = ['.garage-stage', '.garage-specs', '.garage-ratings', '.garage-start']
    .map(selector => dialog.querySelector(selector))
    .filter(Boolean);

  const tablist = make('div', 'garage-tabs');
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', 'Garage sections');
  const tabPanels = new Map();
  const tabButtons = new Map();

  function addPanel(name, label, className = '') {
    const button = make('button', null, label);
    button.type = 'button';
    button.id = 'garage-tab-' + name;
    button.dataset.tab = name;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', 'garage-panel-' + name);
    button.setAttribute('aria-selected', 'false');
    button.tabIndex = -1;
    tablist.append(button);
    tabButtons.set(name, button);

    const panel = make('section', ('garage-tab-panel ' + className).trim());
    panel.id = 'garage-panel-' + name;
    panel.dataset.panel = name;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    panel.hidden = true;
    tabPanels.set(name, panel);
    return panel;
  }

  const overviewPanel = addPanel('overview', 'Overview', 'garage-overview');
  for (const node of overviewNodes) overviewPanel.append(node);
  const setupPanel = addPanel('setup', 'Setup', 'garage-setup');
  const assistsPanel = addPanel('assists', 'Assists', 'garage-assists');

  // ---- Setup panel --------------------------------------------------------
  const setupHead = make('div', 'setup-head');
  const setupTarget = make('p', 'setup-target');
  const setupTargetName = make('b');
  setupTarget.append('Tuning for ', setupTargetName, ' ', make('span', 'setup-scope', 'saved per vehicle'));
  const setupCustom = make('span', 'setup-custom', 'Custom');
  setupCustom.hidden = true;
  setupHead.append(setupTarget, setupCustom);

  const setupPresets = make('div', 'setup-presets');
  setupPresets.setAttribute('role', 'group');
  setupPresets.setAttribute('aria-label', 'Setup presets');
  const presetButtons = new Map();
  for (const [name, label] of TUNE_PRESET_DEFS) {
    const button = make('button', null, label);
    button.type = 'button';
    button.dataset.preset = name;
    button.setAttribute('aria-pressed', 'false');
    button.title = label + ' setup for this vehicle';
    button.addEventListener('click', () => applyPreset(name));
    presetButtons.set(name, button);
    setupPresets.append(button);
  }

  const groupsHost = make('div', 'tune-groups');
  const scalarControls = [];
  const gearControls = [];
  let compoundSelect = null;

  const fieldByKey = new Map(TUNE_FIELDS.map(field => [field.key, field]));
  const groups = new Map();
  function addGroupItem(group, item) {
    const key = group || 'Chassis';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  for (const field of TUNE_FIELDS) addGroupItem(field.group, { kind: 'scalar', field });
  const gearGroup = fieldByKey.get('finalDrive')?.group || 'Gear ratios';
  for (let index = 0; index < 6; index++) addGroupItem(gearGroup, { kind: 'gear', index });
  const compoundGroup = fieldByKey.get('psi')?.group || 'Tyres';
  addGroupItem(compoundGroup, { kind: 'compound' });

  for (const [groupName, items] of groups) {
    const fieldset = make('fieldset', 'tune-group');
    fieldset.append(make('legend', null, groupName));
    const grid = make('div', 'tune-fields');
    for (const item of items) {
      if (item.kind === 'scalar') {
        const { field } = item;
        const label = make('label', 'tune-field');
        const top = make('span', 'tune-field-top');
        const output = make('output', 'tune-value');
        const input = make('input', 'tune-slider');
        input.type = 'range';
        input.id = 'tune-' + field.key;
        input.dataset.tuneKey = field.key;
        input.min = String(field.min);
        input.max = String(field.max);
        input.step = String(field.step);
        top.append(make('span', 'tune-label', field.label), output);
        label.append(top, input);
        const hint = FIELD_HINTS[field.key] ?? field.hint;
        if (hint) label.append(make('small', 'tune-hint', hint));
        input.addEventListener('input', () => {
          const tune = currentTune();
          if (!tune) return;
          tune[field.key] = Number(input.value);
          output.textContent = formatFieldValue(field, tune[field.key]);
          updatePresetState();
          clearStatus();
        });
        grid.append(label);
        scalarControls.push({ field, input, output });
      } else if (item.kind === 'gear') {
        const { index } = item;
        const label = make('label', 'tune-field');
        const top = make('span', 'tune-field-top');
        const output = make('output', 'tune-value');
        const input = make('input', 'tune-slider');
        input.type = 'range';
        input.id = 'tune-gear-' + (index + 1);
        input.dataset.tuneGear = String(index);
        input.min = '0.9';
        input.max = '1.1';
        input.step = '0.01';
        top.append(make('span', 'tune-label', 'Gear ' + (index + 1)), output);
        label.append(top, input, make('small', 'tune-hint', 'Ratio multiplier (0.90–1.10).'));
        input.addEventListener('input', () => {
          const tune = currentTune();
          if (!tune) return;
          if (!Array.isArray(tune.gears)) tune.gears = [];
          tune.gears[index] = Number(input.value);
          output.textContent = formatGearValue(tune.gears[index]);
          updatePresetState();
          clearStatus();
        });
        grid.append(label);
        gearControls.push({ index, input, output });
      } else {
        const label = make('label', 'tune-field tune-field-select');
        const top = make('span', 'tune-field-top');
        top.append(make('span', 'tune-label', 'Tire compound'));
        const select = make('select', 'tune-compound');
        select.id = 'tune-compound';
        for (const [value, text] of COMPOUNDS) {
          const option = make('option', null, text);
          option.value = value;
          select.append(option);
        }
        label.append(top, select, make('small', 'tune-hint', 'Grip and surface response.'));
        select.addEventListener('change', () => {
          const tune = currentTune();
          if (!tune) return;
          tune.compound = select.value;
          updatePresetState();
          clearStatus();
        });
        grid.append(label);
        compoundSelect = select;
      }
    }
    fieldset.append(grid);
    groupsHost.append(fieldset);
  }
  setupPanel.append(setupHead, setupPresets, groupsHost);

  // ---- Assists panel ------------------------------------------------------
  const assistsHead = make('div', 'setup-head');
  const assistsTarget = make('p', 'setup-target');
  assistsTarget.append('Driver assists ', make('span', 'setup-scope', 'shared across every vehicle'));
  const assistsCustom = make('span', 'setup-custom', 'Custom');
  assistsCustom.hidden = true;
  assistsHead.append(assistsTarget, assistsCustom);

  const aidPresets = make('div', 'aid-presets');
  aidPresets.setAttribute('role', 'group');
  aidPresets.setAttribute('aria-label', 'Assist presets');
  const aidPresetButtons = new Map();
  for (const [mode, label] of AID_PRESET_DEFS) {
    const button = make('button', null, label);
    button.type = 'button';
    button.dataset.aidPreset = mode;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => selectAidPreset(mode));
    aidPresetButtons.set(mode, button);
    aidPresets.append(button);
  }

  const scopeNote = make('p', 'setup-note');
  scopeNote.innerHTML = 'Sport helps with slides, drift boost and speed support in Drift events only. Arcade allows them in any event. Simulation turns the seven driving assists off. Custom applies the switches below independently.';

  const aidInputs = new Map();
  const gearboxGroup = make('fieldset', 'aid-group gearbox-group');
  gearboxGroup.append(make('legend', null, 'Gearbox'));

  function createAidSwitch(key) {
    const info = AID_INFO[key] || [key, ''];
    const label = make('label', 'aid-switch');
    const input = make('input');
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.dataset.aid = key;
    const text = make('span');
    text.append(make('b', null, info[0]), make('small', null, info[1]));
    label.append(input, text);
    input.addEventListener('change', () => {
      if (!aidDraft) {
        const fresh = settingsFor(dynamics, currentId);
        aidDraft = { mode: fresh.mode, aids: sanitizeAidsSafe(fresh.aids) };
      }
      aidDraft = {
        mode: key === GEARBOX_KEY ? aidDraft.mode : 'custom',
        aids: { ...aidDraft.aids, [key]: input.checked },
      };
      updateAidPresetState();
      clearStatus();
    });
    aidInputs.set(key, input);
    return label;
  }

  gearboxGroup.append(createAidSwitch(GEARBOX_KEY));
  const aidGroup = make('fieldset', 'aid-group');
  aidGroup.append(make('legend', null, 'Driving assists'));
  const aidGrid = make('div', 'aid-grid');
  for (const key of AID_ORDER) aidGrid.append(createAidSwitch(key));
  aidGroup.append(aidGrid);
  assistsPanel.append(assistsHead, aidPresets, gearboxGroup, scopeNote, aidGroup);

  // ---- Shared actions footer ---------------------------------------------
  const actions = make('div', 'tune-actions');
  actions.hidden = true;
  const status = make('output', 'tune-status');
  status.setAttribute('role', 'status');
  const cancelButton = make('button', 'tune-cancel', 'Cancel');
  cancelButton.type = 'button';
  cancelButton.title = 'Discard changes and leave settings untouched';
  cancelButton.addEventListener('click', cancelEdits);
  const applyButton = make('button', 'tune-apply', 'Apply & drive');
  applyButton.type = 'button';
  applyButton.title = 'Save setup and assists, then restart this vehicle on the current course';
  applyButton.addEventListener('click', applyEdits);
  actions.append(status, cancelButton, applyButton);

  detail.append(tablist, overviewPanel, setupPanel, assistsPanel, actions);

  // ---- State --------------------------------------------------------------
  let currentId = null;
  let activeTab = 'overview';
  let setupSupported = true;
  const tuneDrafts = new Map();
  const presetCache = new Map();
  const aidPresetCache = new Map();
  let aidDraft = null;
  let statusTimer = 0;

  function currentTune() {
    return currentId ? tuneDrafts.get(currentId) ?? null : null;
  }

  function presetFor(id, name) {
    if (!presetCache.has(id)) presetCache.set(id, {});
    const cache = presetCache.get(id);
    if (!cache[name]) {
      try {
        cache[name] = sanitizeTuneSafe(id, tunePreset(id, name));
      } catch { cache[name] = null; }
    }
    return cache[name] ? clone(cache[name]) : null;
  }

  function aidPresetFor(mode) {
    if (!aidPresetCache.has(mode)) {
      try {
        aidPresetCache.set(mode, sanitizeAidsSafe(defaultAids(mode)));
      } catch { aidPresetCache.set(mode, null); }
    }
    return aidPresetCache.get(mode) ? clone(aidPresetCache.get(mode)) : null;
  }

  function updatePresetState() {
    const tune = currentTune();
    let matched = false;
    for (const [name] of TUNE_PRESET_DEFS) {
      const preset = currentId ? presetFor(currentId, name) : null;
      const active = Boolean(tune && preset && sameTune(tune, preset));
      presetButtons.get(name).setAttribute('aria-pressed', String(active));
      if (active) matched = true;
    }
    setupCustom.hidden = !tune || matched;
  }

  function updateAidPresetState() {
    if (!aidDraft) return;
    let matched = false;
    for (const [mode] of AID_PRESET_DEFS) {
      const preset = aidPresetFor(mode);
      const active = aidDraft.mode === mode && Boolean(preset && sameAids(aidDraft.aids, preset));
      aidPresetButtons.get(mode).setAttribute('aria-pressed', String(active));
      if (active) matched = true;
    }
    assistsCustom.hidden = matched;
  }

  function syncControls() {
    const tune = currentTune();
    if (tune) {
      for (const { field, input, output } of scalarControls) {
        const value = Number(tune[field.key]);
        if (Number.isFinite(value)) input.value = String(value);
        output.textContent = formatFieldValue(field, tune[field.key]);
      }
      for (const { index, input, output } of gearControls) {
        const value = Array.isArray(tune.gears) ? Number(tune.gears[index]) : NaN;
        if (Number.isFinite(value)) input.value = String(value);
        output.textContent = formatGearValue(value);
      }
      if (compoundSelect) compoundSelect.value = String(tune.compound ?? 'slick');
      updatePresetState();
    }
    if (aidDraft) {
      for (const [key, input] of aidInputs) input.checked = Boolean(aidDraft.aids?.[key]);
      updateAidPresetState();
    }
  }

  function clearStatus() {
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = 0; }
    if (status.textContent) status.textContent = '';
  }

  function setStatus(message) {
    clearStatus();
    status.textContent = message;
    if (message) statusTimer = setTimeout(() => {
      statusTimer = 0;
      if (status.textContent === message) status.textContent = '';
    }, 4000);
  }

  function showTab(name, focus = false) {
    if (!setupSupported && name !== 'overview') name = 'overview';
    activeTab = name;
    for (const [tab, button] of tabButtons) {
      const active = tab === name;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      if (active && focus) button.focus();
    }
    for (const [tab, panel] of tabPanels) panel.hidden = tab !== name;
    actions.hidden = name === 'overview' || !setupSupported;
    if (name !== 'overview') syncControls();
  }

  function showContent(name) {
    if (!tabButtons.has(name)) return;
    showTab(name);
  }

  function applyPreset(name) {
    if (!currentId) return;
    const preset = presetFor(currentId, name);
    if (!preset) return;
    tuneDrafts.set(currentId, sanitizeTuneSafe(currentId, preset) || preset);
    syncControls();
    clearStatus();
  }

  function selectAidPreset(mode) {
    const preset = aidPresetFor(mode);
    if (!preset) return;
    const automatic = aidDraft?.aids?.automatic !== false;
    aidDraft = { mode, aids: { ...preset, automatic } };
    syncControls();
    clearStatus();
  }

  function cancelEdits() {
    clearStatus();
    const id = currentId;
    tuneDrafts.clear();
    aidDraft = null;
    if (id) {
      const fresh = settingsFor(dynamics, id);
      tuneDrafts.set(id, clone(fresh.tune ?? {}));
      aidDraft = { mode: fresh.mode, aids: sanitizeAidsSafe(fresh.aids) };
    }
    showTab('overview');
  }

  function applyEdits() {
    if (!currentId) return;
    try {
      const tune = sanitizeTuneSafe(currentId, currentTune());
      const aids = sanitizeAidsSafe(aidDraft?.aids);
      const mode = aidDraft?.mode ?? 'custom';
      if (!tune) throw new Error('setup is unavailable');
      const saved = dynamics.save(currentId, { mode, tune, aids });
      if (saved && typeof saved === 'object') {
        tuneDrafts.set(currentId, clone(saved.tune ?? tune));
        aidDraft = { mode: saved.mode ?? mode, aids: sanitizeAidsSafe(saved.aids ?? aids) };
      }
      clearStatus();
      if (typeof onApply === 'function') onApply(currentId);
    } catch (error) {
      setStatus('Could not save setup. Check the values and try again.');
    }
  }

  function selectVehicle(id, hasSetup = vehicleHasSetup(id)) {
    if (!id) return;
    setupSupported = Boolean(hasSetup);
    const setupTab = tabButtons.get('setup');
    const assistsTab = tabButtons.get('assists');
    if (setupTab) setupTab.hidden = !setupSupported;
    if (assistsTab) assistsTab.hidden = !setupSupported;
    tablist.hidden = !setupSupported;
    if (!setupSupported) {
      currentId = null;
      clearStatus();
      showTab('overview');
      return;
    }
    currentId = id;
    if (!tuneDrafts.has(id)) {
      const fresh = settingsFor(dynamics, id);
      tuneDrafts.set(id, clone(fresh.tune ?? {}));
    }
    if (!aidDraft) {
      const fresh = settingsFor(dynamics, id);
      aidDraft = { mode: fresh.mode, aids: sanitizeAidsSafe(fresh.aids) };
    }
    setupTargetName.textContent = selectionName(vehicles, id);
    clearStatus();
    syncControls();
  }

  function close() {
    clearStatus();
    tuneDrafts.clear();
    aidDraft = null;
    currentId = null;
    showTab('overview');
  }

  // ---- Wiring -------------------------------------------------------------
  for (const [name, button] of tabButtons) {
    button.addEventListener('click', () => { clearStatus(); showTab(name); });
  }
  tablist.addEventListener('keydown', event => {
    if (!setupSupported) return;
    const tabs = Array.from(tabButtons.values()).filter(button => !button.hidden);
    const index = tabs.indexOf(document.activeElement);
    if (index < 0) return;
    let next = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    const tab = tabs[next];
    showTab(tab.dataset.tab, true);
  });
  showContent('overview');

  return {
    selectVehicle,
    close,
    apply: applyEdits,
    cancel: cancelEdits,
    get activeTab() { return activeTab; },
  };
}

// ---------------------------------------------------------------------------
// Race HUD: live telemetry, shift light, touch shift buttons and gamepad haptics.

const HAPTIC_EFFECTS = {
  curb: { duration: 55, weak: 0.16, strong: 0.24 },
  landing: { duration: 95, weak: 0.20, strong: 0.32 },
  traction: { duration: 45, weak: 0.13, strong: 0.20 },
};

function telemetryFraction(value, digits = 1) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(digits) : '—';
}

function telemetryDegrees(radians) {
  const number = Number(radians);
  return Number.isFinite(number) ? (number * 180 / Math.PI).toFixed(1) + '°' : '—';
}

function telemetryWheelList(values, formatter) {
  if (!Array.isArray(values)) return '—';
  return ['FL', 'FR', 'RL', 'RR'].map((label, index) => label + ' ' + formatter(values[index])).join(' · ');
}

function telemetryLines(t) {
  const setup = t.setup;
  const chassis = t.chassis;
  const tires = t.tires;

  let gearText = '—';
  if (Number.isFinite(Number(t.gear))) {
    const gear = Number(t.gear);
    gearText = gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear);
  }
  const rpm = Number(t.rpm);
  const limit = Number(t.rpmLimit);
  const rpmText = Number.isFinite(rpm)
    ? Math.round(rpm) + (Number.isFinite(limit) && limit > 0 ? ' / ' + Math.round(limit) : '') + ' rpm'
    : '—';
  const mode = setup?.mode ?? t.assistMode;
  const modeText = MODE_LABELS[mode] ?? (mode ? String(mode) : '—');
  const drive = 'Gear ' + gearText + ' · ' + rpmText + ' · ' + modeText;

  const loads = chassis && Array.isArray(chassis.loads)
    ? telemetryWheelList(chassis.loads, value => telemetryFraction(value, 1)) + ' m/s²'
    : '—';

  const alphaFront = telemetryDegrees(tires?.alphaFront);
  const alphaRear = telemetryDegrees(tires?.alphaRear);
  const slips = tires && Array.isArray(tires.slips)
    ? tires.slips.map(value => telemetryFraction(value, 2)).join(' ')
    : '—';
  const slip = 'αF ' + alphaFront + ' · αR ' + alphaRear + ' · slips ' + slips;

  const travel = chassis && Array.isArray(chassis.compression)
    ? telemetryWheelList(chassis.compression, value => telemetryFraction(Number(value) * 100, 1)) + ' cm' +
      ' · roll ' + telemetryDegrees(chassis.roll) +
      ' pitch ' + telemetryDegrees(chassis.pitch) +
      ' heave ' + telemetryFraction(Number(chassis.heave) * 100, 1) + ' cm'
    : '—';

  const abs = tires?.absActive;
  const tc = tires?.tcActive;
  const handbrake = Number(t.handbrakeBlend);
  const interventions = 'ABS ' + (abs === undefined ? '—' : abs ? 'on' : 'off') +
    ' · TC ' + (tc === undefined ? '—' : tc ? 'on' : 'off') +
    ' · handbrake ' + (Number.isFinite(handbrake) ? Math.round(handbrake * 100) + '%' : '—');

  const aero = chassis
    ? 'Downforce ' + telemetryFraction(chassis.downforce, 1) + ' m/s²' +
      (setup && Number.isFinite(Number(setup.drag)) ? ' · drag ' + telemetryFraction(setup.drag, 3) : '')
    : '—';

  const psi = Number(t.boostPsi);
  const maxPsi = Number(t.boostMaxPsi);
  const boostNorm = Number(t.boost);
  const boostText = Number.isFinite(psi)
    ? (psi >= 0 ? '+' : '') + psi.toFixed(1) + ' psi' +
      (Number.isFinite(maxPsi) && maxPsi > 0 ? ' / +' + maxPsi.toFixed(1) : '') +
      ' · ' + (Number(t.antiLag) > .08 ? 'anti-lag' : Number(t.turboSize) > 1.05 ? 'big turbo' : Number(t.turboSize) < .95 ? 'small turbo' : 'boost ' + Math.round(Math.max(0, boostNorm || 0) * 100) + '%')
    : '—';

  return { drive, loads, slip, travel, interventions, aero, boost: boostText };
}

export function mountRaceHud({ viewer, race, dynamics, vehicleSelect, touch }) {
  if (!race || !viewer) return { update() {} };

  const tach = race.querySelector('.drive-tach');
  const tachGear = tach?.querySelector('b') ?? null;
  const panel = race.querySelector('.race-panel');
  const details = panel?.querySelector('details') ?? null;
  const touchMenu = race.querySelector('#touch-menu');
  const telemetryRefs = {};

  if (details) {
    const wrap = make('div', 'setup-telemetry');
    const grid = make('dl', 'telemetry-grid');
    for (const [key, label] of [
      ['drive', 'Drive'], ['loads', 'Wheel load'], ['slip', 'Slip'],
      ['travel', 'Travel'], ['interventions', 'Interventions'], ['aero', 'Aero'],
      ['boost', 'Boost'],
    ]) {
      const row = make('div');
      const dd = make('dd', null, '—');
      dd.dataset.telemetry = key;
      row.append(make('dt', null, label), dd);
      grid.append(row);
      telemetryRefs[key] = dd;
    }
    wrap.append(grid);
    details.append(wrap);
  }

  // Shift light beside the existing tach. Values come straight from the tach
  // DOM, so closed telemetry panels do not read the physics state.
  let shiftLight = null;
  if (tach) {
    shiftLight = make('em', 'shift-light', 'SHIFT');
    shiftLight.setAttribute('aria-hidden', 'true');
    tach.append(shiftLight);
  } else {
    const stage = race.querySelector('.driving-stage');
    if (stage) {
      shiftLight = make('span', 'shift-light shift-light-standalone', 'SHIFT');
      shiftLight.setAttribute('aria-hidden', 'true');
      stage.append(shiftLight);
    }
  }
  let shiftOn = false;
  function updateShiftLight() {
    if (!shiftLight) return;
    let on = false;
    if (tach) {
      const rev = parseFloat(tach.style.getPropertyValue('--rev'));
      const gearText = tachGear?.textContent ?? '';
      const gear = gearText === 'R' ? -1 : parseInt(gearText, 10);
      on = Number.isFinite(rev) && rev >= 0.88 && Number.isFinite(gear) && gear > 0;
    }
    if (on !== shiftOn) {
      shiftOn = on;
      shiftLight.classList.toggle('on', on);
    }
  }

  // Manual touch shifts, placed above the pedals in the touch control layer.
  const touchControls = race.querySelector('.touch-controls');
  let shiftWrap = null;
  if (touchControls) {
    shiftWrap = make('div', 'touch-shift');
    shiftWrap.hidden = true;
    for (const [direction, label, glyph] of [[-1, 'Shift down', '−'], [1, 'Shift up', '+']]) {
      const button = make('button', null, glyph);
      button.type = 'button';
      button.dataset.shift = String(direction);
      button.setAttribute('aria-label', label);
      button.title = label;
      let pressed = false;
      const release = () => {
        if (!pressed) return;
        pressed = false;
        button.classList.remove('pressed');
      };
      const trigger = () => {
        if (typeof viewer.shiftGear === 'function') {
          try { viewer.shiftGear(direction); } catch { /* Manual shifting is optional. */ }
        }
        viewer.canvas?.focus?.({ preventScroll: true });
      };
      button.addEventListener('pointerdown', event => {
        if (event.button !== undefined && event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        try { button.setPointerCapture?.(event.pointerId); } catch { /* Optional capture. */ }
        pressed = true;
        button.classList.add('pressed');
        trigger();
      });
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
      button.addEventListener('click', event => {
        // Keyboard activation (Enter/Space) uses click; pointer presses act on pointerdown.
        if (event.detail !== 0) return;
        event.preventDefault();
        trigger();
      });
      button.addEventListener('contextmenu', event => event.preventDefault());
      shiftWrap.append(button);
    }
    touchControls.append(shiftWrap);
  }

  let manual = false;
  function readManual() {
    try {
      const id = vehicleSelect?.value;
      if (!id || !vehicleHasSetup(id) || typeof dynamics?.settings !== 'function') return false;
      const settings = dynamics.settings(id);
      return settings?.aids?.automatic === false;
    } catch { return false; }
  }
  function refreshManual() {
    manual = readManual();
    if (shiftWrap) shiftWrap.hidden = !manual;
  }
  refreshManual();
  vehicleSelect?.addEventListener('change', refreshManual);
  race.addEventListener('change', refreshManual);

  // Gamepad haptics: discover a pad only on connect or first user input, never
  // on load. Pulses are emitted on rising edges with cooldowns and fail quietly.
  let hapticIndex = null;
  let hapticsOff = false;
  let hapticPrimed = false;
  let hapticState = null;
  let lastHapticAt = -1e9;
  let lastPulseAt = -1e9;
  const pulseCooldown = { curb: -1e9, landing: -1e9, traction: -1e9 };

  function discoverHaptics() {
    if (hapticsOff) return;
    try {
      const pads = navigator.getGamepads?.();
      if (!pads) return;
      for (const pad of pads) {
        if (pad?.connected && pad.vibrationActuator && typeof pad.vibrationActuator.playEffect === 'function') {
          hapticIndex = pad.index;
          return;
        }
      }
    } catch { /* No gamepad API. */ }
  }
  function onGamepadConnected(event) {
    const pad = event.gamepad;
    if (pad?.vibrationActuator && typeof pad.vibrationActuator.playEffect === 'function') {
      hapticIndex = pad.index;
    }
  }
  function onGamepadDisconnected(event) {
    if (event.gamepad?.index === hapticIndex) {
      hapticIndex = null;
      hapticPrimed = false;
      hapticState = null;
    }
  }
  window.addEventListener('gamepadconnected', onGamepadConnected);
  window.addEventListener('gamepaddisconnected', onGamepadDisconnected);
  window.addEventListener('pointerdown', discoverHaptics, { once: true, passive: true });
  window.addEventListener('keydown', discoverHaptics, { once: true });

  function hapticSnapshot(t) {
    return {
      resetCount: Number.isFinite(Number(t.resetCount)) ? Number(t.resetCount) : 0,
      airborne: Boolean(t.airborne),
      curb: Number.isFinite(Number(t.curbHit)) ? Number(t.curbHit) : 0,
      traction: Boolean(t.tires?.tcActive),
      speed: Number.isFinite(Number(t.speed)) ? Number(t.speed) : 0,
      finished: Boolean(t.finished),
    };
  }

  function sendPulse(kind, now) {
    if (hapticsOff || hapticIndex === null) return;
    if (now - lastPulseAt < 90 || now - (pulseCooldown[kind] ?? -1e9) < 180) return;
    let pad = null;
    try {
      pad = navigator.getGamepads?.()?.[hapticIndex] ?? null;
    } catch { return; }
    const actuator = pad?.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== 'function') return;
    const effect = HAPTIC_EFFECTS[kind];
    if (!effect) return;
    try {
      const result = actuator.playEffect('dual-rumble', {
        startDelay: 0, duration: effect.duration,
        weakMagnitude: effect.weak, strongMagnitude: effect.strong,
      });
      if (result && typeof result.catch === 'function') result.catch(() => { hapticsOff = true; });
    } catch { hapticsOff = true; }
    lastPulseAt = now;
    pulseCooldown[kind] = now;
  }

  function updateHaptics(t, now, previousSampleAt) {
    const current = hapticSnapshot(t);
    const gap = now - previousSampleAt;
    if (!hapticPrimed || gap > 450 || !hapticState || current.resetCount !== hapticState.resetCount) {
      hapticState = current;
      hapticPrimed = true;
      return;
    }
    if (current.finished) {
      hapticState = current;
      return;
    }
    if (current.curb > 0 && (hapticState.curb <= 0 || current.curb > hapticState.curb + 0.04)) {
      sendPulse('curb', now);
    }
    if (hapticState.airborne && !current.airborne && current.speed > 1.5) {
      sendPulse('landing', now);
    }
    if (current.traction && !hapticState.traction) {
      sendPulse('traction', now);
    }
    hapticState = current;
  }

  function panelReadable() {
    if (!details || !panel || panel.hidden || !details.open) return false;
    const hostDialog = panel.closest?.('dialog');
    if (hostDialog && !hostDialog.open) return false;
    if (race.classList.contains('in-cabin')) return Boolean(touchMenu?.open);
    return true;
  }

  function renderTelemetry(t) {
    const lines = telemetryLines(t);
    for (const [key, text] of Object.entries(lines)) {
      const element = telemetryRefs[key];
      if (element && element.textContent !== text) element.textContent = text;
    }
  }

  let lastPanelAt = -1e9;
  function update(now) {
    updateShiftLight();

    const hapticsActive = null !== hapticIndex && !hapticsOff && !document.hidden;
    const panelActive = panelReadable();
    const hapticDue = hapticsActive && now - lastHapticAt >= 70;
    const panelDue = panelActive && now - lastPanelAt >= 125;
    if (!hapticDue && !panelDue) return;

    const previousHapticAt = lastHapticAt;
    if (hapticDue) lastHapticAt = now;
    if (panelDue) lastPanelAt = now;
    const telemetry = viewer.telemetry?.();
    if (!telemetry) return;
    if (hapticDue) updateHaptics(telemetry, now, previousHapticAt);
    if (panelDue) renderTelemetry(telemetry);
  }

  return { update, refresh: refreshManual };
}
