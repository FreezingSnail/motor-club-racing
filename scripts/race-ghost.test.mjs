import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GHOST_STRIDE, createGhostRecorder, sanitizeGhost, sampleGhost, ghostTimeAtProgress, ghostEndTime,
} from '../src/race-ghost.js';
import { createRaceSession } from '../src/race-session.js';

function lap(race, { dt = .1, steps = 120, cut = 0, pose = true } = {}) {
  for (let i = 1; i <= steps; i++) {
    const progress = (i % 120) / 120;
    race.step(dt, progress, i !== cut, 20, .04, false, false,
      pose ? { x: progress * 1000, y: 2 + progress, z: 5, heading: progress * Math.PI } : undefined);
  }
}

test('ghost recorder samples at a fixed rate and finish appends the lap endpoint', () => {
  const recorder = createGhostRecorder(12);
  for (let i = 1; i <= 120; i++) {
    recorder.sample(i / 120, i, i * .5, 0, i * .01, i / 120);
  }
  const ghost = recorder.finish(1, { x: 120, y: 60, z: 0, heading: 1.2, progress: 1 });
  assert.ok(ghost);
  const count = ghost.pts.length / GHOST_STRIDE;
  assert.ok(count >= 12 && count <= 15, 'about 12 Hz over one second, got ' + count);
  assert.ok(ghostEndTime(ghost) >= .99);
  assert.equal(ghost.pts[0] > 0, true);
  for (let i = 1; i < count; i++) {
    assert.ok(ghost.pts[i * GHOST_STRIDE] > ghost.pts[(i - 1) * GHOST_STRIDE]);
  }
});

test('ghost sanitizer rejects malformed data and playback interpolates transforms', () => {
  assert.equal(sanitizeGhost(null), null);
  assert.equal(sanitizeGhost({ pts: [0, 1, 2] }), null);
  assert.equal(sanitizeGhost({ pts: [0, 0, 0, 0, 0, 0, 1, NaN, 0, 0, 0, 1] }), null);
  const ghost = sanitizeGhost({
    v: 1, hz: 12,
    pts: [
      0, 0, 1, 0, 0, 0,
      .5, 100, 2, 10, Math.PI - .1, .5,
      1, 200, 3, 20, -Math.PI + .1, 1,
    ],
  });
  assert.ok(ghost);
  const half = sampleGhost(ghost, .5);
  assert.ok(half);
  assert.ok(Math.abs(half.x - 100) < 1e-6);
  assert.ok(Math.abs(half.z - 10) < 1e-6);
  const mid = sampleGhost(ghost, .75);
  assert.ok(mid);
  assert.ok(Math.abs(mid.x - 150) < 1e-6);
  assert.ok(Math.abs(mid.heading - Math.PI) < 1e-3, 'heading takes the short wrap');
  assert.equal(sampleGhost(ghost, 2).finished, true);
  assert.equal(ghostTimeAtProgress(ghost, .5), .5);
  assert.equal(ghostTimeAtProgress(ghost, 1), 1);
});

test('race session records the best lap ghost and restores it across resets', () => {
  const race = createRaceSession({ querySelector: () => null });
  race.reset('portside', 'p959stock', 'auto');
  lap(race);
  assert.ok(Math.abs(race.snapshot().best - 12) < 1e-6);
  const ghost = race.ghost;
  assert.ok(ghost, 'best lap keeps a ghost');
  const ghostPts = ghost.pts.slice();
  assert.equal(ghost.pts.length % GHOST_STRIDE, 0);
  assert.ok(ghostEndTime(ghost) >= 11.99);
  const sample = race.ghostAt(3);
  assert.ok(sample && Number.isFinite(sample.x) && Number.isFinite(sample.heading));
  race.reset('portside', 'p959stock', 'auto');
  assert.ok(Math.abs(race.snapshot().best - 12) < 1e-6);
  assert.ok(race.ghost, 'reset restores the saved ghost');
  assert.equal(race.snapshot().ghostDelta, null);
  // Start a new lap; the live delta compares against the restored ghost.
  for (let i = 1; i <= 30; i++) race.step(.1, i / 120, true, 20, .04, false, false,
    { x: i, y: 0, z: 0, heading: 0 });
  assert.ok(Number.isFinite(race.snapshot().ghostDelta));
  // A slower lap does not replace the ghost.
  lap(race, { dt: .2, steps: 60 });
  assert.deepEqual(race.ghost.pts, ghostPts);
});

