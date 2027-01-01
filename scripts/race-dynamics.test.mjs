// Focused checks for the race dynamics facade and drivetrain functions.
// Run with: node --test scripts/race-dynamics.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  engineState, stepEngine as legacyStepEngine, applyDrivetrain, shiftGear,
  enginePropulsion, engineBrakeDemand,
} from '../src/engine-audio.js';
import {
  defaultTune, tunePreset, sanitizeTune, defaultAids, sanitizeAids,
  buildSetup, surfaceFactors as rawSurfaceFactors,
} from '../src/race-setup.js';
import { createRaceDynamics } from '../src/race-dynamics.js';

const KEY = 'motor-club.dynamics.v1';

// Minimal handling profile matching the five Motor Club cars. Only the fields
// consumed by setup, chassis, tires, engine and envelope are needed headless.
function profile(id) {
  const specs = {
    mbattack: { label: 'Mighty Boy Voltage', discipline: 'Grip', frontPower: 1, wheelbase: 2.15, frontWeight: .63,
      engineForce: 9.6, brakeForce: 12.2, muFront: 3.15, muRear: 3.08, cgHeight: .28, topSpeedKmh: 215 },
    nsorchid: { label: 'Subaru XT Orchid', discipline: 'Drift', frontPower: 0, wheelbase: 2.466, frontWeight: .52,
      engineForce: 10.2, brakeForce: 11.4, muFront: 2.65, muRear: 2.25, cgHeight: .36, topSpeedKmh: 220,
      peakRear: .16, slideRatio: .72 },
    lotus: { label: 'Esprit Gulf Raid', discipline: 'Rally', frontPower: 0, wheelbase: 2.46, frontWeight: .43,
      engineForce: 9.8, brakeForce: 11.2, muFront: 2.32, muRear: 2.58, cgHeight: .48, topSpeedKmh: 230 },
    arctic88: { label: 'EXA Arctic Works', discipline: 'Rally', frontPower: .56, wheelbase: 2.43, frontWeight: .56,
      engineForce: 9.1, brakeForce: 10.7, muFront: 2.36, muRear: 2.5, cgHeight: .48, topSpeedKmh: 205 },
    toyota: { label: 'Toyota Desert Express', discipline: 'Rally', frontPower: .48, wheelbase: 2.236, frontWeight: .54,
      engineForce: 8.15, brakeForce: 9.25, muFront: 2.15, muRear: 2.32, cgHeight: .61, topSpeedKmh: 175, yawInertia: 2.5 },
  };
  const s = specs[id];
  const vmax = s.topSpeedKmh / 3.6;
  const rolling = .055 * .55;
  return Object.freeze({
    label: s.label, discipline: s.discipline, frontPower: s.frontPower, wheelbase: s.wheelbase,
    frontAxle: s.wheelbase * (1 - s.frontWeight), rearAxle: s.wheelbase * s.frontWeight,
    cgHeight: s.cgHeight, yawInertia: s.yawInertia ?? s.wheelbase ** 2 * .26,
    engineForce: s.engineForce, brakeForce: s.brakeForce, muFront: s.muFront, muRear: s.muRear,
    peakFront: .145, peakRear: s.peakRear ?? .19, slideRatio: s.slideRatio ?? .85,
    drag: (s.engineForce * .72 - rolling * vmax) / (vmax * vmax),
    rolling, topSpeedKmh: s.topSpeedKmh, hardMaxSpeed: vmax * 1.12,
    reverseForce: 3.2, maxReverse: 5.5, maxSteerLow: .62, maxSteerHigh: .3,
    sandGrip: 1, sandTraction: 1, sandRolling: 1, digRate: 1, digDrag: 1,
    throttleLag: 0, brakeLag: 0, steerLag: 0,
  });
}

function mockStorage({ throwGet = false, throwSet = false, initial = {} } = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key) { if (throwGet) throw new Error('storage blocked'); return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { if (throwSet) throw new Error('quota'); data.set(key, String(value)); },
    removeItem(key) { if (throwSet) throw new Error('quota'); data.delete(key); },
  };
}

function setStorage(storage) {
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true, enumerable: false });
}

test('storage persists per-car tunes and global assists with isolated clones and private fallback', () => {
  const storage = mockStorage();
  setStorage(storage);
  const dynamics = createRaceDynamics();
  const defaults = dynamics.settings('mbattack');
  assert.equal(defaults.mode, 'auto');
  assert.deepEqual(defaults.aids, defaultAids('auto'));
  assert.deepEqual(defaults.tune, sanitizeTune('mbattack', defaultTune('mbattack')));

  const preset = tunePreset('mbattack', 'attack');
  const saved = dynamics.save('mbattack', { mode: 'auto', tune: preset, aids: defaultAids('auto') });
  assert.deepEqual(saved.tune, sanitizeTune('mbattack', preset));
  // Caller mutation must not alter stored or other-car data.
  saved.tune.gears[0] = 9;
  saved.tune.spring = 99;
  saved.aids.abs = false;
  const reread = dynamics.settings('mbattack');
  assert.equal(reread.tune.gears[0], sanitizeTune('mbattack', preset).gears[0]);
  assert.equal(reread.tune.spring, sanitizeTune('mbattack', preset).spring);
  assert.equal(reread.aids.abs, true);
  const other = dynamics.settings('lotus');
  assert.deepEqual(other.tune, sanitizeTune('lotus', defaultTune('lotus')));
  assert.notEqual(other.aids, reread.aids);
  assert.notEqual(other.tune, reread.tune);
  const secondDefault = dynamics.settings('mbattack');
  assert.notEqual(secondDefault.tune, reread.tune);
  assert.notEqual(secondDefault.tune.gears, reread.tune.gears);

  assert.ok(storage.data.has(KEY));
  const stored = JSON.parse(storage.data.get(KEY));
  assert.equal(stored.v, 1);
  assert.equal(stored.mode, 'auto');
  assert.deepEqual(stored.tunes.mbattack, sanitizeTune('mbattack', preset));
  const reloaded = createRaceDynamics();
  assert.deepEqual(reloaded.settings('mbattack').tune, sanitizeTune('mbattack', preset));

  // Private browsing: getter/setter throwing falls back to session memory.
  setStorage(mockStorage({ throwGet: true, throwSet: true }));
  const privateDynamics = createRaceDynamics();
  assert.equal(privateDynamics.settings('toyota').mode, 'auto');
  privateDynamics.save('toyota', { mode: 'minimal', tune: tunePreset('toyota', 'rally'), aids: defaultAids('minimal') });
  assert.equal(privateDynamics.settings('toyota').mode, 'minimal');
  assert.deepEqual(privateDynamics.settings('toyota').tune, sanitizeTune('toyota', tunePreset('toyota', 'rally')));
  assert.deepEqual(privateDynamics.settings('toyota').aids, defaultAids('minimal'));
  // A storage getter that throws outright (blocked storage) also falls back.
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('disabled'); } });
  const blocked = createRaceDynamics();
  blocked.save('lotus', { tune: tunePreset('lotus', 'attack') });
  assert.deepEqual(blocked.settings('lotus').tune, sanitizeTune('lotus', tunePreset('lotus', 'attack')));

  // Storage readable but read-only (quota): in-session mutations still apply.
  const quota = mockStorage({
    throwSet: true,
    initial: { [KEY]: JSON.stringify({ v: 1, mode: 'drift', aids: defaultAids('drift'), tunes: { lotus: { spring: 1.2 } } }) },
  });
  setStorage(quota);
  const readOnly = createRaceDynamics();
  assert.equal(readOnly.settings('lotus').mode, 'drift');
  assert.equal(readOnly.settings('lotus').tune.spring, 1.2);
  readOnly.save('lotus', { tune: { ...readOnly.settings('lotus').tune, spring: 1.4 } });
  assert.equal(readOnly.settings('lotus').tune.spring, 1.4);
});

