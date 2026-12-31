import test from 'node:test';
import assert from 'node:assert/strict';
import { createTires, stepTires } from '../src/race-tires.js';

const DT = 1 / 120;
const close = (a, b, eps = 1e-9) => assert.ok(
  Math.abs(a - b) <= eps, `${a} != ${b}`);

// Minimal literal setup fixtures: no race-setup import yet.
function setup(overrides = {}) {
  const P = {
    frontAxle: 0.7955,
    rearAxle: 1.3545,
    yawInertia: 1.203,
    frontPower: 1,
    peakFront: 0.145,
    peakRear: 0.19,
    slideRatio: 0.85,
    ...(overrides.P || {}),
  };
  const tune = {
    spring: 1, bump: 1, rebound: 1, bars: 1, balance: 0.55, ride: 0,
    camber: 0, toe: 0, frontAero: 0, rearAero: 0, diff: 0.4, coast: 0.3,
    finalDrive: 1, gears: [1, 1, 1, 1, 1, 1], brakeBias: 0.65,
    pressure: 1, compound: 'slick', psi: 30,
    ...(overrides.tune || {}),
  };
  const aids = {
    abs: true, traction: true, stability: true, steering: true,
    counter: true, drift: true, momentum: true, automatic: true,
    ...(overrides.aids || {}),
  };
  return {
    id: overrides.id || 'fixture',
    P,
    tune,
    aids,
    halfTrack: 0.68,
    rollGradient: 1.4,
    frequency: 2.4,
    travel: 0.06,
    muFront: 3.0,
    muRear: 2.6,
    drag: 0.006,
    braking: 12,
    ...overrides,
    // Keep the normalized groups intact if overrides spread fields.
    ...(overrides.P ? { P } : {}),
    ...(overrides.tune ? { tune } : {}),
    ...(overrides.aids ? { aids } : {}),
  };
}

const LOADS = [3.09, 3.09, 1.815, 1.815];

function rolling(speed, loads = LOADS) {
  const state = createTires();
  state.speeds = [speed, speed, speed, speed];
  return state;
}

function frame(overrides = {}) {
  return {
    dt: DT,
    vLong: 0,
    vLat: 0,
    yawRate: 0,
    steer: 0,
    power: 0,
    brake: 0,
    handbrake: 0,
    engineBrake: 0,
    grip: 1,
    loads: LOADS,
    airborne: false,
    drifting: false,
    ...overrides,
  };
}

function run(state, car, overrides, ticks = 1) {
  let current = state;
  for (let i = 0; i < ticks; i++) {
    current = stepTires(current, car, frame(
      typeof overrides === 'function' ? overrides(i) : overrides));
  }
  return current;
}

test('createTires is zeroed, complete and stepTires is pure', () => {
  const fresh = createTires();
  assert.deepEqual(fresh.speeds, [0, 0, 0, 0]);
  assert.deepEqual(fresh.slips, [0, 0, 0, 0]);
  assert.deepEqual(fresh.usage, [0, 0, 0, 0]);
  assert.equal(fresh.forward, 0);
  assert.equal(fresh.right, 0);
  assert.equal(fresh.yaw, 0);
  assert.equal(fresh.frontDrive, 0);
  assert.equal(fresh.rearDrive, 0);
  assert.equal(fresh.alphaFront, 0);
  assert.equal(fresh.alphaRear, 0);
  assert.equal(fresh.rearCapacity, 0);
  assert.equal(fresh.absActive, false);
  assert.equal(fresh.tcActive, false);

  const input = rolling(15);
  const before = JSON.stringify(input);
  const out = stepTires(input, setup(), frame({
    vLong: 15, steer: 0.08, power: 4,
  }));
  assert.equal(JSON.stringify(input), before);
  for (const key of ['slips', 'speeds', 'usage']) {
    assert.ok(Array.isArray(out[key]) && out[key].length === 4, key);
    assert.ok(out[key].every(Number.isFinite), key);
  }
  for (const value of out.usage) {
    assert.ok(value >= 0 && value <= 1);
  }
});

