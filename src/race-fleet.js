import * as THREE from 'three';
import nsorchid from './models/showcase/nsorchid.js';
import lotus from './models/showcase/lotus.js';
import voltage from './models/showcase/mbattack.js';
import arctic88 from './models/showcase/arctic88.js';
import toyota from './models/showcase/toyota.js';

// Center the flame on the titanium rear dump of the existing big turbo.
function mbattack() {
  const car=voltage();
  const jet=new THREE.Group();
  jet.userData.jet=true;
  jet.position.set(-1.534,.546,-.245);
  jet.visible=false;
  jet.scale.setScalar(.001);
  for(const [radius,length,color] of [[.065,.49,0xff5015],[.058,.32,0xffce48],[.045,.19,0xfff6cb]]) {
    const flame=new THREE.Mesh(new THREE.ConeGeometry(radius,length,7),
      new THREE.MeshBasicMaterial({color,transparent:true,opacity:.76,
        blending:THREE.AdditiveBlending,depthWrite:false}));
    flame.rotation.z=Math.PI/2;
    flame.position.x=-length/2;
    jet.add(flame);
  }
  car.add(jet);
  return car;
}

export const raceFleet={lotus,nsorchid,mbattack,arctic88,toyota};
