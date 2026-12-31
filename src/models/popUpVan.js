import * as THREE from 'three';
import { steeringAxle } from './drivingParts.js';
import { drawWindows } from './windows.js';

// A compact, sun-faded adventure van. The long axis of the vehicle is X.
export default function createPopUpVan() {
  const van = new THREE.Group();
  const mat = (color) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 1 });
  const cream = mat(0xe6d7b5);
  const white = mat(0xf3ead5);
  const orange = mat(0xc76d42);
  const dark = mat(0x343e3c);
  const glass = mat(0x678487);
  const tire = mat(0x292d2b);
  const metal = mat(0xaaa994);
  const canvas = mat(0xc7b994);
  const lamp = mat(0xf1ce78);
  const red = mat(0x9f4433);
  const box = (w, h, d, x, y, z, material, parent = van) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // A faceted, rounded bus profile with the short upright nose of a VW camper.
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-1.82, 0.48);
  bodyShape.lineTo(1.72, 0.48);
  bodyShape.lineTo(1.94, 0.60);
  bodyShape.lineTo(2.03, 0.85);
  bodyShape.lineTo(2.01, 1.30);
  bodyShape.lineTo(1.90, 1.57);
  bodyShape.lineTo(1.70, 1.68);
  bodyShape.lineTo(-1.70, 1.68);
  bodyShape.lineTo(-1.83, 1.55);
  bodyShape.closePath();
  // Paint the shell and glazing into an atlas, so the windows share the body surface.
  const paintCanvas = document.createElement('canvas');
  paintCanvas.width = 512; paintCanvas.height = 512;
  const ctx = paintCanvas.getContext('2d');
  ctx.fillStyle = '#e6d7b5'; ctx.fillRect(0, 0, 512, 512);
  const rect = (color, x, y, w, h) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
  // Side elevation occupies the upper half; front and rear occupy the lower half.
  rect('#c76d42', 0, 184, 512, 45);
  rect('#f3ead5', 0, 8, 512, 14);
  const sideProjection = (x,y) => [(x+1.83)/3.86*512, (1.68-y)/1.20*256];
  drawWindows(ctx, 1, 'living', sideProjection);
  drawWindows(ctx, 1, 'cab', sideProjection);
  rect('#343e3c', 272, 139, 17, 7);
  rect('#343e3c', 77, 139, 17, 7);
  rect('#c76d42', 0, 440, 512, 48);
  ctx.fillStyle = '#f3ead5'; ctx.beginPath(); ctx.moveTo(18, 384); ctx.lineTo(256, 449); ctx.lineTo(494, 384); ctx.closePath(); ctx.fill();
  rect('#343e3c', 53, 285, 406, 90);
  rect('#678487', 66, 293, 380, 74);
  rect('#e6d7b5', 252, 293, 8, 74);
  ctx.fillStyle = '#f1ce78';
  for (const x of [78, 434]) { ctx.beginPath(); ctx.arc(x, 412, 22, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#aaa994'; ctx.beginPath(); ctx.arc(256, 405, 15, 0, Math.PI * 2); ctx.fill();
  const paint = new THREE.CanvasTexture(paintCanvas);
  paint.colorSpace = THREE.SRGBColorSpace;
  paint.magFilter = THREE.NearestFilter;
  paint.minFilter = THREE.NearestFilter;
  paint.generateMipmaps = false;
  const geometry = new THREE.ExtrudeGeometry(bodyShape, { depth: 1.75, bevelEnabled: false });
  // Project each face onto the side or end elevation in the atlas.
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    const side = Math.abs(normal.getZ(i)) > 0.5;
    const u = side ? (position.getX(i) + 1.83) / 3.86 : position.getZ(i) / 1.75;
    const v = (y - 0.48) / 1.20;
    uv.setXY(i, u, side ? 0.5 + v * 0.5 : v * 0.5);
  }
  const body = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({map: paint, flatShading: true, roughness: 1}));
  body.position.z = -0.875;
  van.add(body);
  box(0.16, 0.14, 1.88, 2.02, 0.52, 0, metal);
  box(0.14, 0.14, 1.88, -1.87, 0.52, 0, metal);
  for (const side of [-1, 1]) {
    box(0.22, 0.045, 0.045, 1.52, 1.37, side * 1.0, dark);
    box(0.16, 0.19, 0.08, 1.52, 1.37, side * 1.12, dark);
  }

  // Four faceted wheels; cylinders point out from the sides.
  for (const x of [-1.2, 1.2]) for (const side of [-1, 1]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.26, 8), tire);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(x, 0.43, side * 0.9);
    wheel.castShadow = true;
    van.add(wheel);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.275, 8), metal);
    hub.rotation.x = Math.PI / 2;
    hub.position.set(x, 0.43, side * 0.92);
    van.add(hub);
    if (x > 0) steeringAxle(van, wheel, hub);
  }

  // Raised canvas pop-top, roof cap, and simple scissor supports.
  const roofCanvas = document.createElement('canvas');
  roofCanvas.width = 256; roofCanvas.height = 128;
  const roofCtx = roofCanvas.getContext('2d');
  roofCtx.fillStyle = '#c7b994'; roofCtx.fillRect(0, 0, 256, 128);
  drawWindows(roofCtx, 1, 'popTop', (x,y) => [(x+1.605)/2.65*256, (2.43-y)/.70*128]);
  const roofTexture = new THREE.CanvasTexture(roofCanvas);
  roofTexture.colorSpace = THREE.SRGBColorSpace;
  roofTexture.magFilter = THREE.NearestFilter;
  roofTexture.minFilter = THREE.NearestFilter;
  roofTexture.generateMipmaps = false;
  const roofSide = new THREE.MeshStandardMaterial({map: roofTexture, flatShading: true, roughness: 1});
  box(2.65, 0.7, 1.42, -0.28, 2.08, 0, [canvas, canvas, canvas, canvas, roofSide, roofSide]);
  box(2.83, 0.14, 1.62, -0.28, 2.48, 0, white);
  for (const side of [-1, 1]) {
    for (const x of [-1.28, 0.72]) {
      const strut = box(0.045, 0.8, 0.045, x, 2.06, side * 0.77, metal);
      strut.rotation.z = x < 0 ? -0.19 : 0.19;
    }
  }
  // Shorter, wider toy-like silhouette; keep the faceted wheels round.
  van.scale.set(0.82, 1.08, 1.08);
  van.traverse((part) => {
    if (part.geometry?.type === 'CylinderGeometry') part.scale.x *= 1.08 / 0.82;
  });
  return van;
}