test('front drive orientation, steering sign and wheel order', () => {
  const fwdLeft = stepTires(rolling(12), setup(), frame({
    vLong: 12, steer: 0.12, power: 8,
  }));
  assert.ok(fwdLeft.frontDrive > 0, 'FWD drives the front axle');
  assert.ok(Math.abs(fwdLeft.rearDrive) < 0.05, 'rear axle is not driven');
  const straight = run(rolling(12), setup(), {
    vLong: 12, power: 8,
  }, 6);
  assert.ok(straight.forward > 0 && straight.frontDrive > 0);
  assert.ok(fwdLeft.alphaFront > 0, 'left steer puts velocity to the right');
  assert.ok(fwdLeft.right < 0, 'left steer produces a leftward force');
  assert.ok(fwdLeft.yaw > 0, 'positive steer yaws left');

  const rwd = setup({ P: { frontPower: 0 } });
  const rwdLeft = run(rolling(12), rwd, {
    vLong: 12, steer: 0.12, power: 8,
  }, 6);
  assert.ok(Math.abs(rwdLeft.frontDrive) < rwdLeft.rearDrive * 0.05);
  assert.ok(rwdLeft.rearDrive > 0, 'RWD drives the rear axle');

  const rightTurn = stepTires(rolling(12), setup(), frame({
    vLong: 12, steer: -0.12, power: 8,
  }));
  assert.ok(rightTurn.right > 0 && rightTurn.yaw < 0);
  assert.ok(rightTurn.alphaFront < 0);

  // FL FR RL RR order: a lightly loaded front-left spins fastest with an
  // open diff while the loaded front-right carries the drive force.
  const open = setup({
    tune: { diff: 0 },
    P: { frontPower: 1 },
  });
  const spun = run(rolling(12), open, {
    vLong: 12, power: 8, loads: [1.2, 3.4, 1.8, 1.8],
  }, 18);
  assert.ok(spun.speeds[0] > spun.speeds[1], 'index 0 is front-left');

  // Engine braking acts on the driven axle only.
  const coast = run(rolling(12), setup(), frame({
    vLong: 12, engineBrake: 2,
  }), 12);
  assert.ok(coast.forward < 0);
  assert.ok(coast.slips[0] < coast.slips[2] - 1e-4,
    'front driven wheels slow first');
  const coastRear = run(rolling(12), rwd, frame({
    vLong: 12, engineBrake: 2,
  }), 12);
  assert.ok(coastRear.slips[2] < coastRear.slips[0] - 1e-4);
});

test('left/right mirror symmetry with toe and camber present', () => {
  const car = setup({ tune: { toe: 0.12, camber: -1.5 } });
  const base = {
    vLong: 12, vLat: 0.5, yawRate: 0.2, steer: 0.08, power: 4,
    engineBrake: 1, loads: [3.4, 2.8, 2.0, 1.6],
  };
  let left = rolling(12);
  let right = rolling(12);
  for (let i = 0; i < 45; i++) {
    left = stepTires(left, car, frame(base));
    right = stepTires(right, car, frame({
      ...base, vLat: -base.vLat, yawRate: -base.yawRate, steer: -base.steer,
      loads: [base.loads[1], base.loads[0], base.loads[3], base.loads[2]],
    }));
  }
  close(left.forward, right.forward, 1e-7);
  close(left.right, -right.right, 1e-7);
  close(left.yaw, -right.yaw, 1e-7);
  close(left.alphaFront, -right.alphaFront, 1e-7);
  close(left.alphaRear, -right.alphaRear, 1e-7);
  close(left.frontDrive, right.frontDrive, 1e-7);
  close(left.rearDrive, right.rearDrive, 1e-7);
  for (const [a, b] of [[0, 1], [2, 3]]) {
    close(left.speeds[a], right.speeds[b], 1e-7);
    close(left.slips[a], right.slips[b], 1e-7);
    close(left.usage[a], right.usage[b], 1e-7);
  }
});

