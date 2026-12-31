import * as THREE from 'three';
import createTowCamper from './towCamper.js';
import { paintedShell } from './paintedShell.js';

// The shared pickup faces +X. Dimensions are in factory coordinates, Y up.
export default function createLongTowCamper() {
  const rig = createTowCamper();
  rig.remove(rig.getObjectByName('campout-trailer'));
  const pivot = new THREE.Group();
  pivot.name = 'longhaul-trailer';
  pivot.userData.trailerPivot = true;
  pivot.userData.hitch = true;
  // Conservative tire support corners and chassis underside, pivot-local.
  // Include tire width so banking and road cross slopes cannot sink an edge.
  pivot.userData.groundContacts=[];
  for(const axle of [-5.90,-4.95]) for(const side of [-.92,.92]) {
    for(const dx of [-.34,.34]) for(const dz of [-.10,.10]) {
      pivot.userData.groundContacts.push([axle+dx,-1.40,side+dz]);
    }
  }
  pivot.rotation.order = 'YXZ';
  pivot.position.set(1.0, 1.40, 0);
  rig.add(pivot);
  const mat = color => new THREE.MeshLambertMaterial({color, flatShading:true});
  const cream=mat(0xe8ddc3), stripe=mat(0xb97550), dark=mat(0x343e3c);
  const glass=mat(0x789596), metal=mat(0x9b9e91), tire=mat(0x292d2b);
  // Author in rig coordinates, then move into kingpin-local space.
  const box=(w,h,d,x,y,z,m)=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);
    mesh.position.set(x-1.0,y-1.40,z); pivot.add(mesh); return mesh;
  };
  // One extruded profile makes the shell, raised bedroom and swept underside
  // continuous. Profile coordinates are in pickup factory space, +X forward.
  const profile=[[-6.85,.55],[-.35,.55],[.05,1.65],[.10,2.16],
    [1.35,2.16],[1.35,2.65],[1.15,2.80],[-.8,2.80],
    [-1.55,2.27],[-6.65,2.27],[-6.85,2.07]];
  const shape=new THREE.Shape();
  profile.forEach(([x,y],i)=>shape[i?'lineTo':'moveTo'](x-1,y-1.4));
  shape.closePath();
  const geometry=new THREE.ExtrudeGeometry(shape,{depth:1.7,bevelEnabled:false});
  geometry.translate(0,0,-.85);
  const shell=new THREE.Mesh(geometry,cream);
  shell.name='longhaul-trailer-body'; shell.userData.trailerBody=true;
  shell.userData.profile=profile;
  pivot.add(shell);
  // Side details share the profile's projection; other faces remain cream.
  paintedShell(shell,[
    {material:stripe,rect:[-7.75,-.60,-1.95,-.44]},
    {material:dark,rect:[-7.34,-.18,-6.19,.48]},
    {material:glass,rect:[-7.28,-.12,-6.25,.42]},
    {material:dark,rect:[-5.84,-.18,-4.69,.48]},
    {material:glass,rect:[-5.78,-.12,-4.75,.42]},
    {material:dark,rect:[-4.24,-.77,-3.34,.66]},
    {material:glass,rect:[-4.12,-.20,-3.46,.27]},
    {material:dark,rect:[-1.40,.99,-.45,1.30]},
    {material:glass,rect:[-1.34,1.04,-.51,1.25]},
  ],[-7.85,.35,-.85,1.4,-.85,.85]);
  for(const [x,y] of profile) for(const z of [-.85,.85])
    pivot.userData.groundContacts.push([x-1,y-1.4,z]);
  for(const z of [-.92,.92]) for(const x of [-4.9,-3.95]) {
    const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.34,.34,.20,10),tire);
    wheel.rotation.x=Math.PI/2; wheel.position.set(x-1.0,.34-1.40,z); pivot.add(wheel);
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(.16,.16,.21,10),metal);
    hub.rotation.x=Math.PI/2; hub.position.copy(wheel.position); pivot.add(hub);
  }
  // A vertical kingpin connects the underside to the fixed bed-mounted plate.
  const pin=box(.16,.77,.16,1.0,1.785,0,metal);
  pin.name='longhaul-kingpin'; pin.userData.coupler=true;
  // A tapered structural neck grows out from the connector into the raised
  // compartment. The narrow base clears the pickup bed during articulation.
  const neck=new THREE.Mesh(new THREE.CylinderGeometry(.30,.12,.70,4),cream);
  neck.rotation.y=Math.PI/4;
  neck.position.set(0,1.83-1.40,0);
  neck.name='longhaul-fifth-wheel-neck'; pivot.add(neck);
  // The plate and its pedestal belong to the pickup, not the trailer.
  const mount=(w,h,d,x,y,z)=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),metal);
    mesh.position.set(x,y,z);rig.add(mesh);return mesh;
  };
  mount(.54,.20,.48,1.0,1.27,0).name='longhaul-bed-pedestal';
  mount(.65,.06,.58,1.0,1.40,0).name='longhaul-fifth-wheel-plate';
  // Union of the unified shell and tandem wheels.
  pivot.userData.wallFootprint=[[-7.85,-1.03],[.35,-1.03],[.35,1.03],[-7.85,1.03]];
  return rig;
}