test('corrupt or legacy storage migrates safely into the v1 schema', () => {
  const corrupt = mockStorage({ initial: { [KEY]: '{not json' } });
  setStorage(corrupt);
  const healed = createRaceDynamics();
  assert.equal(healed.settings('mbattack').mode, 'auto');
  assert.deepEqual(healed.settings('mbattack').aids, defaultAids('auto'));
  assert.deepEqual(JSON.parse(corrupt.data.get(KEY)).aids, defaultAids('auto'));

  // Legacy key and wrapper shape migrate to the new key; old key is preserved.
  const legacyOld = JSON.stringify({
    mode: 'minimal', assists: defaultAids('minimal'),
    tunes: { mbattack: { tune: { spring: 1.2, psi: 30 } }, nsorchid: { spring: 1.1 } },
  });
  const legacy = mockStorage({ initial: { 'motor-club.dynamics': legacyOld } });
  setStorage(legacy);
  const migrated = createRaceDynamics();
  assert.ok(legacy.data.has(KEY));
  assert.equal(legacy.data.get('motor-club.dynamics'), legacyOld);
  const mSet = migrated.settings('mbattack');
  assert.equal(mSet.mode, 'minimal');
  assert.deepEqual(mSet.aids, defaultAids('minimal'));
  assert.equal(mSet.tune.spring, 1.2);
  assert.equal(mSet.tune.psi, 30);
  assert.equal(migrated.settings('nsorchid').tune.spring, 1.1);

  // Direct car map plus invalid values: validate, clamp and fall back.
  const direct = mockStorage({
    initial: { [KEY]: JSON.stringify({ mode: 'bogus', aids: { abs: 'no', drift: false }, mbattack: { spring: 99, psi: -4, compound: 'wood', gears: [9, 0, 'x'] } }) },
  });
  setStorage(direct);
  const validated = createRaceDynamics();
  const vSet = validated.settings('mbattack');
  assert.equal(vSet.mode, 'auto');
  assert.equal(vSet.aids.abs, true);
  assert.equal(vSet.aids.drift, false);
  assert.deepEqual(vSet.tune, sanitizeTune('mbattack', { spring: 99, psi: -4, compound: 'wood', gears: [9, 0, 'x'] }));
});

test('preset modes change global aids, leave car tunes untouched and build deterministic keys', () => {
  setStorage(mockStorage());
  const dynamics = createRaceDynamics();
  const P = profile('mbattack');
  for (const name of ['factory', 'attack', 'drift', 'rally']) {
    const saved = dynamics.save('mbattack', { mode: 'custom', tune: tunePreset('mbattack', name) });
    assert.deepEqual(saved.tune, sanitizeTune('mbattack', tunePreset('mbattack', name)));
  }
  const savedA = dynamics.save('mbattack', { mode: 'drift', tune: tunePreset('mbattack', 'attack') });
  dynamics.save('nsorchid', { tune: tunePreset('nsorchid', 'rally') });
  assert.equal(savedA.mode, 'drift');
  assert.deepEqual(savedA.aids, defaultAids('drift'));
  assert.deepEqual(dynamics.settings('nsorchid').aids, defaultAids('drift'));
  assert.deepEqual(dynamics.settings('nsorchid').tune, sanitizeTune('nsorchid', tunePreset('nsorchid', 'rally')));
  const tuneA = dynamics.settings('mbattack').tune;
  const tuneX = dynamics.settings('nsorchid').tune;

  for (const mode of ['minimal', 'auto', 'drift']) {
    const switched = dynamics.setMode(mode);
    assert.equal(switched.mode, mode);
    // Switching presets keeps the current automatic gears preference.
    const expectedAids = { ...defaultAids(mode), automatic: true };
    assert.deepEqual(switched.aids, expectedAids);
    for (const [id, expected] of [['mbattack', tuneA], ['nsorchid', tuneX]]) {
      const current = dynamics.settings(id);
      assert.equal(current.mode, mode);
      assert.deepEqual(current.aids, expectedAids);
      assert.deepEqual(current.tune, expected);
    }
  }

  const custom = { ...defaultAids('auto'), abs: false, drift: false, momentum: true };
  const customSaved = dynamics.save('lotus', { mode: 'custom', aids: custom, tune: tunePreset('lotus', 'rally') });
  assert.equal(customSaved.mode, 'custom');
  assert.deepEqual(customSaved.aids, sanitizeAids(custom));
  assert.deepEqual(dynamics.settings('mbattack').aids, sanitizeAids(custom));
  assert.deepEqual(dynamics.settings('mbattack').tune, tuneA);
  // Invalid mode keeps current; invalid tune fields are sanitized.
  const rawBad = { spring: 99, psi: -5, compound: 'wood', gears: [9, 0, 'x'] };
  const invalid = dynamics.save('mbattack', { mode: 'bogus', tune: rawBad });
  assert.equal(invalid.mode, 'custom');
  assert.deepEqual(invalid.tune, sanitizeTune('mbattack', rawBad));

  const setupA = dynamics.build('mbattack', P);
  const setupA2 = dynamics.build('mbattack', P);
  assert.equal(setupA.id, 'mbattack');
  assert.equal(setupA.P, P);
  assert.equal(setupA.mode, 'custom');
  assert.equal(setupA.key, setupA2.key);
  assert.equal(typeof setupA.key, 'string');
  assert.ok(setupA.key.length > 0);
  assert.deepEqual(setupA.tune, invalid.tune);
  assert.deepEqual(setupA.aids, sanitizeAids(custom));
  for (const key of ['halfTrack', 'rollGradient', 'frequency', 'travel', 'muFront', 'muRear', 'drag', 'braking']) {
    assert.ok(Number.isFinite(setupA[key]), key);
  }
  dynamics.save('mbattack', { mode: 'custom', tune: tunePreset('mbattack', 'drift'), aids: custom });
  const setupB = dynamics.build('mbattack', P);
  assert.notEqual(setupB.key, setupA.key);
  dynamics.setMode('minimal');
  const setupC = dynamics.build('mbattack', P);
  assert.notEqual(setupC.key, setupB.key);
  assert.equal(setupC.mode, 'minimal');
  assert.equal(setupC.key !== setupB.key, true);
});