test('bounded toe and camber does not create straight-line yaw or creep', () => {
  const plain = run(rolling(12), setup(), frame({ vLong: 12 }), 30);
  close(plain.forward, 0, 1e-9);
  close(plain.right, 0, 1e-9);
  close(plain.yaw, 0, 1e-9);

  const tuned = setup({ tune: { toe: 0.8, camber: -2.5 } });
  const straight = run(rolling(12), tuned, frame({ vLong: 12 }), 30);
  close(straight.right, 0, 1e-9);
  close(straight.yaw, 0, 1e-9);
  assert.ok(straight.forward < -0.001, 'toe/camber scrub adds drag');
  assert.ok(straight.forward > -0.5, 'scrub stays bounded');

  // Extreme values clamp to the same bounded effect.
  const extreme = setup({ tune: { toe: 50, camber: -90 } });
  const clamped = setup({ tune: { toe: 2, camber: -5 } });
  const a = run(rolling(12), extreme, frame({ vLong: 12 }), 10);
  const b = run(rolling(12), clamped, frame({ vLong: 12 }), 10);
  close(a.forward, b.forward, 1e-7);
  assert.ok(Math.abs(a.forward) < 1);

  // At rest with toe and camber there is still no creep force.
  const rest = run(createTires(), tuned, frame({ vLong: 0 }), 60);
  assert.deepEqual(rest.speeds, [0, 0, 0, 0]);
  close(rest.forward, 0, 1e-9);
  close(rest.right, 0, 1e-9);
  close(rest.yaw, 0, 1e-9);
});

test('over-braking locks and releasing recouples the wheels', () => {
  const car = setup({
    braking: 18,
    aids: { abs: false, traction: true },
  });
  let speed = 20;
  let state = rolling(20);
  for (let i = 0; i < 72; i++) {
    state = stepTires(state, car, frame({
      vLong: speed, brake: 1, grip: 0.35,
    }));
    speed += state.forward * DT;
  }
  assert.ok(state.speeds[0] < 0.05 && state.speeds[1] < 0.05,
    'front wheels lock');
  assert.ok(state.slips[0] < -0.8 && state.slips[1] < -0.8);
  assert.equal(state.absActive, false);

  for (let i = 0; i < 90; i++) {
    state = stepTires(state, car, frame({ vLong: speed, grip: 0.35 }));
    speed += state.forward * DT;
  }
  assert.ok(state.speeds[0] > speed - 0.2, 'released wheels recouple');
  assert.ok(state.speeds[1] > speed - 0.2);
  assert.ok(Math.abs(state.slips[0]) < 0.03);
});

test('ABS regulates brake pressure and preserves steering while braking', () => {
  const car = (abs) => setup({
    braking: 18,
    aids: { abs, traction: true },
  });
  const scenario = {
    vLong: 20, vLat: 0, yawRate: 0, steer: 0.25, brake: 1, grip: 0.5,
  };
  const locked = run(rolling(20), car(false), scenario, 90);
  const regulated = run(rolling(20), car(true), scenario, 90);
  assert.ok(locked.speeds[0] < 0.05 && locked.slips[0] < -0.9);
  assert.equal(locked.absActive, false);
  assert.equal(regulated.absActive, true);
  assert.ok(regulated.speeds[0] > 10, 'ABS keeps the front wheels rolling');
  assert.ok(regulated.slips[0] > -0.3 && regulated.slips[0] < 0,
    'ABS holds slip near the peak without locking');
  assert.ok(Math.abs(regulated.yaw) > Math.abs(locked.yaw) + 1,
    'ABS retains lateral steering authority');
  assert.ok(regulated.right < locked.right - 1,
    'ABS retains the lateral force that the locked tire lost');

  // Disabling ABS only must not disable TC.
  const carNoAbs = setup({ aids: { abs: false, traction: true } });
  const stillBrakes = run(rolling(20), carNoAbs, scenario, 30);
  assert.equal(stillBrakes.absActive, false);
  const carNoTc = setup({ aids: { abs: true, traction: false } });
  const absOnly = run(rolling(20), carNoTc, scenario, 30);
  assert.equal(absOnly.absActive, true);
});

