// Focused checks for turbo response, lift/upshift cues and fixed Web Audio
// voices. Run with: node --test scripts/engine-effects.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { engineState, stepEngine, shiftGear, createEngineAudio, resetEngineFx } from '../src/engine-audio.js';
import { clearEngineFxPending } from '../src/engine-effects.js';

function run(motor, speed, gas, dt = 1 / 120, opts = { automatic: false }, extra = {}) {
  stepEngine(motor, dt, speed, gas, extra.angle || 0, extra.loose || false,
    extra.airborne || false, extra.reverse || false, opts);
}

function legacyRun(motor, speed, gas, dt = 1 / 120) {
  stepEngine(motor, dt, speed, gas, 0, false, false, false);
}

function buildBoost(id, { speed = 25, gear = 3, seconds = 2, opts = { automatic: false } } = {}) {
  const motor = engineState(id, 215);
  motor.gear = gear;
  for (let i = 0; i < Math.round(seconds * 120); i++) {
    run(motor, speed, 1, 1 / 120, opts);
    clearEngineFxPending(motor);
  }
  return motor;
}

function smoothLift(motor, { speed = 25, seconds = 0.3, dt = 1 / 120 } = {}) {
  let event = null;
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) {
    const gas = Math.max(0, 1 - (i * dt) / 0.25);
    run(motor, speed, gas, dt);
    if (!event && (motor.fx.lift > 0 || motor.fx.vent > 0)) {
      event = {
        lift: motor.fx.lift, vent: motor.fx.vent, upshift: motor.fx.upshift,
        snap: motor.fx.snap, fireSeconds: motor.fx.fireSeconds,
        boost: motor.fx.boost, pop: motor.pop,
      };
    }
    clearEngineFxPending(motor);
  }
  return event;
}

function makeMockAudio() {
  const created = { oscillator: 0, gain: 0, filter: 0 };
  const ctx = { currentTime: 0, destination: {}, created };
  function param(initial = 0) {
    const events = [];
    return {
      value: initial,
      events,
      cancelScheduledValues(t) {
        for (let i = events.length - 1; i >= 0; i--) if (events[i].time >= t) events.splice(i, 1);
      },
      setTargetAtTime(value, time, tau) { events.push({ kind: 'target', value, time, tau }); },
      setValueAtTime(value, time) { events.push({ kind: 'set', value, time }); },
      linearRampToValueAtTime(value, time) { events.push({ kind: 'linear', value, time }); },
      exponentialRampToValueAtTime(value, time) { events.push({ kind: 'exp', value, time }); },
    };
  }
  const connect = function (dest) { this.connections.push(dest); return dest; };
  ctx.gainNodes = [];
  ctx.filters = [];
  ctx.oscillators = [];
  ctx.createGain = () => {
    const node = { gain: param(1), connections: [], connect };
    created.gain++;
    ctx.gainNodes.push(node);
    return node;
  };
  ctx.createBiquadFilter = () => {
    const node = { type: 'lowpass', frequency: param(350), Q: param(1), gain: param(0), connections: [], connect };
    created.filter++;
    ctx.filters.push(node);
    return node;
  };
  ctx.createOscillator = () => {
    const node = {
      type: 'sine', frequency: param(440), connections: [], started: null, stopped: null, wave: null,
      connect,
      setPeriodicWave(w) { this.wave = w; },
      start(t) { this.started = t; },
      stop(t) { this.stopped = t; },
    };
    created.oscillator++;
    ctx.oscillators.push(node);
    return node;
  };
  ctx.createPeriodicWave = (real, imag) => ({ real, imag });
  return ctx;
}

function gainEvents(ctx, filter) {
  const out = [];
  for (const node of ctx.gainNodes) {
    for (const e of node.gain.events) if (!filter || filter(e, node)) out.push(e);
  }
  return out;
}

