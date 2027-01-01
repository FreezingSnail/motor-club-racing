// Race dynamics facade for Motor Club (comfyRV-d87).
// Combines the pure setup, chassis, tire and drivetrain modules with per-car
// setup persistence, global assist selection and the Watch AI/Solo speed
// envelope. No DOM, Three.js or module-level mutable state.
import {
  defaultTune, sanitizeTune, defaultAids, sanitizeAids, AID_KEYS,
  buildSetup, surfaceFactors, setupKey,
} from './race-setup.js';
import { createChassis, stepChassis } from './race-chassis.js';
import { createTires, stepTires } from './race-tires.js';
import {
  applyDrivetrain, shiftGear, enginePropulsion, engineBrakeDemand,
  stepEngine,
} from './engine-audio.js';

const STORAGE_KEY = 'motor-club.dynamics.v1';
const LEGACY_KEYS = ['motor-club.dynamics', 'motor-club-dynamics'];
const MODES = ['auto', 'minimal', 'drift', 'custom'];
const LEGACY_MODES = { sport: 'auto', arcade: 'drift', simulation: 'minimal', expert: 'minimal' };
const TUNE_KEYS = [
  'spring', 'bump', 'rebound', 'bars', 'balance', 'ride', 'camber', 'toe',
  'frontAero', 'rearAero', 'diff', 'coast', 'finalDrive', 'turbo', 'gears',
  'brakeBias', 'pressure', 'compound', 'psi',
];

const G = 9.81;
const AERO_REF_SPEED = 200 / 3.6;
// Existing dry pace reserve was .65 against the original profile mu. The new
// tire model's effective dry friction is about .65x original mu through
// load/combined-slip availability, so the Watch AI/Solo reserve sits in the
// .70-.73 range that completed the reference courses.
const PACE_RESERVE = 0.72;
const TRAIL_BRAKING_RESERVE = 0.85;
const AI_BRAKE_PEDAL = 0.75;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function deepClone(value) {
  if (Array.isArray(value)) return value.map(deepClone);
  if (isObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) out[key] = deepClone(value[key]);
    return out;
  }
  return value;
}

function cleanMode(value) {
  return typeof value === 'string' && MODES.includes(value) ? value : null;
}

function migratedMode(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().toLowerCase();
  if (MODES.includes(name)) return name;
  return LEGACY_MODES[name] || null;
}

function presetAids(mode) {
  return defaultAids(mode === 'custom' || !MODES.includes(mode) ? 'auto' : mode);
}

// Keep automatic shifting as a preference independent from the seven driving
// assists. Preset switches carry the current gearbox choice across.
function aidsForMode(mode, automatic) {
  const aids = presetAids(mode);
  aids.automatic = automatic !== false;
  return aids;
}

// Merge explicit boolean aid keys over a normalized base so sparse patches
// never fall back to Sport defaults in Simulation or drop an explicit false.
function mergeAids(base, raw) {
  const out = sanitizeAids(base);
  if (isObject(raw)) {
    for (const key of AID_KEYS) {
      if (typeof raw[key] === 'boolean') out[key] = raw[key];
    }
  }
  return out;
}

function looksLikeTune(value) {
  if (!isObject(value)) return false;
  return TUNE_KEYS.some(key => Object.prototype.hasOwnProperty.call(value, key));
}

function hasOwn(value, key) {
  return isObject(value) && Object.prototype.hasOwnProperty.call(value, key);
}