test('rear handbrake is separate from the ABS pedal circuit', () => {
  const car = setup({ aids: { abs: true, traction: true } });
  const state = run(rolling(20), car, {
    vLong: 20, handbrake: 1,
  }, 72);
  assert.ok(state.speeds[2] < 0.05 && state.speeds[3] < 0.05,
    'rear wheels lock');
  assert.ok(state.slips[2] < -0.8 && state.slips[3] < -0.8);
  assert.ok(state.speeds[0] > 18 && state.speeds[1] > 18,
    'front wheels keep rolling');
  assert.equal(state.absActive, false);
});

test('traction control limits spin and is bypassed by intentional drift', () => {
  const rwd = (traction) => setup({
    P: {
      frontAxle: 2.466 * 0.48, rearAxle: 2.466 * 0.52,
      yawInertia: 1.581, frontPower: 0, peakFront: 0.145,
      peakRear: 0.18, slideRatio: 0.72,
    },
    muFront: 2.5,
    muRear: 2.3,
    tune: { diff: 0.2, brakeBias: 0.65 },
    aids: { abs: false, traction },
    loads: [2.4, 2.4, 2.5, 2.5],
  });
  const loads = [2.4, 2.4, 2.5, 2.5];
  function launch(car, drifting = false) {
    let speed = 0;
    let state = createTires();
    let peakSlip = 0;
    for (let i = 0; i < 180; i++) {
      state = stepTires(state, car, frame({
        vLong: speed, power: 16, grip: 1, loads, drifting,
      }));
      speed += state.forward * DT;
      peakSlip = Math.max(peakSlip, state.slips[2]);
    }
    return { state, speed, peakSlip };
  }
  const free = launch(rwd(false));
  const controlled = launch(rwd(true));
  const driftBypass = launch(rwd(true), true);
  assert.ok(free.peakSlip > 0.5, 'TC off lets the driven wheels spin');
  assert.ok(controlled.peakSlip < 0.2, 'TC on holds wheel spin down');
  assert.equal(controlled.state.tcActive, true);
  assert.equal(free.state.tcActive, false);
  assert.ok(controlled.state.speeds[2] < free.state.speeds[2]);
  close(driftBypass.peakSlip, free.peakSlip, 1e-9);
  close(driftBypass.speed, free.speed, 1e-9);
  assert.equal(driftBypass.state.tcActive, false);

  // FWD power-understeer: near the front slip peak TC cuts drive and keeps
  // more lateral authority instead of spinning the steered front tires.
  const fwd = (traction) => setup({
    P: { frontPower: 1 },
    tune: { camber: -1 },
    aids: { abs: true, traction },
  });
  const scenario = {
    vLong: 12, vLat: 0, yawRate: 0, steer: 0.15, power: 12,
  };
  const off = run(rolling(12), fwd(false), scenario, 90);
  const on = run(rolling(12), fwd(true), scenario, 90);
  assert.equal(on.tcActive, true);
  assert.ok(on.slips[0] < off.slips[0] - 0.02,
    'TC cuts front longitudinal slip at steering lock');
  assert.ok(on.forward < off.forward, 'TC cuts excess power');
  assert.ok(on.yaw > off.yaw && Math.abs(on.right) > Math.abs(off.right),
    'cutting FWD power restores front lateral grip');
});