test('legacy engines stay untouched while dynamics motors expose bounded fx', () => {
  const legacy = engineState('mbattack');
  assert.equal(legacy.fx, undefined);
  for (let i = 0; i < 240; i++) legacyRun(legacy, 25, 1);
  assert.equal(legacy.fx, undefined);

  const race = engineState('mbattack', 215);
  run(race, 25, 1, 1 / 120, { automatic: false });
  assert.ok(race.fx);
  assert.equal(typeof race.fx.boost, 'number');
  assert.equal(typeof race.fx.fireSeconds, 'number');
  assert.ok(race.fx.boost >= 0 && race.fx.boost <= 1);
  assert.ok(race.fx.fireSeconds >= 0);

  const diesel = engineState('sunliner');
  for (let i = 0; i < 240; i++) {
    run(diesel, 12, 1, 1 / 120, { automatic: false });
    clearEngineFxPending(diesel);
  }
  assert.ok(diesel.fx);
  assert.equal(diesel.fx.boost, 0);
  assert.equal(diesel.fx.fireSeconds, 0);
});

test('boost is frame-independent, gentle, and gated by load, rpm, speed, reverse and air', () => {
  const values = [];
  for (const dt of [1 / 120, 1 / 60, 1 / 30]) {
    const m = engineState('nsorchid', 220);
    m.gear = 3;
    for (let i = 0; i < Math.round(1.2 / dt); i++) {
      run(m, 32, 1, dt);
      clearEngineFxPending(m);
    }
    values.push(m.fx.boost);
  }
  assert.ok(values[0] > 0.5 && values[0] < 0.99);
  assert.ok(Math.max(...values) - Math.min(...values) < 0.01);

  const idle = engineState('mbattack', 215);
  for (let i = 0; i < 120; i++) {
    run(idle, 0, 1);
    clearEngineFxPending(idle);
  }
  assert.equal(idle.fx.boost, 0);
  assert.equal(idle.fx.fireSeconds, 0);

  const reverse = engineState('mbattack', 215);
  for (let i = 0; i < 240; i++) {
    run(reverse, -3, 1, 1 / 120, { automatic: true }, { reverse: true });
    clearEngineFxPending(reverse);
  }
  assert.equal(reverse.gear, -1);
  assert.equal(reverse.fx.boost, 0);
  assert.equal(reverse.fx.lift, 0);
  assert.equal(reverse.fx.fireSeconds, 0);
  assert.equal(reverse.pop, false);

  const air = buildBoost('mbattack');
  const beforeAir = air.fx.boost;
  assert.ok(beforeAir > 0.8);
  for (let i = 0; i < 120; i++) {
    run(air, 25, 1, 1 / 120, { automatic: false }, { airborne: true });
    clearEngineFxPending(air);
  }
  assert.ok(air.fx.boost < 0.05);
  assert.equal(air.fx.lift, 0);
  assert.equal(air.fx.fireSeconds, 0);
  assert.equal(air.pop, false);

  const cut = buildBoost('mbattack');
  const held = buildBoost('mbattack');
  cut.shift = 0.26;
  for (let i = 0; i < 12; i++) {
    run(cut, 25, 1);
    run(held, 25, 1);
    clearEngineFxPending(cut);
    clearEngineFxPending(held);
  }
  assert.ok(cut.fx.boost < held.fx.boost - 0.15);
});

test('smoothed throttle releases trigger stored-pressure lift cues without one-tick pop', () => {
  for (const dt of [1 / 120, 1 / 60]) {
    const motor = buildBoost('mbattack');
    const event = smoothLift(motor, { dt });
    assert.ok(event, 'expected a lift event');
    assert.ok(event.lift > 0.2 && event.lift <= 1);
    assert.ok(event.vent > 0.15 && event.vent <= 1);
    assert.equal(event.upshift, 0);
    assert.ok(event.fireSeconds > 0.15 && event.fireSeconds <= 0.24);
    assert.ok(event.boost > 0.3);
    assert.equal(event.pop, false);
  }
  const motor = buildBoost('mbattack');
  const event = smoothLift(motor);
  assert.ok(event.lift > 0);

  // An abrupt gas lift on a new turbo dynamics motor must not set legacy pop.
  const abrupt = buildBoost('mbattack');
  stepEngine(abrupt, 1 / 120, 25, 0, 0, false, false, false, { automatic: false });
  assert.equal(abrupt.pop, false);
  assert.ok(abrupt.fx.lift > 0);

  // No lift before real stored pressure or at idle/reverse/low rpm.
  const cold = engineState('mbattack', 215);
  cold.gear = 3;
  for (let i = 0; i < 6; i++) {
    run(cold, 25, 1);
    clearEngineFxPending(cold);
  }
  assert.equal(smoothLift(cold), null);

  // fireSeconds decays in physical steps without audio, independent of mute.
  const timed = buildBoost('mbattack');
  assert.ok(smoothLift(timed));
  const atLift = timed.fx.fireSeconds;
  for (let i = 0; i < 12; i++) {
    run(timed, 25, 0);
    clearEngineFxPending(timed);
  }
  assert.ok(Math.abs(timed.fx.fireSeconds - Math.max(0, atLift - 0.1)) < 1e-6);
  for (let i = 0; i < 48; i++) {
    run(timed, 25, 0);
    clearEngineFxPending(timed);
  }
  assert.equal(timed.fx.fireSeconds, 0);
  assert.equal(timed.fx.lift, 0);
  assert.equal(timed.fx.fireSeconds > 0, false);
});