test('automatic gears stay independent of driving assists across presets, patches and reloads', () => {
  const storage = mockStorage();
  setStorage(storage);
  const dynamics = createRaceDynamics();
  const P = profile('mbattack');
  const DRIVING_KEYS = ['abs', 'traction', 'stability', 'steering', 'counter', 'drift', 'momentum'];
  const checkAids = (aids, driving, automatic) => {
    assert.deepEqual(Object.fromEntries(DRIVING_KEYS.map(key => [key, aids[key]])),
      Object.fromEntries(DRIVING_KEYS.map(key => [key, driving])));
    assert.equal(aids.automatic, automatic);
  };

  const fresh = dynamics.settings('mbattack');
  assert.equal(fresh.mode, 'auto');
  checkAids(fresh.aids, true, true);
  const simAuto = dynamics.setMode('minimal');
  assert.equal(simAuto.mode, 'minimal');
  checkAids(simAuto.aids, false, true);

  // Sparse gearbox patches stay in Simulation and keep all seven aids off.
  const simManual = dynamics.save('mbattack', { aids: { automatic: false } });
  assert.equal(simManual.mode, 'minimal');
  checkAids(simManual.aids, false, false);
  const simAutoAgain = dynamics.save('mbattack', { aids: { automatic: true } });
  assert.equal(simAutoAgain.mode, 'minimal');
  checkAids(simAutoAgain.aids, false, true);

  // A partial Simulation patch bases missing aids on unassisted defaults and keeps explicit false.
  const partial = dynamics.save('mbattack', { mode: 'minimal', aids: { abs: true, drift: false, automatic: false } });
  assert.equal(partial.mode, 'minimal');
  assert.deepEqual(partial.aids, { ...defaultAids('minimal'), abs: true });
  const partialAuto = dynamics.save('mbattack', { mode: 'minimal', aids: { automatic: true } });
  checkAids(partialAuto.aids, false, true);

  // Manual preference survives setMode and mode-only saves; explicit false is kept.
  dynamics.save('mbattack', { aids: { automatic: false } });
  for (const mode of ['auto', 'drift', 'minimal']) {
    const switched = dynamics.setMode(mode);
    assert.equal(switched.mode, mode);
    checkAids(switched.aids, mode !== 'minimal', false);
  }
  dynamics.setMode('auto');
  const modeOnlyManual = dynamics.save('mbattack', { mode: 'minimal' });
  assert.equal(modeOnlyManual.mode, 'minimal');
  checkAids(modeOnlyManual.aids, false, false);
  const autoOnlyManual = dynamics.save('mbattack', { mode: 'auto' });
  checkAids(autoOnlyManual.aids, true, false);
  dynamics.save('mbattack', { aids: { automatic: true } });
  const modeOnlyAuto = dynamics.save('mbattack', { mode: 'minimal' });
  checkAids(modeOnlyAuto.aids, false, true);

  // Custom keeps its other switches when only the gearbox changes.
  const custom = { ...defaultAids('auto'), abs: false, drift: false, momentum: false, automatic: true };
  dynamics.save('mbattack', { mode: 'custom', aids: custom });
  const customManual = dynamics.save('mbattack', { aids: { automatic: false } });
  assert.equal(customManual.mode, 'custom');
  assert.deepEqual(customManual.aids, { ...sanitizeAids(custom), automatic: false });

  // Build/reset keys differ between Simulation automatic and manual.
  dynamics.save('mbattack', { mode: 'minimal', tune: defaultTune('mbattack'), aids: { automatic: true } });
  const simAutoSetup = dynamics.build('mbattack', P);
  assert.equal(simAutoSetup.mode, 'minimal');
  checkAids(simAutoSetup.aids, false, true);
  assert.equal(dynamics.build('mbattack', P).key, simAutoSetup.key);
  dynamics.save('mbattack', { mode: 'minimal', tune: defaultTune('mbattack'), aids: { automatic: false } });
  const simManualSetup = dynamics.build('mbattack', P);
  assert.equal(simManualSetup.mode, 'minimal');
  checkAids(simManualSetup.aids, false, false);
  assert.notEqual(simManualSetup.key, simAutoSetup.key);

  // Reload preserves both gearbox states and partial Simulation storage bases on unassisted defaults.
  const reloadedManual = createRaceDynamics();
  assert.equal(reloadedManual.settings('mbattack').mode, 'minimal');
  checkAids(reloadedManual.settings('mbattack').aids, false, false);
  dynamics.save('mbattack', { mode: 'minimal', aids: { automatic: true } });
  const reloadedAuto = createRaceDynamics();
  assert.equal(reloadedAuto.settings('mbattack').mode, 'minimal');
  checkAids(reloadedAuto.settings('mbattack').aids, false, true);
  const stored = JSON.parse(storage.data.get(KEY));
  assert.equal(stored.v, 1);
  assert.equal(stored.mode, 'minimal');
  assert.equal(stored.aids.automatic, true);

  const partialStorage = mockStorage({
    initial: { [KEY]: JSON.stringify({ v: 1, mode: 'minimal', aids: { automatic: false }, tunes: {} }) },
  });
  setStorage(partialStorage);
  const loadedPartial = createRaceDynamics();
  assert.equal(loadedPartial.settings('mbattack').mode, 'minimal');
  checkAids(loadedPartial.settings('mbattack').aids, false, false);
});

