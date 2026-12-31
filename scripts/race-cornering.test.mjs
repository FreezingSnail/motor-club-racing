import test from 'node:test';
import assert from 'node:assert/strict';
import {elements,frame,select} from './race-fixture.mjs';

const fleet=['mbattack','nsorchid','lotus','arctic88','toyota'];
const rad=Math.PI/180;

function approach(id,kmh) {
  let t=select(id);
  for (let i=0;i<2400 && t.speed*3.6<kmh;i++) t=frame({throttle:1},120);
  assert.ok(Math.abs(t.speed*3.6-kmh)<1,id+' approach');
  return t;
}

// One second on the flat pad. Keep body yaw and actual path change separate.
function turn(id,kmh,controls) {
  const start=approach(id,kmh);
  let t,peak=0,handbrake=0;
  const phases=new Set();
  for (let i=0;i<120;i++) {
    t=frame(controls(i),120);
    peak=Math.max(peak,t.slideAngle);
    handbrake=Math.max(handbrake,t.handbrakeBlend);
    phases.add(t.driftPhase);
  }
  assert.equal(t.contactCount,0);
  return {peak,handbrake,phases,t,path:t.heading-t.driftBeta-start.heading};
}

for (const id of fleet) {
  test(id+' retains tight slow turns, controls high-speed yaw and takes opposite lock',()=>{
    const slow=turn(id,20,()=>({steer:1}));
    assert.ok(slow.path>30*rad);
    for (const throttle of [0,1]) {
      const arc=turn(id,150,()=>({steer:1,throttle}));
      assert.ok(arc.peak<16*rad && arc.path>10*rad && arc.t.yawRate>0);
    }
    const change=turn(id,100,i=>({steer:i<60 ? 1 : -1}));
    assert.ok(change.t.yawRate<-.5 && change.peak<18*rad);
    const trail=turn(id,100,i=>({brake:i<60 ? 1 : 0,steer:i>=36 ? 1 : 0}));
    assert.ok(trail.path>20*rad && trail.peak<20*rad);
    assert.equal(trail.handbrake,0);
    assert.deepEqual([...trail.phases],['grip']);
  });

  test(id+' reverses straight, turns tail first and drives out',()=>{
    const start=select(id);
    const key={key:'s',preventDefault(){},stopPropagation(){}};
    elements.canvas.handlers.keydown(key);
    let t;
    try {
      for (let i=0;i<600;i++) {
        t=frame({},120);
        assert.ok(Math.abs(t.heading-start.heading)<.001 && t.slideAngle<.001);
      }
      assert.ok(t.vLong < -4);
      for (let i=0;i<120;i++) t=frame({steer:.5},120);
      assert.ok(t.yawRate<-.3 && t.vLong<0 && t.slideAngle<15*rad);
      assert.equal(t.driftPhase,'grip');
    } finally {
      elements.canvas.handlers.keyup(key);
    }
    for (let i=0;i<240;i++) t=frame({throttle:1},120);
    assert.ok(t.vLong>1 && Math.abs(t.yawRate)<.1);
  });
}

test('XT brake entry shares its impulse across adjacent 120 Hz timing samples',()=>{
  const trials=[12,13].map(delay=>turn('nsorchid',100,i=>({
    brake:i<36 ? .3 : 0,steer:i>=delay ? .5 : 0,
  })));
  for (const trial of trials) {
    assert.deepEqual([...trial.phases],['grip','entry','hold','exit']);
    assert.ok(trial.handbrake>.4 && trial.peak<20*rad);
  }
  assert.ok(Math.abs(trials[0].peak-trials[1].peak)<rad);
  assert.ok(Math.abs(trials[0].t.speed-trials[1].t.speed)<.5);
});

test('Industrial race keeps service braking while drift mode accepts intentional entries',async()=>{
  const race=await import('./race-fixture.mjs?events&circuits');
  race.select('nsorchid');
  race.trackButtons.find(b=>b.dataset.track==='industrial').handlers.click();
  for (const mode of ['race','drift']) {
    race.demo.setEventMode(mode,false);
    let t=race.demo.telemetry();
    for (let i=0;i<900 && t.speed<20;i++) t=race.frame({throttle:1},120);
    assert.ok(t.speed>=20);
    for (let i=0;i<18;i++) t=race.frame({steer:1,brake:.3,throttle:.6},120);
    assert.equal(t.contactCount,0);
    assert.equal(t.brake,.3);
    assert.equal(t.handbrakeBlend>0,mode==='drift');
    assert.equal(t.driftPhase==='grip',mode==='race');
  }
});
