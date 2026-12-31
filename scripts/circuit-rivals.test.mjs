import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {circuitPack} from '../src/circuit-pack.js';
import {createOpponents,planRaceLine} from '../src/opponents.js';

const {makeCircuit,courses}=circuitPack;

test('Watch AI follows traffic only when a rival occupies its line',()=>{
  const track=makeCircuit(THREE,{id:'portside'},courses.portside);
  const rivals=createOpponents({onPosition(){},make:()=>new THREE.Group()});
  assert.equal(rivals.trafficLimit(),Infinity);
  rivals.reset(track,'lotus');
  assert.equal(rivals.trafficLimit(),Infinity);
  const step=offset=>rivals.step(1/120,track.vertex(0,offset),new THREE.Vector2(),track.spawnHeading);
  step(-1.6);
  assert(rivals.trafficLimit()>0 && rivals.trafficLimit()<3);
  step(6);
  assert.equal(rivals.trafficLimit(),Infinity);
  rivals.setEnabled(false);
  rivals.reset(track,'lotus');
  step(-1.6);
  assert.equal(rivals.trafficLimit(),Infinity);
});

test('rivals brake ahead of Alpine ice',()=>{
  const track=makeCircuit(THREE,{id:'alpine'},courses.alpine);
  const dry=planRaceLine({...track,iceZones:[]}),ice=planRaceLine(track);
  for(const [start,end] of track.iceZones) {
    const entry=Math.ceil(start*ice.length);
    assert(ice[entry-1].speed<dry[entry-1].speed);
    for(let i=entry;i<=end*ice.length;i++) assert(ice[i].speed<=29);
  }
});

for(const [id,spec] of Object.entries(courses)) {
  test(id+' rivals follow banked surface and land after each lip',()=>{
    const track=makeCircuit(THREE,{id},spec);
    const cars=[], flights=[[],[],[]];
    const rivals=createOpponents({onPosition(){},make(){
      const model=new THREE.Group(),slot=cars.length;
      cars.push(null);
      // Observe the simulation pose passed to the normal render interpolator.
      model.position.lerpVectors=function(a,b,t){
        cars[slot]=b;
        return THREE.Vector3.prototype.lerpVectors.call(this,a,b,t);
      };
      return model;
    }});
    rivals.reset(track,'lotus');
    const pos=new THREE.Vector3(5000,0,5000),vel=new THREE.Vector2();
    rivals.interpolate(1);
    const overlap=cars[0].model.position.clone();
    assert.equal(rivals.step(1/60,overlap,vel,0,true),false);
    let banked=false;
    for(let step=0;step<600*60;step++) {
      rivals.step(1/60,pos,vel,0);
      rivals.interpolate(1);
      for(const [i,c] of cars.entries()) {
        if(c.distance>=track.length) continue;
        const ground=track.heightAt(c.x,c.z,{index:c.index,lateral:c.offset});
        assert(c.y>=ground-1e-6 && Math.abs(c.y-c.previousPosition.y)<.5);
        if(c.airborne) {
          if(!flights[i].at(-1)?.active) flights[i].push({active:true,index:c.index,peak:0});
          const jump=flights[i].at(-1);
          jump.peak=Math.max(jump.peak,c.y-ground);
        } else {
          if(flights[i].length) flights[i].at(-1).active=false;
          assert.equal(c.y,ground);
          if(Math.abs(c.model.rotation.x)>.005) banked=true;
        }
      }
      if(cars.every(c=>c.distance>=track.length)) break;
    }
    assert(banked);
    assert(cars.every(c=>c.distance>=track.length));
    for(const jumps of flights) {
      assert.deepEqual(jumps.map(j=>j.index),track.ramps??(track.jump?[track.jumpIndex]:[]));
      assert(jumps.every(j=>!j.active && j.peak>.25));
    }
  });
}