test('gearbox-only save keeps explicit flags on a named profile', () => {
  setStorage(mockStorage());
  const dynamics = createRaceDynamics();
  const saved = dynamics.save('mbattack', { mode: 'minimal', aids: { abs: true, automatic: true } });
  assert.equal(saved.mode, 'minimal');
  assert.equal(saved.aids.abs, true);
  assert.equal(saved.aids.automatic, true);
  const reselected = dynamics.save('mbattack', { mode: 'minimal' });
  assert.equal(reselected.mode, 'minimal');
  assert.equal(reselected.aids.abs, false);
  assert.equal(reselected.aids.automatic, true);
  dynamics.save('mbattack', { mode: 'minimal', aids: { abs: true, automatic: true } });
  const gearbox = dynamics.save('mbattack', { aids: { automatic: false } });
  assert.equal(gearbox.mode, 'minimal');
  assert.equal(gearbox.aids.abs, true);
  assert.equal(gearbox.aids.automatic, false);
  assert.equal(gearbox.aids.drift, false);
});

test('facade forwards chassis, tire and surface factor modules', () => {
  setStorage(mockStorage());
  const dynamics = createRaceDynamics();
  const P = profile('mbattack');
  const setup = dynamics.build('mbattack', P);
  const chassis = dynamics.createChassis();
  assert.ok(Array.isArray(chassis.loads) && chassis.loads.length === 4);
  const stepped = dynamics.stepChassis(chassis, setup, {
    dt: 1 / 120, vLong: 20, vLat: 0, yawRate: 0, ax: 0, ay: 0,
    support: 9.81, heights: [0, 0, 0, 0], airborne: false, impact: 0,
  });
  assert.equal(stepped, chassis);
  assert.ok(stepped.loads.every(load => Number.isFinite(load) && load >= 0));

  const tires = dynamics.createTires();
  assert.ok(Array.isArray(tires.speeds) && tires.speeds.length === 4);
  const surface = { name: 'asphalt', grip: 1 };
  const factors = dynamics.surfaceFactors(setup, surface);
  assert.deepEqual(factors, rawSurfaceFactors(setup, surface));
  assert.ok(factors.grip > 0 && factors.rolling > 0);
  const driven = dynamics.stepTires(tires, setup, {
    dt: 1 / 120, vLong: 10, vLat: 0, yawRate: 0, steer: 0, power: 4, brake: 0,
    handbrake: 0, grip: factors.grip, loads: stepped.loads, airborne: false,
    drifting: false, engineBrake: 0,
  });
  assert.equal(driven.speeds.length, 4);
  assert.ok(driven.speeds.every(Number.isFinite));
  assert.ok(driven.slips.every(Number.isFinite));
});

