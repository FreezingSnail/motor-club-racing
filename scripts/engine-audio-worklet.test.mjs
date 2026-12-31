// AudioWorklet wiring for the crank-angle engine synth.
// Run with: node --test scripts/engine-audio-worklet.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEngineAudio, engineState, stepEngine } from '../src/engine-audio.js';

const WORKLET_SOURCE = readFileSync(new URL('../src/engine-worklet.js', import.meta.url), 'utf8');

function param(initial = 0) {
  return {
    value: initial,
    events: [],
    cancelScheduledValues() {},
    setTargetAtTime(v) { this.value = v; },
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; },
    exponentialRampToValueAtTime(v) { this.value = v; },
  };
}

function makeContext() {
  const ctx = {
    currentTime: 0,
    destination: {},
    modules: [],
    nodes: [],
    audioWorklet: {
      async addModule(url) { ctx.modules.push(url); },
    },
    createGain: () => ({ gain: param(1), connect: (d) => d }),
    createBiquadFilter: () => ({ type: 'lowpass', frequency: param(350), Q: param(1), gain: param(0), connect: (d) => d }),
    createOscillator: () => ({
      type: 'sine', frequency: param(440), connect: (d) => d,
      setPeriodicWave() {}, start() {}, stop() {},
    }),
    createPeriodicWave: (real, imag) => ({ real, imag }),
  };
  ctx.AudioWorkletNode = class {
    constructor(context, name, opts) {
      this.name = name;
      this.opts = opts;
      this.messages = [];
      this.port = { postMessage: (m) => this.messages.push(m) };
      ctx.nodes.push(this);
    }
    connect(dest) { this.connected = dest; return dest; }
  };
  return ctx;
}

test('worklet loads once, connects to output, receives motor and frame state, and resets', async () => {
  const ctx = makeContext();
  const output = {};
  const noise = { connect: (d) => d };
  const update = createEngineAudio(ctx, noise, output, { workletCode: WORKLET_SOURCE });
  assert.equal(await update.workletReady, true);
  assert.equal(ctx.modules.length, 1);
  assert.equal(ctx.nodes.length, 1);
  const node = ctx.nodes[0];
  assert.equal(node.name, 'motor-club-engine-synth');
  assert.equal(node.connected, output);
  assert.equal(node.opts.numberOfOutputs, 1);

  const motor = engineState('mbattack', 215);
  motor.gear = 3;
  for (let i = 0; i < 180; i++) {
    stepEngine(motor, 1 / 120, 25, 1, 0, false, false, false, { automatic: false });
    ctx.currentTime += 1 / 120;
    update(motor, { interior: i > 30 });
  }
  let postedVent = 0;
  for (let i = 0; i < 36; i++) {
    const gas = Math.max(0, 1 - (i / 120) / .25);
    stepEngine(motor, 1 / 120, 25, gas, 0, false, false, false, { automatic: false });
    ctx.currentTime += 1 / 120;
    update(motor);
    postedVent = Math.max(postedVent, ...node.messages.filter((m) => m.type === 'state').map((m) => m.state.vent || 0));
  }
  assert.ok(postedVent > .15, 'turbo lift/BOV cue should be posted to worklet');
  assert.equal(motor.fx.vent, 0, 'worklet consumes pending turbo cues');
  assert.equal(motor.fx.lift, 0);
  assert.equal(motor.pop, false);
  const motorMsgs = node.messages.filter((m) => m.type === 'motor');
  const stateMsgs = node.messages.filter((m) => m.type === 'state');
  assert.equal(motorMsgs.length, 1);
  assert.equal(motorMsgs[0].id, 'mbattack');
  assert.equal(motorMsgs[0].motor.cylinders, 4);
  assert.equal(stateMsgs.length, 216);
  assert.equal(stateMsgs[0].state.interior, false);
  assert.equal(stateMsgs[179].state.interior, true);
  assert.equal(stateMsgs.at(-1).state.interior, false);
  assert.ok(stateMsgs.at(-1).state.rpm > motor.idle);
  assert.equal(stateMsgs[179].state.load, 1);
  assert.equal(stateMsgs.at(-1).state.load, 0);
  assert.ok(stateMsgs.every((m) => m.state.turbo === true));
  assert.ok(Math.max(...stateMsgs.map((m) => m.state.boost)) > .5);
  assert.ok(Math.max(...stateMsgs.map((m) => m.state.antiLag || 0)) > .25,
    'anti-lag should be posted on high-boost overrun');
  assert.equal(stateMsgs.at(-1).state.silence, false);

  update.reset(motor);
  assert.equal(node.messages.at(-1).type, 'reset');

  // Switching vehicles rebinds the worklet's acoustic spec exactly once.
  const other = engineState('bosozoku', 220);
  update(other);
  assert.equal(node.messages.filter((m) => m.type === 'motor').length, 2);
  assert.equal(node.messages.filter((m) => m.type === 'motor').at(-1).id, 'bosozoku');
  assert.equal(ctx.nodes.length, 1);
  assert.equal(ctx.modules.length, 1);
});

test('global AudioWorkletNode constructor is used when absent on the context', async () => {
  const ctx = makeContext();
  const Ctor = ctx.AudioWorkletNode;
  delete ctx.AudioWorkletNode;
  const previous = globalThis.AudioWorkletNode;
  globalThis.AudioWorkletNode = Ctor;
  try {
    const update = createEngineAudio(ctx, { connect: (d) => d }, {}, { workletCode: WORKLET_SOURCE });
    assert.equal(await update.workletReady, true);
    assert.equal(ctx.nodes.length, 1);
  } finally {
    if (previous === undefined) delete globalThis.AudioWorkletNode;
    else globalThis.AudioWorkletNode = previous;
  }
});

test('fallback voice remains active when AudioWorklet is unavailable', async () => {
  const ctx = makeContext();
  delete ctx.audioWorklet;
  const update = createEngineAudio(ctx, { connect: (d) => d }, {});
  assert.equal(await update.workletReady, false);
  assert.equal(ctx.nodes.length, 0);
  const motor = engineState('sunset');
  update(motor);
  assert.equal(motor.pop, false);
  update.reset(motor);
});
