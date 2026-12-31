import assert from 'node:assert/strict';
import test from 'node:test';
import {elements,frame,select,handlingProfile} from './race-fixture.mjs?assist';

function key(key,down) {
  elements.canvas.handlers[down?'keydown':'keyup']({key,preventDefault(){},stopPropagation(){}});
}

function approach(id,kmh) {
  let t=select(id);
  key('w',true);
  for(let i=0;i<900 && t.speed*3.6<kmh;i++) t=frame({});
  key('w',false);
  assert.ok(Math.abs(t.speed*3.6-kmh)<1,id+' approach speed');
  return t;
}

function run(n,pad={}) {
  let t;
  for(let i=0;i<n;i++) t=frame(pad);
  return t;
}

function tap(id,kmh,direction='a',brake=false) {
  const start=approach(id,kmh);
  if(brake) key('s',true);
  key(direction,true);
  const first=frame({});
  const peak=run(2);
  assert.ok(Math.abs(first.steerAngle)>0 && Math.abs(first.steerAngle)<Math.abs(peak.steerAngle));
  key(direction,false);
  key('s',false);
  assert.equal(run(3).steerAngle,0);
  return {angle:peak.steerAngle,turn:run(27).heading-start.heading};
}

test('50 ms corrections are mirrored, speed sensitive and stable under service braking',()=>{
  for(const id of ['mbattack','lotus','arctic88','toyota']) {
    const coast=tap(id,100), brake=tap(id,100,'a',true);
    const right=tap(id,100,'ArrowRight'), fast=tap(id,160);
    assert.ok(coast.angle>fast.angle && fast.angle>0);
    assert.ok(coast.angle<handlingProfile(id).gripLock*.4);
    assert.ok(coast.turn>0 && fast.turn<.08);
    assert.ok(Math.abs(coast.angle+right.angle)<.001);
    assert.ok(Math.abs(coast.turn+right.turn)<.005);
    assert.ok(Math.abs(brake.angle-coast.angle)<.001);
    assert.ok(brake.turn>0 && brake.turn<coast.turn*1.6);
  }
});

test('holds reach lock, reverse promptly and center on release',()=>{
  for(const id of ['mbattack','nsorchid']) for(const kmh of [30,100,160]) {
    approach(id,kmh);
    key('ArrowLeft',true);
    const short=run(3), middle=run(3), held=run(12);
    assert.ok(short.steerAngle<middle.steerAngle && middle.steerAngle<held.steerAngle);
    const lock=handlingProfile(id).gripLock;
    if(kmh===30) assert.ok(held.steerAngle>lock*2);
    else assert.ok(Math.abs(held.steerAngle-lock)<.001);
    key('ArrowLeft',false);
    key('d',true);
    assert.ok(run(kmh===30 ? 5 : 3).steerAngle<0);
    key('d',false);
    assert.equal(run(6).steerAngle,0);
  }
});

test('crossing the gamepad brake dead zone does not change half-stick steering',()=>{
  for(const id of ['nsorchid','mbattack']) {
    approach(id,100);
    const light=run(5,{steer:.5,brake:.049});
    const braking=run(5,{steer:.5,brake:.051});
    assert.ok(light.brake===0 && braking.brake>0);
    assert.ok(light.steerAngle>0 && Math.abs(light.steerAngle-braking.steerAngle)<.001);
  }
});

test('grip corrections stay small while handbrake pressure decays',()=>{
  approach('mbattack',100);
  key(' ',true);
  run(4);
  key(' ',false);
  key('a',true);
  const correction=run(3);
  key('a',false);
  assert.equal(correction.driftPhase,'grip');
  assert.ok(correction.handbrakeBlend>.1);
  assert.ok(correction.steerAngle>0 && correction.steerAngle<handlingProfile('mbattack').gripLock*.4);
});

for(const mode of ['drift','minimal']) {
  test(mode+' eases key taps, keeps full lock, raw stick and handbrake entry',()=>{
    elements.assist.handlers.change({target:{value:mode}});
    for(const id of ['mbattack','nsorchid']) {
      const lock=handlingProfile(id).maxSteerHigh;
      approach(id,100);
      key('a',true);
      const short=run(3), medium=run(3), held=run(13);
      key('a',false);
      assert.equal(short.assistMode,mode);
      assert.ok(short.steerAngle>0 && short.steerAngle<lock*.4);
      assert.ok(short.steerAngle<medium.steerAngle && medium.steerAngle<held.steerAngle);
      assert.ok(Math.abs(held.steerAngle-lock)<.001);
      approach(id,100);
      assert.ok(Math.abs(run(4,{steer:.5}).steerAngle-lock*.5)<.001);
      approach(id,100);
      key(' ',true);
      key('a',true);
      const entry=run(3);
      key('a',false);
      key(' ',false);
      assert.ok(entry.steerAngle>.2);
    }
  });
}

test('Expert retains quick keyboard countersteer against an unassisted slide',()=>{
  elements.assist.handlers.change({target:{value:'minimal'}});
  approach('nsorchid',100);
  run(25,{steer:1,drift:true});
  const slide=run(5);
  assert.ok(slide.driftBeta>.3 && slide.steerAngle===0);
  assert.equal(slide.driftPhase,'grip');
  key('d',true);
  const counter=run(3);
  key('d',false);
  assert.ok(counter.steerAngle<-.2);
  assert.equal(counter.driftBlend,0);
});
