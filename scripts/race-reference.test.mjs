// Deterministic flat-pad paved reference check for the race fleet.
// Run: node --test poc/scripts/race-reference.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { frame, select, dynamics } from './race-fixture.mjs?dynamics&assist';
import { defaultTune, defaultAids } from '../src/race-setup.js';
import { pavedReference } from '../src/race-reference.js';

const HZ=120, DT=1/HZ;
const CARS=['mbattack','nsorchid','lotus','arctic88','toyota','p959stock','p959attack','p959dakar','p959midnight','p959lemans'];

function prep(id,targetKmh) {
  // Set mode and factory setup explicitly; never rely on stored settings.
  dynamics.setMode('auto');
  dynamics.save(id,{mode:'auto',tune:defaultTune(id),aids:defaultAids('auto')});
  let t=select(id);
  t=frame({},HZ);
  assert.equal(t.setup.id,id);
  assert.equal(t.setup.mode,'auto');
  for (let i=0;i<HZ*28 && t.speed<targetKmh/3.6;i++) t=frame({throttle:1},HZ);
  assert.ok(t.speed>=targetKmh/3.6-.005,`${id} reached ${targetKmh} km/h (was ${(t.speed*3.6).toFixed(1)})`);
  assert.ok(!t.airborne && !t.offCourse,`${id} stayed on the flat pad`);
  return t;
}

function measure(id) {
  let t=prep(id,0);
  let sprint=null, top=0;
  for (let i=1;i<=30*HZ;i++) {
    t=frame({throttle:1},HZ);
    const kmh=t.speed*3.6;
    if (sprint===null && kmh>=100) sprint=i*DT;
    top=Math.max(top,kmh);
  }
  t=prep(id,100);
  let braking=0;
  for (let i=0;i<10*HZ && t.speed*3.6>2;i++) {
    const prev=t;
    t=frame({brake:1},HZ);
    braking+=(prev.speed+t.speed)*.5*DT;
  }
  assert.ok(sprint!==null,`${id} reached 100 km/h in 30 s`);
  assert.ok(t.speed*3.6<=2,`${id} braked to <= 2 km/h (was ${(t.speed*3.6).toFixed(2)})`);
  return { top, sprint, braking };
}

test('flat dry factory Sport paved references match the driving fixture',()=>{
  for (const id of CARS) {
    const raw=measure(id);
    assert.ok([raw.top,raw.sprint,raw.braking].every(Number.isFinite),id+' finite measured metrics');
    const rounded={ top:Math.round(raw.top), sprint:+raw.sprint.toFixed(1), braking:Math.round(raw.braking) };
    const expected=pavedReference[id];
    assert.deepEqual(rounded,expected,
      `${id} paved reference drift: measured top ${raw.top.toFixed(2)} km/h (round ${rounded.top}), `+
      `sprint ${raw.sprint.toFixed(3)} s (round ${rounded.sprint}), `+
      `braking ${raw.braking.toFixed(2)} m (round ${rounded.braking}); expected ${JSON.stringify(expected)}`);
  }
});