test('combined slip stays bounded and load sensitivity is nonnegative', () => {
  const car = setup();
  for (const steer of [-0.4, 0, 0.4]) for (const brake of [0, 0.5, 1])
  for (const power of [-6, 0, 8]) {
    const out = stepTires(rolling(18), car, frame({
      vLong: 18, vLat: 1.5, yawRate: 0.3, steer, brake, power, grip: 0.8,
    }));
    for (let i = 0; i < 4; i++) {
      assert.ok(Number.isFinite(out.slips[i]));
      assert.ok(out.usage[i] >= 0 && out.usage[i] <= 1);
      assert.ok(Number.isFinite(out.speeds[i]));
    }
    assert.ok(Number.isFinite(out.forward));
    assert.ok(Number.isFinite(out.right));
    assert.ok(Number.isFinite(out.yaw));
    assert.ok(out.rearCapacity >= 0);
  }

  // Negative and zero loads contribute nothing; a negative load never adds
  // force compared with clamping it to zero.
  const negative = run(rolling(12), car, {
    vLong: 12, power: 6, loads: [-5, 3, 0, 2],
  }, 12);
  const clamped = run(rolling(12), car, {
    vLong: 12, power: 6, loads: [0, 3, 0, 2],
  }, 12);
  close(negative.forward, clamped.forward, 1e-9);
  close(negative.right, clamped.right, 1e-9);
  close(negative.yaw, clamped.yaw, 1e-9);
  assert.equal(negative.usage[0], 0);
  assert.equal(negative.usage[2], 0);

  // rearCapacity tracks grip and rear load directly.
  const reference = stepTires(rolling(12), car, frame({ vLong: 12 }));
  const lowerGrip = stepTires(rolling(12), car, frame({ vLong: 12, grip: 0.5 }));
  close(lowerGrip.rearCapacity, reference.rearCapacity * 0.5, 1e-6);
  const heavyRear = stepTires(rolling(12), car, frame({
    vLong: 12, loads: [3.09, 3.09, 1.5, 1.5],
  }));
  assert.ok(heavyRear.rearCapacity < reference.rearCapacity * 1.5);
});

test('airborne wheels make no tire force and keep their spin state', () => {
  const state = rolling(25);
  state.speeds = [25, 24, 26, 23];
  const out = stepTires(state, setup(), frame({
    vLong: 25, vLat: 3, yawRate: 0.4, steer: 0.2, power: 8, brake: 1,
    handbrake: 1, loads: [5, 5, 6, 6], airborne: true,
  }));
  assert.equal(out.forward, 0);
  assert.equal(out.right, 0);
  assert.equal(out.yaw, 0);
  assert.equal(out.frontDrive, 0);
  assert.equal(out.rearDrive, 0);
  assert.equal(out.alphaFront, 0);
  assert.equal(out.alphaRear, 0);
  assert.equal(out.rearCapacity, 0);
  assert.deepEqual(out.slips, [0, 0, 0, 0]);
  assert.deepEqual(out.usage, [0, 0, 0, 0]);
  assert.deepEqual(out.speeds, [25, 24, 26, 23]);
  assert.equal(out.absActive, false);
  assert.equal(out.tcActive, false);
});

test('rest is quiet and straight reverse stays stable without creep or flip', () => {
  const car = setup({ tune: { toe: 0.05, camber: -1 } });
  const rest = run(createTires(), car, {}, 120);
  assert.deepEqual(rest.speeds, [0, 0, 0, 0]);
  assert.deepEqual(rest.slips, [0, 0, 0, 0]);
  close(rest.forward, 0, 1e-9);
  close(rest.right, 0, 1e-9);
  close(rest.yaw, 0, 1e-9);

  const held = run(createTires(), car, { brake: 1 }, 120);
  assert.deepEqual(held.speeds, [0, 0, 0, 0]);
  close(held.forward, 0, 1e-9);
  close(held.right, 0, 1e-9);
  assert.equal(held.absActive, false);

  let speed = 0;
  let state = createTires();
  for (let i = 0; i < 240; i++) {
    state = stepTires(state, car, frame({ vLong: speed, power: -4 }));
    speed += state.forward * DT;
    close(state.right, 0, 1e-9);
    close(state.yaw, 0, 1e-9);
    assert.ok(Number.isFinite(state.speeds[0]));
  }
  assert.ok(speed < -3, 'reverse drive accelerates straight backward');
  assert.ok(state.forward < 0);
  assert.ok(state.speeds.every(v => v < 0));
  close(state.speeds[0], state.speeds[1], 1e-9);
  close(state.speeds[2], state.speeds[3], 1e-9);

  // Reversing with positive (left) rack yaws right.
  const reverseTurn = stepTires(rolling(-3), car, frame({
    vLong: -3, steer: 0.12,
  }));
  assert.ok(reverseTurn.yaw < 0);
});

