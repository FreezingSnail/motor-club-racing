// Crank-angle engine pressure synthesizer checks. Run with:
// node --test scripts/engine-worklet.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { engineState } from '../src/engine-audio.js';

const SOURCE = readFileSync(new URL('../src/engine-worklet.js', import.meta.url), 'utf8');
const IDs = [
  'mbstock', 'mbattack', 'nsorchid', 'xtbase85', 'sunset', 'exa88',
  'arctic88', 'lotus', 'toyota', 'sunliner', 'roadliner', 'daytripper',
  'rambler', 'campout', 'longhaul', 'silverline', 'bosozoku', 'mintbosozoku',
];

function loadWorklet(sampleRate = 44100) {
  let Processor;
  let registered = null;
  const sandbox = {
    Math, Float32Array, Float64Array, Int32Array, Uint8Array, Number, Object, Array,
    console,
    sampleRate,
    registerProcessor(name, cls) { registered = name; Processor = cls; },
    AudioWorkletProcessor: class {
      constructor() { this.port = { onmessage: null }; }
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(SOURCE, sandbox, { filename: 'engine-worklet.js' });
  return { sandbox, Processor, registered, api: sandbox.MotorClubEngineSynth };
}

function render(api, id, motor, { rpm, load, boost = 0, cut = 0, interior = false, seconds = .6, sampleRate = 44100, ...extra } = {}) {
  const spec = api.specFor(id, motor);
  const engine = api.createSynthEngine(spec, sampleRate);
  engine.setState({ rpm, load, boost, cut, interior, silence: false, ...extra });
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = engine.sample();
  return { out, spec };
}

function stats(out, sampleRate = 44100) {
  let sum = 0, sq = 0, peak = 0, dc = 0;
  for (let i = 0; i < out.length; i++) {
    const v = out[i];
    sum += v; sq += v * v; dc += Math.abs(v);
    peak = Math.max(peak, Math.abs(v));
  }
  return { rms: Math.sqrt(sq / out.length), peak, dc: sum / out.length, meanAbs: dc / out.length };
}

function bandEnergy(out, sampleRate, lo, hi) {
  const start = Math.round(out.length * .1);
  let total = 0;
  const step = 25;
  for (let f = lo; f <= hi; f += step) {
    const w = 2 * Math.PI * f / sampleRate;
    const coeff = 2 * Math.cos(w);
    let s1 = 0, s2 = 0;
    for (let i = start; i < out.length; i++) {
      const s = out[i] + coeff * s1 - s2;
      s2 = s1; s1 = s;
    }
    total += s1 * s1 + s2 * s2 - coeff * s1 * s2;
  }
  return total;
}

function dominantHz(out, sampleRate, lo = 25, hi = 400) {
  let best = 0, bestF = 0;
  const start = Math.round(out.length * .1);
  for (let f = lo; f <= hi; f += 2) {
    const w = 2 * Math.PI * f / sampleRate;
    const coeff = 2 * Math.cos(w);
    let s1 = 0, s2 = 0;
    for (let i = start; i < out.length; i++) {
      const s = out[i] + coeff * s1 - s2;
      s2 = s1; s1 = s;
    }
    const p = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    if (p > best) { best = p; bestF = f; }
  }
  return bestF;
}

function correlation(a, b) {
  const n = Math.min(a.length, b.length);
  const off = Math.floor(n * .2);
  let dot = 0, aa = 0, bb = 0;
  for (let i = off; i < n; i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return dot / Math.sqrt(Math.max(1e-12, aa * bb));
}

test('worklet loads and exposes a distinct acoustic spec for every vehicle', () => {
  const { api, registered, Processor } = loadWorklet();
  assert.equal(registered, 'motor-club-engine-synth');
  assert.equal(typeof Processor, 'function');
  const families = new Set();
  const headers = new Set();
  for (const id of IDs) {
    const spec = api.specFor(id, null);
    assert.equal(spec.cylinders, spec.headers.length);
    assert.equal(spec.firing.length, spec.cylinders);
    assert.equal(spec.fireAngle.length, spec.cylinders);
    assert.ok(spec.mufflerTune > 80 && spec.mufflerTune < 400);
    assert.ok(spec.headerDelay.every((d) => d > .0005 && d < .005));
    families.add(spec.family);
    headers.add(spec.headers.join(','));
  }
  assert.equal(families.size, 7);
  assert.ok(headers.size >= 14, 'header geometry should differentiate vehicles');
  assert.notDeepEqual(api.specFor('lotus', {}).firing, api.specFor('bosozoku', {}).firing);
});

test('pressure synth is bounded, DC-free and tracks firing frequency', () => {
  const { api } = loadWorklet();
  for (const [id, rpm, gas] of [['bosozoku', 2400, .9], ['mbstock', 1600, .2], ['sunliner', 1200, .6], ['lotus', 5200, 1]]) {
    const { out, spec } = render(api, id, null, { rpm, load: gas, seconds: .8 });
    const s = stats(out);
    assert.ok(s.rms > .01 && s.rms < .8, `${id} rms ${s.rms}`);
    assert.ok(s.peak <= 1, `${id} peak ${s.peak}`);
    assert.ok(Math.abs(s.dc) < .02, `${id} dc ${s.dc}`);
    const expected = rpm * spec.cylinders / 120;
    const found = dominantHz(out, 44100, Math.max(20, expected * .6), Math.min(600, expected * 1.4));
    assert.ok(Math.abs(found - expected) < Math.max(12, expected * .08),
      `${id}: expected firing ${expected.toFixed(1)} Hz, found ${found} Hz`);
  }
});

test('low-frequency energy dominates: no thin high-pitched buzz', () => {
  const { api } = loadWorklet();
  const motor = { cylinders: 4, limit: 7900, idle: 950 };
  for (const rpm of [1200, 2800, 4800]) {
    const { out } = render(api, 'mbattack', motor, { rpm, load: .8, boost: .6, seconds: .8 });
    const low = bandEnergy(out, 44100, 30, 420);
    const high = bandEnergy(out, 44100, 1400, 6000);
    assert.ok(low > high * 2, `rpm ${rpm}: low ${low.toFixed(0)} vs high ${high.toFixed(0)}`);
  }
  const { out: v8 } = render(api, 'bosozoku', { cylinders: 8, limit: 5100, idle: 680 }, { rpm: 2200, load: .9, seconds: .8 });
  assert.ok(bandEnergy(v8, 44100, 40, 320) > bandEnergy(v8, 44100, 1600, 6000) * 2);
});

test('vehicles sound distinct and header geometry changes the tone', () => {
  const { api } = loadWorklet();
  const outputs = {};
  for (const [id, cyl] of [['mbattack', 4], ['bosozoku', 8], ['sunliner', 6], ['lotus', 8], ['toyota', 6]]) {
    outputs[id] = render(api, id, { cylinders: cyl, limit: 7000, idle: 900 }, { rpm: 2600, load: .85, seconds: .6 }).out;
  }
  for (const [a, b] of [['mbattack', 'bosozoku'], ['bosozoku', 'lotus'], ['sunliner', 'toyota'], ['mbattack', 'sunliner']]) {
    assert.ok(Math.abs(correlation(outputs[a], outputs[b])) < .92, `${a} vs ${b} too similar`);
  }
  const base = api.specFor('mbattack', { cylinders: 4, limit: 7350, idle: 900 });
  const long = { ...base, headers: base.headers.map((l) => l * 2), headerDelay: base.headerDelay.map((d) => d * 2) };
  const a = api.createSynthEngine(base, 44100);
  const b = api.createSynthEngine(long, 44100);
  const state = { rpm: 3200, load: .9, boost: .5, cut: 0, interior: false, silence: false };
  a.setState(state); b.setState(state);
  const xa = new Float32Array(16000), xb = new Float32Array(16000);
  for (let i = 0; i < xa.length; i++) { xa[i] = a.sample(); xb[i] = b.sample(); }
  assert.ok(Math.abs(correlation(xa, xb)) < .9, 'header length should alter waveform');
});

test('load, boost and cut shape level; interior adds low-end; reset silences', () => {
  const { api } = loadWorklet();
  const motor = { cylinders: 4, limit: 7350, idle: 900 };
  const idle = stats(render(api, 'mbattack', motor, { rpm: 1400, load: .05, seconds: .8 }).out).rms;
  const wot = stats(render(api, 'mbattack', motor, { rpm: 4200, load: 1, boost: .8, seconds: .8 }).out).rms;
  const cut = stats(render(api, 'mbattack', motor, { rpm: 4200, load: 1, boost: .8, cut: 1, seconds: .8 }).out).rms;
  assert.ok(wot > idle * 1.4, 'load/boost should raise level');
  assert.ok(cut < wot, 'torque cut should drop level');

  const ext = render(api, 'mbattack', motor, { rpm: 2600, load: .8, interior: false, seconds: .8 }).out;
  const int = render(api, 'mbattack', motor, { rpm: 2600, load: .8, interior: true, seconds: .8 }).out;
  const ratio = (x) => bandEnergy(x, 44100, 40, 220) / Math.max(1, bandEnergy(x, 44100, 600, 4000));
  assert.ok(ratio(int) > ratio(ext) * 1.15, 'interior should emphasize low frequencies');

  const engine = api.createSynthEngine(api.specFor('mbattack', motor), 44100);
  engine.setState({ rpm: 3000, load: .9, boost: .5, cut: 0, interior: false, silence: false });
  for (let i = 0; i < 4000; i++) engine.sample();
  engine.reset();
  engine.setState({ rpm: 3000, load: .9, boost: .5, cut: 0, interior: false, silence: true });
  let peak = 0;
  for (let i = 0; i < 1000; i++) peak = Math.max(peak, Math.abs(engine.sample()));
  assert.equal(peak, 0);
});

test('worklet processor posts motor and state updates and renders audio', () => {
  const { Processor } = loadWorklet(44100);
  const proc = new Processor();
  const out = new Float32Array(128);
  proc.process([], [[out]]);
  assert.ok(out.every((v) => v === 0));
  proc.port.onmessage({ data: { type: 'motor', id: 'lotus', motor: { cylinders: 8, limit: 7350, idle: 900 }, state: { rpm: 2600, load: .8, boost: .4, cut: 0, interior: false, silence: false } } });
  for (let i = 0; i < 40; i++) proc.process([], [[out]]);
  assert.ok(stats(out).rms > .005);
  proc.port.onmessage({ data: { type: 'reset' } });
  proc.port.onmessage({ data: { type: 'state', state: { rpm: 900, load: 0, boost: 0, cut: 0, interior: false, silence: true } } });
  proc.process([], [[out]]);
  assert.ok(out.every((v) => v === 0));
});

test('turbo spool adds broad midrange roar without a piercing high whistle', () => {
  const { api } = loadWorklet();
  const motor = { cylinders: 4, limit: 7350, idle: 900, brightness: 2800 };
  const base = render(api, 'mbattack', motor, { rpm: 3200, load: .9, boost: 0, seconds: .8 }).out;
  const spool = render(api, 'mbattack', motor, { rpm: 3200, load: .9, boost: .9, seconds: .8 }).out;
  const mid = (x) => bandEnergy(x, 44100, 180, 1300);
  const high = (x) => bandEnergy(x, 44100, 2400, 6000);
  assert.ok(mid(spool) > mid(base) * 1.2, 'boost should add midrange spool/roar');
  assert.ok(high(spool) < mid(spool) * .25, 'turbo must not produce a high-pitched whistle');
  assert.ok(stats(spool).peak <= 1);

  const low = render(api, 'lotus', { cylinders: 8, limit: 7350, idle: 900 }, { rpm: 3600, load: .9, boost: .2, seconds: .6 }).out;
  const highBoost = render(api, 'lotus', { cylinders: 8, limit: 7350, idle: 900 }, { rpm: 3600, load: .9, boost: 1, seconds: .6 }).out;
  assert.ok(mid(highBoost) > mid(low) * 1.15);
  assert.ok(high(highBoost) < mid(highBoost) * .25);

  const i6 = render(api, 'nsorchid', { cylinders: 6, limit: 6700, idle: 800 }, { rpm: 3200, load: .9, boost: .9, seconds: .6 }).out;
  assert.ok(Math.abs(correlation(spool.slice(8820), i6.slice(8820))) < .92);
});

test('lift/BOV transients fire once, decay, and stay bounded; NA cars ignore turbo cues', () => {
  const { api } = loadWorklet();
  const motor = { cylinders: 4, limit: 7350, idle: 900, brightness: 2600 };
  const spec = api.specFor('mbattack', motor);
  const run = (turbo, cue) => {
    const e = api.createSynthEngine(spec, 44100);
    e.setState({ rpm: 3400, load: .2, boost: .7, cut: 0, interior: false, turbo, silence: false, ...cue });
    const n = Math.round(.45 * 44100);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = e.sample();
    return { peakFirst: stats(out.subarray(0, Math.round(.16 * 44100))).peak,
      peakTail: stats(out.subarray(Math.round(.32 * 44100))).peak,
      rms: stats(out).rms };
  };
  const quiet = run(true, {});
  const lift = run(true, { vent: .9, lift: .9, snap: 1, variant: .6 });
  assert.ok(lift.peakFirst > quiet.peakFirst * 1.15, 'BOV/bark should add a lift transient');
  assert.ok(lift.peakTail < lift.peakFirst, 'transient should decay');
  assert.ok(lift.peakFirst <= 1);
  const quietNa = run(false, {});
  const na = run(false, { vent: .9, lift: .9, snap: 1, variant: .6 });
  assert.equal(na.peakFirst, quietNa.peakFirst, 'non-turbo synthesizer ignores turbo cues');
  assert.equal(na.rms, quietNa.rms);
});

test('anti-lag fires repeated exhaust bangs and sustains compressor spool', () => {
  const { api } = loadWorklet();
  const motor = { cylinders: 4, limit: 7350, idle: 900, brightness: 2700 };
  const base = render(api, 'mbattack', motor, { rpm: 3200, load: .05, boost: .8, seconds: .6 });
  const als = render(api, 'mbattack', motor, { rpm: 3200, load: .05, boost: .8, antiLag: .9, seconds: .6 });
  const x = als.out;
  const threshold = stats(base.out).peak * .55;
  let bangs = 0;
  let last = -9999;
  for (let i = 2; i < x.length - 2; i++) {
    if (x[i] > threshold && x[i] >= x[i - 1] && x[i] > x[i + 1] && (i - last) > 44100 * .025) {
      bangs++; last = i;
    }
  }
  assert.ok(bangs >= 4, `expected repeated anti-lag bangs, found ${bangs}`);
  assert.ok(stats(als.out).rms > stats(base.out).rms * 1.05, 'anti-lag raises overrun level');
  assert.ok(stats(als.out).peak <= 1);

  const naBase = render(api, 'sunset', { cylinders: 4, limit: 7900, idle: 950 }, { rpm: 3200, load: .05, boost: .8, seconds: .4 }).out;
  const naAls = render(api, 'sunset', { cylinders: 4, limit: 7900, idle: 950 }, { rpm: 3200, load: .05, boost: .8, antiLag: .9, seconds: .4 }).out;
  assert.equal(correlation(naBase, naAls), 1, 'NA cars ignore anti-lag');
});

test('startup unlocks quietly: no initial pressure bang and bounded idle level', () => {
  const { api } = loadWorklet();
  for (const id of ['roadliner', 'bosozoku', 'mbattack', 'lotus', 'toyota', 'sunliner']) {
    const motor = engineState(id, 200);
    const engine = api.createSynthEngine(api.specFor(id, motor), 44100);
    engine.setState({ rpm: motor.idle, load: .12, boost: 0, cut: 0, interior: false, silence: false });
    const out = new Float32Array(88200);
    for (let i = 0; i < out.length; i++) out[i] = engine.sample();
    const first20 = stats(out.subarray(0, 882)).peak;
    const first150 = stats(out.subarray(0, 6615)).peak;
    const steady = stats(out.subarray(44100)).peak;
    assert.ok(first20 < steady * .3, `${id} should fade in without an initial click`);
    assert.ok(first150 <= .25 && first150 <= steady * 2, `${id} startup bang ${first150} vs steady ${steady}`);
  }
});

test('no vehicle has a dead impulse response (id-length seed regression)', () => {
  const { api } = loadWorklet();
  for (const id of IDs) {
    const spec = api.specFor(id, null);
    const { out } = render(api, id, null, { rpm: Math.min(3200, spec.limit * .7), load: .85, boost: .5, seconds: .5 });
    const s = stats(out);
    assert.ok(s.rms > .03, `${id} rms ${s.rms} — impulse response may be cancelling the exhaust`);
    assert.ok(s.peak <= 1, `${id} peak ${s.peak}`);
  }
  // Lotus specifically: low exhaust body must dominate broadband air.
  const { out } = render(api, 'lotus', { cylinders: 8, limit: 7350, idle: 900, brightness: 2295 },
    { rpm: 3200, load: .9, boost: .7, seconds: .8 });
  const low = bandEnergy(out, 44100, 50, 300);
  const air = bandEnergy(out, 44100, 1500, 6000);
  assert.ok(low > air * 8, `lotus low ${low.toFixed(0)} vs air ${air.toFixed(0)}`);
});

test('wastegate whistle is quiet and strongly gated by built boost', () => {
  const { api } = loadWorklet();
  const motor = { cylinders: 4, limit: 7350, idle: 900, brightness: 2800 };
  const whistle = (x) => bandEnergy(x, 44100, 1800, 4200);
  const mid = (x) => bandEnergy(x, 44100, 180, 1300);
  const low = render(api, 'mbattack', motor, { rpm: 3600, load: .9, boost: .45, seconds: .8 }).out;
  const full = render(api, 'mbattack', motor, { rpm: 3600, load: .9, boost: .95, seconds: .8 }).out;
  assert.ok(whistle(full) > whistle(low) * 1.8,
    `whistle should grow with built boost: ${whistle(full)} vs ${whistle(low)}`);
  assert.ok(whistle(full) < mid(full) * .18, 'wastegate whistle must stay well under the exhaust body');
  // Lotus (turbo8) gets the same gating, with its deeper roar retained.
  const lotusLow = render(api, 'lotus', { cylinders: 8, limit: 7350, idle: 900 }, { rpm: 3800, load: .9, boost: .45, seconds: .8 }).out;
  const lotusFull = render(api, 'lotus', { cylinders: 8, limit: 7350, idle: 900 }, { rpm: 3800, load: .9, boost: .95, seconds: .8 }).out;
  assert.ok(whistle(lotusFull) > whistle(lotusLow) * 1.5);
  assert.ok(whistle(lotusFull) < mid(lotusFull) * .18);
});

test('every car idles audibly (no near-silent straight-pipe idle)', () => {
  const { api } = loadWorklet();
  for (const id of IDs) {
    const spec = api.specFor(id, null);
    const { out } = render(api, id, null, { rpm: Math.max(spec.idle, 650), load: .12, boost: 0, seconds: .6 });
    const s = stats(out);
    assert.ok(s.rms > .012, `${id} idle rms ${s.rms.toFixed(4)} too quiet`);
    assert.ok(s.peak <= 1);
  }
});

test('GO load step after idle warm-up does not overshoot into a slam', () => {
  const { api } = loadWorklet();
  for (const id of ['lotus', 'mbattack', 'roadliner', 'toyota']) {
    const motor = engineState(id, 215);
    const engine = api.createSynthEngine(api.specFor(id, motor), 44100);
    const st = (load, rpm, boost = 0) => ({ rpm, load, boost, cut: 0, interior: false, silence: false });
    engine.setState(st(0, motor.idle));
    for (let i = 0; i < 88200; i++) engine.sample();
    engine.setState(st(1, motor.idle + 800, .1));
    const out = new Float32Array(88200);
    for (let i = 0; i < out.length; i++) out[i] = engine.sample();
    const first100 = stats(out.subarray(0, 4410)).peak;
    const steady = stats(out.subarray(44100)).peak;
    assert.ok(first100 <= .25, `${id} GO step peak ${first100}`);
    assert.ok(first100 <= steady * 1.5, `${id} GO step overshoot ${first100} vs steady ${steady}`);
  }
});

test('real-time budget: one second of audio renders well under a second', () => {
  const { api } = loadWorklet(44100);
  const engine = api.createSynthEngine(api.specFor('lotus', { cylinders: 8, limit: 7350, idle: 900 }), 44100);
  engine.setState({ rpm: 5200, load: 1, boost: 1, cut: 0, interior: false, silence: false });
  const t0 = performance.now();
  for (let i = 0; i < 44100; i++) engine.sample();
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 700, `one second took ${elapsed.toFixed(0)} ms`);
});
