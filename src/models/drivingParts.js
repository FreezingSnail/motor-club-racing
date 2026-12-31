import * as THREE from 'three';

// Keep tire and hub together while steering about a vertical axle.
// Authoring coordinates and the factory's overall scale stay unchanged.
export function steeringAxle(parent, wheel, hub) {
  const axle = new THREE.Group();
  axle.position.copy(wheel.position);
  axle.userData.steeringWheel = true;
  parent.add(axle);
  for (const part of [wheel, hub]) {
    part.position.sub(axle.position);
    axle.add(part);
  }
  return axle;
}
