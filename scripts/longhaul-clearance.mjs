import * as THREE from 'three';
import { OBB } from 'three/addons/math/OBB.js';

// A concave silhouette cannot be checked using its enclosing OBB. Transform
// each shell triangle into the pickup part's local frame and intersect its
// bounding box; this conservatively treats wheels as boxes.
export function intersectsPickup(shell, part) {
  part.geometry.computeBoundingBox();
  if (!shell.userData.trailerBody) {
    shell.geometry.computeBoundingBox();
    return new OBB().fromBox3(shell.geometry.boundingBox).applyMatrix4(shell.matrixWorld)
      .intersectsOBB(new OBB().fromBox3(part.geometry.boundingBox).applyMatrix4(part.matrixWorld));
  }
  const matrix=new THREE.Matrix4().copy(part.matrixWorld).invert().multiply(shell.matrixWorld);
  const positions=shell.geometry.attributes.position;
  const indices=shell.geometry.index;
  const triangle=new THREE.Triangle();
  const vertex=(i,target)=>target.fromBufferAttribute(positions,indices ? indices.getX(i) : i).applyMatrix4(matrix);
  const count=indices ? indices.count : positions.count;
  for(let i=0;i<count;i+=3) {
    vertex(i,triangle.a); vertex(i+1,triangle.b); vertex(i+2,triangle.c);
    if(part.geometry.boundingBox.intersectsTriangle(triangle)) return true;
  }
  return false;
}
