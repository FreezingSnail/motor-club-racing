// Startup must not drop the car onto the road or fire a landing bang.
// Run with: node --test scripts/race-startup-audio.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { demo, frame, trackButtons, roadHits, elements } from './race-fixture.mjs?events&dynamics&roadAudio';

class Param {
  constructor(value=0) { this.value=value; }
  cancelScheduledValues() {}
  setTargetAtTime(v) { this.value=v; }
  setValueAtTime(v) { this.value=v; }
  linearRampToValueAtTime(v) { this.value=v; }
  exponentialRampToValueAtTime(v) { this.value=v; }
}
class Node {
  constructor(ctx) { this.ctx=ctx; this.gain=new Param(1); this.frequency=new Param(350); this.Q=new Param(1); }
  connect(dest) { return dest; }
  disconnect() {}
  start() {}
  stop() {}
  setPeriodicWave() {}
}
class FakeAudioContext {
  constructor() { this.currentTime=0; this.sampleRate=8000; this.destination={}; this.state='running'; }
  createGain() { return new Node(this); }
  createBiquadFilter() { return new Node(this); }
  createOscillator() { return new Node(this); }
  createBufferSource() { return new Node(this); }
  createBuffer() { return { getChannelData: () => new Float32Array(8000) }; }
  createPeriodicWave() { return {}; }
  resume() {}
}

globalThis.AudioContext = FakeAudioContext;
assert.equal(demo.unlockAudio(), true, 'fake audio unlocks');
const EVENT_TRACKS = ['portside','switchyard','coastal','industrial','akina-sprint','redstone','alpine','outback','dakar'];

test('race countdown and launch never fire a landing slam or airborne drop', () => {
  for (const id of EVENT_TRACKS) {
    const button = trackButtons.find(b => b.dataset.track === id);
    assert.ok(button, `${id} track button exists`);
    button.handlers.click();
    roadHits.length = 0;
    // Hold W through the 3 s countdown and the first 2 s of running.
    let airborneFrames = 0, worstHeave = 0, t;
    for (let i = 0; i < 300; i++) {
      t = frame({ throttle: 1 }, 60);
      if (t.airborne) airborneFrames++;
      worstHeave = Math.min(worstHeave, t.heaveVelocity);
    }
    const landings = roadHits.filter(hit => hit.kind === 'landing');
    assert.equal(airborneFrames, 0, `${id} stays grounded through launch`);
    assert.equal(landings.length, 0, `${id} fires no landing bang on launch`);
    assert.ok(worstHeave > -2, `${id} startup heave does not slam: ${worstHeave}`);
    elements['.drive-reset'].handlers.click();
  }
});
