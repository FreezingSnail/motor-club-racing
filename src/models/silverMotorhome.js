import * as THREE from 'three';
import { steeringAxle } from './drivingParts.js';
import { drawWindows } from './windows.js';

// Low-poly aluminum motorhome: long axis X, integrated cab toward +X.
export default function silverMotorhome() {
  const rv=new THREE.Group();
  const mat=color=>new THREE.MeshLambertMaterial({color,flatShading:true});
  const rubber=mat(0x292d2b), metal=mat(0xaab4b0);
  const box=(w,h,d,x,y,z,m)=>{const p=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);p.position.set(x,y,z);rv.add(p);return p;};
  // Rounded roof and tail; bevels roll the sides into the roof and ends.
  const profile=new THREE.Shape();
  profile.moveTo(-2.40,.50); profile.lineTo(2.43,.50);
  profile.quadraticCurveTo(2.68,.50,2.68,.78);
  profile.lineTo(2.68,1.24); profile.lineTo(2.46,1.91);
  profile.quadraticCurveTo(2.27,2.25,1.88,2.25);
  profile.lineTo(-1.93,2.25); profile.quadraticCurveTo(-2.65,2.25,-2.65,1.55);
  profile.lineTo(-2.65,.78); profile.quadraticCurveTo(-2.65,.50,-2.40,.50); profile.closePath();
  const surface=document.createElement('canvas');surface.width=512;surface.height=256;
  const ctx=surface.getContext('2d');ctx.fillStyle='#bbc5c2';ctx.fillRect(0,0,512,256);
  // Restrained bands suggest reflected sky and ground, rather than a flat gray paint.
  for(const [y,h,color] of [[0,27,'#e0e6df'],[27,34,'#d1d9d4'],[61,55,'#c2cdca'],[116,50,'#aebdbb'],[166,24,'#d4ddd7'],[190,28,'#96a6a5'],[218,38,'#b7c4bf']]) {
    ctx.fillStyle=color;ctx.fillRect(0,y,512,h);
  }
  ctx.fillStyle='#839594';ctx.fillRect(0,197,512,5);
  // Fine panel seams and rivets sit in the surface texture.
  for(const x of [75,188,302,417]) {
    ctx.fillStyle='#a1b1ae';ctx.fillRect(x,26,2,172);
    ctx.fillStyle='#e0e7df';for(let y=35;y<190;y+=15) ctx.fillRect(x+3,y,2,2);
  }
  const project=(x,y)=>[(x+2.65)/5.33*512,(2.25-y)/1.75*256];
  drawWindows(ctx,3,'living',project);drawWindows(ctx,3,'cab',project);
  const texture=canvas=>{const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;t.minFilter=t.magFilter=THREE.NearestFilter;t.generateMipmaps=false;return t;};
  // The sloped front face has its own flush windshield atlas; all other
  // perimeter faces sample the aluminum swatch at the bottom of the atlas.
  const front=document.createElement('canvas');front.width=256;front.height=128;
  const f=front.getContext('2d');f.fillStyle='#c7d1cc';f.fillRect(0,0,256,128);
  f.fillStyle='#405152';f.fillRect(18,18,220,71);
  f.fillStyle='#759396';f.fillRect(24,24,208,59);
  f.fillStyle='#c7d1cc';f.fillRect(125,24,6,59);
  const geo=new THREE.ExtrudeGeometry(profile,{depth:1.54,bevelEnabled:true,bevelThickness:.18,bevelSize:.18,bevelSegments:2,curveSegments:4});
  const pos=geo.getAttribute('position'),normal=geo.getAttribute('normal'),uv=geo.getAttribute('uv');
  for(let i=0;i<pos.count;i++) {
    const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i),nx=normal.getX(i),nz=normal.getZ(i);
    if(Math.abs(nz)>.95) uv.setXY(i,(x+2.65)/5.33,(y-.5)/1.75);
    else if(nx>.8 && y>=1.20 && y<=2.05) uv.setXY(i,z/1.54, (y-1.27)/.72);
    else uv.setXY(i,.5,.03);
  }
  const shell=new THREE.Mesh(geo,[new THREE.MeshLambertMaterial({map:texture(surface),flatShading:true}),new THREE.MeshLambertMaterial({map:texture(front),flatShading:true})]);
  shell.position.z=-.77;rv.add(shell);
  for(const z of [-1.01,1.01]) for(const x of [-1.65,1.68]) {
    const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.42,.42,.22,10),rubber);
    wheel.rotation.x=Math.PI/2;wheel.position.set(x,.42,z);rv.add(wheel);
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(.20,.20,.23,10),metal);
    hub.rotation.x=Math.PI/2;hub.position.copy(wheel.position);rv.add(hub);
    if (x > 0) steeringAxle(rv, wheel, hub);
  }
  box(.12,.13,1.95,2.83,.63,0,metal);box(.12,.13,1.95,-2.80,.63,0,metal);
  for(const z of [-.65,.65]) box(.07,.16,.24,2.86,.94,z,mat(0xf1ce78));
  return rv;
}