function storageGet(key) {
  try {
    const storage = globalThis.localStorage;
    if (!storage || typeof storage.getItem !== 'function') return null;
    const value = storage.getItem(key);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    const storage = globalThis.localStorage;
    if (!storage || typeof storage.setItem !== 'function') return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function blankState() {
  return { mode: 'auto', aids: defaultAids('auto'), tunes: {} };
}

function addTune(tunes, id, raw) {
  if (typeof id !== 'string' || !id) return;
  const candidate = isObject(raw) && isObject(raw.tune) && !looksLikeTune(raw) ? raw.tune : raw;
  if (!isObject(candidate)) return;
  try {
    tunes[id] = sanitizeTune(id, candidate);
  } catch {
    // An unexpected stored payload falls back to the factory tune on read.
  }
}

function normalizeLoaded(parsed) {
  const out = blankState();
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed); } catch { return out; }
  }
  if (!isObject(parsed)) return out;
  const mode = migratedMode(parsed.mode);
  if (mode) out.mode = mode;
  const rawAids = parsed.aids ?? parsed.assists ?? parsed.assist;
  let aidsResolved = false;
  if (isObject(rawAids)) {
    try { out.aids = mergeAids(presetAids(out.mode), rawAids); aidsResolved = true; } catch { out.aids = presetAids(out.mode); }
  } else {
    out.aids = presetAids(out.mode);
  }
  const containers = [parsed.tunes, parsed.cars].filter(isObject);
  for (const container of containers) {
    for (const [id, raw] of Object.entries(container)) {
      // A wrapper may carry per-car legacy assists/mode when globals are absent.
      if (!mode) {
        const wrapperMode = migratedMode(raw?.mode);
        if (wrapperMode) out.mode = wrapperMode;
      }
      if (!isObject(rawAids) && !aidsResolved && isObject(raw) && isObject(raw.aids)) {
        try { out.aids = mergeAids(presetAids(out.mode), raw.aids); aidsResolved = true; } catch { /* keep fallback */ }
      }
      addTune(out.tunes, id, raw);
    }
  }
  if (!aidsResolved && out.mode !== 'custom') out.aids = presetAids(out.mode);
  if (!containers.length) {
    for (const [key, raw] of Object.entries(parsed)) {
      if (['mode', 'aids', 'assists', 'assist', 'version', 'v', 'tunes', 'cars'].includes(key)) continue;
      if (!isObject(raw)) continue;
      if (isObject(raw.tune) || looksLikeTune(raw)) addTune(out.tunes, key, raw);
    }
  }
  return out;
}

