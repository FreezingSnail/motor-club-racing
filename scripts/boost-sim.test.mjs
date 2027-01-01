import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { stepEngineFx, resetEngineFx } from '../src/engine-effects.js';
import { frame, select, dynamics, demo } from './race-fixture.mjs?dynamics&assist';
import { defaultTune, defaultAids } from '../src/race-setup.js';

const HZ = 120, DT = 1 / HZ;

function mockMotor(family = 'turbo6', turboSize = 1) {
  return {
    id: 'p959stock', family, gear: 1, rpm: 5200, limit: 7000,
    load: 1, speed: 20, torque: 1, turboSize,
  };
}
function hold(motor, seconds, patch = {}) {
  const steps = Math.round(seconds * HZ);
  for (let i = 0; i < steps; i++) {
    Object.assign(motor, patch);
    stepEngineFx(motor, DT, false, false, false, 0);
  }
  return motor.fx;
}

test('boost sim reports vacuum at rest, builds pressure under load and scales with turbo size', () => {
  const small = mockMotor('turbo6', .6);
  const stock = mockMotor('turbo6', 1);
  const big = mockMotor('turbo6', 1.4);
  const idle = mockMotor('turbo6', .6);
  idle.load = 0; idle.speed = 0;
  stepEngineFx(idle, DT, false, false, false, 0);
  assert.equal(idle.fx.boost, 0);
  assert.ok(Math.abs(idle.fx.boostPsi - -8.5) < 1e-6);
  const fresh = mockMotor('turbo6', 1);
  fresh.load = 0; fresh.speed = 0;
  stepEngineFx(fresh, DT, false, false, false, 0);
  assert.ok(Math.abs(fresh.fx.boostPsi - -8.5) < 1e-6, 'fresh sim starts in vacuum');
  hold(small, 2);
  hold(stock, 2);
  hold(big, 2);
  assert.ok(stock.fx.boost > .7, 'stock turbo reaches boost');
  assert.ok(stock.fx.boostPsi > 8, 'stock turbo makes positive manifold pressure');
  assert.ok(small.fx.maxBoostPsi < stock.fx.maxBoostPsi && stock.fx.maxBoostPsi < big.fx.maxBoostPsi);
  assert.ok(small.fx.boostPsi <= small.fx.maxBoostPsi + 1e-9);
  assert.ok(big.fx.boostPsi <= big.fx.maxBoostPsi + 1e-9);
  // Small turbo spools faster; big turbo is still catching up after a short stab.
  const quickSmall = mockMotor('turbo6', .6), quickBig = mockMotor('turbo6', 1.4);
  hold(quickSmall, .35); hold(quickBig, .35);
  assert.ok(quickSmall.fx.boost > quickBig.fx.boost, 'small turbo spools sooner');
  assert.ok(quickBig.fx.boostPsi > 0 || quickBig.fx.boost > 0);
});

test('boost sim holds pressure with anti-lag on overrun and reset returns to vacuum', () => {
  const motor = mockMotor('turbo6', 1);
  hold(motor, 2.5);
  const built = motor.fx.boost;
  assert.ok(built > .7);
  hold(motor, .5, { load: .05 });
  assert.ok(motor.fx.antiLag > .05, 'anti-lag engages on high-boost overrun');
  assert.ok(motor.fx.boost > built * .35, 'anti-lag keeps pressure on lift');
  assert.ok(motor.fx.boostPsi > 0);
  resetEngineFx(motor);
  assert.equal(motor.fx.boost, 0);
  assert.equal(motor.fx.boostPsi, -8.5);
});

test('driving telemetry exposes boost pressure and turbo size', () => {
  dynamics.setMode('auto');
  dynamics.save('p959stock', { mode: 'auto', tune: { ...defaultTune('p959stock'), turbo: 1.4 }, aids: defaultAids('auto') });
  select('p959stock');
  for (let i = 0; i < HZ * 2.5; i++) frame({ throttle: 1 }, HZ);
  const t = demo.telemetry();
  assert.ok(t.boost > 0 && t.boost <= 1);
  assert.ok(t.boostPsi > 0, 'positive boost pressure under load');
  assert.ok(t.boostPsi <= t.boostMaxPsi + 1e-9);
  assert.equal(t.turboSize, 1.4);
  assert.ok(t.boostMaxPsi > 18, 'big turbo raises peak pressure');
  assert.ok(Number.isFinite(t.antiLag));
});

test('boost torque multiplier loads off-boost torque and reaches full spool under power', async () => {
  const { engineState, stepEngine, applyDrivetrain } = await import('../src/engine-audio.js');
  const motor = engineState('p959stock');
  applyDrivetrain(motor, { tune: { turbo: 1, gears: [1, 1, 1, 1, 1, 1], finalDrive: 1 } });
  const opts = { automatic: true, speeds: null, frontPower: .25 };
  stepEngine(motor, DT, 10, 1, 0, false, false, false, opts);
  assert.ok(motor.boostTorque >= .72 && motor.boostTorque < .9, 'off-boost launch torque is reduced');
  for (let i = 0; i < HZ * 4; i++) stepEngine(motor, DT, 12 + i * DT * 2, 1, 0, false, false, false, opts);
  assert.ok(motor.boostTorque > .9, 'built boost restores most of the calibrated torque');
  assert.ok(motor.fx.boost > .5 && motor.fx.boostPsi > 5);
});

test('bigger turbo changes measured acceleration and pressure beyond static tune', () => {
  const run = turbo => {
    dynamics.setMode('auto');
    dynamics.save('p959stock', { mode: 'auto', tune: { ...defaultTune('p959stock'), turbo }, aids: defaultAids('auto') });
    let t = select('p959stock');
    t = frame({}, HZ);
    let sprint = null;
    for (let i = 1; i <= HZ * 12; i++) {
      t = frame({ throttle: 1 }, HZ);
      if (sprint === null && t.speed * 3.6 >= 100) sprint = i * DT;
    }
    return { sprint, boostPsi: t.boostPsi, maxPsi: t.boostMaxPsi };
  };
  const small = run(.6), big = run(1.4);
  assert.ok(small.sprint > big.sprint, 'small turbo spools and accelerates slower');
  assert.ok(big.maxPsi > small.maxPsi);
  assert.ok(big.boostPsi > small.boostPsi);
});

test('HUD renders the boost gauge styles and telemetry row', async () => {
  const driving = await readFile(new URL('../src/driving.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/style.css', import.meta.url), 'utf8');
  const tuning = await readFile(new URL('../src/race-tuning.js', import.meta.url), 'utf8');
  assert.match(driving, /class="drive-boost"/);
  assert.match(driving, /boostPsiEl\.textContent=psiText/);
  assert.match(css, /\.drive-boost-track/);
  assert.match(css, /--boost/);
  assert.match(tuning, /\["boost"|'boost', 'Boost'/);
  assert.match(tuning, /boostText/);
  const garage = await readFile(new URL('../src/garage.js', import.meta.url), 'utf8');
  assert.match(garage, /function buildPreviewMotor/);
  assert.match(garage, /applyDrivetrain\(motor,\{tune:savedTune\(id\)\}\)/);
  assert.match(garage, /previewMotor=buildPreviewMotor\(selected\)/);
  assert.match(garage, /boostPsi/);
  assert.match(garage, /Max boost/);
});
