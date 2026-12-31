import test from 'node:test';
import assert from 'node:assert/strict';
import { createChassis, stepChassis } from '../src/race-chassis.js';
import { buildSetup, defaultTune } from '../src/race-setup.js';

const G = 9.81;
const DT = 1 / 120;
const near = (actual, expected, tolerance = 1e-6, message = '') =>
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${message} expected ${expected}, got ${actual}`);
const sum = values => values.reduce((total, value) => total + value, 0);

// Minimal literal setups matching the race-setup contract without importing it.
const voltageProfile = { wheelbase: 2.15, frontAxle: 2.15 * 0.37, rearAxle: 2.15 * 0.63, cgHeight: 0.28, yawInertia: 1.2 };
const toyotaProfile = { wheelbase: 2.236, frontAxle: 2.236 * 0.46, rearAxle: 2.236 * 0.54, cgHeight: 0.61, yawInertia: 2.5 };

function makeSetup(overrides = {}) {
  const tune = {
    spring: 1, bump: 1, rebound: 1, bars: 1, balance: 0.5, ride: 0,
    camber: -1, toe: 0.1, frontAero: 0.2, rearAero: 0.3,
    diff: 0.6, coast: 0.3, finalDrive: 1, gears: [3, 2.2, 1.7, 1.3, 1.05, 0.85],
    brakeBias: 0.62, pressure: 1, compound: 'slick', psi: 28,
    ...(overrides.tune || {}),
  };
  return {
    id: 'mbattack', P: voltageProfile, tune,
    aids: { abs: true, traction: true, stability: true, steering: true, counter: true, drift: true, momentum: true, automatic: true },
    halfTrack: 0.72, rollGradient: 1.0, frequency: 3.4, travel: 0.04,
    muFront: 3.1, muRear: 3.0, drag: 0.005, braking: 12,
    ...overrides, tune,
  };
}

function makeFrame(overrides = {}) {
  return {
    dt: DT, vLong: 0, vLat: 0, yawRate: 0, ax: 0, ay: 0,
    support: G, heights: [0, 0, 0, 0], airborne: false, impact: 0,
    ...overrides,
  };
}

function run(state, setup, seconds, frameFactory = () => makeFrame()) {
  const steps = Math.max(1, Math.round(seconds / DT));
  for (let step = 0; step < steps; step++) stepChassis(state, setup, frameFactory(step));
  return state;
}

// Plane heights at the four contacts for a constant road grade/bank.
function planeHeights(setup, { constant = 0, slopeX = 0, slopeY = 0, position = 0, positionY = 0 } = {}) {
  const a = setup.P.frontAxle, b = setup.P.rearAxle, h = setup.halfTrack;
  const x = [a, a, -b, -b];
  const y = [-h, h, -h, h];
  const xc = (a - b) / 2;
  return x.map((xi, index) => constant + slopeX * (xi - xc + position) + slopeY * (y[index] + positionY));
}

test('flat static chassis: static loads, settled heave, no oscillation', () => {
  const setup = makeSetup();
  const state = createChassis();
  run(state, setup, 3);
  near(sum(state.loads), G, 1e-9, 'total static load');
  const frontShare = setup.P.rearAxle / setup.P.wheelbase;
  near(state.loads[0], G * frontShare / 2, 1e-9, 'FL static');
  near(state.loads[1], G * frontShare / 2, 1e-9, 'FR static');
  near(state.loads[2], G * (1 - frontShare) / 2, 1e-9, 'RL static');
  near(state.loads[3], G * (1 - frontShare) / 2, 1e-9, 'RR static');
  near(state.roll, 0, 1e-12);
  near(state.pitch, 0, 1e-12);
  near(state.heave, 0, 1e-12);
  near(state.downforce, 0, 1e-12);
  const compression = state.compression.slice();
  assert.ok(compression.every(value => value > 0 && value <= setup.travel));

  // Steady flat running must not oscillate or drift.
  for (let step = 0; step < 240; step++) {
    stepChassis(state, setup, makeFrame());
    near(state.roll, 0, 1e-12);
    near(state.pitch, 0, 1e-12);
    near(state.heave, 0, 1e-12);
    for (let wheel = 0; wheel < 4; wheel++) near(state.compression[wheel], compression[wheel], 1e-12);
  }

  // Ride height raises heave without changing the zero-velocity compression.
  const raised = makeSetup({ tune: { ride: 0.03 } });
  const lifted = createChassis();
  run(lifted, raised, 1);
  near(lifted.heave, 0.03, 1e-9, 'heave includes ride offset');
  for (let wheel = 0; wheel < 4; wheel++) near(lifted.compression[wheel], compression[wheel], 1e-9);
});

test('common road slope and bank do not roll or pitch the body', () => {
  const setup = makeSetup({ tune: { frontAero: 0, rearAero: 0 } });
  const state = createChassis();
  const banked = () => makeFrame({ heights: planeHeights(setup, { constant: 12, slopeX: 0.06, slopeY: -0.12 }) });
  run(state, setup, 2, banked);
  near(state.roll, 0, 1e-9, 'no roll on banked road');
  near(state.pitch, 0, 1e-9, 'no pitch on grade');
  near(state.heave, 0, 1e-9, 'no heave offset on constant grade');
  near(sum(state.loads), G, 1e-9);
  const flat = createChassis();
  run(flat, setup, 2);
  for (let wheel = 0; wheel < 4; wheel++) near(state.compression[wheel], flat.compression[wheel], 1e-9);

  // Travelling along the grade at constant speed also removes expected rise.
  const moving = createChassis();
  let position = 0;
  run(moving, setup, 2, () => {
    const heights = planeHeights(setup, { constant: 12, slopeX: 0.06, slopeY: -0.12, position });
    position += 20 * DT;
    return makeFrame({ vLong: 20, heights });
  });
  near(moving.heave, 0, 1e-6, 'no spurious heave while climbing at speed');
  near(moving.roll, 0, 1e-9);
  near(moving.pitch, 0, 1e-9);

  // Combined forward and lateral travel across a bank removes both
  // predicted plane displacements, not just the longitudinal one.
  const crossing = createChassis();
  let px = 0, py = 0;
  run(crossing, setup, 2, () => {
    const heights = planeHeights(setup, { constant: 12, slopeX: 0.06, slopeY: -0.12, position: px, positionY: py });
    px += 12 * DT;
    py += 6 * DT;
    return makeFrame({ vLong: 12, vLat: 6, heights });
  });
  near(crossing.heave, 0, 1e-6, 'lateral bank displacement must not excite heave');
  near(crossing.roll, 0, 1e-9);
  near(crossing.pitch, 0, 1e-9);
  for (let wheel = 0; wheel < 4; wheel++) near(crossing.compression[wheel], flat.compression[wheel], 1e-9);
});

test('sustained circles and reversal: about one degree roll, outside load gains', () => {
  const setup = makeSetup({ tune: { frontAero: 0, rearAero: 0 } });
  const state = createChassis();
  const leftTurn = () => makeFrame({ vLong: 25, ay: -G });
  run(state, setup, 3, leftTurn);
  near(state.roll, Math.PI / 180, 2e-4, '1 degree right-down roll for left turn');
  assert.ok(state.roll > 0, 'left turn rolls right side down');
  assert.ok(state.loads[1] + state.loads[3] > state.loads[0] + state.loads[2], 'right outside wheels gain');
  assert.ok(state.compression[1] + state.compression[3] > state.compression[0] + state.compression[2], 'outside compresses');
  near(sum(state.loads), G, 1e-9);
  assert.ok(state.loads.every(load => load >= 0));

  // Reversal mirrors loads and roll sign.
  run(state, setup, 3, () => makeFrame({ vLong: 25, ay: G }));
  near(state.roll, -Math.PI / 180, 2e-4, '1 degree left-down roll for right turn');
  assert.ok(state.loads[0] + state.loads[2] > state.loads[1] + state.loads[3], 'left outside wheels gain');
  near(sum(state.loads), G, 1e-9);

  // Returning to straight settles without lingering roll.
  run(state, setup, 2);
  near(state.roll, 0, 1e-4);
  near(sum(state.loads), G, 1e-9);
});

test('longitudinal acceleration and braking: pitch sign and front/rear transfer', () => {
  const setup = makeSetup({ tune: { frontAero: 0, rearAero: 0 } });
  const staticFront = G * (setup.P.rearAxle / setup.P.wheelbase);
  const staticRear = G - staticFront;
  const state = createChassis();
  run(state, setup, 2, () => makeFrame({ vLong: 20, ax: 5 }));
  assert.ok(state.pitch > 0, 'accelerating lifts the nose');
  assert.ok(state.loads[2] + state.loads[3] > staticRear, 'positive acceleration transfers load to rear');
  assert.ok(state.loads[0] + state.loads[1] < staticFront);
  const rearCompressed = state.compression[2] + state.compression[3];
  const frontExtended = state.compression[0] + state.compression[1];
  assert.ok(rearCompressed > frontExtended);
  near(sum(state.loads), G, 1e-9);

  run(state, setup, 2, () => makeFrame({ vLong: 20, ax: -8 }));
  assert.ok(state.pitch < 0, 'braking dives the nose');
  assert.ok(state.loads[0] + state.loads[1] > staticFront, 'braking transfers load to front');
  assert.ok(state.loads[2] + state.loads[3] < staticRear);
  near(sum(state.loads), G, 1e-9);
});

test('balance moves lateral transfer, spring/roll stiffness and damping are meaningful', () => {
  const lowBalance = makeSetup({ tune: { balance: 0.3, frontAero: 0, rearAero: 0 } });
  const highBalance = makeSetup({ tune: { balance: 0.7, frontAero: 0, rearAero: 0 } });
  const frame = () => makeFrame({ vLong: 20, ay: -8 });
  const a = createChassis(), b = createChassis();
  stepChassis(a, lowBalance, frame());
  stepChassis(b, highBalance, frame());
  const frontLeftA = a.loads[1] - a.loads[0];
  const frontLeftB = b.loads[1] - b.loads[0];
  const rearLeftA = a.loads[3] - a.loads[2];
  const rearLeftB = b.loads[3] - b.loads[2];
  assert.ok(frontLeftB > frontLeftA * 1.5, 'front roll stiffness share increases front transfer');
  assert.ok(rearLeftA > rearLeftB * 1.5, 'rear share decreases rear transfer');
  near(sum(a.loads), G, 1e-9);
  near(sum(b.loads), G, 1e-9);

  // Higher frequency means stiffer springs: less sag and faster roll buildup.
  const soft = makeSetup({ frequency: 3.0, travel: 0.08, tune: { frontAero: 0, rearAero: 0 } });
  const stiff = makeSetup({ frequency: 4.0, travel: 0.08, tune: { frontAero: 0, rearAero: 0 } });
  const softState = createChassis(), stiffState = createChassis();
  stepChassis(softState, soft, makeFrame());
  stepChassis(stiffState, stiff, makeFrame());
  assert.ok(stiffState.compression[0] < softState.compression[0], 'stiffer setup sags less');
  near(stiffState.compression[0] / softState.compression[0],
    (soft.frequency / stiff.frequency) ** 2, 0.01, 'sag scales with spring stiffness');
  const softRoll = run(createChassis(), soft, 0.05, () => makeFrame({ vLong: 20, ay: -G, support: G }));
  const stiffRoll = run(createChassis(), stiff, 0.05, () => makeFrame({ vLong: 20, ay: -G, support: G }));
  assert.ok(Math.abs(stiffRoll.roll) > Math.abs(softRoll.roll), 'stiffer roll settles sooner');

  // Larger roll gradient from bars/springs increases steady roll.
  const lean = makeSetup({ rollGradient: 2.0, tune: { frontAero: 0, rearAero: 0 } });
  const leanState = createChassis();
  run(leanState, lean, 3, () => makeFrame({ vLong: 20, ay: -G }));
  near(leanState.roll, 2 * Math.PI / 180, 3e-4, 'double roll gradient doubles steady roll');

  // Damping multipliers change roll transient magnitude/phase.
  const lightDamping = makeSetup({ tune: { bump: 0.4, rebound: 0.4, frontAero: 0, rearAero: 0 } });
  const heavyDamping = makeSetup({ tune: { bump: 2.0, rebound: 2.0, frontAero: 0, rearAero: 0 } });
  const lightState = createChassis(), heavyState = createChassis();
  run(lightState, lightDamping, 0.12, () => makeFrame({ vLong: 20, ay: -G }));
  run(heavyState, heavyDamping, 0.12, () => makeFrame({ vLong: 20, ay: -G }));
  assert.ok(Math.abs(lightState.roll) > Math.abs(heavyState.roll), 'heavier damping slows roll response');
});

test('aerodynamic downforce scales with forward speed squared and never sideways/reverse', () => {
  const setup = makeSetup();
  const at = speed => {
    const state = createChassis();
    stepChassis(state, setup, makeFrame({ vLong: speed }));
    return state;
  };
  const rest = at(0);
  near(rest.downforce, 0, 1e-12);
  const slow = at(100 / 3.6);
  const fast = at(200 / 3.6);
  const baseAero = (setup.tune.frontAero + setup.tune.rearAero) * G;
  near(slow.downforce, baseAero * 0.25, 1e-9, 'quarter downforce at 100 km/h');
  near(fast.downforce, baseAero, 1e-9, 'full downforce at 200 km/h');
  near(sum(fast.loads), G + baseAero, 1e-9, 'support and downforce counted once');
  near(fast.loads[0] - fast.loads[1], 0, 1e-9, 'aero is symmetric left/right');
  near(fast.loads[0] - rest.loads[0], setup.tune.frontAero * G / 2, 1e-9, 'front share of aero');
  near(fast.loads[2] - rest.loads[2], setup.tune.rearAero * G / 2, 1e-9, 'rear share of aero');

  const sideways = createChassis();
  stepChassis(sideways, setup, makeFrame({ vLong: 0, vLat: 35, ay: 2 }));
  near(sideways.downforce, 0, 1e-12, 'no aero at pure sideways speed');
  const reverse = createChassis();
  stepChassis(reverse, setup, makeFrame({ vLong: -35 }));
  near(reverse.downforce, 0, 1e-12, 'no aero in reverse');

  // Support is used as supplied, not added to gravity a second time.
  const crest = createChassis();
  stepChassis(crest, setup, makeFrame({ vLong: 200 / 3.6, support: 4 }));
  near(sum(crest.loads), 4 + baseAero, 1e-9, 'crest support plus aero only');

  // Sustained speed includes compression balance and slightly more load.
  const sustained = run(createChassis(), setup, 2, () => makeFrame({ vLong: 200 / 3.6 }));
  assert.ok(sustained.downforce >= baseAero, 'compression/attitude does not lose downforce');
  near(sum(sustained.loads), G + sustained.downforce, 1e-9);
});

test('crest unload, airborne forces removed, landing compresses and rebounds', () => {
  const setup = makeSetup();
  const flat = run(createChassis(), setup, 1);
  const crest = createChassis();
  stepChassis(crest, setup, makeFrame({ support: 2 }));
  near(sum(crest.loads), 2, 1e-9, 'crest unloads total');
  assert.ok(crest.compression[0] < flat.compression[0], 'unloaded suspension extends');
  const zero = createChassis();
  stepChassis(zero, setup, makeFrame({ support: -3 }));
  assert.deepEqual(zero.loads, [0, 0, 0, 0]);
  near(sum(zero.loads), 0, 1e-12);

  const air = run(createChassis(), setup, 0.3, () => makeFrame({
    vLong: 200 / 3.6, ax: 6, ay: 9, support: 0, airborne: true,
    heights: [0.2, -0.2, -0.2, 0.2],
  }));
  assert.deepEqual(air.loads, [0, 0, 0, 0], 'no wheel loads in the air');
  near(air.downforce, 0, 1e-12, 'no aero load while airborne');
  assert.ok(air.compression.every(value => value === 0), 'suspension droops airborne');

  // Landing: impact compresses toward travel, then rebounds to static sag.
  let compressionPeak = 0;
  stepChassis(air, setup, makeFrame({ impact: 5 }));
  for (let step = 0; step < 360; step++) {
    stepChassis(air, setup, makeFrame({ impact: step === 0 ? 5 : 0 }));
    compressionPeak = Math.max(compressionPeak, ...air.compression);
    near(sum(air.loads), G, 1e-9, 'load conserved through landing');
    assert.ok(air.loads.every(load => load >= 0 && Number.isFinite(load)));
    assert.ok(air.compression.every(value => value >= 0 && value <= setup.travel + 1e-12));
  }
  assert.ok(compressionPeak > air.compression[0] * 1.5, 'landing visibly compresses suspension');
  assert.ok(compressionPeak <= setup.travel + 1e-9, 'landing compression bounded by travel');
  near(air.compression[0], flat.compression[0], 5e-4, 'rebounds to static ride height');
  near(air.heave, 0, 5e-4, 'heave settles after landing');
  near(air.roll, 0, 1e-6);
});

test('four independent contacts, terrain twist, bounded travel and taller Toyota travel', () => {
  const setup = makeSetup();
  const flat = run(createChassis(), setup, 1);
  const bumped = createChassis();
  stepChassis(bumped, setup, makeFrame({ heights: [0.05, 0, 0, 0] }));
  near(sum(bumped.loads), G, 1e-9, 'twist conserves total load');
  assert.ok(bumped.loads.every(load => load >= 0 && Number.isFinite(load)));
  assert.ok(bumped.compression[0] > flat.compression[0], 'bumped corner compresses');
  assert.ok(bumped.compression.some((value, index) => index > 0 && value < flat.compression[index]),
    'twist unloads/extends other corners');
  assert.ok(Math.abs(bumped.loads[0] - flat.loads[0]) > 1e-3, 'bumped corner load changes');
  assert.ok(bumped.compression[0] <= setup.travel + 1e-12);

  // Huge unavoidable bump stays bounded, finite and load-conserving.
  const huge = run(createChassis(), setup, 2, () => makeFrame({ heights: [2.5, -1.2, -0.8, 0.4] }));
  near(sum(huge.loads), G, 1e-9);
  assert.ok(huge.loads.every(load => load >= 0 && load <= G + 1e-9), 'bump loads stay bounded');
  assert.ok(huge.compression.every(value => value >= 0 && value <= setup.travel + 1e-12), 'travel limits compression');
  near(huge.roll, 0, 1e-9, 'slope-removed heights do not roll body');
  near(huge.pitch, 0, 1e-9, 'slope-removed heights do not pitch body');

  // A single-corner bump responds and recovers without oscillating.
  let step = 0;
  const recover = createChassis();
  for (; step < 120; step++) stepChassis(recover, setup, makeFrame({ heights: [0.03, 0, 0, 0] }));
  const loaded = recover.loads.slice();
  for (; step < 480; step++) stepChassis(recover, setup, makeFrame());
  near(recover.loads[0], flat.loads[0], 1e-6, 'bump load recovers');
  near(sum(recover.loads), G, 1e-9);
  assert.ok(loaded[0] > flat.loads[0] + 0.05);

  // Taller Toyota travel permits more wheel compression on the same hit.
  const toyota = makeSetup({
    id: 'toyota', P: toyotaProfile, halfTrack: 0.78, rollGradient: 1.2,
    frequency: 2.2, travel: 0.11,
  });
  const v = createChassis(), t = createChassis();
  stepChassis(v, setup, makeFrame({ heights: [0.09, 0, 0, 0] }));
  stepChassis(t, toyota, makeFrame({ heights: [0.09, 0, 0, 0] }));
  assert.ok(t.compression[0] > v.compression[0], 'Toyota uses its longer travel');
  near(sum(t.loads), G, 1e-9);

  // Left/right mirror: opposite height twist mirrors load distribution.
  const left = createChassis(), right = createChassis();
  stepChassis(left, setup, makeFrame({ heights: [0.03, 0, 0, 0] }));
  stepChassis(right, setup, makeFrame({ heights: [0, 0.03, 0, 0] }));
  assert.ok(left.loads[0] > left.loads[1] && right.loads[1] > right.loads[0], 'bump loads its own corner');
  near(sum(left.loads), G, 1e-9);
  near(sum(right.loads), G, 1e-9);
});

test('load change delay and conservation under rapid inputs', () => {
  const setup = makeSetup({ tune: { frontAero: 0, rearAero: 0 } });
  const state = createChassis();
  run(state, setup, 1);
  const before = state.loads.slice();
  stepChassis(state, setup, makeFrame({ vLong: 20, ay: -9 }));
  near(sum(state.loads), G, 1e-9, 'total conserved during transfer');
  const immediateTransfer = Math.abs(state.loads[1] - before[1]);
  const targetTransfer = Math.abs((-9) * setup.P.cgHeight / setup.halfTrack * 0.5 / 2);
  assert.ok(immediateTransfer > 0 && immediateTransfer < targetTransfer,
    'first tick shows partial transfer before settling');
  run(state, setup, 2, () => makeFrame({ vLong: 20, ay: -9 }));
  const settled = Math.abs(state.loads[1] - before[1]);
  near(settled, targetTransfer, 2e-3, 'loads settle to full lateral transfer');
  near(sum(state.loads), G, 1e-9);
});

test('ride height raises CG height for longitudinal and lateral transfer', () => {
  const low = makeSetup({ tune: { ride: 0, frontAero: 0, rearAero: 0 } });
  const high = makeSetup({ tune: { ride: 0.2, frontAero: 0, rearAero: 0 } });
  const cgBase = low.P.cgHeight;
  const cgHigh = cgBase + 0.2;

  const lowRest = run(createChassis(), low, 1);
  const highRest = run(createChassis(), high, 1);
  near(highRest.heave, 0.2, 1e-9, 'ride raises body on flat ground');
  near(highRest.loads[0], lowRest.loads[0], 1e-9, 'static load unchanged');
  near(highRest.compression[0], lowRest.compression[0], 1e-9, 'static sag unchanged');

  const latLow = createChassis(), latHigh = createChassis();
  const latFrame = () => makeFrame({ vLong: 20, ay: -8 });
  stepChassis(latLow, low, latFrame());
  stepChassis(latHigh, high, latFrame());
  const transferLow = latLow.loads[1] - latLow.loads[0];
  const transferHigh = latHigh.loads[1] - latHigh.loads[0];
  near(transferHigh / transferLow, cgHigh / cgBase, 1e-6, 'lateral transfer rises with CG height');

  const longLow = createChassis(), longHigh = createChassis();
  const longFrame = () => makeFrame({ vLong: 20, ax: 6 });
  stepChassis(longLow, low, longFrame());
  stepChassis(longHigh, high, longFrame());
  const rearLow = longLow.loads[2] + longLow.loads[3];
  const rearHigh = longHigh.loads[2] + longHigh.loads[3];
  const staticRearLow = lowRest.loads[2] + lowRest.loads[3];
  const staticRearHigh = highRest.loads[2] + highRest.loads[3];
  near((rearHigh - staticRearHigh) / (rearLow - staticRearLow), cgHigh / cgBase, 1e-6,
    'longitudinal transfer rises with CG height');
  near(sum(latHigh.loads), G, 1e-9);
  near(sum(longHigh.loads), G, 1e-9);
});

test('common-mode road step compresses with body lag and recovers without offset', () => {
  const setup = makeSetup({ frequency: 3.0, travel: 0.08, tune: { frontAero: 0, rearAero: 0 } });
  const flat = run(createChassis(), setup, 2);
  const state = run(createChassis(), setup, 2);
  const stepHeight = 0.02;
  let peakCompression = 0, minHeave = Infinity;
  let stepFrame = 0;
  for (; stepFrame < 360; stepFrame++) {
    stepChassis(state, setup, makeFrame({ heights: [stepHeight, stepHeight, stepHeight, stepHeight] }));
    if (stepFrame < 3) {
      peakCompression = Math.max(peakCompression, ...state.compression);
      minHeave = Math.min(minHeave, state.heave);
    }
    near(sum(state.loads), G, 1e-9, 'loads conserved across common step');
    assert.ok(state.loads.every(load => load >= 0 && Number.isFinite(load)));
    assert.ok(state.compression.every(value => value >= 0 && value <= setup.travel + 1e-12));
  }
  assert.ok(peakCompression > flat.compression[0] + stepHeight * 0.5, 'step up compresses suspension');
  assert.ok(minHeave < -stepHeight * 0.5, 'body lags below the new road plane');
  for (let wheel = 0; wheel < 4; wheel++) near(state.compression[wheel], flat.compression[wheel], 5e-4, 'compression recovers');
  near(state.heave, 0, 5e-4, 'heave settles to ride on the new plane');
  near(state.roll, 0, 1e-9);
  near(state.pitch, 0, 1e-9);
  for (let wheel = 0; wheel < 4; wheel++) near(state.loads[wheel], flat.loads[wheel], 1e-6);

  // Dropping the road extends (unloads) the suspension, then recovers.
  const drop = run(createChassis(), setup, 2);
  stepChassis(drop, setup, makeFrame({ heights: [-0.015, -0.015, -0.015, -0.015] }));
  assert.ok(drop.compression[0] < flat.compression[0], 'step down extends suspension');
  assert.ok(drop.heave > 0, 'body lags above the lower road plane');
  assert.ok(drop.compression.every(value => value >= 0 && value <= setup.travel));
  near(sum(drop.loads), G, 1e-9);
  run(drop, setup, 2, () => makeFrame({ heights: [-0.015, -0.015, -0.015, -0.015] }));
  near(drop.compression[0], flat.compression[0], 5e-4);
  near(drop.heave, 0, 5e-4);
});

test('aero squat and compression share the static reference without double counting', () => {
  const setup = makeSetup({ frequency: 3.0, travel: 0.08 });
  const rest = run(createChassis(), setup, 2);
  near(rest.heave, 0, 1e-12, 'zero-speed heave has no offset');
  near(rest.downforce, 0, 1e-12);
  const staticSag = rest.compression[0];

  const fast = run(createChassis(), setup, 3, () => makeFrame({ vLong: 200 / 3.6 }));
  const squat = fast.downforce * staticSag / G;
  assert.ok(squat > 0.005, 'aero squat is measurable');
  near(fast.heave, -squat, 2e-4, 'heave sags below ride by aero squat');
  for (let wheel = 0; wheel < 4; wheel++) {
    near(fast.compression[wheel], staticSag + squat, 2e-4, 'compression gains aero squat exactly once');
  }
  near(sum(fast.loads), G + fast.downforce, 1e-9, 'aero load counted once in total');
  for (let wheel = 0; wheel < 4; wheel++) near(fast.loads[wheel], rest.loads[wheel] + (wheel < 2 ? setup.tune.frontAero : setup.tune.rearAero) * fast.downforce / (setup.tune.frontAero + setup.tune.rearAero) / 2, 2e-3);

  // Stopping returns to the static reference with no lingering offset.
  run(fast, setup, 3);
  near(fast.heave, 0, 1e-4, 'heave returns to ride at rest');
  near(fast.compression[0], staticSag, 1e-4, 'compression returns to static sag');
  near(fast.downforce, 0, 1e-12);
  near(sum(fast.loads), G, 1e-9);
});

test('combined corners, braking, twist and airtime stay bounded and recover', () => {
  const setup = makeSetup({ frequency: 3.2, travel: 0.07 });
  const state = run(createChassis(), setup, 2);
  const staticLoads = state.loads.slice();
  const staticCompression = state.compression.slice();

  const combinedFrame = index => {
    const twist = 0.012 * Math.sin(index * 0.07);
    return makeFrame({
      vLong: 28, vLat: 2, ax: 4, ay: -7,
      heights: [0.01 + twist, 0.01 - twist, 0.01 - twist, 0.01 + twist],
    });
  };
  for (let index = 0; index < 240; index++) {
    stepChassis(state, setup, combinedFrame(index));
    assert.ok(state.loads.every(load => load >= 0 && Number.isFinite(load)));
    assert.ok(state.compression.every(value => value >= 0 && value <= setup.travel + 1e-12));
    near(sum(state.loads), G + state.downforce, 1e-8, 'total conserved under combined inputs');
    assert.ok(Number.isFinite(state.heave) && Number.isFinite(state.roll) && Number.isFinite(state.pitch));
  }
  assert.ok(state.roll > 0, 'left turn keeps right-down roll');
  assert.ok(state.pitch > 0, 'acceleration keeps nose-up pitch');

  // Airborne strips loads/downforce and droops travel despite inputs.
  const air = state;
  for (let index = 0; index < 30; index++) {
    stepChassis(air, setup, makeFrame({
      vLong: 30, ax: 5, ay: 8, support: 0, airborne: true,
      heights: [0.1, -0.1, 0.1, -0.1],
    }));
    assert.deepEqual(air.loads, [0, 0, 0, 0]);
    near(air.downforce, 0, 1e-12);
    assert.ok(air.compression.every(value => value >= 0 && value <= setup.travel));
  }
  assert.ok(air.compression.every(value => value === 0), 'wheels droop airborne');

  // Landing plus a rough twist recovers to static once inputs clear.
  stepChassis(air, setup, makeFrame({ vLong: 20, impact: 4, heights: [0.02, 0, 0, 0.02] }));
  for (let index = 0; index < 60; index++) {
    stepChassis(air, setup, makeFrame({ vLong: 20, heights: [0.02, 0, 0, 0.02] }));
    near(sum(air.loads), G + air.downforce, 1e-8);
    assert.ok(air.loads.every(load => load >= 0 && Number.isFinite(load)));
  }
  run(air, setup, 4);
  near(air.heave, 0, 5e-4, 'recovers heave');
  near(air.roll, 0, 1e-5);
  near(air.pitch, 0, 1e-5);
  for (let wheel = 0; wheel < 4; wheel++) {
    near(air.compression[wheel], staticCompression[wheel], 5e-4, 'recovers compression');
    near(air.loads[wheel], staticLoads[wheel], 1e-5, 'recovers static loads');
  }
});

test('anti-roll bars change roll and twist but not common-mode heave, sag or pitch', () => {
  const build = bars => buildSetup('toyota', toyotaProfile, { ...defaultTune('toyota'), bars }, undefined);
  const soft = build(0.5), stiff = build(2);
  assert.ok(soft.frequency < stiff.frequency && soft.rollGradient > stiff.rollGradient,
    'built setup scales roll frequency and gradient with bars');

  const softFlat = run(createChassis(), soft, 2);
  const stiffFlat = run(createChassis(), stiff, 2);
  near(softFlat.compression[0], 0.088, 1e-6, 'Toyota factory static sag at bars .5');
  near(stiffFlat.compression[0], 0.088, 1e-6, 'Toyota factory static sag at bars 2');
  near(softFlat.heave, stiffFlat.heave, 1e-12, 'ride heave independent of bars');
  near(softFlat.compression[0], stiffFlat.compression[0], 1e-12, 'static compression independent of bars');
  for (let wheel = 0; wheel < 4; wheel++) near(softFlat.loads[wheel], stiffFlat.loads[wheel], 1e-12);

  // Common-mode road step: identical heave and compression trajectories.
  const softStep = run(createChassis(), soft, 2);
  const stiffStep = run(createChassis(), stiff, 2);
  let softHeaveAt100ms = 0, stiffHeaveAt100ms = 0;
  for (let step = 0; step < 180; step++) {
    const heights = [0.02, 0.02, 0.02, 0.02];
    stepChassis(softStep, soft, makeFrame({ heights }));
    stepChassis(stiffStep, stiff, makeFrame({ heights }));
    near(softStep.heave, stiffStep.heave, 1e-12, `common heave step ${step}`);
    for (let wheel = 0; wheel < 4; wheel++) {
      near(softStep.compression[wheel], stiffStep.compression[wheel], 1e-12, `common compression step ${step}`);
      near(softStep.loads[wheel], stiffStep.loads[wheel], 1e-12, `common load step ${step}`);
    }
    if (step === 11) { softHeaveAt100ms = softStep.heave; stiffHeaveAt100ms = stiffStep.heave; }
  }
  assert.ok(softHeaveAt100ms - soft.tune.ride < -0.01, 'road step still makes the body lag below ride');
  near(softHeaveAt100ms, stiffHeaveAt100ms, 1e-12, 'heave at 0.1 s independent of bars');

  // Pitch under braking and common-mode pitch mode are independent of bars.
  const softBrake = run(createChassis(), soft, 1, () => makeFrame({ vLong: 20, ax: -6 }));
  const stiffBrake = run(createChassis(), stiff, 1, () => makeFrame({ vLong: 20, ax: -6 }));
  near(softBrake.pitch, stiffBrake.pitch, 1e-12, 'pitch independent of bars');
  assert.ok(softBrake.pitch < 0, 'braking still dives nose-down');
  for (let wheel = 0; wheel < 4; wheel++) near(softBrake.compression[wheel], stiffBrake.compression[wheel], 1e-12);

  // Roll and diagonal twist remain controlled by the bars.
  const softRoll = run(createChassis(), soft, 0.3, () => makeFrame({ vLong: 20, ay: -6 }));
  const stiffRoll = run(createChassis(), stiff, 0.3, () => makeFrame({ vLong: 20, ay: -6 }));
  assert.ok(Math.abs(softRoll.roll) > Math.abs(stiffRoll.roll), 'stiffer bars reduce roll response');
  const softTwist = createChassis(), stiffTwist = createChassis();
  stepChassis(softTwist, soft, makeFrame({ heights: [0.02, 0, 0, 0.02] }));
  stepChassis(stiffTwist, stiff, makeFrame({ heights: [0.02, 0, 0, 0.02] }));
  const twistDiff = state => Math.abs(state.loads[0] + state.loads[3] - state.loads[1] - state.loads[2]);
  assert.ok(twistDiff(stiffTwist) > twistDiff(softTwist), 'stiffer bars carry more diagonal twist load');
  near(sum(stiffTwist.loads), G, 1e-9);
});
