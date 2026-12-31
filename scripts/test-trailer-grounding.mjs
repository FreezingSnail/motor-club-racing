import assert from 'node:assert/strict';
import * as THREE from 'three';
import createLongTowCamper from '../src/models/longTowCamper.js';
import { intersectsPickup } from './longhaul-clearance.mjs';
import { groundTrailer } from '../src/models/trailerGrounding.js';
const ctx=new Proxy({}, {get:(o,k)=>o[k]??(()=>{}),set:(o,k,v)=>(o[k]=v,true)});
globalThis.document={createElement:()=>({getContext:()=>ctx})};
const parent=new THREE.Group();
parent.scale.set(1.3,.8,1.1);
parent.rotation.order='YXZ';
const rig=createLongTowCamper();
rig.scale.set(1/1.3,1/.8,1/1.1);
parent.add(rig);
const pivot=rig.getObjectByName('longhaul-trailer');
const ground=(x,z)=>.08*x-.04*z;
for (const slope of [false,true]) for (const pitch of [-.5,0,.5]) for(const roll of [-.18,0,.18]) for(const yaw of [-.9,0,.9]) {
  parent.rotation.set(roll,.6,pitch);
  parent.position.y=0;
  pivot.rotation.set(roll*.35,yaw,0);
  parent.updateMatrixWorld(true);
  const hitch=pivot.getWorldPosition(new THREE.Vector3());
  const pos=parent.position.clone(), quat=parent.quaternion.clone();
  const surface=slope?ground:()=>0;
  groundTrailer(pivot,surface);
  const after=pivot.getWorldPosition(new THREE.Vector3());
  assert.ok(hitch.distanceTo(after)<1e-10,'hitch moved');
  assert.ok(parent.position.equals(pos) && parent.quaternion.equals(quat),'pickup moved');
  pivot.traverse(part=>{
    const vertices=part.geometry?.attributes.position;
    if(!vertices) return;
    for(let i=0;i<vertices.count;i++) {
      const world=part.localToWorld(new THREE.Vector3().fromBufferAttribute(vertices,i));
      assert.ok(world.y>=surface(world.x,world.z)-1e-6,'trailer mesh vertex clips ground');
    }
  });
  for(const point of pivot.userData.groundContacts) {
    const world=pivot.localToWorld(new THREE.Vector3().fromArray(point));
    assert.ok(world.y>=surface(world.x,world.z)-1e-6,`contact below ground: ${world.y-surface(world.x,world.z)}`);
  }
}

// On a level surface, grounding cancels pickup lean while the pickup cab
// remains tilted. Check the complete shell against the real pickup meshes.
const pickup=rig.children.filter(p=>p.isMesh && !p.name.startsWith('longhaul-'));
const shells=pivot.children.filter(p=>p.isMesh && p.name!=='longhaul-kingpin');
for (const lean of [-.18,0,.18]) for(const yaw of [-.9,0,.9]) {
  parent.position.set(0,0,0); parent.rotation.set(lean,.6,0);
  pivot.rotation.set(0,yaw,0); parent.updateMatrixWorld(true);
  groundTrailer(pivot,()=>0); parent.updateMatrixWorld(true);
  for(const shell of shells) for(const part of pickup) {
    assert.ok(!intersectsPickup(shell,part),`grounded ${shell.name || 'trailer part'} intersects pickup at lean ${lean} yaw ${yaw}`);
  }
}
pivot.rotation.set(.2,.6,.1);
const before=pivot.quaternion.clone();
groundTrailer(pivot,()=>0,{airborne:true});
assert.ok(pivot.quaternion.equals(before),'airborne rotation changed');
console.log('Trailer contacts clear flat and sloped ground under pickup pitch, roll and articulation; hitch and pickup remain fixed; airborne bypass passes.');