test('gearbox keeps auto shifting and top target while manual, AI override and ratio changes work', () => {
  setStorage(mockStorage());
  const dynamics = createRaceDynamics();
  const P = profile('mbattack');
  const autoSetup = dynamics.build('mbattack', P);
  assert.equal(autoSetup.aids.automatic, true);

  // Baseline automatic launch/top target against the rated top speed.
  const auto = engineState('mbattack', P.topSpeedKmh);
  dynamics.configureMotor(auto, autoSetup);
  assert.deepEqual(auto.gearing, engineState('mbattack', P.topSpeedKmh).gearing);
  let speed = 0, shifted = false, maxRpm = 0, previousGear = auto.gear;
  for (let i = 0; i < 120 * 90; i++) {
    const out = dynamics.engineStep(auto, autoSetup, {
      dt: 1 / 120, vLong: speed, throttle: 1, slideAngle: 0, loose: false,
      airborne: false, reverse: false, speeds: [speed, speed, speed, speed], ai: false,
    });
    speed = Math.min(P.topSpeedKmh / 3.6 * 1.05, speed + (out.propulsion - (P.drag * speed + P.rolling) * speed) / 120);
    if (auto.gear > previousGear) shifted = true;
    previousGear = auto.gear;
    maxRpm = Math.max(maxRpm, auto.rpm);
  }
  assert.ok(shifted && auto.gear === auto.gearing.length);
  assert.ok(maxRpm <= auto.limit * 1.03);
  assert.ok(Math.abs(speed - P.topSpeedKmh / 3.6) < P.topSpeedKmh / 3.6 * .03, `top speed ${speed}`);

  const manualSetup = buildSetup('mbattack', P, defaultTune('mbattack'), defaultAids('minimal'));
  assert.equal(manualSetup.aids.automatic, false);
  const manual = engineState('mbattack', P.topSpeedKmh);
  dynamics.configureMotor(manual, manualSetup);
  for (let i = 0; i < 300; i++) {
    const v = 4 + i * .02;
    dynamics.engineStep(manual, manualSetup, {
      dt: 1 / 120, vLong: v, throttle: 1, slideAngle: 0, loose: false,
      airborne: false, reverse: false, speeds: [v, v, v, v], ai: false,
    });
  }
  assert.equal(manual.gear, 1, 'manual mode must not auto shift');
  assert.equal(dynamics.shift(manual, 1), 2);
  assert.equal(manual.gear, 2);
  assert.equal(manual.manual, true);
  // Hold a high speed in 2nd: still no automatic upshift.
  for (let i = 0; i < 240; i++) {
    dynamics.engineStep(manual, manualSetup, {
      dt: 1 / 120, vLong: 40, throttle: 1, slideAngle: 0, loose: false,
      airborne: false, reverse: false, speeds: [40, 40, 40, 40], ai: false,
    });
  }
  assert.equal(manual.gear, 2);

  // Ratio-referenced drive cut: smooth, throttle-independent, zero at redline;
  // wheelspin above redline does not cut all traction or force an upshift.
  const g2 = manual.gearing[1];
  function secondGear(ratio, throttle = 1) {
    const motor = engineState('mbattack', P.topSpeedKmh);
    dynamics.configureMotor(motor, manualSetup);
    motor.gear = 2;
    motor.shift = 0;
    let out;
    for (let i = 0; i < 60; i++) {
      out = dynamics.engineStep(motor, manualSetup, {
        dt: 1 / 120, vLong: ratio * g2, throttle, slideAngle: 0, loose: false,
        airborne: false, reverse: false, speeds: [ratio * g2, ratio * g2, ratio * g2, ratio * g2], ai: false,
      });
    }
    return { motor, out };
  }
  const below = secondGear(.95), tapering = secondGear(.985);
  const atLimit = secondGear(1.0), partial = secondGear(1.02, .3);
  assert.ok(below.out.propulsion > 0);
  assert.ok(tapering.out.propulsion > 0 && tapering.out.propulsion < below.out.propulsion);
  assert.ok(atLimit.out.propulsion === 0, 'drive cut at ratio redline');
  assert.ok(partial.out.propulsion === 0, 'drive cut even at partial throttle');
  const coasting = secondGear(1.02, 0);
  assert.ok(coasting.out.engineBrake > 0, 'coasting still provides engine braking');
  assert.equal(coasting.motor.speed, 1.02 * g2, 'engine step does not clamp speed');

  const spinMotor = engineState('mbattack', P.topSpeedKmh);
  dynamics.configureMotor(spinMotor, autoSetup);
  spinMotor.gear = 1;
  spinMotor.shift = 0;
  let spun;
  for (let i = 0; i < 240; i++) {
    spun = dynamics.engineStep(spinMotor, autoSetup, {
      dt: 1 / 120, vLong: 5, throttle: 1, slideAngle: 0, loose: false,
      airborne: false, reverse: false, speeds: [20, 20, 5, 5], ai: false,
    });
  }
  assert.ok(spun.propulsion > P.engineForce * .5, 'wheelspin keeps drive torque');
  assert.equal(spinMotor.gear, 1, 'burnout wheelspin cannot force an early upshift');

  // AI auto override shifts the same manual car automatically.
  const aiMotor = engineState('mbattack', P.topSpeedKmh);
  dynamics.configureMotor(aiMotor, manualSetup);
  for (let i = 0; i < 600; i++) {
    const v = 4 + i * .08;
    dynamics.engineStep(aiMotor, manualSetup, {
      dt: 1 / 120, vLong: v, throttle: 1, slideAngle: 0, loose: false,
      airborne: false, reverse: false, speeds: [v, v, v, v], ai: true,
    });
  }
  assert.ok(aiMotor.gear > 1, 'AI auto override must shift');

  // Block unsafe downshifts; allow safe ones.
  const unsafe = engineState('mbattack', P.topSpeedKmh);
  dynamics.configureMotor(unsafe, manualSetup);
  while (unsafe.gear < 6) { unsafe.shift = 0; dynamics.shift(unsafe, 1); }
  unsafe.shift = 0;
  dynamics.engineStep(unsafe, manualSetup, {
    dt: 1 / 120, vLong: 60, throttle: 0, slideAngle: 0, loose: false,
    airborne: false, reverse: false, speeds: [60, 60, 60, 60], ai: false,
  });
  unsafe.shift = 0;
  const gearBefore = unsafe.gear;
  assert.equal(dynamics.shift(unsafe, -1), 0);
  assert.equal(unsafe.gear, gearBefore);
  unsafe.speed = 5;
  assert.equal(dynamics.shift(unsafe, -1), gearBefore - 1);
  // Reverse/forward direction selection still works.
  const reverseMotor = engineState('mbattack', P.topSpeedKmh);
  dynamics.configureMotor(reverseMotor, manualSetup);
  dynamics.engineStep(reverseMotor, manualSetup, {
    dt: 1 / 120, vLong: -2, throttle: 0, slideAngle: 0, loose: false,
    airborne: false, reverse: true, speeds: [-2, -2, -2, -2], ai: false,
  });
  assert.equal(reverseMotor.gear, -1);
  reverseMotor.shift = 0;
  assert.equal(dynamics.shift(reverseMotor, 1), 1);

  // Repeated requests within one tick reach the gear bounds (touch/key repeat).
  const rapid = engineState('mbattack', P.topSpeedKmh);
  dynamics.configureMotor(rapid, manualSetup);
  rapid.speed = 0; rapid.shift = 0;
  for (let i = 0; i < 8; i++) dynamics.shift(rapid, 1);
  assert.equal(rapid.gear, 6);
  for (let i = 0; i < 8; i++) dynamics.shift(rapid, -1);
  assert.equal(rapid.gear, 1);

  // Ratios and final drive affect torque, road speed and rpm.
  const shortTune = { ...defaultTune('mbattack'), finalDrive: 1.2, gears: [1.1, 1.05, 1, 1, 1, 1] };
  const shortSetup = buildSetup('mbattack', P, shortTune, defaultAids('auto'));
  const baseMotor = engineState('mbattack', P.topSpeedKmh);
  const shortMotor = engineState('mbattack', P.topSpeedKmh);
  dynamics.configureMotor(baseMotor, autoSetup);
  dynamics.configureMotor(shortMotor, shortSetup);
  assert.ok(Math.abs(shortMotor.gearing[1] - baseMotor.gearing[1] / (1.05 * 1.2)) < 1e-9);
  assert.ok(Math.abs(shortMotor.gearTorque[1] - 1.05 * 1.2) < 1e-9);
  let baseOut, shortOut;
  for (let i = 0; i < 60; i++) {
    baseOut = dynamics.engineStep(baseMotor, autoSetup, {
      dt: 1 / 120, vLong: 5, throttle: 1, slideAngle: 0, loose: false,
      airborne: false, reverse: false, speeds: [5, 5, 5, 5], ai: false,
    });
    shortOut = dynamics.engineStep(shortMotor, shortSetup, {
      dt: 1 / 120, vLong: 5, throttle: 1, slideAngle: 0, loose: false,
      airborne: false, reverse: false, speeds: [5, 5, 5, 5], ai: false,
    });
  }
  assert.ok(shortOut.propulsion > baseOut.propulsion * 1.25);
  // Boost spool also rises with the shorter gearing's higher rpm, nudging the
  // torque ratio slightly above the raw 1.05 × 1.2 gear/final ratio.
  assert.ok(shortOut.propulsion < baseOut.propulsion * 1.45);
  assert.ok(shortMotor.rpm > baseMotor.rpm * 1.25);

  // Engine braking: present on coast, stronger in low gear, zero under power/airborne.
  function coastMotor(gear) {
    const motor = engineState('mbattack', P.topSpeedKmh);
    dynamics.configureMotor(motor, manualSetup);
    motor.gear = gear;
    motor.shift = 0;
    let out;
    for (let i = 0; i < 180; i++) {
      out = dynamics.engineStep(motor, manualSetup, {
        dt: 1 / 120, vLong: 20, throttle: 0, slideAngle: 0, loose: false,
        airborne: false, reverse: false, speeds: [20, 20, 20, 20], ai: true,
      });
    }
    return out;
  }
  const lowGear = coastMotor(2), highGear = coastMotor(5);
  assert.ok(lowGear.engineBrake > 0 && highGear.engineBrake > 0);
  assert.ok(lowGear.engineBrake > highGear.engineBrake);
  const ebMotor = engineState('mbattack', P.topSpeedKmh);
  dynamics.configureMotor(ebMotor, manualSetup);
  ebMotor.shift = 0;
  const powered = dynamics.engineStep(ebMotor, manualSetup, {
    dt: 1 / 120, vLong: 20, throttle: 1, slideAngle: 0, loose: false,
    airborne: false, reverse: false, speeds: [20, 20, 20, 20], ai: true,
  });
  assert.equal(powered.engineBrake, 0);
  const flying = dynamics.engineStep(ebMotor, manualSetup, {
    dt: 1 / 120, vLong: 20, throttle: 0, slideAngle: 0, loose: false,
    airborne: true, reverse: false, speeds: [20, 20, 20, 20], ai: true,
  });
  assert.equal(flying.engineBrake, 0);

  // Measured wheelspin feeds engine rpm on the driven axle only.
  function spunRpm(id, speeds) {
    const p = profile(id);
    const setup = buildSetup(id, p, defaultTune(id), defaultAids('minimal'));
    const motor = engineState(id, p.topSpeedKmh);
    dynamics.configureMotor(motor, setup);
    motor.shift = 0;
    for (let i = 0; i < 240; i++) {
      dynamics.engineStep(motor, setup, {
        dt: 1 / 120, vLong: 5, throttle: 1, slideAngle: 0, loose: false,
        airborne: false, reverse: false, speeds, ai: false,
      });
    }
    return motor.rpm;
  }
  const fwdRoll = spunRpm('mbattack', [5, 5, 5, 5]);
  const fwdSpin = spunRpm('mbattack', [9, 9, 5, 5]);
  assert.ok(fwdSpin > fwdRoll * 1.1, `FWD wheelspin ${fwdSpin} vs ${fwdRoll}`);
  const rwdRoll = spunRpm('nsorchid', [6, 6, 6, 6]);
  const rwdRear = spunRpm('nsorchid', [6, 6, 10, 10]);
  const rwdFront = spunRpm('nsorchid', [10, 10, 6, 6]);
  assert.ok(rwdRear > rwdRoll * 1.1);
  assert.ok(Math.abs(rwdFront - rwdRoll) < rwdRoll * .02);

  // Direct drivetrain exports remain importable and aligned with the facade.
  const directMotor = engineState('mbattack', P.topSpeedKmh);
  applyDrivetrain(directMotor, shortSetup);
  assert.deepEqual(directMotor.gearing, shortMotor.gearing);
  assert.ok(Math.abs(enginePropulsion(directMotor, shortSetup) - P.engineForce * directMotor.torque * 1.32) < 1e-9);
  assert.ok(engineBrakeDemand(directMotor, shortSetup, { vLong: 20, throttle: 0 }) > 0);
  directMotor.shift = 0;
  assert.equal(shiftGear(directMotor, 1), 2);
});

