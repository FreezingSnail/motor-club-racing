import * as THREE from 'three';

// Bake flat, axis-aligned surface details into the shell's texture atlas.
export function paintedShell(mesh, details, bounds) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const color = material => `#${material.color.getHexString()}`;
  ctx.fillStyle = color(mesh.material); ctx.fillRect(0, 0, 1024, 512);
  const [xmin, xmax, ymin, ymax, zmin, zmax] = bounds;
  const map = (x, y, z, side) => [side ? (x-xmin)/(xmax-xmin)*512 : 512+(z-zmin)/(zmax-zmin)*512, (ymax-y)/(ymax-ymin)*512];
  for (const { material, rect, face = 'side' } of details) {
    const [a,b,c,d] = rect;
    const start = face === 'side' ? map(a,d,0,true) : map(0,d,a,false);
    const end = face === 'side' ? map(c,b,0,true) : map(0,b,c,false);
    ctx.fillStyle = color(material);
    ctx.fillRect(start[0], start[1], end[0]-start[0], end[1]-start[1]);
  }
  const geometry = mesh.geometry.toNonIndexed();
  const pos = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv');
  for (let i=0;i<pos.count;i++) {
    const x=pos.getX(i)+mesh.position.x, y=pos.getY(i)+mesh.position.y, z=pos.getZ(i)+mesh.position.z;
    const side=Math.abs(normal.getZ(i))>0.5;
    const [px,py]=map(x,y,z,side);
    uv.setXY(i,px/1024,1-py/512);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.NearestFilter; texture.magFilter = THREE.NearestFilter; texture.generateMipmaps = false;
  mesh.geometry.dispose(); mesh.geometry=geometry;
  mesh.material=new THREE.MeshLambertMaterial({map:texture,flatShading:true});
}
