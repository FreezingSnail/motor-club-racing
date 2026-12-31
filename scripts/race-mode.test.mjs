import test from 'node:test';
import assert from 'node:assert/strict';
import {demo,elements,frame,select,trackButtons} from './race-fixture.mjs?events&circuits&akinaPass&soloLine';

const course=id=>trackButtons.find(b=>b.dataset.track===id).handlers.click();
const key=(key,down)=>elements.canvas.handlers[down?'keydown':'keyup']({key,preventDefault(){},stopPropagation(){}});
const retry=()=>elements['.drive-reset'].handlers.click();
const watch=()=>elements['.drive-ai'].handlers.click();
const run=(frames,input={},fps=10)=>{ for(let i=0;i<frames;i++) frame(input,fps); };

test('Race starts with the accelerator, keeps the grid still, then releases the cars together',()=>{
  select('mbattack');
  course('switchyard');
  run(12,{steer:1,brake:1,boost:true,drift:true});
  assert.equal(demo.eventSnapshot().phase,'ready');
  run(27,{throttle:1});
  assert.equal(demo.eventSnapshot().countdown,1);
  assert.equal(demo.eventSnapshot().elapsed,0);
  assert.equal(demo.telemetry().speed,0);
  assert.equal(demo.eventSnapshot().place,4);
  run(6,{throttle:1});
  assert.ok(demo.eventSnapshot().go && demo.telemetry().speed>0);
  assert.equal(demo.telemetry().elapsed,demo.eventSnapshot().elapsed);
  retry();
  assert.equal(demo.eventSnapshot().phase,'ready');
  assert.equal(demo.telemetry().elapsed,0);
});

test('Drift is solo, launches directly and scores a real Industrial slide',()=>{
  select('nsorchid');
  course('industrial');
  demo.setEventMode('drift');
  assert.equal(demo.eventSnapshot().total,1);
  const before=demo.telemetry().contactCount;
  const spawn=demo.telemetry();
  key('w',true);
  const marker=280; // metres along the opening straight from spawn
  let approach=demo.telemetry(), reached=false;
  for(let i=0;i<2400;i++){
    approach=frame({},120);
    if(approach.x-spawn.x>=marker){ reached=true; break; }
  }
  assert.ok(reached,'reached the 280 m opening-straight marker in time');
  assert.equal(demo.eventSnapshot().phase,'running');
  key('w',false); key('d',true); key(' ',true);
  run(18,{},120);
  key(' ',false);
  run(40,{},120);
  key('d',false); key('a',true);
  run(19,{},120);
  key('a',false); key('w',true);
  run(456,{},120);
  key('w',false);
  const drift=demo.eventSnapshot();
  assert.ok(drift.score>100 && drift.inZone,JSON.stringify(drift));
  assert.ok(demo.telemetry().speed*3.6>50,JSON.stringify(demo.telemetry()));
  assert.equal(demo.telemetry().contactCount,before);
  assert.equal(drift.practice,false);
  demo.setEventMode('race',false);
  assert.equal(demo.eventSnapshot().score,0);
  assert.equal(demo.eventSnapshot().practice,true);
  run(2,{throttle:1});
  assert.equal(demo.eventSnapshot().phase,'running');
  assert.equal(demo.eventSnapshot().aiPractice,false);
});

test('a takeover keeps the practice flag until a new manual run',()=>{
  demo.setEventMode('race');
  watch();
  run(43);
  key('w',true);
  run(2);
  key('w',false);
  assert.equal(demo.eventSnapshot().aiPractice,true);
  assert.equal(demo.eventSnapshot().practice,true);
  retry();
  assert.equal(demo.eventSnapshot().practice,false);
  watch();
  run(43);
  demo.setEventMode('drift');
  run(3);
  assert.equal(demo.eventSnapshot().phase,'ready');
  assert.equal(demo.eventSnapshot().practice,false);
});

for(const [id,laps] of Object.entries({
  portside:2,switchyard:2,coastal:1,industrial:2,'akina-sprint':1,redstone:1,alpine:1,outback:1,dakar:2,
})) test(id+' finishes a complete race with traffic and keeps the result until retry',()=>{
  demo.setEventMode('race');
  select('lotus');
  course(id);
  watch();
  const start=demo.telemetry();
  assert.equal(demo.eventSnapshot().laps,laps);
  for(let i=0;i<5000 && !demo.telemetry().finished;i++) frame({},10);
  const result=demo.eventSnapshot();
  assert.equal(result.phase,'finished',JSON.stringify(result));
  assert.equal(result.lap,laps);
  assert.equal(result.missedGate,false);
  assert.ok(result.aiPractice && result.total===4 && result.place>=1 && result.place<=4);
  assert.equal(result.elapsed,demo.telemetry().finishTime);
  assert.equal(start.resetCount,demo.telemetry().resetCount);
  run(30);
  assert.deepEqual(demo.eventSnapshot(),result);
  retry();
  run(2);
  assert.equal(demo.eventSnapshot().phase,'ready');
  assert.equal(demo.eventSnapshot().aiPractice,false);
});

test('the Solo racing line guide shows in solo race and hides for Drift and Race Watch AI',()=>{
  const line=()=>demo.scene.getObjectByName('solo-line');
  select('nsorchid');
  course('industrial');
  demo.setEventMode('race',false);
  run(2,{throttle:1});
  const mesh=line();
  assert.equal(mesh?.visible,true);
  retry();
  run(2,{throttle:1});
  assert.equal(line(),mesh);
  assert.equal(mesh.visible,true);
  select('mbattack');
  run(2,{throttle:1});
  assert.equal(line(),mesh);
  assert.equal(mesh.visible,true);
  course('switchyard');
  run(2,{throttle:1});
  assert.equal(line(),mesh);
  assert.equal(mesh.visible,true);
  watch();
  run(34);
  assert.equal(demo.eventSnapshot().aiPractice,true);
  assert.equal(mesh.visible,true);
  demo.setEventMode('drift');
  run(2);
  assert.equal(line(),mesh);
  assert.equal(mesh.visible,false);
  demo.setEventMode('race');
  watch();
  run(34);
  assert.equal(demo.eventSnapshot().aiPractice,true);
  assert.equal(mesh.visible,false);
  demo.setEventMode('race',false);
  run(2,{throttle:1});
  assert.equal(mesh.visible,true);
  demo.setEventMode('race');
});
