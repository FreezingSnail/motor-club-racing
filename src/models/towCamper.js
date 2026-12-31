import * as THREE from 'three';
import { steeringAxle } from './drivingParts.js';
import { paintedShell } from './paintedShell.js';

// Both vehicles face +X. The trailer roof is lowered for travel.
export default function createTowCamper() {
  const rig = new THREE.Group();
  const mat = color => new THREE.MeshLambertMaterial({color, flatShading:true});
  const cream=mat(0xe8ddc3), orange=mat(0xb97550), paint=mat(0x788e7b);
  const dark=mat(0x343e3c), glass=mat(0x789596), metal=mat(0x9b9e91), tire=mat(0x292d2b);
  const box=(w,h,d,x,y,z,m)=>{const p=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);p.position.set(x,y,z);rig.add(p);return p;};
  // Low hard-sided tub and roof, with canvas and beds folded inside.
  box(2.8,.62,1.65,-2.0,.78,0,cream);
  box(2.82,.13,1.67,-2.0,.65,0,orange);
  box(2.94,.16,1.78,-2.0,1.17,0,cream);
  box(2.8,.09,1.6,-2.0,.42,0,dark);
  for(const z of [-.9,.9]) {
    const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.34,.34,.20,10),tire);
    wheel.rotation.x=Math.PI/2; wheel.position.set(-2.05,.34,z);rig.add(wheel);
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(.16,.16,.21,10),metal);
    hub.rotation.x=Math.PI/2;hub.position.copy(wheel.position);rig.add(hub);
  }
  const trailerBodyParts=[...rig.children];
  // Converging tongue rails join the pickup's rear hitch.
  for(const z of [-.55,.55]) {
    const rail=box(1.10,.09,.09,-.16,.46,z/2,dark);
    rail.rotation.y=Math.sign(z)*.47;
  }
  box(.24,.12,.22,.36,.46,0,metal);
  // All trailer geometry, wheels and tongue rotate about the coupler.
  // Reparent without moving the parked silhouette; the pickup stays rigid.
  const trailer = new THREE.Group();
  trailer.name = 'campout-trailer';
  trailer.userData.trailerPivot = true;
  trailer.rotation.order = 'YXZ';
  trailer.position.set(.36,.46,0);
  for (const part of [...rig.children]) {
    part.position.sub(trailer.position);
    trailer.add(part);
  }
  rig.add(trailer);
  // Compact pickup with an open bed and a small upright cab.
  box(2.75,.24,1.48,1.85,.59,0,dark);
  box(2.68,.49,1.55,1.85,.88,0,paint);
  box(.72,.27,1.55,2.82,1.24,0,paint);
  const cab=box(.90,.70,1.48,2.05,1.47,0,paint);
  paintedShell(cab,[
    {material:dark,rect:[1.67,1.39,2.43,1.76]},
    {material:glass,rect:[1.72,1.43,2.38,1.72]},
    {material:paint,rect:[2.03,1.43,2.09,1.72]},
    {material:glass,face:'end',rect:[-.63,1.40,.63,1.74]}
  ],[1.60,2.50,1.12,1.82,-.74,.74]);
  box(.98,.10,1.56,2.05,1.85,0,paint);
  // Bed rails surround a recessed dark bed floor.
  box(.98,.06,1.29,1.0,1.16,0,dark);
  for(const z of [-.72,.72]) box(1.05,.26,.12,1.0,1.27,z,paint);
  box(.12,.27,1.55,.48,1.27,0,paint);
  for(const z of [-.83,.83]) for(const x of [.95,2.76]) {
    const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.34,.34,.20,10),tire);
    wheel.rotation.x=Math.PI/2;wheel.position.set(x,.34,z);rig.add(wheel);
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(.16,.16,.21,10),metal);
    hub.rotation.x=Math.PI/2;hub.position.copy(wheel.position);rig.add(hub);
    if (x > 2) steeringAxle(rig, wheel, hub);
  }
  box(.12,.13,1.7,3.23,.64,0,metal);
  box(.12,.13,1.7,.45,.64,0,metal);
  for(const z of [-.54,.54]) box(.04,.14,.25,3.22,1.05,z,mat(0xf1ce78));
  // Horizontal footprints are authored in the same coordinates as the meshes.
  // The pickup alone drives physical contact; the articulated trailer uses its
  // footprint to constrain visual swing without transferring forces to the car.
  const pickupBounds=new THREE.Box3();
  for (const part of rig.children) {
    if (part!==trailer) pickupBounds.union(new THREE.Box3().setFromObject(part));
  }
  rig.userData.collisionFootprint=[
    [pickupBounds.min.x,pickupBounds.min.z], [pickupBounds.max.x,pickupBounds.min.z],
    [pickupBounds.max.x,pickupBounds.max.z], [pickupBounds.min.x,pickupBounds.max.z]
  ];
  const trailerBounds=new THREE.Box3();
  // Body and tire corners, with tongue and coupler represented separately.
  for (const part of trailerBodyParts) {
    part.geometry.computeBoundingBox();
    part.updateMatrix();
    trailerBounds.union(part.geometry.boundingBox.clone().applyMatrix4(part.matrix));
  }
  trailer.userData.wallFootprint=[
    [trailerBounds.min.x,trailerBounds.min.z], [trailerBounds.max.x,trailerBounds.min.z],
    [trailerBounds.max.x,trailerBounds.max.z], [trailerBounds.min.x,trailerBounds.max.z],
    [-.96,-.55],[-.96,.55],[.12,-.11],[.12,.11]
  ];
  return rig;
}