test('low wheel inertia returns post-step force and accelerates credibly', () => {
  // One straight power tick from exact rolling speed: the pre-step force is
  // zero, so a positive returned force proves post-step tire evaluation.
  const first = stepTires(rolling(10), setup(), frame({
    vLong: 10, power: 8,
  }));
  assert.ok(first.speeds[0] > 10.01, 'front wheel speeds up first');
  assert.ok(first.forward > 0.05, 'force is evaluated at the new wheel speed');

  // A 4 m/s^2 request over one second should stay close to 4 m/s, not lose
  // 15-20% to artificial rotational mass or pre-step force lag.
  let speed = 0;
  let state = createTires();
  for (let i = 0; i < 120; i++) {
    state = stepTires(state, setup(), frame({
      vLong: speed, power: 4,
    }));
    speed += state.forward * DT;
  }
  assert.ok(speed > 3.65 && speed < 4.2, `one-second launch ${speed}`);
  assert.ok(state.slips[0] > 0 && state.slips[0] < 0.08);
  assert.ok(state.speeds[0] > state.speeds[2],
    'driven front wheels carry a small positive slip');
});

test('split-grip differential recouples without alternating torque', () => {
  const loads = [3, 3, 1.4, 3.2];
  const car = lock => setup({
    P: {
      frontAxle: 1.2, rearAxle: 1.4, yawInertia: 2.2,
      frontPower: 0, peakFront: 0.145, peakRear: 0.18, slideRatio: 0.85,
    },
    tune: { diff: lock, coast: 0.5, brakeBias: 0.65 },
    muFront: 2.5,
    muRear: 2.5,
    aids: { abs: false, traction: false },
    loads,
  });
  function runLock(lock) {
    let state = rolling(10);
    let last = [10, 10, 10, 10];
    let previousDiff = 0;
    let diffFlips = 0;
    let maxStep = 0;
    for (let i = 0; i < 240; i++) {
      state = stepTires(state, car(lock), frame({
        vLong: 10, power: 7, grip: 0.7, loads,
      }));
      for (let wheel = 2; wheel < 4; wheel++) {
        if (i > 10) maxStep = Math.max(maxStep,
          Math.abs(state.speeds[wheel] - last[wheel]));
        last[wheel] = state.speeds[wheel];
      }
      const difference = state.speeds[2] - state.speeds[3];
      if (i > 20 && difference * previousDiff < 0) diffFlips++;
      previousDiff = difference;
    }
    return {
      state,
      difference: state.speeds[2] - state.speeds[3],
      diffFlips,
      maxStep,
    };
  }
  const open = runLock(0);
  const mid = runLock(0.5);
  const locked = runLock(1);
  assert.ok(open.difference > 20, 'open diff lets the light wheel spin');
  assert.ok(mid.difference < open.difference * 0.3);
  assert.ok(locked.difference < mid.difference * 0.7,
    'full lock recouples the rear wheels');
  assert.ok(locked.state.forward > open.state.forward,
    'locking transfers torque to the loaded wheel');
  assert.equal(locked.diffFlips, 0);
  assert.equal(mid.diffFlips, 0);
  assert.ok(locked.maxStep < 0.2, `locked diff step ${locked.maxStep}`);
  assert.ok(mid.maxStep < 0.4);
  assert.ok(Number.isFinite(open.state.forward));
});

