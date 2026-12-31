import * as THREE from 'three';
import { steeringAxle } from './drivingParts.js';

// Low cab-over custom van, metres; +X forward, ground Y=0.
export default function mintBosozokuVan() {
  const van=new THREE.Group();
  const mat=color=>new THREE.MeshLambertMaterial({color,flatShading:true});
  const mint=mat(0xb6d7a8), shade=mat(0x91b78d), dark=mat(0x263634), rubber=mat(0x242b2a), chrome=mat(0xb9c9c1), lamp=mat(0xe4d9a4);
  const box=(w,h,d,x,y,z,m)=>{const p=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);p.position.set(x,y,z);van.add(p);return p;};
  const wedge=(points,depth,z,m)=>{const s=new THREE.Shape();s.moveTo(...points[0]);for(const p of points.slice(1))s.lineTo(...p);s.closePath();const mesh=new THREE.Mesh(new THREE.ExtrudeGeometry(s,{depth,bevelEnabled:false}),m);mesh.position.z=z;van.add(mesh);return mesh;};
  const texture=canvas=>{const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;t.magFilter=t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;t.anisotropy=1;return t;};
  // Side atlas is mapped in world X/Y: opaque rear sticker glass and cab glass.
  const canvas=document.createElement('canvas');canvas.width=512;canvas.height=256;
  const c=canvas.getContext('2d');c.fillStyle='#b6d7a8';c.fillRect(0,0,512,256);
  c.fillStyle='#819e7e';c.fillRect(332,40,3,183);c.fillRect(123,51,2,165);
  c.fillStyle='#243734';c.fillRect(126,45,159,77);c.fillRect(348,42,82,80);
  c.fillStyle='#415f5a';c.fillRect(132,51,147,65);c.fillRect(354,48,70,68);
  c.fillStyle='#73958b';c.fillRect(136,54,139,5);c.fillRect(358,51,62,5);
  // Small blocks suggest layered Japanese tuning-shop stickers, not legible text.
  const colors=['#e5e5ca','#e15848','#eac857','#a6cbd0'];
  for(let row=0;row<3;row++) for(let col=0;col<7;col++) {c.fillStyle=colors[(row*3+col)%colors.length];c.fillRect(137+col*19,64+row*15,14,10);c.fillStyle='#273332';c.fillRect(139+col*19,67+row*15,9,3);}
  c.fillStyle='#344741';c.fillRect(337,132,15,7);
  const front=document.createElement('canvas');front.width=256;front.height=128;
  const f=front.getContext('2d');f.fillStyle='#b6d7a8';f.fillRect(0,0,256,128);f.fillStyle='#263a36';f.fillRect(12,10,232,104);f.fillStyle='#42625c';f.fillRect(19,17,218,90);f.fillStyle='#76998b';f.fillRect(24,21,208,7);f.fillStyle='#b6d7a8';f.fillRect(125,15,6,94);
  const profile=new THREE.Shape();profile.moveTo(-2.15,.42);profile.lineTo(2.15,.42);profile.lineTo(2.15,1.34);profile.lineTo(1.88,2.06);profile.lineTo(1.65,2.15);profile.lineTo(-2.02,2.15);profile.lineTo(-2.15,1.93);profile.closePath();
  const geo=new THREE.ExtrudeGeometry(profile,{depth:1.68,bevelEnabled:false});
  const pos=geo.getAttribute('position'),normal=geo.getAttribute('normal'),uv=geo.getAttribute('uv');geo.clearGroups();
  for(let i=0;i<pos.count;i+=3){const side=Math.abs(normal.getZ(i))>.9;const windshield=normal.getX(i)>.8 && normal.getY(i)>.2 && pos.getY(i)>=1.33;
    for(let j=i;j<i+3;j++){if(side)uv.setXY(j,(pos.getX(j)+2.15)/4.3,(pos.getY(j)-.42)/1.73);else if(windshield)uv.setXY(j,pos.getZ(j)/1.68,(pos.getY(j)-1.34)/.72);}
    geo.addGroup(i,3,side?0:windshield?2:1);
  }
  const shell=new THREE.Mesh(geo,[new THREE.MeshLambertMaterial({map:texture(canvas),flatShading:true}),mint,new THREE.MeshLambertMaterial({map:texture(front),flatShading:true})]);shell.position.z=-.84;van.add(shell);
  // Low broad bumper and forward splitter, supported by the cab nose.
  wedge([[1.94,.30],[2.72,.30],[2.76,.58],[2.12,.70]],1.94,-.97,mint);
  box(.87,.07,2.08,2.43,.26,0,mint);
  wedge([[1.94,1.18],[2.31,1.20],[2.20,1.49],[1.98,1.51]],1.72,-.86,mint);
  box(.045,.16,.80,2.32,.99,0,dark);
  for(const z of [-.68,.68]){box(.06,.20,.32,2.22,1.00,z,dark);box(.075,.13,.25,2.26,1.02,z,lamp);}
  // Forward canopy and four swept, pointed dorsal blades.
  wedge([[1.38,2.12],[2.47,2.12],[2.35,2.23],[1.28,2.24]],1.91,-.955,mint);
  for(const z of [-.72,-.24,.24,.72]) wedge([[1.05,2.20],[1.91,2.22],[.96,2.63],[1.18,2.35]],.07,z,mint);
  // Rear roof blades extend beyond the tail, closely following the roofline.
  for(const z of [-.62,.62]) wedge([[-1.42,2.15],[-2.08,2.20],[-2.86,2.59],[-1.77,2.31],[-1.12,2.20]],.09,z,mint);
  for(const side of [-1,1]) {
    const z=side*.95;
    box(3.65,.14,.20,-.05,.38,z,mint);
    // Rearward swept side spear plus three stacked horizontal gills.
    wedge([[-1.90,1.10],[-2.57,1.52],[-1.35,1.14],[.15,1.03],[.15,.96]],.08,z-.04,mint);
    for(let i=0;i<3;i++) {const y=.59+i*.19;wedge([[-1.39,y],[-1.39,y+.12],[.05,y+.05],[-.15,y]],.10,z-.05,shade);}
    for(const x of [-1.43,1.35]) {
      // Faceted flare edges surround, rather than cover, the exposed tire.
      box(.88,.10,.19,x,.89,z,mint);
      const a=box(.12,.43,.19,x-.42,.69,z,mint);a.rotation.z=.24;
      const b=box(.12,.43,.19,x+.42,.69,z,mint);b.rotation.z=-.24;
      const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.37,.37,.24,12),rubber);wheel.rotation.x=Math.PI/2;wheel.position.set(x,.37,z);van.add(wheel);
      const rim=new THREE.Mesh(new THREE.CylinderGeometry(.245,.245,.255,12),chrome);rim.rotation.x=Math.PI/2;rim.position.copy(wheel.position);van.add(rim);
      const inset=new THREE.Mesh(new THREE.CylinderGeometry(.17,.17,.265,12),dark);inset.rotation.x=Math.PI/2;inset.position.copy(wheel.position);van.add(inset);
      const hub=new THREE.Mesh(new THREE.CylinderGeometry(.095,.095,.275,10),chrome);hub.rotation.x=Math.PI/2;hub.position.copy(wheel.position);van.add(hub);
      if(x>0) { const axle=steeringAxle(van,wheel,rim); for(const part of [inset,hub]) { part.position.sub(axle.position); axle.add(part); } }
    }
    box(.22,.10,.16,1.63,1.38,side*1.04,mint);
  }
  van.userData.collisionFootprint=[[-2.57,-.92],[-2.57,.92],[-1.8,1.09],[1.7,1.09],[2.865,1.04],[2.865,-1.04],[1.7,-1.09],[-1.8,-1.09]];
  return van;
}
