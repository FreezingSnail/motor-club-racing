import * as THREE from 'three';
import nsorchid from './models/showcase/nsorchid.js';
import lotus from './models/showcase/lotus.js';
import voltage from './models/showcase/mbattack.js';
import arctic88 from './models/showcase/arctic88.js';
import toyota from './models/showcase/toyota.js';
import p959stock from './models/showcase/p959stock.js';
import p959attack from './models/showcase/p959attack.js';
import p959dakar from './models/showcase/p959dakar.js';
import p959midnight from './models/showcase/p959midnight.js';
import p959lemans from './models/showcase/p959lemans.js';
import { applyLivery } from './livery.js';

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

// Twin exhaust flames + a central backfire pop anchored to each 959's tips.
// Scale follows the build: the oversized big-turbo cars throw longer flames.
const PORSCHE_EXHAUST={
  p959stock:{length:.48,radius:.058,pop:.48},
  p959attack:{length:.72,radius:.078,pop:.66},
  p959dakar:{length:.56,radius:.064,pop:.55},
  p959midnight:{length:.82,radius:.084,pop:.74},
  p959lemans:{length:.64,radius:.070,pop:.60},
};
function withExhaust(id,make) {
  const spec=PORSCHE_EXHAUST[id];
  return ()=>{
    const car=make();
    const tips=car.userData.exhaust;
    if (!Array.isArray(tips) || tips.length!==2) return car;
    for (const tip of tips) {
      const jet=new THREE.Group();
      jet.userData.jet=true;
      jet.position.fromArray(tip);
      jet.visible=false;
      jet.scale.setScalar(.001);
      for (const [r,l,color] of [
        [spec.radius,spec.length,0xff4a12],
        [spec.radius*.86,spec.length*.64,0xffc440],
        [spec.radius*.66,spec.length*.38,0xfff3c4],
      ]) {
        const flame=new THREE.Mesh(new THREE.ConeGeometry(r,l,7),
          new THREE.MeshBasicMaterial({color,transparent:true,opacity:.78,
            blending:THREE.AdditiveBlending,depthWrite:false}));
        flame.rotation.z=Math.PI/2;
        flame.position.x=-l/2;
        jet.add(flame);
      }
      car.add(jet);
    }
    const afterfire=new THREE.Group();
    afterfire.userData.afterfire=true;
    afterfire.position.set(
      (tips[0][0]+tips[1][0])*.5,
      (tips[0][1]+tips[1][1])*.5,
      (tips[0][2]+tips[1][2])*.5,
    );
    afterfire.visible=false;
    afterfire.scale.setScalar(.001);
    const pop=new THREE.Mesh(new THREE.SphereGeometry(spec.pop*.28,7,5),
      new THREE.MeshBasicMaterial({color:0xff8a24,transparent:true,opacity:.62,
        blending:THREE.AdditiveBlending,depthWrite:false}));
    pop.position.x=-spec.pop*.22;
    pop.scale.set(1.7,.85,.85);
    afterfire.add(pop);
    car.add(afterfire);
    return car;
  };
}
function withLivery(id,make) {
  const build=withExhaust(id,make);
  return ()=>applyLivery(build(),id);
}

export const raceFleet={
  lotus, nsorchid, mbattack, arctic88, toyota,
  p959stock:withLivery('p959stock',p959stock),
  p959attack:withLivery('p959attack',p959attack),
  p959dakar:withLivery('p959dakar',p959dakar),
  p959midnight:withLivery('p959midnight',p959midnight),
  p959lemans:withLivery('p959lemans',p959lemans),
};
