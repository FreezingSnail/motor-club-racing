// Blue hour above Ikaho. The horizon is infinitely distant, so the silhouette
// stays stable even on descents longer than the camera's far plane.
function dawn(THREE, trackGroup, heading) {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { sunrise: { value: new THREE.Vector3(Math.cos(heading), .148, -Math.sin(heading)).normalize() } },
    vertexShader: `
      varying vec3 ray;
      void main(){
        ray = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      varying vec3 ray;
      uniform vec3 sunrise;
      float fold(float a) { return abs(fract(a) - .5); }
      float ridge(float a) {
        return .086*fold(a*6.) + .045*fold(a*15.) + .015*fold(a*39.) + .006*fold(a*96.);
      }
      void main(){
        vec3 r = normalize(ray);
        float a = atan(r.z,r.x)/6.2831853;
        float glow = max(0.,dot(r,sunrise));
        vec3 c = mix(vec3(.91,.52,.38), vec3(.19,.31,.53), smoothstep(.04,.33,r.y));
        c = mix(c,vec3(.039,.083,.195),smoothstep(.23,.70,r.y));
        c += vec3(.45,.19,.05)*pow(glow,25.);
        c = mix(c,vec3(1.,.91,.65),smoothstep(.99960,.99968,glow));
        if(r.y < .079+ridge(a+.12)+.042*sin(a*25.13274)) c=vec3(.36,.34,.45);
        if(r.y < .024+ridge(a+.56)+.035*sin(a*18.84956)) c=vec3(.22,.265,.39);
        if(r.y < -.023+ridge(a)+.026*sin(a*31.41593)) c=vec3(.12,.185,.28);
        c=mix(c,vec3(.30,.385,.49),1.-smoothstep(-.105,.03,r.y));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
  }));
  sky.frustumCulled = false;
  sky.renderOrder = 100;
  trackGroup.add(sky);
}

function signTexture(THREE, arrow) {
  const canvas = globalThis.document?.createElement?.('canvas');
  const ctx = canvas?.getContext?.('2d');
  if (!ctx?.fillText) return null;
  canvas.width = 768;
  canvas.height = 256;
  ctx.fillStyle = '#fffde6';
  ctx.fillRect(0,0,768,256);
  const summit = arrow==='summit', finish=arrow==='finish';
  ctx.fillStyle = summit?'#225c55':finish?'#9c372e':'#124da0';
  ctx.fillRect(6,6,756,244);
  ctx.fillStyle = ctx.strokeStyle = '#fffde6';
  ctx.textAlign = 'center';
  if (finish) {
    ctx.font = 'bold 109px sans-serif';
    ctx.fillText('伊香保温泉',384,122);
    ctx.font = 'bold 73px sans-serif';
    ctx.fillText('F I N I S H',384,212);
  } else if (summit) {
    ctx.font = 'bold 117px sans-serif';
    ctx.fillText('ヤセオネ峠',384,131);
    ctx.font = 'bold 57px sans-serif';
    ctx.fillText('YASEONE  •  BUS',384,213);
  } else {
    ctx.lineWidth = 7;
    ctx.beginPath();
    for (let i=0; i<=6; i++) {
      const angle = i*Math.PI/3;
      ctx.lineTo(122+102*Math.cos(angle),124+110*Math.sin(angle));
    }
    ctx.stroke();
    ctx.font = 'bold 102px sans-serif';
    ctx.fillText('33',122,160);
    ctx.font = 'bold 111px sans-serif';
    ctx.fillText('伊香保',426,135);
    ctx.font = 'bold 53px sans-serif';
    ctx.fillText('IKAHO',426,206);
    ctx.font = 'bold 121px sans-serif';
    ctx.fillText(arrow || '↑',671,164);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

export function addAkinaScenery({THREE, track, trackGroup, trackFrame, terrainHeightAt, nearestSegment, scene, sun}) {
  const {points, heights, halfWidth:w, hairpins} = track;
  const last = points.length-1;
  const hemi = scene.children.find(o=>o.isHemisphereLight);
  const previous = {fog:scene.fog, sky:scene.background, color:sun.color.clone(), intensity:sun.intensity,
    position:sun.position.clone(), upper:hemi?.color.clone(), lower:hemi?.groundColor.clone()};
  scene.background = new THREE.Color(0x95a6ba);
  scene.fog = new THREE.Fog(0x95a6ba, 52, 375);
  sun.position.set(-6,8,10);
  sun.color.set(0xffc392);
  sun.intensity = 1.82;
  hemi?.color.set(0xabccff);
  hemi?.groundColor.set(0x7f7590);
  dawn(THREE, trackGroup, track.spawnHeading-.24);

  let seed = 33417;
  function random() {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }
  // Route samples are evenly spaced. All art spacing is authored in metres.
  let length = 0;
  for (let i=1;i<=last;i++) length += points[i].distanceTo(points[i-1]);
  const steps = metres => Math.round(metres*last/length);
  const frames = points.map((p,i)=>{
    const {nx,nz} = trackFrame(i);
    return {x:p.x,y:heights[i],z:p.y,nx,nz,yaw:Math.atan2(nx,nz)};
  });
  function at(i, offset=0) {
    const f=frames[i];
    return {x:f.x+f.nx*offset,y:f.y,z:f.z+f.nz*offset,yaw:f.yaw};
  }

  const batches = new Map();
  const dummy = new THREE.Object3D();
  const box = new THREE.BoxGeometry();
  const cone = new THREE.ConeGeometry(1,1,7);
  const crown = new THREE.DodecahedronGeometry(1);
  const mirror = new THREE.CylinderGeometry(1,1,1,16).rotateZ(Math.PI/2);
  const lit = new THREE.MeshLambertMaterial({flatShading:true});
  const bright = new THREE.MeshBasicMaterial();
  function place(shape, material, color, x,y,z, sx,sy,sz, yaw, pitch=0, roll=0) {
    // Split the large forest and roadside batches into frustum-cullable cells.
    const key = [shape.id,material.id,Math.floor(x/320),Math.floor(z/320)].join('/');
    if (!batches.has(key)) batches.set(key,{shape,material,items:[]});
    dummy.position.set(x,y,z);
    dummy.rotation.set(pitch,yaw,roll,'YXZ');
    dummy.scale.set(sx,sy,sz);
    dummy.updateMatrix();
    batches.get(key).items.push([dummy.matrix.clone(),color]);
  }
  // Local axes are forward, up and right.
  function block(p, forward, up, right, depth, height, width, color, luminous=false, tilt=0) {
    const c=Math.cos(p.yaw), s=Math.sin(p.yaw);
    place(box,luminous?bright:lit,color,p.x+c*forward+s*right,p.y+up,p.z-s*forward+c*right,
      depth,height,width,p.yaw,tilt);
  }
  const paint = [], colors = [];
  function band(first,end,left,right,dy,color,rightHeight=dy) {
    const tint = new THREE.Color(color);
    for(let i=first;i<end;i++) {
      const a=at(i,left), b=at(i,right), c=at(i+1,left), d=at(i+1,right);
      for (const p of [a,b,c,c,b,d]) {
        paint.push(p.x,p.y+(p===b || p===d ? rightHeight : dy),p.z);
        colors.push(tint.r,tint.g,tint.b);
      }
    }
  }
  band(0,last,-.085,.085,.048,0xffad34);
  for(const side of [-1,1]) {
    const rail=side*(w+.225);
    band(0,last,rail,rail,.48,0x939da4,.69);
    band(0,last,rail,rail,.69,0xdadad1,.74);
    band(0,last,side*(w-.59),side*(w-.39),.024,0x252d37);
    for(let i=0;i<last;i+=Math.max(1,steps(11))) {
      const p=at(i,side*(w+.28));
      block(p,0,.85,0,.09,.31,.075,0xe5e1ce);
      block(p,-.06,.97,0,.05,.135,.16,side<0?0xfff3c4:0xff7d24,true);
      for(let j=-2;j<=2;j++) block(p,j*.115,.038,-side*.77,.046,.015,.215,0x7a8387);
    }
  }

  const textures = new Map();
  function routeSign(i,arrow='') {
    const p=at(i,-w-1.15);
    block(p,0,2.65,0,.21,7.4,.21,0x8c9096);
    block(p,0,6.27,2.65,.18,.2,5.45,0xabb2b5);
    block(p,0,5.56,3.1,.17,1.98,5.9,0x124da0,true);
    if (!textures.has(arrow)) textures.set(arrow,signTexture(THREE,arrow));
    const map=textures.get(arrow);
    if(!map) return;
    const panel=new THREE.Mesh(new THREE.PlaneGeometry(5.9,1.98),new THREE.MeshBasicMaterial({map}));
    panel.position.set(p.x+3.1*Math.sin(p.yaw)-.1*Math.cos(p.yaw),p.y+5.56,
      p.z+3.1*Math.cos(p.yaw)+.1*Math.sin(p.yaw));
    panel.rotation.y=p.yaw-Math.PI/2;
    trackGroup.add(panel);
  }
  routeSign(steps(32));
  routeSign(last-steps(135));
  for (const apex of hairpins) {
    const a=frames[apex-steps(9)], b=frames[apex+steps(9)];
    const turn=Math.sign(a.nx*b.nz-a.nz*b.nx) || 1;
    routeSign(apex-steps(72),turn>0?'↱':'↰');
    const start=apex-steps(57);
    for(let i=start;i<apex+steps(8);i++) {
      const stripe=i-start;
      if(stripe<steps(30) && stripe%2===0) continue;
      const red=stripe%3===0?0xa44639:0x903733;
      band(i,i+1,-w+.65,0,.021,red);
      band(i,i+1,0,w-.65,.021,red);
    }
    for(let j=-3;j<=3;j++) {
      const p=at(apex+steps(j*7),-turn*(w+.98));
      p.yaw-=turn*.68;
      block(p,0,.65,0,.1,3,.1,0xe0dfd1);
      block(p,0,1.82,0,.09,1.18,1.1,0xffc833,true);
      for(const side of [-1,1]) block(p,-.06,1.82+side*.23,0,.05,.22,.69,0x262738,true,side*turn*.72);
    }
    const m=at(apex-steps(19),turn*(w+1.05));
    m.yaw+=turn*.39;
    block(m,0,1.02,0,.13,4.2,.13,0xff692c,true);
    for(const [offset,radius,color] of [[0,.62,0xff6820],[-.08,.52,0xb9dfed]]) {
      place(mirror,bright,color,m.x+offset*Math.cos(m.yaw),m.y+3.17,m.z-offset*Math.sin(m.yaw),
        .13,radius,radius,m.yaw);
    }
  }
  const road = new THREE.BufferGeometry();
  road.setAttribute('position',new THREE.Float32BufferAttribute(paint,3));
  road.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  trackGroup.add(new THREE.Mesh(road,new THREE.MeshBasicMaterial({
    vertexColors:true,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
  })));

  // Level staging area and braking chute continue the road beyond its sampled
  // endpoints. Embankments drop through the terrain under the forecourt.
  for (const [p,run] of [[at(0),-24],[at(last),85]]) {
    block(p,run/2,-22,0,Math.abs(run),44,w*2,0x4c4e49);
    block(p,run/2,.025,0,Math.abs(run),.025,.17,0xffad34,true);
    for(const side of [-1,1]) {
      block(p,run/2,.019,side*(w-.18),Math.abs(run),.025,.18,0xf3f0df);
      block(p,run/2,-22.12,side*(w+3.5),Math.abs(run),44,7,0x62616a);
      block(p,run/2,.59,side*(w+.28),Math.abs(run),.27,.12,0xafb7bc,true);
      for(let d=2;d<Math.abs(run);d+=6)
        block(p,Math.sign(run)*d,.15,side*(w+.28),.12,1.1,.13,0x828489);
    }
  }
  const finish=at(last-2);
  for(const side of [-1,1]) {
    block(finish,0,2.75,side*(w+.87),.52,7.8,.52,0x923b28);
    block(finish,0,4.65,side*(w-.36),.61,.94,.61,0xffc275,true);
    block(finish,0,5.24,side*(w-.36),.73,.25,.73,0x412f2e);
    for(let a=0;a<7;a++) for(let b=0;b<3;b++) {
      block(finish,-.12,5.68+b*.51,side*(4.07+a*.51),.2,.51,.51,
        (a+b)%2?0xf6f0d7:0x1d2734,true);
    }
  }
  block(finish,0,6.17,0,.35,1.56,7.66,0x9c372e,true);
  block(finish,0,7.08,0,.79,.36,2*w+4.4,0x984935);
  block(finish,0,7.34,0,1.15,.24,2*w+5.1,0x323544);
  const banner=signTexture(THREE,'finish');
  if (banner) {
    textures.set('finish',banner);
    const panel=new THREE.Mesh(new THREE.PlaneGeometry(7.66,1.56),new THREE.MeshBasicMaterial({map:banner}));
    panel.position.set(finish.x-.24*Math.cos(finish.yaw),finish.y+6.17,finish.z+.24*Math.sin(finish.yaw));
    panel.rotation.y=finish.yaw-Math.PI/2;
    trackGroup.add(panel);
  }
  const court=at(last);
  block(court,91,-16,0,13,53,46,0x96725a);
  for(let floor=0;floor<3;floor++) {
    block(court,91,floor*3.25+3.65,0,16,.45,48,0x383947);
    for(let j=-9;j<=9;j++) block(court,84.45,floor*3.25+1.87,j*2.3,.13,1.72,1.85,
      random()<.67?0xffca82:0x343b48,true);
  }
  for(const side of [-1,1]) {
    block(court,42,-21,side*17,86,43,8,0x574f53);
    for(let j=0;j<11;j++) {
      const x=6+j*7.5;
      block(court,x,3.5,side*14,.65,7,.65,0x523f39);
      const cx=court.x+x*Math.cos(court.yaw)+side*14*Math.sin(court.yaw);
      const cz=court.z-x*Math.sin(court.yaw)+side*14*Math.cos(court.yaw);
      place(cone,lit,0x314e45,cx,court.y+6.3,cz,3.5,7,3.5,court.yaw);
      place(cone,lit,0x3f5848,cx,court.y+9.1,cz,2.7,6,2.7,court.yaw);
    }
  }

  // Yaseone summit shelter, timetable and a pair of illuminated drinks machines.
  const stop=at(steps(15),-w-4.3);
  block(stop,0,-1.02,0,15,2,6.4,0x777a7c);
  block(stop,1,1.32,-1.3,6,2.7,.18,0x81604c);
  block(stop,1,2.8,0,6.7,.26,3.8,0x444b58);
  const summit=signTexture(THREE,'summit');
  if (summit) {
    textures.set('summit',summit);
    const sign=new THREE.Mesh(new THREE.PlaneGeometry(3.6,1.2),new THREE.MeshBasicMaterial({map:summit}));
    sign.position.set(stop.x-2.36,stop.y+3.36,stop.z);
    sign.rotation.y=stop.yaw-Math.PI/2;
    trackGroup.add(sign);
  }
  block(stop,1,2.62,.9,4,.08,.19,0xffdf93,true);
  for (const end of [-1.8,3.8]) block(stop,end,1.33,1.45,.15,2.7,.15,0x644635);
  block(stop,1,.45,-.61,4.3,.18,.69,0xbe8057);
  for (const end of [-.85,2.85]) block(stop,end,.2,-.61,.16,.45,.55,0x493d39);
  block(stop,5,1.3,1.85,.12,2.65,.12,0xe6dcc7);
  block(stop,5,2.37,1.85,.78,.58,.17,0xf05135,true);
  block(stop,5,1.5,1.85,.67,.99,.12,0xf6e9cf);
  for(let i=0;i<2;i++) {
    const machine={...stop,x:stop.x-3.5,z:stop.z+.2+i*1.45,yaw:stop.yaw+.46};
    block(machine,0,1.09,0,.96,2.21,1.3,i?0xc72e31:0x2f67bf);
    block(machine,-.5,1.52,0,.06,1.03,1.16,0xfff6d1,true);
    block(machine,-.5,.43,0,.06,.26,.93,0x182330);
    for(let row=0;row<3;row++) for(let col=0;col<6;col++)
      block(machine,-.54,1.2+row*.33,(col-2.5)*.18,.05,.19,.12,
        [0xef4837,0x5dbece,0xf0ac3c,0x498775][(row+col)%4],true);
  }

  // The power lines follow the outer posts with a shallow catenary between spans.
  let previousPole;
  for(let i=steps(7);i<last;i+=steps(37)) {
    const p=at(i,w+2.55);
    block(p,0,4.27,0,.26,11.7,.26,0x665a55);
    block(p,0,9.26,0,.16,.16,3.2,0x494653);
    block(p,0,6.18,-1.48,.12,.14,3.1,0x505569);
    block(p,0,6.09,-3.01,.63,.14,1.05,0xffce78,true);
    for(const side of [-1,1]) {
      block(p,0,9.48,side*1.35,.2,.35,.2,0xb5b5a6);
      if(!previousPole) continue;
      const wireEnd = q => new THREE.Vector3(q.x+side*1.35*Math.sin(q.yaw),q.y+9.63,
        q.z+side*1.35*Math.cos(q.yaw));
      const from=wireEnd(previousPole), to=wireEnd(p);
      let a=from;
      for(let n=1;n<=4;n++) {
        const t=n/4, b=from.clone().lerp(to,t);
        b.y-=3.6*t*(1-t);
        const delta=b.clone().sub(a), mid=a.clone().lerp(b,.5);
        place(box,lit,0x252836,mid.x,mid.y,mid.z,delta.length(),.046,.046,
          Math.atan2(-delta.z,delta.x),0,Math.asin(delta.y/delta.length()));
        a=b;
      }
    }
    previousPole=p;
  }

  // The final stretch runs between timber inns. Deep stone foundations absorb
  // the grade, and the windows are inset under paired sloping tiled eaves.
  for(let n=0;n<13;n++) {
    const side=n%2?1:-1, p=at(last-steps(8+n*13),side*(w+9));
    const h=n%3===0?3.4:6.1;
    block(p,0,-1,0,12,3.1,9,0x585360);
    block(p,0,h*.5+.5,0,11,h,8,n%2?0x946b55:0xd2b69a);
    block(p,0,h+.54,0,11,.42,8.3,0x45393a);
    for(const slope of [-1,1]) block(p,0,h+1.16,slope*2.34,12.5,.34,5.21,0x414654,.36*slope);
    for(let floor=0;floor<(h>4?2:1);floor++) {
      for(let j=-2;j<=2;j++) {
        block(p,j*2,1.87+floor*2.7,-side*4.03,1.68,1.39,.09,0x423938);
        for(const pane of [-1,1]) block(p,j*2+pane*.38,1.87+floor*2.7,-side*4.09,.68,1.16,.05,
          random()<.56?0xffc476:0x414558,true);
      }
    }
  }

  // Short battered masonry cuts interrupt the long forest stretches.
  for(const [begin,side] of [[260,-1],[765,1],[1240,-1],[1770,1],[2380,-1],[3040,1],[4860,-1],[5520,1]]) {
    for(let n=0;n<48;n++) {
      const i=steps(begin)+n;
      const p=at(i,side*(w+3.5));
      const courses=Math.min(7,2+Math.floor(Math.min(n,47-n)/2));
      for(let level=0;level<courses;level++) {
        const shade=[0x5b5e63,0x626665,0x696965,0x53595e][(level*7+n*3)%4];
        block(p,0,level*.72-.66,side*level*.16,2.94,.74,1.48,shade);
      }
      block(p,0,courses*.72-.91,side*courses*.16,3,.22,1.7,0x808377);
    }
  }

  // Group maples in patches, leaving open valley views between cedar stands.
  const cedars=[0x234846,0x284e49,0x31544d,0x355c50,0x426450];
  const maples=[0xd58235,0xd65037,0xe0a443,0x9f3a32];
  for(let i=0;i<last;i++) for(const side of [-1,1]) {
    const distance=i*length/last;
    if((distance<42 && side<0) || (distance<95 && side>0) || length-distance<190) continue;
    const vista=Math.sin(distance*.015+side*1.6)>.69;
    if(vista && !hairpins.some(pin=>Math.abs(i-pin)<steps(60))) continue;
    for(let row=0;row<3;row++) {
      if(random()<.36) continue;
      const d=w+4.7+row*6+random()*5;
      const p=at(i,side*d);
      const near=nearestSegment(p.x,p.z);
      if(near.distance<w+4.2 || Math.abs(near.index-i)>steps(16)) continue;
      const y=terrainHeightAt(p.x,p.z,near);
      const autumn=random()<.13+.25*Math.max(0,Math.cos(distance*.043+side));
      const h=(autumn?5:8)+random()*(autumn?4:9)+row*1.5;
      const radius=1.6+random()*1.85;
      const yaw=random()*Math.PI;
      place(box,lit,0x503e37,p.x,y+h*.24-1.6,p.z,.31,h*.52+3.2,.31,yaw);
      if(autumn) {
        const color=maples[Math.floor(random()*maples.length)];
        place(crown,lit,color,p.x,y+h*.66,p.z,radius,h*.39,radius,yaw);
        place(crown,lit,color,p.x+.94,y+h*.56,p.z+.55,radius*.78,h*.27,radius*.77,-yaw);
      } else {
        const color=cedars[Math.floor(random()*cedars.length)];
        place(cone,lit,color,p.x,y+h*.47,p.z,radius,h*.55,radius,yaw);
        place(cone,lit,color,p.x,y+h*.71,p.z,radius*.82,h*.59,radius*.82,-yaw);
      }
    }
  }

  const tint=new THREE.Color();
  for(const {shape,material,items} of batches.values()) {
    const mesh=new THREE.InstancedMesh(shape,material,items.length);
    items.forEach(([matrix,color],index)=>{
      mesh.setMatrixAt(index,matrix);
      mesh.setColorAt(index,tint.set(color));
    });
    trackGroup.add(mesh);
  }
  return () => {
    for(const texture of textures.values()) texture?.dispose();
    scene.fog=previous.fog;
    scene.background=previous.sky;
    sun.color.copy(previous.color);
    sun.intensity=previous.intensity;
    sun.position.copy(previous.position);
    hemi?.color.copy(previous.upper);
    hemi?.groundColor.copy(previous.lower);
  };
}