test('lift cues have bounded cadence and occasional trailing snap variation', () => {
  const motor = buildBoost('mbattack');
  let lifts = 0;
  let snaps = 0;
  let nonSnaps = 0;
  let lastLift = -99;
  const dt = 1 / 120;
  for (let i = 0; i < Math.round(28 / dt); i++) {
    const t = i * dt;
    const cycle = t % 1.8;
    const gas = cycle < 1 ? 1 : cycle < 1.35 ? Math.max(0, 1 - (cycle - 1) / 0.35) : 0;
    run(motor, 25, gas, dt);
    if (motor.fx.lift > 0) {
      lifts++;
      if (motor.fx.snap) snaps++; else nonSnaps++;
      assert.ok(t - lastLift >= 0.8, `lift cadence too tight: ${(t - lastLift).toFixed(3)}s`);
      lastLift = t;
    }
    clearEngineFxPending(motor);
  }
  assert.ok(lifts >= 8);
  assert.ok(snaps > 0 && nonSnaps > 0);
});

test('manual and automatic upshifts fire distinct pressure-gated cues while low-pressure shifts stay quiet', () => {
  const manual = buildBoost('mbattack');
  assert.equal(shiftGear(manual, 1), 4);
  run(manual, 25, 1);
  assert.ok(manual.fx.upshift > 0.15);
  assert.ok(manual.fx.vent > 0.1);
  assert.equal(manual.fx.lift, 0);
  assert.ok(manual.fx.fireSeconds > 0.1 && manual.fx.fireSeconds <= 0.17);
  assert.equal(manual.pop, false);

  const auto = engineState('mbattack', 215);
  let up = null;
  let gears = 0;
  for (let i = 0; i < 960; i++) {
    const speed = Math.min(55, (i / 120) * 8);
    const before = auto.gear;
    run(auto, speed, 1, 1 / 120, { automatic: true });
    if (auto.gear !== before) {
      gears++;
      if (!up && auto.fx.upshift > 0) {
        up = { up: auto.fx.upshift, vent: auto.fx.vent, fire: auto.fx.fireSeconds, lift: auto.fx.lift };
      }
    }
    clearEngineFxPending(auto);
  }
  assert.ok(gears >= 2);
  assert.ok(up, 'expected automatic upshift cue under power');
  assert.ok(up.up > 0.15 && up.up <= 0.85);
  assert.ok(up.vent > 0.1);
  assert.equal(up.lift, 0);
  assert.ok(up.fire > 0.1 && up.fire <= 0.17);

  const cold = engineState('mbattack', 215);
  cold.gear = 2;
  run(cold, 15, 0.2);
  clearEngineFxPending(cold);
  shiftGear(cold, 1);
  run(cold, 15, 0.2);
  assert.equal(cold.fx.upshift, 0);
  assert.equal(cold.fx.vent, 0);
  assert.equal(cold.fx.fireSeconds, 0);

  const down = buildBoost('mbattack');
  down.gear = 4;
  shiftGear(down, -1);
  run(down, 20, 0.6);
  assert.equal(down.fx.upshift, 0);
  assert.equal(down.fx.fireSeconds, 0);
  assert.equal(down.pop, false);
});

