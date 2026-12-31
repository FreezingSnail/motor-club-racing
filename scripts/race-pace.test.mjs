import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { createOpponents, planRaceLine } from '../src/opponents.js';
import { createRaceDynamics } from '../src/race-dynamics.js';
import { buildSetup, defaultAids, defaultTune, sanitizeTune, tunePreset } from '../src/race-setup.js';
import { handlingProfile } from './race-fixture.mjs';

const source=await readFile(new URL('../src/driving.js',import.meta.url),'utf8');
const routes=source.slice(source.indexOf('const TRACK_DEFS ='),source.indexOf('export function createDrivingDemo'));
const makeTrack=new Function('THREE',routes+';return makeTrack')(THREE);

function field() {
  const models=[];
  const grid=createOpponents({
    make:id=>{
      const model=new THREE.Group();
      model.name=id;
      models.push(model);
      return model;
    },
    onPosition(){},
  });
  return {grid,models};
}

function run(grid,track,seconds,paceArg) {
  grid.reset(track,'lotus',undefined,undefined,paceArg);
  const position=new THREE.Vector3(0,10000,0), velocity={x:0,y:0};
  for (let i=0;i<Math.round(seconds*60);i++) grid.step(1/60,position,velocity,0);
  return position;
}

test('shared envelope responds to tire compound and brake pressure',()=>{
  const dynamics=createRaceDynamics();
  const P=handlingProfile('mbattack');
  const factory=defaultTune('mbattack');
  const base=buildSetup('mbattack',P,factory,defaultAids());
  const snowTires=buildSetup('mbattack',P,sanitizeTune('mbattack',{...factory,compound:'snow'}),defaultAids());
  const weakBrakes=buildSetup('mbattack',P,sanitizeTune('mbattack',{...factory,pressure:.75}),defaultAids());
  const snow={name:'snow',grip:.58};
  const curve=1/90;
  const baseSnow=dynamics.envelope(base,snow,curve);
  const tireSnow=dynamics.envelope(snowTires,snow,curve);
  const weak=dynamics.envelope(weakBrakes,{name:'asphalt',grip:1},curve);
  const strong=dynamics.envelope(base,{name:'asphalt',grip:1},curve);
  assert(tireSnow.limit>baseSnow.limit*1.08,'snow tires raise snow corner limit');
  assert(weak.decel<strong.decel*.9,'lower brake pressure reduces planned decel');
  assert(tireSnow.lateral>baseSnow.lateral);
});

test('rival pace uses each factory default setup, not the player saved tune',()=>{
  const dynamics=createRaceDynamics();
  const calls=[];
  let surfaceCalls=0;
  const spy={
    ...dynamics,
    surfaceFactors(setup,surface) {
      surfaceCalls++;
      return dynamics.surfaceFactors(setup,surface);
    },
    envelope(setup,surface,curvature) {
      calls.push({id:setup.id,tune:setup.tune,aids:setup.aids,surface,curvature});
      return dynamics.envelope(setup,surface,curvature);
    },
  };
  dynamics.save('mbattack',{tune:tunePreset('mbattack','attack'),aids:defaultAids('minimal')});
  dynamics.save('nsorchid',{tune:tunePreset('nsorchid','drift'),aids:defaultAids('drift')});
  const {grid,models}=field();
  grid.reset(makeTrack('coastal'),'lotus',undefined,undefined,{dynamics:spy,handlingProfile});
  assert(calls.length>0,'rivals planned with the shared envelope');
  assert(surfaceCalls>=calls.length,'rivals evaluate surface factors for grip, launch and rolling');
  const activeNames=[...new Set(models.filter(model=>model.visible).map(model=>model.name))];
  assert.equal(activeNames.length,3,'three active rival models');
  const plannedIds=[...new Set(calls.map(call=>call.id))];
  assert.equal(plannedIds.length,3,'three planned rival ids');
  assert.deepEqual(new Set(plannedIds),new Set(activeNames),'planned ids match active models');
  assert(plannedIds.includes('mbattack') && plannedIds.includes('nsorchid'),
    'both customized cars are covered');
  for (const id of plannedIds) {
    const seen=calls.filter(call=>call.id===id);
    assert(seen.length>0,id+' planned');
    const expected=defaultTune(id);
    for (const call of seen) {
      assert.deepEqual(call.tune,expected,id+' ignores saved player tune');
      assert.deepEqual(call.aids,defaultAids('auto'),id+' uses factory aids');
      assert(call.surface && Number.isFinite(call.surface.grip));
    }
  }
  // An identical reset after saving different player tunes produces the same plan.
  const firstCalls=calls.length;
  dynamics.save('mbattack',{tune:sanitizeTune('mbattack',{...defaultTune('mbattack'),pressure:.75,compound:'gravel'})});
  grid.reset(makeTrack('coastal'),'lotus',undefined,undefined,{dynamics:spy,handlingProfile});
  const second=calls.slice(firstCalls);
  assert.equal(second.length,firstCalls);
  for (let i=0;i<second.length;i++) {
    assert.equal(second[i].id,calls[i].id);
    assert.equal(second[i].curvature,calls[i].curvature);
    assert.deepEqual(second[i].tune,calls[i].tune);
  }
});