test('disabled assists add no hidden force and leave pure tire behavior', () => {
  const loads = [2.4, 2.4, 2.5, 2.5];
  const off = setup({
    P: {
      frontAxle: 2.466 * 0.48, rearAxle: 2.466 * 0.52,
      yawInertia: 1.581, frontPower: 0, peakFront: 0.145,
      peakRear: 0.18, slideRatio: 0.72,
    },
    muFront: 2.5,
    muRear: 2.3,
    tune: { diff: 0.2, brakeBias: 0.65 },
    aids: {
      abs: false, traction: false, stability: false, steering: false,
      counter: false, drift: false, momentum: false, automatic: false,
    },
    loads,
  });
  const extra = setup({
    ...off,
    aids: {
      abs: false, traction: false, stability: true, steering: true,
      counter: true, drift: true, momentum: true, automatic: true,
    },
  });
  const scenario = {
    vLong: 12, vLat: 0.4, yawRate: 0.1, steer: 0.08,
    power: 14, brake: 0.3, grip: 0.5, loads,
  };
  const a = run(rolling(12), off, scenario, 90);
  const b = run(rolling(12), extra, scenario, 90);
  assert.deepEqual(a, b, 'external assist flags have no tire-model effect');
  assert.equal(a.absActive, false);
  assert.equal(a.tcActive, false);
  // With both aids off the driven rear tires spin up.
  assert.ok(a.slips[2] > 0.2, `pure slip ${a.slips[2]}`);
});

test('high-speed 120 Hz stays steady through power, ABS braking and lock', () => {
  function smoothness(out, getter) {
    let maxJump = 0;
    let signFlips = 0;
    let previous = getter(out[0]);
    let previousSign = Math.sign(previous);
    for (let i = 1; i < out.length; i++) {
      const value = getter(out[i]);
      if (i > 20) maxJump = Math.max(maxJump, Math.abs(value - previous));
      const currentSign = Math.sign(value);
      if (i > 20 && previousSign !== 0 && currentSign !== 0
        && currentSign !== previousSign) signFlips++;
      if (Math.abs(value) > 1e-6) previousSign = currentSign;
      previous = value;
    }
    return { maxJump, signFlips };
  }
  // Collect a tick-by-tick trace without mutating the shared helper state.
  function trace(car, overrides) {
    let state = rolling(45);
    const frames = [];
    for (let i = 0; i < 240; i++) {
      state = stepTires(state, car, frame({
        vLong: 45, steer: 0, power: 0, brake: 0, grip: 1, ...overrides,
      }));
      frames.push(state);
    }
    return frames;
  }

  const powerCar = setup({ aids: { abs: true, traction: true } });
  const powerTrace = trace(powerCar, { steer: 0.04, power: 8 });
  const powerSmooth = smoothness(powerTrace, out => out.forward);
  assert.ok(powerSmooth.maxJump < 0.02, `power jump ${powerSmooth.maxJump}`);
  assert.equal(powerSmooth.signFlips, 0);
  for (let i = 0; i < 4; i++) {
    assert.ok(Number.isFinite(powerTrace.at(-1).speeds[i]));
    assert.ok(Math.abs(powerTrace.at(-1).slips[i]) < 0.2);
  }

  const absTrace = trace(setup({
    braking: 18, aids: { abs: true, traction: true },
  }), { brake: 1, grip: 0.35 });
  const absSmooth = smoothness(absTrace, out => out.forward);
  assert.ok(absSmooth.maxJump < 0.05, `ABS jump ${absSmooth.maxJump}`);
  assert.equal(absSmooth.signFlips, 0);
  assert.ok(absTrace.at(-1).speeds[0] > 25, 'ABS holds high-speed lockoff');
  assert.equal(absTrace.at(-1).absActive, true);

  const lockTrace = trace(setup({
    braking: 18, aids: { abs: false, traction: true },
  }), { brake: 1, grip: 0.35 });
  const lockSmooth = smoothness(lockTrace, out => out.forward);
  assert.ok(lockSmooth.maxJump < 0.05, `lock jump ${lockSmooth.maxJump}`);
  assert.equal(lockSmooth.signFlips, 0);
  assert.ok(lockTrace.at(-1).speeds.every(value => value === 0));
  assert.ok(lockTrace.at(-1).forward < -5);

  // Braking all the way to zero settles at rest without shaking or creeping
  // backward.
  const stopCar = setup({
    braking: 18, aids: { abs: true, traction: true },
  });
  let speed = 20;
  let stop = rolling(20);
  for (let i = 0; i < 600; i++) {
    stop = stepTires(stop, stopCar, frame({
      vLong: speed, brake: 1, grip: 0.35,
    }));
    speed += stop.forward * DT;
    assert.ok(Number.isFinite(stop.forward));
  }
  assert.ok(speed > -0.001 && speed < 0.01, `stop speed ${speed}`);
  assert.ok(stop.speeds.every(value => value === 0));
  assert.ok(Math.abs(stop.forward) < 0.01);
  assert.equal(stop.absActive, false);
});