test('a throttle lift shortly after an upshift still vents independently of exhaust cooldown', () => {
  const motor = buildBoost('mbattack', { speed: 25, gear: 3 });
  assert.equal(shiftGear(motor, 1), 4);
  run(motor, 25, 1);
  assert.ok(motor.fx.upshift > 0.15);
  clearEngineFxPending(motor);
  // Hold power for ~0.3s after the upshift; boost is still high.
  for (let i = 0; i < 35; i++) {
    run(motor, 25, 1);
    clearEngineFxPending(motor);
  }
  assert.ok(motor.fx.boost > 0.45);
  assert.equal(motor.fx.fireCooldown > 0, true);
  // Instant lift at ~0.3s: short shared exhaust cooldown blocks a double bark,
  // but pressure release vent must still be emitted.
  run(motor, 25, 0);
  assert.equal(motor.fx.lift, 0);
  assert.equal(motor.fx.upshift, 0);
  assert.ok(motor.fx.vent > 0.15, 'vent should not be blocked by recent upshift');
  assert.equal(motor.fx.fireSeconds, 0);
  assert.equal(motor.pop, false);

  // Smoothed lift after a shift also vents.
  const smooth = buildBoost('mbattack', { speed: 25, gear: 3 });
  shiftGear(smooth, 1);
  run(smooth, 25, 1);
  clearEngineFxPending(smooth);
  for (let i = 0; i < 35; i++) {
    run(smooth, 25, 1);
    clearEngineFxPending(smooth);
  }
  let vent = 0;
  for (let i = 0; i < 40; i++) {
    const gas = Math.max(0, 1 - (i / 120) / 0.2);
    run(smooth, 25, gas);
    vent = Math.max(vent, smooth.fx.vent);
    clearEngineFxPending(smooth);
  }
  assert.ok(vent > 0.15);
  assert.equal(smooth.pop, false);

  // Short anti-stacking guard prevents a vent repeated in the same instant.
  const guard = buildBoost('mbattack', { speed: 25, gear: 3 });
  shiftGear(guard, 1);
  run(guard, 25, 1);
  assert.ok(guard.fx.vent > 0.1);
  clearEngineFxPending(guard);
  run(guard, 25, 0);
  assert.equal(guard.fx.vent, 0);
  assert.equal(guard.fx.lift, 0);
});

test('anti-lag activates on high-boost overrun, holds boost and stays bounded/gated', () => {
  const values = [];
  for (const dt of [1 / 120, 1 / 60]) {
    const motor = buildBoost('mbattack', { speed: 25, gear: 3, seconds: 2 });
    let peak = 0;
    for (let i = 0; i < Math.round(.8 / dt); i++) {
      const gas = Math.max(0, 1 - (i * dt) / .20);
      run(motor, 25, gas, dt);
      peak = Math.max(peak, motor.fx.antiLag);
      clearEngineFxPending(motor);
    }
    values.push(peak);
    assert.ok(peak > .35 && peak <= 1, `anti-lag should engage: ${peak}`);
    assert.ok(motor.fx.boost > .40, `anti-lag should hold boost: ${motor.fx.boost}`);
  }
  assert.ok(Math.max(...values) - Math.min(...values) < .02, 'anti-lag is frame-independent');

  const idle = engineState('mbattack', 215);
  for (let i = 0; i < 120; i++) { run(idle, 0, .1); clearEngineFxPending(idle); }
  assert.equal(idle.fx.antiLag, 0);

  const air = buildBoost('mbattack');
  for (let i = 0; i < 60; i++) { run(air, 25, 0, 1 / 120, { automatic: false }, { airborne: true }); clearEngineFxPending(air); }
  assert.equal(air.fx.antiLag, 0);

  const reverse = buildBoost('mbattack');
  for (let i = 0; i < 60; i++) { run(reverse, -3, 1, 1 / 120, { automatic: true }, { reverse: true }); clearEngineFxPending(reverse); }
  assert.equal(reverse.fx.antiLag, 0);

  const diesel = engineState('sunliner');
  for (let i = 0; i < 120; i++) { run(diesel, 12, 1); clearEngineFxPending(diesel); }
  assert.equal(diesel.fx.antiLag, 0);

  const reset = buildBoost('mbattack');
  smoothLift(reset);
  assert.ok(reset.fx.antiLag > 0);
  resetEngineFx(reset);
  assert.equal(reset.fx.antiLag, 0);
  assert.equal(reset.fx.alsTimer, 0);
});

