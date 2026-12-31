import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as THREE from 'three';
import {collide,createOpponents,planRaceLine} from '../src/opponents.js';

const source=await readFile(new URL('../src/driving.js',import.meta.url),'utf8');
const routes=source.slice(source.indexOf('const TRACK_DEFS ='),source.indexOf('export function createDrivingDemo'));
const makeTrack=new Function('THREE',routes+';return makeTrack')(THREE);
function field() {
  const models=[], ranks=[];
  const grid=createOpponents({
    make:id=>{
      const model=new THREE.Group();
      model.name=id;
      models.push(model);
      return model;
    },
    onPosition:(place,total)=>ranks.push([place,total]),
  });
  return {grid,models,ranks};
}

test('side contact separates bodies and transfers momentum without taking away forward speed',()=>{
  const a={x:0,y:0,z:0,vx:16,vz:4,fx:1,fz:0,width:1,length:2,mass:1};
  const b={...a,z:1.85,vz:0,mass:2};
  assert(collide(a,b));
  assert(!collide(a,b));
  assert(a.vz<4 && b.vz>0);
  assert.equal(a.vx,16);
  assert.equal(a.vz+2*b.vz,4);
  Object.assign(b,{x:0,y:3,z:0,fx:0,fz:1});
  assert(!collide(a,b));
  b.y=0;
  assert(collide(a,b));
});

test('rear impact, passing, reversing through start, solo and grid resets',()=>{
  const {grid,models,ranks}=field();
  const track=makeTrack('coastal');
  grid.reset(track,'mbattack');
  assert.deepEqual(ranks.at(-1),[4,4]);
  assert.deepEqual(models.map(m=>m.name),['lotus','nsorchid','mbattack']);
  const start=models[0].position.clone();
  const heading=-models[0].rotation.y;
  const velocity=new THREE.Vector2(Math.cos(heading),Math.sin(heading));
  const position=start.clone().addScaledVector(new THREE.Vector3(velocity.x,0,velocity.y),-4);
  velocity.multiplyScalar(24);
  assert(grid.step(1/120,position,velocity,-heading));
  assert(velocity.length()<20);
  grid.reset(track,'mbattack');
  assert(models[0].position.equals(start));
  grid.updateRank(track.points.length-1,.9);
  assert.deepEqual(ranks.at(-1),[4,4]);
  grid.updateRank(30,0);
  assert.deepEqual(ranks.at(-1),[1,4]);
  grid.setEnabled(false);
  grid.reset(track,'mbattack');
  assert(models.every(m=>!m.visible));
  assert(!grid.step(1/120,position,velocity,-heading));
  assert.deepEqual(ranks.at(-1),[0,0]);
  grid.setEnabled(true);
  grid.reset(makeTrack('outback'),'toyota');
  assert.equal(models.filter(m=>m.visible).length,3);
  assert.deepEqual(ranks.at(-1),[4,4]);
});

test('continuous grid movement on every standalone route, sprint finish removes rivals',()=>{
  const {grid,models}=field();
  const position=new THREE.Vector3(0,10000,0);
  for(const id of ['coastal','switchyard','akina-sprint','industrial','redstone','dakar','outback','alpine','portside']) {
    const track=makeTrack(id);
    grid.reset(track,'lotus');
    const cars=models.filter(m=>m.visible);
    assert.equal(cars.length,3);
    for(let i=0;i<120;i++) {
      const old=cars.map(m=>m.position.clone());
      for(let j=0;j<60;j++) grid.step(1/60,position,{x:0,y:0},0);
      cars.forEach((m,k)=>{
        if(m.visible) assert(m.position.distanceTo(old[k])>1,id+' stalled at '+i);
      });
    }
    assert(cars.every(m=>m.visible===track.closed),id);
  }
});

test('planned lines stay on the usable road and brake before the apex, including the lap seam',()=>{
  for(const id of ['coastal','akina-sprint','switchyard','outback']) {
    const track=makeTrack(id), plan=planRaceLine(track);
    assert.equal(plan.length,track.points.length);
    assert(plan.some(p=>p.offset>1) && plan.some(p=>p.offset< -1));
    for(const [i,p] of plan.entries()) {
      assert(Number.isFinite(p.curvature) && p.speed>=10);
      assert(Math.abs(p.offset)<=track.halfWidth-2);
      const next=plan[i+1] ?? (track.closed?plan[0]:null);
      if(next) assert(p.speed**2-next.speed**2<=21*p.pathLen+.001);
    }
  }
});

test('Coastal field reaches racing pace, overtakes cleanly and completes a standing lap',()=>{
  const {grid,models}=field(),track=makeTrack('coastal');
  grid.reset(track,'lotus');
  const start=track.points[0], dir=track.points[1].clone().sub(start).normalize();
  const along=p=>(p.x-start.x)*dir.x+(p.z-start.y)*dir.y;
  const previous=models.map(m=>m.position.clone()), finishes=[];
  const position=new THREE.Vector3(0,10000,0);
  let peak=0;
  for(let tick=1;tick<=120*120;tick++) {
    grid.step(1/120,position,{x:0,y:0},0);
    for(const [i,m] of models.entries()) {
      const p=m.position;
      peak=Math.max(peak,p.distanceTo(previous[i])*120);
      if(along(previous[i])<0 && along(p)>=0 && Math.hypot(p.x-start.x,p.z-start.y)<track.halfWidth)
        finishes.push(i);
      for(let j=0;j<i;j++) assert(p.distanceTo(models[j].position)>2,'sustained overlap');
      previous[i].copy(p);
    }
  }
  assert(peak>55);
  assert.deepEqual(finishes,[0,2,1]);
});

test('rivals leave passing room for a stationary player',()=>{
  const {grid,models}=field();
  const points=Array.from({length:601},(_,i)=>new THREE.Vector2(i,0));
  grid.reset({points,halfWidth:9,closed:false},'lotus');
  const player=new THREE.Vector3(140,0,0), velocity={x:0,y:0};
  grid.updateRank(140,0);
  for(let i=0;i<120*9;i++) assert(!grid.step(1/120,player,velocity,0));
  assert(models.every(m=>m.position.x>155));
});

test('course grids stay fixed across player changes and twins move independently',()=>{
  for(const id of ['portside','switchyard','coastal','industrial','akina-sprint','redstone','alpine','outback','dakar']){
    const {grid,models}=field(), track=makeTrack(id);
    grid.reset(track,'mbattack');
    const initial=models.map(m=>[m.name,...m.position.toArray()]);
    assert.equal(initial.length,3,id);
    assert.equal(new Set(models.map(m=>m.position.x+','+m.position.z)).size,3,id);
    for(const car of ['lotus','nsorchid','arctic88','toyota']){
      grid.reset(track,car);
      assert.deepEqual(models.filter(m=>m.visible).map(m=>[m.name,...m.position.toArray()]),initial,id);
    }
  }
});