test('per-wheel grip falls back to scalar grip and allows zero grip', () => {
  const car = setup({ braking: 18, aids: { abs: false, traction: true } });
  const loads = [3.09, 3.09, 1.815, 1.815];
  const base = {
    vLong: 18, vLat: 0.4, yawRate: 0.15, steer: 0.06,
    power: 4, brake: 0.2, loads,
  };
  const uniformScalar = run(rolling(18), car, {
    ...base, grip: 0.8,
  }, 40);
  const uniformArray = run(rolling(18), car, {
    ...base, grip: 1, wheelGrip: [0.8, 0.8, 0.8, 0.8],
  }, 40);
  assert.deepEqual(uniformArray, uniformScalar,
    'uniform wheelGrip matches scalar grip exactly');

  const fallback = run(rolling(18), car, {
    ...base, grip: 0.6, wheelGrip: [0.25, NaN, undefined, 'bad'],
  }, 40);
  const explicit = run(rolling(18), car, {
    ...base, grip: 1, wheelGrip: [0.25, 0.6, 0.6, 0.6],
  }, 40);
  assert.deepEqual(fallback, explicit,
    'missing or invalid elements fall back independently');

  // Zero grip is a valid ice/no-contact multiplier, not a fallback trigger.
  const icy = run(rolling(10), car, {
    vLong: 10, power: 4, loads, grip: 1,
    wheelGrip: [0, 1, 1, 1],
  }, 30);
  const normal = run(rolling(10), car, {
    vLong: 10, power: 4, loads, grip: 1,
    wheelGrip: [1, 1, 1, 1],
  }, 30);
  assert.equal(icy.usage[0], 0);
  assert.ok(normal.usage[0] > 0);
  for (const value of [...icy.speeds, ...icy.slips, icy.forward, icy.yaw]) {
    assert.ok(Number.isFinite(value));
  }

  // Mirror split ice/road hard braking: mirrored yaw, comparable net braking.
  const splitLeftIce = run(rolling(20), car, {
    vLong: 20, brake: 1, loads, grip: 1,
    wheelGrip: [0.25, 1, 0.25, 1],
  }, 90);
  const splitRightIce = run(rolling(20), car, {
    vLong: 20, brake: 1, loads, grip: 1,
    wheelGrip: [1, 0.25, 1, 0.25],
  }, 90);
  const uniform = run(rolling(20), car, {
    vLong: 20, brake: 1, loads, grip: 1,
    wheelGrip: [0.625, 0.625, 0.625, 0.625],
  }, 90);
  assert.ok(splitLeftIce.yaw < -1 && splitRightIce.yaw > 1);
  close(splitLeftIce.yaw, -splitRightIce.yaw, 1e-7);
  close(splitLeftIce.forward, splitRightIce.forward, 1e-7);
  close(splitLeftIce.right, 0, 1e-7);
  close(splitRightIce.right, 0, 1e-7);
  assert.ok(Math.abs(splitLeftIce.forward) > Math.abs(uniform.forward) * 0.65,
    'split braking remains comparable to uniform grip');
  assert.ok(Math.abs(splitLeftIce.yaw) > 1,
    'split grip creates a clear yaw moment');
});