function runCar(dynamics, id, setup, seconds, { throttle = 1, automatic = true } = {}) {
  const P = profile(id);
  const dt = 1 / 120;
  let tires = dynamics.createTires(), chassis = dynamics.createChassis();
  const motor = dynamics.configureMotor(engineState(id, P.topSpeedKmh), setup);
  if (!automatic) { motor.gear = 1; motor.shift = 0; }
  let speed = 0, ax = 0, top = 0, limiterTicks = 0, gear = motor.gear;
  const shifts = [];
  for (let i = 0; i < Math.round(seconds * 120); i++) {
    const out = dynamics.engineStep(motor, setup, {
      dt, vLong: speed, throttle, slideAngle: 0, loose: false, airborne: false,
      reverse: false, speeds: tires.speeds, ai: false,
    });
    chassis = dynamics.stepChassis(chassis, setup, {
      dt, vLong: speed, vLat: 0, yawRate: 0, ax, ay: 0,
      heights: [0, 0, 0, 0], airborne: false, impact: 0, support: 9.81,
    });
    tires = dynamics.stepTires(tires, setup, {
      dt, vLong: speed, vLat: 0, yawRate: 0, steer: 0,
      power: throttle * out.propulsion, engineBrake: out.engineBrake, brake: 0, handbrake: 0,
      grip: 1, loads: chassis.loads, airborne: false, drifting: false,
    });
    ax = tires.forward - speed * (speed * setup.drag + P.rolling);
    speed += dt * ax;
    top = Math.max(top, speed);
    if (motor.limiter > 0) limiterTicks++;
    if (motor.gear !== gear) {
      shifts.push({ time: i / 120, from: gear, to: motor.gear });
      gear = motor.gear;
    }
  }
  return { motor, speed, top, limiterSeconds: limiterTicks / 120, shifts };
}

test('manual first gear tops out near its selected redline, including at partial throttle', () => {
  setStorage(mockStorage());
  const dynamics = createRaceDynamics();
  for (const id of ['mbattack', 'nsorchid', 'lotus', 'arctic88', 'toyota']) {
    const P = profile(id);
    const setup = buildSetup(id, P, defaultTune(id), defaultAids('minimal'));
    const run = runCar(dynamics, id, setup, 12, { throttle: 1, automatic: false });
    assert.equal(run.motor.gear, 1, id + ' stays in first');
    const redline = run.motor.gearing[0] * 3.6;
    assert.ok(run.speed * 3.6 < redline * 1.02, id + ' does not run away past redline ' + run.speed * 3.6);
    assert.ok(run.speed * 3.6 > redline * .97, id + ' settles near its redline ' + run.speed * 3.6 + ' vs ' + redline);
    assert.ok(run.top * 3.6 < redline * 1.2, id + ' transient stays bounded ' + run.top * 3.6);
  }
  const P = profile('mbattack');
  const setup = buildSetup('mbattack', P, defaultTune('mbattack'), defaultAids('minimal'));
  const partial = runCar(dynamics, 'mbattack', setup, 10, { throttle: .35, automatic: false });
  assert.ok(partial.speed * 3.6 <= partial.motor.gearing[0] * 3.6 * 1.02);
});

test('automatic XT reaches sixth on throttle and Voltage shifts up normally', () => {
  setStorage(mockStorage());
  const dynamics = createRaceDynamics();
  const xt = dynamics.build('nsorchid', profile('nsorchid'));
  const xtRun = runCar(dynamics, 'nsorchid', xt, 16);
  assert.equal(xtRun.motor.gear, 6, 'stock XT auto reaches sixth');
  assert.ok(xtRun.top * 3.6 > 190, 'stock XT top is no longer stuck in fifth: ' + xtRun.top * 3.6);
  assert.ok(xtRun.limiterSeconds < .5, 'stock XT no longer bounces off the limiter');
  assert.ok(xtRun.shifts.every(s => Math.abs(s.to - s.from) === 1 && s.to > s.from));
  const voltage = dynamics.build('mbattack', profile('mbattack'));
  const vRun = runCar(dynamics, 'mbattack', voltage, 8);
  assert.ok(vRun.motor.gear > 1 && vRun.speed > 0, 'Voltage auto upshifts under throttle');
});

