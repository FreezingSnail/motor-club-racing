import * as THREE from 'three';
import { steeringAxle } from './drivingParts.js';

// Chibi camper, authored in metres with the cab toward +X and the road at Y=0.
export default function bosozokuCamper() {
  const van = new THREE.Group();
  const mat = color => new THREE.MeshLambertMaterial({ color, flatShading: true });
  const pink = mat(0xed397f), cream = mat(0xffe2a7), dark = mat(0x292533);
  const chrome = mat(0xc8d9d3), gold = mat(0xffcb4c), rubber = mat(0x25222b);
  const box = (w,h,d,x,y,z,m) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);
    mesh.position.set(x,y,z); van.add(mesh); return mesh;
  };
  const bar = (a,b,r,m) => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r,r,start.distanceTo(end),8),m);
    mesh.position.copy(start).add(end).multiplyScalar(.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),end.sub(start).normalize());
    van.add(mesh); return mesh;
  };
  // Painted side atlas: two-tone shell, lightning graphics and opaque living/cab glass.
  const canvas=document.createElement('canvas'); canvas.width=512; canvas.height=256;
  const c=canvas.getContext('2d');
  c.fillStyle='#ffe2a7'; c.fillRect(0,0,512,256);
  c.fillStyle='#ed397f'; c.fillRect(0,145,512,111);
  c.fillStyle='#ffcb4c'; c.beginPath(); c.moveTo(0,192); c.lineTo(165,154); c.lineTo(226,176); c.lineTo(354,132); c.lineTo(310,178); c.lineTo(211,211); c.lineTo(151,190); c.lineTo(0,230); c.closePath(); c.fill();
  const window=(x,y,w,h) => { c.fillStyle='#292533'; c.fillRect(x,y,w,h); c.fillStyle='#537580'; c.fillRect(x+6,y+6,w-12,h-12); c.fillStyle='#8eb4b2'; c.fillRect(x+10,y+10,w-20,5); };
  window(48,54,160,65); window(225,54,68,65); window(355,65,91,63);
  c.fillStyle='#ffe2a7'; c.fillRect(125,59,5,55);
  const texture=new THREE.CanvasTexture(canvas); texture.colorSpace=THREE.SRGBColorSpace;
  texture.magFilter=texture.minFilter=THREE.NearestFilter; texture.generateMipmaps=false; texture.anisotropy=1;
  const profile=new THREE.Shape();
  profile.moveTo(-2.1,.46); profile.lineTo(2.05,.46); profile.lineTo(2.18,1.1);
  profile.lineTo(1.72,1.94); profile.lineTo(1.42,2.10); profile.lineTo(1.18,2.66);
  profile.lineTo(-1.92,2.66); profile.lineTo(-2.1,2.45); profile.closePath();
  const geo=new THREE.ExtrudeGeometry(profile,{depth:1.62,bevelEnabled:false});
  const pos=geo.getAttribute('position'), normal=geo.getAttribute('normal'), uv=geo.getAttribute('uv');
  const frontCanvas=document.createElement('canvas'); frontCanvas.width=256; frontCanvas.height=128;
  const f=frontCanvas.getContext('2d');
  f.fillStyle='#ffe2a7'; f.fillRect(0,0,256,128);
  f.fillStyle='#292533'; f.fillRect(17,12,222,104);
  f.fillStyle='#537580'; f.fillRect(24,19,208,90);
  f.fillStyle='#8eb4b2'; f.fillRect(30,24,196,8);
  f.fillStyle='#ffe2a7'; f.fillRect(125,19,6,90);
  const frontTexture=new THREE.CanvasTexture(frontCanvas);
  frontTexture.colorSpace=THREE.SRGBColorSpace;
  frontTexture.magFilter=frontTexture.minFilter=THREE.NearestFilter;
  frontTexture.generateMipmaps=false; frontTexture.anisotropy=1;
  // Assign the sloping cab face its own atlas; all other perimeter faces stay cream.
  geo.clearGroups();
  for(let i=0;i<pos.count;i+=3) {
    const side=Math.abs(normal.getZ(i))>.9;
    const windshield=normal.getX(i)>.8 && normal.getY(i)>.4 &&
      pos.getY(i)>=1.09 && pos.getY(i)<=1.95;
    for(let j=i;j<i+3;j++) {
      if(side) uv.setXY(j,(pos.getX(j)+2.1)/4.28,(pos.getY(j)-.46)/2.2);
      else if(windshield) uv.setXY(j,pos.getZ(j)/1.62,(pos.getY(j)-1.1)/.84);
    }
    geo.addGroup(i,3,side ? 0 : windshield ? 2 : 1);
  }
  const shell=new THREE.Mesh(geo,[new THREE.MeshLambertMaterial({map:texture,flatShading:true}),cream,new THREE.MeshLambertMaterial({map:frontTexture,flatShading:true})]);
  shell.position.z=-.81; van.add(shell);
  // Long, rising wedge: a large chin rather than a bumper stuck on the nose.
  const chin=new THREE.Shape(); chin.moveTo(1.83,.24); chin.lineTo(3.30,.38); chin.lineTo(3.45,.70); chin.lineTo(2.13,.52); chin.closePath();
  const chinMesh=new THREE.Mesh(new THREE.ExtrudeGeometry(chin,{depth:1.92,bevelEnabled:false}),pink); chinMesh.position.z=-.96; van.add(chinMesh);
  box(1.18,.10,1.94,2.75,.38,0,gold);
  for(const z of [-.98,.98]) {
    box(3.15,.20,.25,-.05,.30,z,pink);
    box(2.8,.055,.27,-.05,.41,z,gold);
    for(const x of [-1.35,1.30]) {
      // Angular wheel arch flare outlines the tire without filling the opening.
      box(.90,.13,.24,x,.84,z,pink);
      const front=box(.14,.48,.24,x+.42,.65,z,pink); front.rotation.z=-.26;
      const back=box(.14,.48,.24,x-.42,.65,z,pink); back.rotation.z=.26;
      const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.37,.37,.23,10),rubber);
      wheel.rotation.x=Math.PI/2; wheel.position.set(x,.37,z); van.add(wheel);
      const hub=new THREE.Mesh(new THREE.CylinderGeometry(.20,.20,.24,10),gold);
      hub.rotation.x=Math.PI/2; hub.position.copy(wheel.position); van.add(hub);
      if(x>0) steeringAxle(van,wheel,hub);
    }
  }
  for(const z of [-.63,.63]) { box(.07,.18,.27,2.19,.92,z,gold); }
  // Wing is carried by two uprights; the rearward leaning pipes are anchored to the tail.
  for(const z of [-.65,.65]) {
    bar([-1.45,2.62,z],[-1.72,3.20,z],.055,chrome);
    bar([-2.07,.55,z],[-2.28,1.20,z],.105,chrome);
    bar([-2.28,1.20,z],[-2.85,3.68,z],.105,chrome);
    bar([-2.85,3.68,z],[-2.88,3.82,z],.13,dark);
  }
  const wing=box(1.14,.16,2.36,-1.76,3.25,0,pink); wing.rotation.z=-.17;
  box(.09,.26,2.42,-2.30,3.32,0,gold);
  // Camper awning housing and a rear ladder make the living function legible.
  box(2.25,.12,.16,-.55,2.48,.91,gold);
  for(const z of [-.32,.32]) bar([-2.15,.72,z],[-2.15,2.42,z],.035,chrome);
  for(let y=.85;y<2.4;y+=.30) bar([-2.17,y,-.32],[-2.17,y,.32],.026,chrome);
  // Polygon samples cover the low chin, skirts and rear pipes at barrier height.
  van.userData.collisionFootprint=[[-2.45,-.78],[-2.45,0],[-2.45,.78],[-1.8,1.12],[0,1.12],[1.6,1.12],[3.45,.96],[3.45,0],[3.45,-.96],[1.6,-1.12],[0,-1.12],[-1.8,-1.12]];
  return van;
}
