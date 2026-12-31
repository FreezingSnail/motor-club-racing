import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {makeAkinaPass} from '../src/akina-pass.js';
import {circuitPack} from '../src/circuit-pack.js';
import {createOpponents,planRaceLine} from '../src/opponents.js';

const circuit=circuitPack.makeCircuit(THREE,{id:'portside'},circuitPack.courses.portside);
const pass=makeAkinaPass(THREE,{});
function field() {
  const models=[],updates=[];
  const grid=createOpponents({
    onPosition:(place,total)=>updates.push({place,total}),
    make(){
      const model=new THREE.Group();
      models.push(model);
      // Retain the simulation state passed to the render interpolator.
      model.position.lerpVectors=function(a,b,t) {
        model.driver=b;
        return THREE.Vector3.prototype.lerpVectors.call(this,a,b,t);
      };
      return model;
    },
  });
  const position=new THREE.Vector3(0,10000,0),velocity=new THREE.Vector2();
  function tick() {
    grid.step(1/60,position,velocity,0);
    grid.interpolate(.5);
  }
  return {grid,models,updates,tick};
}

for(const [track,laps] of [[circuit,1],[circuit,2],[pass,1]]) {
  test(track.id+' finishes each rival at the painted line after '+laps+' lap(s)',()=>{
    const {grid,models,tick,updates}=field();
    grid.reset(track,'lotus',undefined,laps);
    const line=planRaceLine(track);
    const finish=track.pass ? line[track.finishIndex-2].start : circuit.length*laps;
    const finished=new Set();
    for(let i=0;i<60*600 && finished.size<3;i++) {
      tick();
      for(const m of models) {
        if(finished.has(m)) assert(!m.visible);
        if(m.visible) assert(m.driver.distance<finish);
        else {
          assert(m.driver.distance>=finish && m.driver.distance<finish+2);
          finished.add(m);
        }
      }
    }
    assert.equal(finished.size,3);
    for(let lap=0;lap<laps;lap++) for(let i=0;i<line.length;i++) grid.updateRank(i,0);
    grid.updateRank(track.closed ? 0 : track.finishIndex,0);
    assert.deepEqual(grid.standings(),{place:4,total:4});
    assert.deepEqual(grid.standings(),updates.at(-1));
    assert.equal(grid.trafficLimit(),Infinity);
    grid.reset(track,'lotus',undefined,laps);
    assert(models.every(m=>m.visible));
  });
}

test('standings follow unwrapped progress, including reversing, reset and solo',()=>{
  const {grid,updates,models,tick}=field();
  assert.deepEqual(grid.standings(),{place:1,total:1});
  grid.reset(circuit,'lotus',undefined,2);
  grid.updateRank(30,0);
  assert.deepEqual(grid.standings(),{place:1,total:4});
  grid.updateRank(circuit.points.length-1,0);
  assert.deepEqual(grid.standings(),{place:4,total:4});
  assert.deepEqual(grid.standings(),updates.at(-1));
  grid.reset(circuit,'lotus');
  for(let i=0;i<60*200;i++) tick();
  assert(models.every(m=>m.visible && m.driver.distance>circuit.length));
  grid.setEnabled(false);
  grid.reset(circuit,'lotus',undefined,1);
  assert.deepEqual(grid.standings(),{place:1,total:1});
  assert.deepEqual(updates.at(-1),{place:0,total:0});
});

test('a rejected lap gives no standings advantage on a fresh attempt',()=>{
  const {grid,tick}=field();
  grid.reset(circuit,'lotus',undefined,1);
  for(let i=0;i<500;i++) tick();
  for(let i=0;i<circuit.segments;i++) grid.updateRank(i,0);
  assert.equal(grid.standings().place,1);
  grid.updateRank(0,0,1);
  assert.deepEqual(grid.standings(),{place:4,total:4});
  grid.updateRank(1,0,1);
  assert.equal(grid.standings().place,4);
});
