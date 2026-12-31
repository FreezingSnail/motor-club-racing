import * as THREE from 'three';

// Local metres. The exporter batches the cockpit by material, so separate
// the wheel rim, spokes and hub from their shared meshes once at load time.
// wheel = front/back cut planes, hub height, lateral position, radius.
// bar = instrument face x, height, lateral centre and total width.
const instruments={
  nsorchid:{wheel:[.15,.26,.64,-.34,.162],bar:[.365,.751,-.34,.34]},
  mbattack:{wheel:[.176,.305,.69,.30,.166,.30],bar:[.385,.735,.30,.214]},
  lotus:{wheel:[.131,.277,.984,-.355,.155,.44],dial:[.292,1.004,-.355,.047],bar:[.277,1.094,-.355,.22]},
  arctic88:{wheel:[.217,.354,.84,-.314,.165,.31],dial:[.356,.897,-.334,.027],bar:[.353,.952,-.314,.215]},
  toyota:{wheel:[1.28,1.46,1.768,-.386,.193,.43],dial:[1.577,1.798,-.366,.068],bar:[1.555,1.90,-.386,.245]},
};

export function prepareCockpit(model,id) {
  if (!instruments[id]) return;
  const {wheel:[near,far,y,z,r,tilt=0],dial,bar:[bx,by,bz,width]}=instruments[id];
  const pivot=new THREE.Group();
  pivot.position.set((near+far)/2,y,z);
  pivot.name='Steering wheel';
  for(const mesh of model.children.filter(m=>m.isMesh)) {
    const geometry=mesh.geometry, pos=geometry.attributes.position;
    const moving=[],fixed=[];
    for(let i=0;i<pos.count;i+=3) {
      // Replace the static painted needle but keep the printed tick marks.
      if (dial && geometry.attributes.color?.getX(i)>.65 && geometry.attributes.color.getY(i)<.25 &&
          pos.getX(i)>=dial[0] && pos.getX(i)<dial[0]+.008 &&
          Math.hypot(pos.getY(i)-dial[1],pos.getZ(i)-dial[2])<dial[3]+.005) continue;
      let inside=true;
      for(let j=i;j<i+3;j++) {
        const x=pos.getX(j);
        if(x<near || x>far || Math.hypot(pos.getY(j)-y,pos.getZ(j)-z)>r) { inside=false; break; }
      }
      (inside ? moving : fixed).push(i,i+1,i+2);
    }
    if(!moving.length) {
      if(fixed.length<pos.count) geometry.setIndex(fixed);
      continue;
    }
    const part=new THREE.BufferGeometry();
    for(const [name,attr] of Object.entries(geometry.attributes)) part.setAttribute(name,attr);
    part.setIndex(moving);
    geometry.setIndex(fixed);
    const wheel=new THREE.Mesh(part,mesh.material);
    wheel.position.copy(pivot.position).negate();
    pivot.add(wheel);
  }
  model.add(pivot);
  const axis=new THREE.Vector3(1,-tilt,0).normalize();
  let pointer;
  if (dial) {
    const [x,y,z,radius]=dial;
    pointer=new THREE.Group();
    pointer.position.set(x,y,z);
    const needle=new THREE.Mesh(new THREE.BoxGeometry(.002,radius,.005),new THREE.MeshBasicMaterial({color:0xff4422}));
    needle.position.y=radius/2;
    pointer.add(needle);
    model.add(pointer);
  }
  // A recessed LED strip on the binnacle. All lights share one draw call.
  const count=16;
  const strip=new THREE.InstancedMesh(new THREE.BoxGeometry(.005,.016,width/count*.8),
    new THREE.MeshBasicMaterial(),count);
  const panel=new THREE.Mesh(new THREE.BoxGeometry(.008,.026,width+.012),
    new THREE.MeshBasicMaterial({color:0x0a1017}));
  panel.position.set(bx,by,bz);
  panel.add(strip);
  model.add(panel);
  for(let i=0;i<count;i++) strip.setMatrixAt(i,new THREE.Matrix4().makeTranslation(-.007,0,width*((i+.5)/count-.5)));
  const colors=[0x182631,0x36e3bb,0xffbf43,0xff3656].map(c=>new THREE.Color(c));
  let previous=-1;
  return (steer,rpm)=>{
    pivot.setRotationFromAxisAngle(axis,THREE.MathUtils.clamp(-steer*4.4,-2.8,2.8));
    if (pointer) pointer.rotation.x=-2.15+4.3*Math.min(1,rpm);
    const lit=Math.round(THREE.MathUtils.clamp(rpm,0,1)*count);
    if(lit===previous) return;
    previous=lit;
    for(let i=0;i<count;i++) strip.setColorAt(i,colors[i>=lit?0:i>=14?3:i>=11?2:1]);
    strip.instanceColor.needsUpdate=true;
  };
}