test('audio reuses fixed nodes, aligns transients, preserves base level and stays bounded', () => {
  const ctx = makeMockAudio();
  const noise = { connect: (dest) => dest };
  const output = {};
  const update = createEngineAudio(ctx, noise, output);
  assert.equal(typeof update, 'function');
  assert.equal(typeof update.reset, 'function');
  const initial = { ...ctx.created };

  const motor = engineState('mbattack', 215);
  motor.gear = 3;
  // First unlock clears any pre-existing stale flag.
  motor.fx = {
    boost: 0, fireSeconds: 0.2, lift: 0.9, upshift: 0.5, vent: 0.8, snap: 1, variant: 0.5,
    initialized: true, prevGear: 3, prevRev: 0.8, loadRef: 0.8,
    armed: true, liftCooldown: 0, fireCooldown: 0, ventCooldown: 0, seed: 7,
  };
  motor.pop = true;
  ctx.currentTime = 0.1;
  const linearBefore = gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length;
  update(motor);
  assert.equal(motor.pop, false);
  assert.equal(motor.fx.lift, 0);
  assert.equal(motor.fx.vent, 0);
  assert.equal(gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length, linearBefore);

  // Build pressure while audio runs; no nodes or oscillators are added per tick.
  const afterFirst = { ...ctx.created };
  for (let i = 0; i < 240; i++) {
    run(motor, 25, 1);
    ctx.currentTime += 1 / 120;
    const rev = motor.rpm / motor.limit;
    const power = motor.shift > 0.16 ? 0.15 : motor.load;
    const limiterCut = motor.limiter > 0.052 ? 0.35 : 1;
    const expectedExhaust = (0.025 + 0.032 * power + 0.009 * rev) * limiterCut;
    update(motor);
    const voiceTargets = gainEvents(ctx, (e) => e.kind === 'target' && e.tau === 0.025
      && Math.abs(e.time - ctx.currentTime) < 1e-9);
    assert.ok(voiceTargets.some((e) => Math.abs(e.value - expectedExhaust) < 1e-9),
      'exhaust layer should retain a predictable base level');
    assert.ok(voiceTargets.length >= 4, 'continuous exhaust, intake, mechanical and gear layers update');
  }
  assert.deepEqual(ctx.created, afterFirst);

  // Smooth release fires bark/crack/vent automation aligned with fireSeconds.
  let liftFrame = -1;
  for (let i = 0; i < 36; i++) {
    const gas = Math.max(0, 1 - (i / 120) / 0.25);
    run(motor, 25, gas);
    ctx.currentTime += 1 / 120;
    const beforeEvents = gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length;
    update(motor);
    const after = gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length;
    if (after > beforeEvents) {
      liftFrame = i;
      assert.ok(motor.fx.fireSeconds > 0);
      break;
    }
  }
  assert.ok(liftFrame >= 0, 'expected audio transients on smooth lift');
  assert.equal(motor.fx.lift, 0);
  assert.equal(motor.fx.vent, 0);
  assert.deepEqual(ctx.created, afterFirst);

  // All gain values are finite and bounded; direct-to-output headroom stays safe.
  const peaks = new Map();
  for (const node of ctx.gainNodes) {
    const values = [node.gain.value, ...node.gain.events.map((e) => e.value)];
    for (const v of values) {
      assert.ok(Number.isFinite(v) && v >= 0 && v <= 0.6, `gain out of bounds: ${v}`);
    }
    for (const e of node.gain.events) {
      if (e.kind === 'linear' || e.kind === 'exp') assert.ok(e.value > 0, `${e.kind} must target positive gain`);
      if (e.time > ctx.currentTime + 0.001) assert.ok(e.time - ctx.currentTime < 0.5, 'unbounded queued automation');
    }
    if (node.connections.includes(output)) {
      const max = Math.max(...node.gain.events.map((e) => e.value), node.gain.value);
      peaks.set(node, max);
    }
  }
  const directSum = [...peaks.values()].reduce((a, b) => a + b, 0);
  assert.ok(directSum < 0.7, `output gain headroom too tight: ${directSum.toFixed(3)}`);

  // Automatic release remains scheduled for continuous voices if rendering stalls.
  const stallTargets = gainEvents(ctx, (e) => e.kind === 'target' && e.value === 0
    && Math.abs(e.time - (ctx.currentTime + 0.22)) < 1e-9 && e.tau === 0.08);
  assert.ok(stallTargets.length >= 4);
});