test('steady partial throttle, coast and wheel slip hold gear without hunting', () => {
  setStorage(mockStorage());
  const dynamics = createRaceDynamics();
  const P = profile('mbattack');
  const setup = dynamics.build('mbattack', P);
  const v = 43.344 / 3.6;
  function holdGear(startGear, speed, throttle, speeds) {
    const motor = engineState('mbattack', P.topSpeedKmh);
    dynamics.configureMotor(motor, setup);
    motor.gear = startGear;
    motor.shift = 0;
    let shifts = 0, gear = startGear;
    for (let i = 0; i < 480; i++) {
      dynamics.engineStep(motor, setup, {
        dt: 1 / 120, vLong: speed, throttle, slideAngle: 0, loose: false,
        airborne: false, reverse: false, speeds, ai: false,
      });
      if (motor.gear !== gear) { shifts++; gear = motor.gear; }
    }
    return { motor, shifts };
  }
  for (const throttle of [0, .2, .5]) {
    const result = holdGear(2, v, throttle, [v, v, v, v]);
    assert.equal(result.motor.gear, 2, `holds second at ${throttle} throttle`);
    assert.equal(result.shifts, 0, `no 2-1-2 hunt at ${throttle} throttle`);
  }
  const slip = holdGear(2, v, .2, [v * 1.06, v * 1.06, v, v]);
  assert.equal(slip.motor.gear, 2, 'sensible slip holds second');
  assert.equal(slip.shifts, 0);
  const low = 30 / 3.6;
  const coast = holdGear(2, low, 0, [low, low, low, low]);
  assert.equal(coast.motor.gear, 1, 'slower coast downshifts into first');
  assert.equal(coast.shifts, 1, 'coast downshift does not bounce back');
  const slipCoast = holdGear(2, low, 0, [low * 1.06, low * 1.06, low, low]);
  assert.equal(slipCoast.motor.gear, 1);
  assert.equal(slipCoast.shifts, 1);
});

test('extreme valid tunes keep ordered ratios and all six manual gears accessible', () => {
  setStorage(mockStorage());
  const dynamics = createRaceDynamics();
  const patterns = [[.9, 1.1, .9, 1.1, .9, 1.1], [1.1, .9, 1.1, .9, 1.1, .9]];
  for (const id of ['mbattack', 'nsorchid', 'lotus', 'arctic88', 'toyota']) {
    const P = profile(id);
    for (const gears of patterns) for (const finalDrive of [1, 1.25]) {
      const setup = buildSetup(id, P, { ...defaultTune(id), gears, finalDrive }, defaultAids('auto'));
      const motor = dynamics.configureMotor(engineState(id, P.topSpeedKmh), setup);
      const base = motor.baseGearing;
      for (let i = 1; i < motor.gearing.length; i++) {
        assert.ok(motor.gearing[i] > motor.gearing[i - 1] * 1.02, `${id} ordered gear ${i + 1}`);
        assert.ok(Math.abs(motor.gearTorque[i] - base[i] / motor.gearing[i]) < 1e-9);
      }
      const last = motor.gearing.length - 1;
      const expectedLast = base[last] / (gears[last] * finalDrive);
      assert.ok(Math.abs(motor.gearing[last] - expectedLast) < 1e-9, `${id} preserves final gear`);
      motor.speed = 0; motor.shift = 0;
      for (let g = 2; g <= 6; g++) assert.equal(dynamics.shift(motor, 1), g, `${id} upshift to ${g}`);
      assert.equal(motor.gear, 6);
      motor.speed = 0; motor.shift = 0;
      for (let g = 5; g >= 1; g--) assert.equal(dynamics.shift(motor, -1), g, `${id} downshift to ${g}`);
      assert.equal(motor.gear, 1);
      // Hold a steady speed/throttle: gear settles and does not hunt.
      const held = engineState(id, P.topSpeedKmh);
      dynamics.configureMotor(held, setup);
      const v = .55 * motor.gearing[3];
      let shifts = 0, previous = held.gear;
      for (let i = 0; i < 480; i++) {
        dynamics.engineStep(held, setup, {
          dt: 1 / 120, vLong: v, throttle: .35, slideAngle: 0, loose: false,
          airborne: false, reverse: false, speeds: [v, v, v, v], ai: false,
        });
        if (i >= 240 && held.gear !== previous) shifts++;
        previous = held.gear;
      }
      assert.equal(shifts, 0, `${id} holds gear without hunting`);
    }
  }
});

test('extreme valid ratios stay adjacent, ordered and hunt-free', () => {
  setStorage(mockStorage());
  const dynamics = createRaceDynamics();
  const P = profile('mbattack');
  const patterns = [[.9, 1.1, .9, 1.1, .9, 1.1], [1.1, .9, 1.1, .9, 1.1, .9]];
  for (const gears of patterns) for (const finalDrive of [.8, 1.25]) {
    const setup = buildSetup('mbattack', P, { ...defaultTune('mbattack'), gears, finalDrive }, defaultAids('auto'));
    const run = runCar(dynamics, 'mbattack', { ...setup, tune: setup.tune }, 35);
    let previous = 1;
    for (let i = 0; i < run.shifts.length; i++) {
      const shift = run.shifts[i];
      assert.equal(Math.abs(shift.to - shift.from), 1, 'adjacent gear change');
      assert.ok(shift.to >= 1 && shift.to <= 6);
      if (shift.to > shift.from) {
        assert.ok(run.motor.gearing[shift.to - 1] > run.motor.gearing[shift.from - 1] * 1.01, 'upshift is taller');
      } else {
        assert.ok(run.motor.gearing[shift.to - 1] < run.motor.gearing[shift.from - 1] * .99, 'downshift is shorter');
      }
      if (i > 0) {
        const prior = run.shifts[i - 1];
        if (shift.time - prior.time < .8) {
          assert.ok(Math.sign(shift.to - shift.from) === Math.sign(prior.to - prior.from), 'no reverse hunting');
        }
      }
      previous = shift.to;
    }
    assert.ok(Number.isFinite(run.speed) && previous >= 1);
  }
});

