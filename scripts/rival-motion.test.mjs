import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createOpponents} from '../src/opponents.js';

test('rivals share the rendered time without feeding poses back into physics',()=>{
  const points=Array.from({length:128},(_,i)=>new THREE.Vector2(60*Math.cos(i*Math.PI/64),60*Math.sin(i*Math.PI/64)));
  const track={id:'switchyard',closed:true,halfWidth:8,points};
  function field(){
    const models=[];
    const grid=createOpponents({make:()=>{const m=new THREE.Group();models.push(m);return m;},onPosition(){}});
    grid.reset(track,'mbattack');
    const tick=()=>grid.step(1/120,new THREE.Vector3(0,20,0),new THREE.Vector2(),0);
    return {models,grid,tick};
  }
  const a=field(),b=field();
  assert.equal(new Set(a.models).size,3);
  for(let i=0;i<480;i++){
    const previous=b.models.map(m=>m.position.clone());
    a.tick(); b.tick();
    for(const alpha of [.85,.12,.5]){
      a.grid.interpolate(alpha);
      a.models.forEach((m,j)=>{
        const expected=previous[j].clone().lerp(b.models[j].position,alpha);
        assert(m.position.distanceTo(expected)<1e-8);
      });
    }
  }
  a.grid.reset(track,'mbattack');
  const spawn=a.models.map(m=>m.position.clone());
  a.grid.interpolate(0);
  a.models.forEach((m,i)=>assert(m.position.equals(spawn[i])));
});