test('audio reset suppresses stale events, cancels pending snap and rebases lift detection', () => {
  const ctx = makeMockAudio();
  const noise = { connect: (dest) => dest };
  const output = {};
  const update = createEngineAudio(ctx, noise, output);
  const motor = buildBoost('mbattack');
  ctx.currentTime = 0.5;
  update(motor);
  const event = smoothLift(motor);
  // Rebuild and fire through audio so snap/tail automation exists.
  const m2 = buildBoost('mbattack');
  ctx.currentTime = 1;
  update(m2);
  let firedAt = -1;
  for (let i = 0; i < 36; i++) {
    const gas = Math.max(0, 1 - (i / 120) / 0.25);
    run(m2, 25, gas);
    ctx.currentTime += 1 / 120;
    const before = gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length;
    update(m2);
    const after = gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length;
    if (after > before) { firedAt = i; break; }
  }
  assert.ok(firedAt >= 0);
  assert.ok(event.lift > 0);

  // High load, pending flags and a future trailing snap are all cleared.
  m2.fx.boost = 0.9;
  m2.fx.lift = 0.8;
  m2.fx.vent = 0.7;
  m2.fx.snap = 1;
  m2.fx.fireSeconds = 0.2;
  m2.pop = true;
  const resetT = ctx.currentTime + 0.01;
  ctx.currentTime = resetT;
  update.reset(m2);
  assert.equal(m2.fx.boost, 0);
  assert.equal(m2.fx.fireSeconds, 0);
  assert.equal(m2.fx.lift, 0);
  assert.equal(m2.fx.vent, 0);
  assert.equal(m2.pop, false);
  assert.equal(gainEvents(ctx, (e) => e.time > resetT + 1e-9).length, 0,
    'reset must cancel future transient automation');

  // Input clearing on the first resumed frame must not invent a lift or replay.
  run(m2, 25, 0);
  ctx.currentTime += 1 / 120;
  const beforeResume = gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length;
  update(m2);
  assert.equal(m2.fx.lift, 0);
  assert.equal(m2.fx.vent, 0);
  assert.equal(m2.fx.fireSeconds, 0);
  assert.equal(gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length, beforeResume);

  // A new motor's pre-unlock flags are dropped too, and nodes stay bounded.
  const fresh = engineState('toyota', 175);
  fresh.fx = {
    boost: 0.4, fireSeconds: 0.2, lift: 0.9, vent: 0.9, upshift: 0.7, snap: 1, variant: 0.5,
    initialized: true, prevGear: 1, prevRev: 0.7, loadRef: 0.7,
    armed: true, liftCooldown: 0, fireCooldown: 0, ventCooldown: 0, seed: 11,
  };
  fresh.pop = true;
  ctx.currentTime = 2;
  const linear = gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length;
  update(fresh);
  assert.equal(gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length, linear);
  assert.equal(fresh.fx.lift, 0);
  assert.equal(fresh.fx.vent, 0);
  assert.equal(fresh.pop, false);
});