test('non-dynamics stepEngine preserves legacy limiter and shift-tick coupling', () => {
  const motor = engineState('mbattack');
  motor.gear = 6; motor.shift = 0; motor.rpm = motor.limit; motor.limiter = .06;
  legacyStepEngine(motor, 1 / 120, motor.gearing[5], 1, 0, false, false, false);
  assert.ok(Math.abs(motor.torque - .85 * (1 - .03 * 5) * .74) < 1e-9, 'legacy limiter remains .74');
  assert.ok(!('speed' in motor), 'legacy call adds no fields');

  const shiftMotor = engineState('mbattack');
  shiftMotor.gear = 1; shiftMotor.shift = 0; shiftMotor.rpm = 1000; shiftMotor.spin = 0;
  const speed = .94 * shiftMotor.gearing[0];
  legacyStepEngine(shiftMotor, 1 / 120, speed, 0, 0, false, false, false);
  assert.equal(shiftMotor.gear, 2);
  assert.ok(Math.abs(shiftMotor.shift - .31) < 1e-12);
  const coupled = speed / shiftMotor.gearing[1];
  const target = Math.max(shiftMotor.idle, shiftMotor.limit * coupled);
  const demand = Math.min(shiftMotor.limit * 1.02, target);
  const expectedRpm = 1000 + (demand - 1000) * (1 - Math.exp(-(1 / 120) / .066));
  assert.ok(Math.abs(shiftMotor.rpm - expectedRpm) < 1e-9, 'shift tick couples with the new gear');
});

test('envelope includes surface factors, aero load, curvature limits and braking bounds', () => {
  setStorage(mockStorage());
  const dynamics = createRaceDynamics();
  const P = profile('mbattack');
  const stock = defaultTune('mbattack');
  const setup = buildSetup('mbattack', P, stock, defaultAids('auto'));
  const asphalt = { name: 'asphalt', grip: 1 };
  const snow = { name: 'snow', grip: .58 };
  const ice = { name: 'ice', grip: .32 };
  const curve = 1 / 60;
  const dry = dynamics.envelope(setup, asphalt, curve);
  const snowy = dynamics.envelope(setup, snow, curve);
  const icy = dynamics.envelope(setup, ice, curve);
  for (const env of [dry, snowy, icy]) {
    assert.ok(Number.isFinite(env.lateral) && env.lateral > 0);
    assert.ok(Number.isFinite(env.decel) && env.decel > 0);
    assert.ok(Number.isFinite(env.limit) && env.limit > 0);
  }
  assert.ok(dry.limit > snowy.limit && snowy.limit > icy.limit);
  assert.ok(dry.lateral > snowy.lateral && snowy.lateral > icy.lateral);
  assert.ok(dry.decel > snowy.decel && snowy.decel > icy.decel);

  // Zero curvature is a clean top-speed cap; sign symmetry for corners.
  const straight = dynamics.envelope(setup, asphalt, 0);
  assert.ok(Number.isFinite(straight.limit));
  assert.ok(Math.abs(straight.limit - P.topSpeedKmh / 3.6) < 1e-6);
  const left = dynamics.envelope(setup, asphalt, curve);
  const right = dynamics.envelope(setup, asphalt, -curve);
  assert.ok(Math.abs(left.limit - right.limit) < 1e-9);
  assert.ok(Math.abs(left.decel - right.decel) < 1e-9);

  // Downforce raises corner grip and limit, especially on long turns.
  const noAero = buildSetup('mbattack', P, { ...stock, frontAero: 0, rearAero: 0 }, defaultAids('auto'));
  const highAero = buildSetup('mbattack', P, { ...stock, frontAero: .36, rearAero: .44 }, defaultAids('auto'));
  const longCurve = 1 / 120, shortCurve = 1 / 15;
  const baseLong = dynamics.envelope(noAero, asphalt, longCurve);
  const highLong = dynamics.envelope(highAero, asphalt, longCurve);
  const baseShort = dynamics.envelope(noAero, asphalt, shortCurve);
  const highShort = dynamics.envelope(highAero, asphalt, shortCurve);
  assert.ok(highLong.lateral > baseLong.lateral);
  assert.ok(highLong.limit > baseLong.limit);
  assert.ok(highShort.limit > baseShort.limit);
  assert.ok(highLong.limit - baseLong.limit > highShort.limit - baseShort.limit);

  // Gearing adjusts the top-speed cap without exceeding the rated top speed.
  const shortFinal = buildSetup('mbattack', P, { ...stock, finalDrive: 1.25 }, defaultAids('auto'));
  const shortStraight = dynamics.envelope(shortFinal, asphalt, 0);
  assert.ok(shortStraight.limit < straight.limit);
  assert.ok(Math.abs(shortStraight.limit - straight.limit / 1.25) < 1e-6);
  const tallTop = buildSetup('mbattack', P, { ...stock, gears: [1, 1, 1, 1, 1, 1.1] }, defaultAids('auto'));
  assert.ok(dynamics.envelope(tallTop, asphalt, 0).limit < straight.limit);
  const longerTop = buildSetup('mbattack', P, { ...stock, gears: [1, 1, 1, 1, 1, .9], finalDrive: .9 }, defaultAids('auto'));
  assert.ok(dynamics.envelope(longerTop, asphalt, 0).limit <= P.topSpeedKmh / 3.6 + 1e-9);

  // Braking demand respects pressure and is grip-limited on low friction.
  const lowPressure = buildSetup('mbattack', P, { ...stock, pressure: .75 }, defaultAids('auto'));
  const highPressure = buildSetup('mbattack', P, { ...stock, pressure: 1.25 }, defaultAids('auto'));
  const lowEnv = dynamics.envelope(lowPressure, asphalt, curve);
  const highEnv = dynamics.envelope(highPressure, asphalt, curve);
  assert.ok(lowEnv.decel <= lowPressure.braking * .75 + 1e-9);
  assert.ok(highEnv.decel >= lowEnv.decel);

  // Extreme inputs stay finite and bounded; downhill propagation cannot grow past the cap.
  const extreme = buildSetup('mbattack', P, { ...stock, frontAero: .36, rearAero: .44 }, defaultAids('auto'));
  const wild = dynamics.envelope(extreme, { name: 'asphalt', grip: 1000 }, 1e-6);
  assert.ok(Number.isFinite(wild.limit) && wild.limit > 0 && wild.limit <= P.topSpeedKmh / 3.6 + 1e-9);
  assert.ok(Number.isFinite(wild.decel) && wild.decel > 0 && wild.decel <= 30);
  let next = straight.limit;
  for (let i = 0; i < 100; i++) {
    const braking = dry.decel * 5 - 9.81 * 2 * .8; // steep 2 m drop each 5 m
    next = Math.min(straight.limit, Math.sqrt(next * next + 2 * Math.max(0, braking)));
    assert.ok(Number.isFinite(next) && next <= straight.limit + 1e-9);
  }
});
