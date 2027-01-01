import test from 'node:test';
import assert from 'node:assert/strict';
import { createRaceEvent, eventOptions } from '../src/race-event.js';

const dt = 1/120;
const track = { id:'industrial', closed:true, length:2000, driftZones:[[.12,.33],[.55,.83]] };
const config = { mode:'drift', vehicle:'lotus', assist:'auto', track, rivals:false };
test('Race restores the full grid from legacy links, Drift and Solo',()=>{
  for (const query of ['', 'solo=1', 'mode=race&solo=1', 'mode=drift', 'mode=solo', 'mode=race']) {
    const params=new URLSearchParams(query);
    const {mode,eventMode,rivalsEnabled}=eventOptions(params.get('mode'));
    const event=createRaceEvent();
    event.reset({...config,mode:eventMode,rivals:rivalsEnabled});
    assert.equal(mode,params.get('mode') ?? 'race');
    assert.equal(event.snapshot().total,mode==='race' ? 4 : 1);
    assert.equal(event.snapshot().practice,mode==='solo');
  }
});
function launch(options = {}) {
  const event = createRaceEvent();
  event.reset({ ...config, ...options });
  assert.equal(event.stage(dt, true), true);
  return event;
}
function sample(event, progress, overrides = {}) {
  event.step({ dt, progress, speed:20, forwardSpeed:17, slide:.5, onRoad:true,
    contact:false, airborne:false, place:2, total:4, ...overrides });
}
function drive(event, first = 1, last = 1000, overrides) {
  for (let i = first; i <= last; i++) sample(event, i % 1000 / 1000, overrides);
}

test('grid waits for launch and releases together, then freezes the two-lap result', () => {
  const event = createRaceEvent();
  event.reset({ ...config, mode:'race', rivals:true });
  assert.equal(event.snapshot().place, 4);
  assert.equal(event.stage(dt, false), false);
  for (let i = 0; i < 359; i++) {
    assert.equal(event.stage(dt, i === 0), false);
    assert.equal(event.snapshot().countdown, 3 - Math.floor((i + 1)/120));
    sample(event, .001);
  }
  assert.equal(event.snapshot().elapsed, 0);
  assert.equal(event.stage(dt, false), true);
  assert.equal(event.snapshot().go, true);
  drive(event);
  assert.equal(event.snapshot().lap, 2);
  assert.equal(event.snapshot().phase, 'running');
  drive(event);
  const result = event.snapshot();
  assert.equal(result.phase, 'finished');
  assert.equal(result.place, 2);
  assert.equal(result.score, 0);
  assert.equal(event.stage(dt, true, true), false);
  sample(event, .012, { place:1, ai:true });
  assert.deepEqual(event.snapshot(), result);
});

test('solo race starts immediately and reverse seam crossings do not count', () => {
  const event = launch({ mode:'race', track:{ ...track, length:4000 } });
  assert.equal(event.snapshot().practice, true);
  sample(event, .999, { forwardSpeed:-7 });
  sample(event, 0);
  assert.equal(event.snapshot().phase, 'running');
  drive(event);
  assert.equal(event.snapshot().phase, 'finished');
});

test('Outback allows off-road lines between its eight gates and retries missed gates', () => {
  const event = launch({ mode:'race', track:{ ...track, id:'outback', length:5000 } });
  drive(event, 1, 124);
  sample(event, .125, { onRoad:false });
  drive(event, 126);
  assert.equal(event.snapshot().phase, 'running');
  for (let i=1; i<=1000; i++) sample(event, i%1000/1000, { onRoad:i%125 === 0 });
  assert.equal(event.snapshot().phase, 'finished');
});

test('Akina needs ordered gates and its marked finish', () => {
  const pass = { id:'akina-sprint', closed:false, pass:true };
  const cut = launch({ track:pass });
  sample(cut, .998, { finished:true });
  assert.equal(cut.snapshot().phase, 'running');
  const event = launch({ track:pass });
  drive(event, 1, 998);
  assert.equal(event.snapshot().phase, 'running');
  sample(event, .999, { finished:true });
  assert.equal(event.snapshot().phase, 'finished');
});

test('double zones, chain grace and invalid drift frames', () => {
  const event = launch();
  const normal = launch({ track:{ ...track, id:'portside' } });
  for (const run of [event, normal]) {
    drive(run, 1, 119, { slide:0 });
    drive(run, 120, 320);
  }
  assert.equal(event.snapshot().inZone, true);
  assert.ok(Math.abs(event.snapshot().score - 2*normal.snapshot().score) <= 1);
  drive(event, 321, 400);
  drive(event, 401, 440, { slide:0 });
  assert.equal(event.snapshot().multiplier, 2);
  const score = event.snapshot().score;
  drive(event, 441, 500, { contact:true });
  drive(event, 501, 550, { airborne:true });
  drive(event, 551, 600, { forwardSpeed:-10 });
  drive(event, 601, 650, { onRoad:false });
  for (let i=0; i<100; i++) {
    sample(event, .64);
    sample(event, .65);
  }
  assert.equal(event.snapshot().score, score);
  assert.equal(event.snapshot().multiplier, 1);
});

