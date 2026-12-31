import assert from 'node:assert/strict';
import test from 'node:test';
import { createRaceSession } from '../src/race-session.js';

function session() {
  const race = createRaceSession({querySelector:()=>null});
  race.reset('portside','sunset');
  return race;
}
function lap(race, options={}) {
  for (let i=1; i<=100; i++) {
    race.step(1,i%100/100,i!==options.cut,12,.5,false,options.ai);
  }
}
test('ordered laps, records and drift chain are isolated by vehicle and course',()=>{
  const race=session();
  lap(race);
  assert.equal(race.snapshot().best,100);
  assert.ok(race.snapshot().points>600);
  race.step(.1,.01,true,10,.5,true,false);
  assert.equal(race.snapshot().chain,0);
  for (const [track,id] of [['redstone','sunset'],['portside','toyota']]) {
    race.reset(track,id);
    assert.equal(race.snapshot().best,Infinity);
  }
  for (const mode of ['drift','minimal']) {
    race.reset('portside','sunset',mode);
    assert.equal(race.snapshot().best,Infinity);
    lap(race);
  }
  race.reset('portside','sunset','auto');
  assert.equal(race.snapshot().best,100);
});
test('reject AI, shortcut, off-road excursion and reverse finish',()=>{
  for (const options of [{cut:40},{ai:true}]) {
    const race=session();
    lap(race,options);
    assert.equal(race.snapshot().best,Infinity);
  }
  const race=session();
  for (const progress of [.99,0,.05,.5,.99,0]) race.step(1,progress,true,12,.5,false,false);
  assert.equal(race.snapshot().best,Infinity);
});

import {readFile} from 'node:fs/promises';
import * as THREE from 'three';

// Exercise the simulator's own projection on both sides of each racing line.
const source = await readFile(new URL('../src/driving.js',import.meta.url),'utf8');
const routes = source.slice(source.indexOf('const TRACK_DEFS ='),source.indexOf('export function createDrivingDemo'));
const projection = source.slice(source.indexOf('  function nearestSegment('),source.indexOf('  function nearestSegmentNear('));
const fixture = new Function('THREE','id',routes + `
  const {points,heights,segments,halfWidth}=makeTrack(id);
  const segmentTotal=()=>segments, pathNext=i=>(i+1)%segments;
  ${projection}
  return {points,segments,halfWidth,nearestSegment};
`);
for (const id of ['portside','redstone','switchyard']) test(id+' racing lines complete a timed lap',()=>{
  const {points,segments,halfWidth,nearestSegment}=fixture(THREE,id);
  for (const offset of [-.8,0,.8]) {
    const race=session();
    race.reset(id,'sunset');
    for (let i=0;i<=segments;i++) {
      const a=points[i%segments], b=points[(i+1)%segments];
      const lateral=offset*halfWidth/a.distanceTo(b);
      const sample=nearestSegment((a.x+b.x)/2-(b.y-a.y)*lateral,(a.y+b.y)/2+(b.x-a.x)*lateral);
      assert.equal(sample.index,i%segments,`Offset ${offset} jumped at segment ${i}`);
      race.step(.1,(sample.index+sample.s)/segments,true,20,0,false,false);
    }
    assert.ok(Number.isFinite(race.snapshot().best));
  }
});

test('raid permits detours but requires each gate in order',()=>{
  for (const skip of [false,true]) {
    const race=session();
    race.reset('outback','toyota');
    for(let i=1;i<=800;i++) race.step(.1,i%800/800,i%100===0 && !(skip && i===400),18,0,false,false);
    assert.equal(Number.isFinite(race.snapshot().best),!skip);
  }
});
test('coastal trap records km/h and industrial drift zones double points',()=>{
  const race=session();
  race.reset('coastal','lotus');
  for(let i=1;i<=20;i++) race.step(.1,i/100,true,50,0,false,false);
  assert.equal(race.snapshot().trap,180);
  race.reset('industrial','sunset');
  for(let i=1;i<=11;i++) race.step(.1,i/100,true,10,.5,false,false);
  const before=race.snapshot().points;
  race.step(.1,.12,true,10,.5,false,false);
  assert.equal(race.snapshot().points-before,1);
});

test('time attack compares splits only with a valid personal best for this assist',()=>{
  const race=session();
  const run=(first,last,dt,cut=0)=>{
    for (let i=first;i<=last;i++) race.step(dt,(i%120)/120,i!==cut,20,.04,false,false);
  };
  race.reset('switchyard','mbattack');
  run(1,120,.5);
  assert.equal(race.snapshot().best,60);
  run(1,40,.25);
  assert.deepEqual(race.snapshot().splits,[10]);
  assert.equal(race.snapshot().splitDelta,-10);
  run(41,80,1);
  assert.equal(race.snapshot().splitDelta,10);
  run(81,120,.125,90);
  assert.equal(race.snapshot().best,60);
  race.reset('switchyard','mbattack','minimal');
  run(1,40,.25);
  assert.equal(race.snapshot().splitDelta,null);
  race.reset('switchyard','mbattack');
  run(1,120,.25);
  assert.equal(race.snapshot().splitDelta,-30);
  assert.equal(race.snapshot().best,30);
  run(1,40,.5);
  assert.equal(race.snapshot().splitDelta,10);
});