export function createRaceDynamics() {
  let state = blankState();
  {
    let raw = storageGet(STORAGE_KEY);
    let legacy = false;
    if (raw === null) {
      for (const key of LEGACY_KEYS) {
        const candidate = storageGet(key);
        if (candidate !== null) { raw = candidate; legacy = true; break; }
      }
    }
    if (raw !== null) {
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch { parsed = null; }
      state = normalizeLoaded(parsed);
      // Write the validated v1 schema under the new key; failure is memory-only.
      storageSet(STORAGE_KEY, JSON.stringify(toStored(state)));
      if (legacy) { /* keep legacy key untouched for safe rollback */ }
    }
  }

  function toStored(current) {
    return { v: 1, mode: current.mode, aids: deepClone(current.aids), tunes: deepClone(current.tunes) };
  }

  function persist() {
    storageSet(STORAGE_KEY, JSON.stringify(toStored(state)));
  }

  function tuneFor(id) {
    const stored = state.tunes[id];
    if (stored && isObject(stored)) return deepClone(stored);
    return sanitizeTune(id, defaultTune(id));
  }

  function settings(id) {
    return { mode: state.mode, tune: tuneFor(id), aids: deepClone(state.aids) };
  }

  // Persist one car's tune plus the global mode/assists. Missing patch fields
  // keep their current value; requesting a named preset selects that preset
  // while preserving the current automatic gears preference.
  function save(id, patch = {}) {
    const key = typeof id === 'string' && id ? id : String(id ?? 'generic');
    const source = isObject(patch) ? patch : {};
    const previousAutomatic = state.aids?.automatic !== false;
    const requestedMode = hasOwn(source, 'mode') ? cleanMode(source.mode) : null;
    const mode = requestedMode ?? state.mode;
    const namedPreset = requestedMode && requestedMode !== 'custom' ? requestedMode : null;
    let aids = namedPreset ? aidsForMode(namedPreset, previousAutomatic) : deepClone(state.aids);
    if (!isObject(aids)) aids = aidsForMode(mode, previousAutomatic);
    let tune = state.tunes[key] ? deepClone(state.tunes[key]) : sanitizeTune(key, defaultTune(key));

    if (hasOwn(source, 'aids')) {
      try { aids = mergeAids(aids, source.aids); } catch { aids = aidsForMode(mode, previousAutomatic); }
    }
    if (hasOwn(source, 'tune')) {
      try { tune = sanitizeTune(key, source.tune); } catch { /* keep current */ }
    }
    state.tunes[key] = tune;
    state.mode = mode;
    state.aids = deepClone(aids);
    persist();
    return settings(key);
  }

  // Switch global assist preset without touching any saved car tunes. Automatic
  // gears is a separate preference and stays with the driver across presets.
  function setMode(mode) {
    const clean = cleanMode(mode);
    if (clean) {
      const automatic = state.aids?.automatic !== false;
      state.mode = clean;
      if (clean === 'custom') {
        if (!isObject(state.aids)) state.aids = aidsForMode('auto', automatic);
      } else {
        state.aids = aidsForMode(clean, automatic);
      }
      persist();
    }
    return { mode: state.mode, aids: deepClone(state.aids) };
  }

  function build(id, P) {
    const current = settings(id);
    const setup = buildSetup(id, P, current.tune, current.aids);
    setup.mode = current.mode;
    setup.key = `${current.mode}:${setupKey(setup)}`;
    return setup;
  }

  function configureMotor(motor, setup) {
    return applyDrivetrain(motor, setup);
  }

  function shift(motor, direction) {
    return shiftGear(motor, direction);
  }

  function engineStep(motor, setup, frame = {}) {
    const P = setup?.P;
    if (!P) return { propulsion: 0, engineBrake: 0 };
    const source = isObject(frame) ? frame : {};
    const dt = finite(source.dt, 1 / 120);
    const vLong = finite(source.vLong, 0);
    const throttle = finite(source.throttle, 0);
    const slideAngle = finite(source.slideAngle, 0);
    const loose = Boolean(source.loose);
    const airborne = Boolean(source.airborne);
    const reverse = Boolean(source.reverse);
    const ai = Boolean(source.ai);
    // Player manual mode comes from the separate automatic gears preference or
    // a Q/E shift latch. Watch AI always keeps automatic shifting as an override.
    const automatic = ai || ((setup.aids?.automatic !== false) && !motor?.manual);
    const speeds = Array.isArray(source.speeds) ? source.speeds : null;
    stepEngine(motor, dt, vLong, throttle, slideAngle, loose, airborne, reverse, {
      automatic, speeds, frontPower: P.frontPower,
    });
    return {
      propulsion: enginePropulsion(motor, setup),
      engineBrake: engineBrakeDemand(motor, setup, { vLong, throttle, airborne, reverse }),
    };
  }

  // Speed-dependent corner and braking envelope for Watch AI and Solo advice.
  // Lateral capacity grows with downforce load; curvature solves the corner
  // speed directly. Straights and aero-dominated bends are capped at the
  // geared top speed so downhill propagation stays bounded.
  function envelope(setup, surface, curvature) {
    const profile = setup?.P || {};
    const tune = setup?.tune || {};
    let factors = { grip: 1, rolling: 1 };
    try { factors = surfaceFactors(setup, surface); } catch { /* defaults */ }
    const surfaceGrip = Math.max(0, finite(factors.grip, 1));
    const muFront = finite(setup?.muFront, finite(profile.muFront, 2.5));
    const muRear = finite(setup?.muRear, finite(profile.muRear, 2.2));
    const muEff = Math.max(0, Math.min(muFront, muRear));
    const reserve = PACE_RESERVE;
    const effectiveMu = reserve * muEff * surfaceGrip;

    const baseTop = Math.max(1, finite(profile.topSpeedKmh, 180) / 3.6);
    const gears = Array.isArray(tune.gears) ? tune.gears : null;
    const topGear = Math.max(0.05, finite(gears?.[gears.length - 1], 1));
    const finalDrive = Math.max(0.05, finite(tune.finalDrive, 1));
    const gearedTop = baseTop / Math.max(1, topGear * finalDrive);
    const topSpeed = Math.min(baseTop, gearedTop);

    const aeroFraction = Math.max(0, finite(tune.frontAero, 0)) + Math.max(0, finite(tune.rearAero, 0));
    const downforcePerV2 = G * aeroFraction / (AERO_REF_SPEED * AERO_REF_SPEED);
    const curve = Math.abs(finite(curvature, 0));

    let limit;
    if (curve < 1e-4) {
      limit = topSpeed;
    } else {
      const denominator = curve - effectiveMu * downforcePerV2;
      if (!(denominator > 1e-6)) limit = topSpeed;
      else limit = Math.min(topSpeed, Math.sqrt(effectiveMu * G / denominator));
    }
    if (!Number.isFinite(limit) || limit < 0) limit = 0;
    const normalLoad = G + downforcePerV2 * limit * limit;
    const lateral = effectiveMu * normalLoad;
    const brakingDemand = Math.max(0, finite(setup?.braking, finite(profile.brakeForce, 12)));
    const gripBrake = TRAIL_BRAKING_RESERVE * effectiveMu * normalLoad;
    let decel = Math.min(brakingDemand * AI_BRAKE_PEDAL, gripBrake);
    if (!Number.isFinite(decel)) decel = 0;
    decel = clamp(decel, 0.05, 30);
    return { lateral, decel, limit };
  }

  return {
    settings,
    save,
    setMode,
    build,
    createChassis,
    stepChassis,
    createTires,
    stepTires,
    surfaceFactors,
    configureMotor,
    shift,
    engineStep,
    envelope,
  };
}