test('race session ignores AI, cuts and off-road laps when recording ghosts', () => {
  for (const options of [{ cut: 40 }, { ai: true }]) {
    const race = createRaceSession({ querySelector: () => null });
    race.reset('portside', 'p959stock', 'auto');
    if (options.ai) {
      for (let i = 1; i <= 120; i++) {
        race.step(.1, (i % 120) / 120, true, 20, .04, false, true, { x: i, y: 0, z: 0, heading: 0 });
      }
    } else lap(race, options);
    assert.equal(race.snapshot().best, Infinity);
    assert.equal(race.ghost, null);
  }
  const race = createRaceSession({ querySelector: () => null });
  race.reset('portside', 'p959stock', 'auto');
  for (let i = 1; i <= 60; i++) race.step(.1, i / 120, false, 20, .04, false, false, { x: i, y: 0, z: 0, heading: 0 });
  for (let i = 61; i <= 120; i++) race.step(.1, i / 120, true, 20, .04, false, false, { x: i, y: 0, z: 0, heading: 0 });
  assert.equal(race.ghost, null);
});


test('open sprint stages record a best finish and ghost', () => {
  const race = createRaceSession({ querySelector: () => null });
  race.reset('akina-sprint', 'p959lemans', 'auto');
  for (let i = 1; i <= 120; i++) {
    const progress = i / 120;
    race.step(.1, progress, true, 25, .04, false, false,
      { x: progress * 2000, y: 10, z: 0, heading: 0 });
  }
  assert.ok(race.finish({ x: 1980, y: 10, z: 0, heading: 0 }), 'valid finish is recorded');
  assert.ok(race.snapshot().best > 0);
  assert.ok(race.ghost, 'sprint finish keeps a ghost');
  race.reset('akina-sprint', 'p959lemans', 'auto');
  assert.ok(race.ghost, 'sprint ghost restores on reset');
  const ai = createRaceSession({ querySelector: () => null });
  ai.reset('akina-sprint', 'p959lemans', 'auto');
  for (let i = 1; i <= 120; i++) ai.step(.1, i / 120, true, 25, .04, false, true, { x: i, y: 0, z: 0, heading: 0 });
  assert.equal(ai.finish({ x: 0, y: 0, z: 0, heading: 0 }, true), false);
  assert.equal(ai.snapshot().best, Infinity);
});

test('lap record persistence stores the ghost object and still reads legacy numbers', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map();
  globalThis.window = globalThis;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, String(value)),
    },
  });
  try {
    const first = createRaceSession({ querySelector: () => null });
    first.reset('portside', 'p959stock', 'auto', 'rev1');
    lap(first);
    const saved = [...store.entries()].find(([key]) => key.startsWith('comfyrv.lap.v2.portside'));
    assert.ok(saved);
    const parsed = JSON.parse(saved[1]);
    assert.ok(Math.abs(parsed.time - 12) < 1e-6);
    assert.ok(parsed.ghost && Array.isArray(parsed.ghost.pts));

    const second = createRaceSession({ querySelector: () => null });
    second.reset('portside', 'p959stock', 'auto', 'rev1');
    assert.ok(Math.abs(second.snapshot().best - 12) < 1e-6);
    assert.ok(second.ghost, 'new session restores the persisted ghost');

    const legacy = createRaceSession({ querySelector: () => null });
    const legacyKey = 'comfyrv.lap.v2.redstone.p959stock.auto';
    store.set(legacyKey, JSON.stringify(7.5));
    legacy.reset('redstone', 'p959stock', 'auto');
    assert.equal(legacy.snapshot().best, 7.5);
    assert.equal(legacy.ghost, null);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else delete globalThis.localStorage;
  }
});