test('factory pace changes rival speed and leaves legacy reset untouched',()=>{
  const dynamics=createRaceDynamics();
  const track=makeTrack('coastal');
  const legacy=field(), modeled=field();
  run(legacy.grid,track,0,null);
  const startLegacy=legacy.models.map(m=>m.position.clone());
  run(legacy.grid,track,10,null);
  const legacyTravel=legacy.models.map((m,i)=>m.position.distanceTo(startLegacy[i]));

  run(modeled.grid,track,0,{dynamics,handlingProfile});
  const startModeled=modeled.models.map(m=>m.position.clone());
  run(modeled.grid,track,10,{dynamics,handlingProfile});
  const modeledTravel=modeled.models.map((m,i)=>m.position.distanceTo(startModeled[i]));
  assert(modeledTravel.every(distance=>distance>150),'rivals keep racing pace');
  assert(modeledTravel.some((distance,i)=>Math.abs(distance-legacyTravel[i])>1),
    'factory pace differs from legacy constants');

  const slowDynamics={...dynamics,envelope:(setup,surface,curvature)=>{
    const envelope=dynamics.envelope(setup,surface,curvature);
    return {...envelope,limit:envelope.limit*.6,decel:envelope.decel*.6};
  }};
  const slow=field();
  run(slow.grid,track,0,{dynamics:slowDynamics,handlingProfile});
  const startSlow=slow.models.map(m=>m.position.clone());
  run(slow.grid,track,10,{dynamics:slowDynamics,handlingProfile});
  const slowTravel=slow.models.map((m,i)=>m.position.distanceTo(startSlow[i]));
  assert(slowTravel.every((distance,i)=>distance<modeledTravel[i]*.9),
    'lower envelope limits slow rivals');
});

test('traffic info exposes lateral offsets and edge for safe AI passing',()=>{
  const dynamics=createRaceDynamics();
  const {grid}=field();
  const track=makeTrack('portside');
  grid.reset(track,'mbattack',undefined,1,{dynamics,handlingProfile});
  const start=track.spawn;
  const position=new THREE.Vector3(start.x,0,start.y), velocity={x:0,y:0};
  grid.step(1/120,position,velocity,0);
  const info=grid.trafficInfo();
  assert(info && Number.isFinite(info.edge) && info.edge>0);
  assert.equal(info.cars.length,3);
  for (const car of info.cars) {
    assert(Number.isFinite(car.lead) && Number.isFinite(car.offset));
    assert(Number.isFinite(car.width) && Number.isFinite(car.length));
    assert(Number.isFinite(car.speed));
  }
});

test('planned line still carries legacy speeds and grades into braking',()=>{
  const line=planRaceLine(makeTrack('coastal'));
  assert(line.every(p=>Number.isFinite(p.speed)&&p.speed>=10));
  for (let i=0;i<line.length-1;i++) {
    assert(line[i].speed**2-line[i+1].speed**2<=21*line[i].pathLen+.001);
  }
});
