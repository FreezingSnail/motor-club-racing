import * as THREE from 'three';

// Presentation only. The coupler stays fixed; a raised rear is preferable to
// sinking through the ground when pickup body pitch or roll moves the hitch.
export function groundTrailer(pivot, sampleGround, {airborne=false}={}) {
  const contacts=pivot?.userData.groundContacts;
  if (airborne || !contacts?.length || !pivot.parent) return;
  pivot.updateWorldMatrix(true,false);
  const hitch=pivot.getWorldPosition(new THREE.Vector3());
  const forward=new THREE.Vector3(1,0,0).transformDirection(pivot.matrixWorld);
  forward.y=0;
  if (forward.lengthSq()<1e-8) return;
  forward.normalize();
  const right=new THREE.Vector3(-forward.z,0,forward.x);
  const h=(x,z)=>sampleGround(x,z);
  const step=.5;
  const along=(h(hitch.x+forward.x*step,hitch.z+forward.z*step)-h(hitch.x-forward.x*step,hitch.z-forward.z*step))/(2*step);
  const across=(h(hitch.x+right.x*step,hitch.z+right.z*step)-h(hitch.x-right.x*step,hitch.z-right.z*step))/(2*step);
  if (!Number.isFinite(along) || !Number.isFinite(across)) return;
  const xAxis=new THREE.Vector3(forward.x,along,forward.z).normalize();
  const zHint=new THREE.Vector3(right.x,across,right.z).normalize();
  const yAxis=new THREE.Vector3().crossVectors(zHint,xAxis).normalize();
  const zAxis=new THREE.Vector3().crossVectors(xAxis,yAxis).normalize();
  const worldOrientation=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis,yAxis,zAxis));
  const parentOrientation=pivot.parent.getWorldQuaternion(new THREE.Quaternion());
  const base=parentOrientation.invert().multiply(worldOrientation);
  const correction=new THREE.Quaternion();
  const localZ=new THREE.Vector3(0,0,1);
  const worldPoint=new THREE.Vector3();
  const clearance=angle=>{
    pivot.quaternion.copy(base).multiply(correction.setFromAxisAngle(localZ,angle));
    pivot.updateWorldMatrix(false,false);
    let min=Infinity;
    for (const point of contacts) {
      worldPoint.fromArray(point).applyMatrix4(pivot.matrixWorld);
      const ground=h(worldPoint.x,worldPoint.z);
      if (!Number.isFinite(ground)) return NaN;
      min=Math.min(min,worldPoint.y-ground);
    }
    return min;
  };
  // All contacts lie behind the hitch, so negative local Z rotation lifts them.
  // Solve for the smallest lift which clears every contact when one is needed.
  const initial=clearance(0);
  if (initial < 0) {
    let raised=-.8, lower=0;
    if (clearance(raised)>=0) {
      for(let i=0;i<24;i++) {
        const middle=(raised+lower)/2;
        if(clearance(middle)>=0) raised=middle; else lower=middle;
      }
    }
    clearance(raised);
  } else if (!Number.isFinite(initial)) {
    pivot.quaternion.copy(base);
  }
  pivot.updateWorldMatrix(false,false);
}
