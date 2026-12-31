// Independent structural review of Longhaul's hinge and pickup clearance.
import * as THREE from 'three';
import { intersectsPickup } from './longhaul-clearance.mjs';
import assert from 'node:assert/strict';
import createLongTowCamper from '../src/models/longTowCamper.js';

const context=new Proxy({}, {get:()=>()=>{},set:()=>true});
globalThis.document={createElement:()=>({getContext:()=>context})};
const rig=createLongTowCamper();
const pivot=rig.getObjectByName('longhaul-trailer');
const coupler=pivot.children.find(part=>part.userData.coupler);
const body=rig.getObjectByName('longhaul-trailer-body');
assert.ok(pivot?.userData.trailerPivot && coupler && body);
assert.ok(Math.abs(coupler.position.x)<1e-10 && Math.abs(coupler.position.z)<1e-10);
assert.deepEqual(pivot.position.toArray(),[1,1.4,0]);
const plate=rig.getObjectByName('longhaul-fifth-wheel-plate');
const pedestal=rig.getObjectByName('longhaul-bed-pedestal');
assert.ok(plate && pedestal && body.userData.profile, 'bed mount and unified shell profile exist');
assert.equal(pivot.children.filter(p=>p.userData.trailerBody).length,1, 'one continuous shell');
assert.ok(body.userData.profile.some(([x,y])=>x>=.05 && y<2.16), 'swept nose approaches pickup rear');
assert.equal(plate.position.x,pivot.position.x);
assert.equal(plate.position.z,pivot.position.z);
assert.ok(Math.abs(coupler.position.y-coupler.geometry.parameters.height/2)<1e-10, 'kingpin starts at pivot');

// Reproduce the real Roadliner parent and compensating factory scale.
const car=new THREE.Group(); car.scale.set(.82,1.08,1.08);
rig.scale.set(1/car.scale.x,1/car.scale.y,1/car.scale.z);
car.add(rig); car.rotation.order='YXZ';
const pickup=[];
rig.traverse(part=>{
  if(!part.isMesh || part.name.startsWith('longhaul-')) return;
  for(let parent=part.parent;parent!==rig;parent=parent.parent) if(parent===pivot) return;
  pickup.push(part);
});
const world=part=>part.getWorldPosition(new THREE.Vector3());
let cases=0;
for(const heading of [0,.8,-2.4]) for(const roll of [-.18,0,.18]) {
  car.position.set(12,3,-7);car.rotation.set(roll,heading,.12);
  pivot.rotation.set(0,0,0); car.updateMatrixWorld(true);
  const expected=new THREE.Vector3(1,1.4,0).applyEuler(car.rotation).add(car.position);
  const pickupPositions=pickup.map(world);
  for(const yaw of [-.9,-.6,0,.6,.9]) for(const trailerRoll of [-.063,0,.063]) {
    pivot.rotation.set(trailerRoll,yaw,0);car.updateMatrixWorld(true);
    assert.ok(world(pivot).distanceTo(expected)<1e-10,'kingpin must stay on the bed mount under combined transforms');
    pickup.forEach((part,i)=>assert.ok(world(part).distanceTo(pickupPositions[i])<1e-10,'trailer swing must not move pickup meshes'));
    for(const shell of pivot.children.filter(p=>p.isMesh && p.name!=='longhaul-kingpin')) for(const part of pickup) assert.ok(!intersectsPickup(shell,part),`${shell.name || 'trailer part'} must clear pickup throughout swing`);
    cases++;
  }
}
// Flat-ground tires remain supported with the factory scale compensation.
car.position.set(0,0,0);car.rotation.set(0,0,0);pivot.rotation.set(0,0,0);car.updateMatrixWorld(true);
const tires=[];pivot.traverse(part=>{if(part.geometry?.type==='CylinderGeometry' && part.geometry.parameters.radiusTop===.34)tires.push(part);});
assert.equal(tires.length,4,'long trailer has tandem tires');
for(const tire of tires) assert.ok(Math.abs(new THREE.Box3().setFromObject(tire).min.y)<1e-6,'trailer tires touch ground');
console.log(`Longhaul hitch stays fixed and shell clears pickup in ${cases} combined-transform poses; bed mount and tandem ground contact pass.`);
