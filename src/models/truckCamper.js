import * as THREE from 'three';
import { steeringAxle } from './drivingParts.js';
import { windowDetails } from './windows.js';
import { paintedShell } from './paintedShell.js';

// A deliberately chunky, low-poly truck and its slide-in camper.
export default function truckCamper() {
  const truck = new THREE.Group();
  const paint = new THREE.MeshLambertMaterial({ color: 0xb96d45, flatShading: true });
  const paintDark = new THREE.MeshLambertMaterial({ color: 0x824b38, flatShading: true });
  const cream = new THREE.MeshLambertMaterial({ color: 0xe7dbba, flatShading: true });
  const creamDark = new THREE.MeshLambertMaterial({ color: 0xc3b695, flatShading: true });
  const glass = new THREE.MeshLambertMaterial({ color: 0x66878a, flatShading: true });
  const glassDark = new THREE.MeshLambertMaterial({ color: 0x49696d, flatShading: true });
  const rubber = new THREE.MeshLambertMaterial({ color: 0x292c2b, flatShading: true });
  const metal = new THREE.MeshLambertMaterial({ color: 0x96968a, flatShading: true });
  const dark = new THREE.MeshLambertMaterial({ color: 0x41443d, flatShading: true });
  const light = new THREE.MeshLambertMaterial({ color: 0xf3db9b, flatShading: true });
  const red = new THREE.MeshLambertMaterial({ color: 0xa94835, flatShading: true });
  const box = (w, h, d, x, y, z, material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    truck.add(mesh);
    return mesh;
  };

  // The front of the truck points along positive X.
  box(4.15, 0.25, 1.62, 0, 0.62, 0, dark);
  box(4.05, 0.55, 1.76, 0, 0.94, 0, paint);
  box(1.24, 0.35, 1.75, 1.48, 1.35, 0, paint);
  const cab = box(1.15, 0.77, 1.67, 0.37, 1.57, 0, paint);
  paintedShell(cab, [
    ...windowDetails(2, 'cab', dark, glass, paintDark),
    {material:glass,face:'end',rect:[-.69,1.39,.69,1.91]}
  ],[-.205,.945,1.185,1.955,-.835,.835]);
  box(1.1, 0.1, 1.7, 0.38, 1.99, 0, paintDark);
  // Windscreen and side glass are inset into the angular cab.
  for (const side of [-1, 1]) {
    box(0.15, 0.045, 0.035, 0.11, 1.17, side * 0.895, metal);
    box(0.24, 0.17, 0.12, 0.86, 1.56, side * 0.98, dark);
    // Raised fender edges and four faceted wheels.
    for (const x of [-1.35, 1.35]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.25, 8), rubber);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(x, 0.39, side * 0.88);
      wheel.castShadow = true;
      truck.add(wheel);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.26, 8), metal);
      hub.rotation.x = Math.PI / 2;
      hub.position.set(x, 0.39, side * 0.89);
      truck.add(hub);
    if (x > 0) steeringAxle(truck, wheel, hub);
    }
  }
  box(0.1, 0.24, 1.5, 2.06, 0.95, 0, dark);
  box(0.12, 0.13, 1.9, 2.13, 0.67, 0, metal);
  box(0.12, 0.13, 1.9, -2.13, 0.67, 0, metal);
  for (const side of [-1, 1]) {
    box(0.035, 0.2, 0.3, 2.12, 1.12, side * 0.59, light);
    box(0.035, 0.22, 0.2, -2.04, 1.06, side * 0.69, red);
  }

  // Cream camper with the signature sleeping alcove over the cab.
  const camper = box(2.32, 1.48, 1.8, -0.9, 1.92, 0, cream);
  paintedShell(camper, [
    {material:paintDark,rect:[-2.06,1.53,.26,1.63]},
    ...windowDetails(2, 'living', dark, glassDark, creamDark),
    {material:creamDark,face:'end',rect:[-.235,1.31,.475,2.53]}, {material:cream,face:'end',rect:[-.19,1.37,.43,2.49]},
    {material:glassDark,face:'end',rect:[-.09,2.015,.33,2.365]}
  ],[-2.06,.26,1.18,2.66,-.9,.9]);
  const alcove = box(1.04, 0.48, 1.8, 0.75, 2.42, 0, cream);
  paintedShell(alcove, windowDetails(2, 'loft', dark, glass, cream), [.23,1.27,2.18,2.66,-.9,.9]);
  box(3.39, 0.12, 1.9, -0.38, 2.72, 0, creamDark);
  box(2.35, 0.1, 1.83, -0.9, 1.39, 0, paintDark);
  // Rear door, small window, and a simple ladder.
  for (const z of [-0.69, -0.42]) box(0.06, 1.55, 0.045, -2.16, 1.71, z, metal);
  for (let y = 1.08; y <= 2.3; y += 0.3) box(0.07, 0.045, 0.3, -2.18, y, -0.555, metal);
  box(0.48, 0.1, 0.45, -1.4, 2.83, 0.15, creamDark);
  // Shorter, wider toy-like silhouette; keep the faceted wheels round.
  truck.scale.set(0.82, 1.08, 1.08);
  truck.traverse((part) => {
    if (part.geometry?.type === 'CylinderGeometry') part.scale.x *= 1.08 / 0.82;
  });
  return truck;
}
