import * as THREE from 'three';
import { windowDetails } from './windows.js';
import { paintedShell } from './paintedShell.js';

// A chunky, flat-shaded 1970s American camper. The nose points toward +X.
export default function createGmVan() {
  const van = new THREE.Group();
  const material = (color) => new THREE.MeshLambertMaterial({ color, flatShading: true });
  const cream = material(0xe5d6b4);
  const white = material(0xf3e9d0);
  const brown = material(0x79513d);
  const rust = material(0xb67545);
  const glass = material(0x496c70);
  const dark = material(0x333b38);
  const rubber = material(0x252b29);
  const chrome = material(0xaaa99a);
  const amber = material(0xe9aa4c);
  const red = material(0xa74732);
  const box = (w, h, d, mat, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    van.add(mesh);
    return mesh;
  };
  const profile = (points, depth, mat, z = 0) => {
    const shape = new THREE.Shape();
    shape.moveTo(...points[0]);
    points.slice(1).forEach((point) => shape.lineTo(...point));
    shape.closePath();
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), mat);
    mesh.position.z = z - depth / 2;
    van.add(mesh);
    return mesh;
  };

  // A long square camper shell, with the unmistakable sloping van nose.
  const shell = profile([[-1.95, 0.43], [1.91, 0.43], [1.95, 1.16], [1.58, 1.43], [1.29, 1.96], [-1.95, 1.96]], 1.7, cream);
  paintedShell(shell, [
    {material:brown,rect:[-1.95,.65,1.95,.87]}, {material:rust,rect:[-1.95,.985,1.95,1.055]},
    {material:white,rect:[-1.95,.81,1.95,.845]},
    ...windowDetails(0, 'living', dark, glass, cream),
    ...windowDetails(0, 'cab', dark, glass, cream),
    {material:brown,rect:[.17,.48,.21,1.52]},
    {material:chrome,rect:[-.06,1.13,.11,1.17]},
    {material:glass,face:'end',rect:[-.74,1.40,.74,1.90]}, {material:cream,face:'end',rect:[-.025,1.40,.025,1.90]}
  ],[-1.95,1.95,.43,1.96,-.85,.85]);
  // Raised fiberglass camper roof with a shallow overhang.
  profile([[-1.98, 1.92], [1.35, 1.92], [1.12, 2.34], [-1.79, 2.34], [-1.98, 2.19]], 1.78, white);
  box(3.15, 0.07, 1.8, white, -0.35, 2.3, 0);
  box(0.55, 0.09, 0.48, chrome, -0.38, 2.39, 0);

  // Side glazing, narrow trim and camper door on each side.
  for (const side of [-1, 1]) {
    const z = side * 0.861;
    box(0.23, 0.1, 0.04, dark, 1.27, 1.18, z + side * 0.08);
    box(0.25, 0.035, 0.1, chrome, 1.33, 1.26, z + side * 0.08);
  }
  box(0.09, 0.22, 1.36, dark, 1.96, 0.95, 0);
  for (const z of [-0.53, 0.53]) {
    box(0.1, 0.18, 0.24, white, 2.02, 1.0, z);
    box(0.11, 0.07, 0.24, amber, 2.02, 0.83, z);
    box(0.05, 0.18, 0.2, red, -1.98, 0.95, z);
  }
  box(0.14, 0.13, 1.85, chrome, 1.99, 0.53, 0);
  box(0.14, 0.13, 1.85, chrome, -1.99, 0.53, 0);
  // Chunky eight-sided tires and simple hubcaps.
  for (const x of [-1.22, 1.22]) {
    for (const side of [-1, 1]) {
      const axle = new THREE.Group();
      axle.position.set(x, 0.43, side * 0.84);
      if (x > 0) axle.userData.steeringWheel = true;
      van.add(axle);
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.28, 8), rubber);
      wheel.rotation.x = Math.PI / 2;
      axle.add(wheel);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.3, 8), chrome);
      hub.rotation.x = Math.PI / 2;
      axle.add(hub);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.31, 8), dark);
      cap.rotation.x = Math.PI / 2;
      axle.add(cap);
    }
  }
  // Shorter, wider toy-like silhouette; keep the faceted wheels round.
  van.scale.set(0.82, 1.08, 1.08);
  van.traverse((part) => {
    if (part.geometry?.type === 'CylinderGeometry') part.scale.x *= 1.08 / 0.82;
  });
  return van;
}