test('reset on a loaded fast motor clears pressure and gives a silent first resumed tick', () => {
  const ctx = makeMockAudio();
  const update = createEngineAudio(ctx, { connect: (dest) => dest }, {});
  const motor = engineState('mbattack', 215);
  motor.gear = 1;
  ctx.currentTime = 0;
  const opts = { automatic: false };
  for (let i = 0; i < 180; i++) {
    stepEngine(motor, 1 / 120, 11.7, 1, 0, false, false, false, opts);
    ctx.currentTime += 1 / 120;
    update(motor);
  }
  // Genuinely loaded, no prior lift/upshift or cooldown history. Crank pulse
  // envelopes use smooth target automation, so there are no one-shot ramps.
  assert.ok(motor.fx.boost > 0.4);
  assert.equal(motor.fx.lift, 0);
  assert.equal(motor.fx.vent, 0);
  assert.equal(motor.fx.upshift, 0);
  assert.equal(motor.fx.fireSeconds, 0);
  assert.equal(motor.fx.liftCooldown, 0);
  assert.equal(motor.fx.fireCooldown, 0);
  assert.equal(motor.fx.ventCooldown, 0);
  assert.equal(motor.pop, false);
  assert.equal(gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length, 0);

  const resetT = ctx.currentTime + 0.01;
  ctx.currentTime = resetT;
  update.reset(motor);
  assert.equal(motor.fx.boost, 0);
  assert.equal(motor.fx.fireSeconds, 0);
  assert.equal(motor.fx.armed, false);
  assert.equal(motor.pop, false);
  const rampsAtReset = gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length;
  assert.equal(rampsAtReset, 0);

  // First resumed tick with the pedal cleared: no legacy pop, no FX event,
  // and no new audible level ramps (only smooth target automation).
  stepEngine(motor, 1 / 120, 11.7, 0, 0, false, false, false, opts);
  ctx.currentTime += 1 / 120;
  const beforeUpdate = gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length;
  update(motor);
  assert.equal(motor.pop, false);
  assert.equal(motor.fx.lift, 0);
  assert.equal(motor.fx.vent, 0);
  assert.equal(motor.fx.upshift, 0);
  assert.equal(motor.fx.fireSeconds, 0);
  assert.equal(gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length, beforeUpdate);
  assert.equal(gainEvents(ctx, (e) => e.kind === 'linear' || e.kind === 'exp').length, 0);
});

test('vehicle acoustics differ by existing tune data and legacy pop remains available', () => {
  const stats = {};
  const pulseWaves = {};
  for (const [id, top] of [['mbattack', 215], ['nsorchid', 220], ['lotus', 230], ['arctic88', 205], ['toyota', 175]]) {
    const ctx = makeMockAudio();
    const update = createEngineAudio(ctx, { connect: (dest) => dest }, {});
    ctx.currentTime = 0.05;
    update(engineState(id, top));
    const freq = ctx.filters.map((f) => f.frequency.value);
    const bark = Math.min(...ctx.filters
      .filter((f) => f.type === 'bandpass')
      .map((f) => f.frequency.value));
    stats[id] = { max: Math.max(...freq), bark };
    pulseWaves[id] = ctx.oscillators.find((o) => o.wave)?.wave?.real;
    assert.ok(pulseWaves[id]?.length > 32, `${id} gets a 720-degree cylinder pulse wave`);
  }
  assert.ok(stats.mbattack.max > stats.nsorchid.max);
  assert.ok(stats.nsorchid.max > stats.toyota.max);
  assert.ok(stats.mbattack.bark > stats.nsorchid.bark);
  assert.ok(stats.nsorchid.bark > stats.toyota.bark);
  assert.ok(stats.mbattack.bark > stats.lotus.bark);
  assert.ok(stats.lotus.bark > stats.toyota.bark);
  const correlation = (a, b) => {
    let dot = 0, aa = 0, bb = 0;
    for (let i = 1; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; }
    return dot / Math.sqrt(aa * bb);
  };
  for (const [a,b] of [['mbattack','arctic88'],['mbattack','lotus'],['nsorchid','toyota']]) {
    assert.ok(correlation(pulseWaves[a],pulseWaves[b]) < 0.99, `${a} and ${b} should have different pulse spectra`);
  }

  // Legacy eight-argument pop still drives the historical crackle voice.
  const ctx = makeMockAudio();
  const update = createEngineAudio(ctx, { connect: (dest) => dest }, {});
  const legacy = engineState('sunset');
  ctx.currentTime = 0;
  update(legacy);
  for (let i = 0; i < 120; i++) legacyRun(legacy, 9, 1);
  legacyRun(legacy, 9, 0);
  assert.equal(legacy.pop, true);
  assert.equal(legacy.fx, undefined);
  ctx.currentTime = 1;
  update(legacy);
  const pops = gainEvents(ctx, (e) => e.kind === 'linear' && Math.abs(e.value - 0.18) < 1e-9);
  assert.ok(pops.length >= 1);
  assert.equal(legacy.pop, false);
});