test('linked side transitions bank combo bonus and multiplier, resets on contact', () => {
  const event = launch();
  // Warm up to the double zone without credit, then stay on one side first.
  drive(event, 1, 119, { slide:0 });
  drive(event, 120, 180, { signedSlide:.7 });
  assert.equal(event.snapshot().combo,0);
  const beforeCombo = event.snapshot().score;
  // Flip sides after the 0.4 s transition window; alternating sides link twice.
  drive(event, 181, 240, { signedSlide:-.7 });
  const first = event.snapshot();
  assert.equal(first.combo,1);
  assert.equal(first.comboEvent.combo,1);
  assert.equal(first.comboEvent.zone,true,'Industrial double zone tags the combo');
  assert.ok(first.comboBonus > 0);
  drive(event, 241, 300, { signedSlide:.7 });
  const snapped = event.snapshot();
  assert.equal(snapped.combo,2);
  assert.equal(snapped.bestCombo,2);
  assert.equal(snapped.comboEvent.combo,2);
  assert.equal(snapped.comboEvent.zone,true);
  assert.equal(snapped.comboEvent.side,'L');
  assert.ok(snapped.score > beforeCombo + snapped.comboBonus);
  assert.ok(snapped.multiplier >= 2, 'combo banks a multiplier kick');
  const bonus = snapped.comboBonus;
  assert.equal(bonus,first.comboBonus + snapped.comboEvent.bonus);
  // Contact breaks the chain, multiplier and link count.
  sample(event, .301, { signedSlide:-.7, contact:true });
  const broken = event.snapshot();
  assert.equal(broken.combo,0);
  assert.equal(broken.multiplier,1);
  assert.equal(broken.bestCombo,2);
  // A fresh post-contact transition starts a new link sequence.
  drive(event, 302, 360, { signedSlide:.6 });
  drive(event, 361, 420, { signedSlide:-.6 });
  assert.equal(event.snapshot().combo,1);
  assert.ok(event.snapshot().comboBonus > bonus);
});

test('same-side slides earn no combo bonus so base scoring stays intact', () => {
  const plain = launch(), signed = launch();
  drive(plain, 1, 119, { slide:0 });
  drive(signed, 1, 119, { slide:0 });
  drive(plain, 120, 360, { slide:.5 });
  drive(signed, 120, 360, { slide:.5, signedSlide:.5 });
  assert.equal(signed.snapshot().combo,0);
  assert.equal(signed.snapshot().comboBonus,0);
  assert.equal(signed.snapshot().score, plain.snapshot().score);
  assert.equal(signed.snapshot().multiplier, plain.snapshot().multiplier);
});

test('only completed human drift runs persist in the matching class', t => {
  const saved = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable:true,
    value:{ getItem:key => saved.get(key), setItem:(key,value) => saved.set(key,value) } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  const demo = createRaceEvent();
  demo.reset(config);
  demo.stage(dt, false, true);
  drive(demo);
  assert.equal(demo.snapshot().practice, true);
  assert.equal(saved.size, 0);
  const human = launch();
  drive(human, 1, 999);
  assert.equal(saved.size, 0);
  sample(human, 0);
  assert.ok(human.snapshot().score > 0);
  assert.equal(launch().snapshot().bestScore, human.snapshot().score);
  for (const change of [{ assist:'manual' }, { vehicle:'toyota' }, { track:{ ...track, id:'alpine' } }])
    assert.equal(launch(change).snapshot().bestScore, 0);
});

test('a missed gate discards the invalid drift lap before the retry', () => {
  const event = launch({ track:{ ...track, id:'outback' } });
  drive(event, 1, 999);
  assert.ok(event.snapshot().score > 0);
  sample(event, 0, { onRoad:false });
  assert.equal(event.snapshot().score, 0);
  assert.equal(event.snapshot().bestScore, 0);
  drive(event, 1, 1000, { slide:0 });
  assert.equal(event.snapshot().phase, 'finished');
  assert.equal(event.snapshot().bestScore, 0);
});

test('barely advancing along the course cannot farm a spin for points', () => {
  const event = launch();
  for (let i=1; i<=1000; i++) sample(event, i * 1e-8);
  assert.equal(event.snapshot().score, 0);
  assert.equal(event.snapshot().multiplier, 1);
});

test('missing an Outback gate voids distance on the same tick as the finish',()=>{
  const event=createRaceEvent();
  event.reset({...config,mode:'race',rivals:true,track:{...track,id:'outback',length:5000}});
  for(let i=0;i<360;i++) event.stage(dt,true);
  drive(event,1,124);
  sample(event,.125,{onRoad:false});
  assert.equal(event.snapshot().missedGate,true);
  drive(event,126,999);
  let lost;
  const standings=count=>{lost=count;return {place:count ? 4 : 1,total:4};};
  sample(event,0,{standings});
  assert.equal(lost,1);
  assert.equal(event.snapshot().place,4);
  assert.equal(event.snapshot().phase,'running');
  sample(event,.001,{standings});
  assert.equal(lost,1);
});
