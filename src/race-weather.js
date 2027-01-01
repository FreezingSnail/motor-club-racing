// Race conditions: time of day, rain, dust storm, scene look and lightweight
// effects. Pure presets/palette helpers stay importable without WebGL.
const clamp=(value,min,max)=>Math.max(min,Math.min(max,Number.isFinite(Number(value))?Number(value):min));

export const WEATHER_IDS=Object.freeze(['auto','clear','night','wet','dust']);
export const WEATHER_LABELS=Object.freeze({
  auto:'Auto · Track', clear:'Clear day', night:'Night', wet:'Wet · Rain', dust:'Dust storm',
});

export const WEATHER_PRESETS=Object.freeze({
  clear:Object.freeze({id:'clear',label:'Clear day',night:false,rain:false,dust:false,
    headlights:false,spray:0,grip:1,traction:1,brake:1,pace:1,rolling:1}),
  night:Object.freeze({id:'night',label:'Night',night:true,rain:false,dust:false,
    headlights:true,spray:0,grip:1,traction:1,brake:1,pace:1,rolling:1}),
  wet:Object.freeze({id:'wet',label:'Wet · Rain',night:false,rain:true,dust:false,
    headlights:true,spray:1,grip:.84,traction:.86,brake:.76,pace:.9,rolling:1.04}),
  dust:Object.freeze({id:'dust',label:'Dust storm',night:false,rain:false,dust:true,
    headlights:true,spray:.75,grip:.92,traction:.9,brake:.84,pace:.88,rolling:1.12}),
});

export function normalizeWeather(value) {
  return value==='auto'||WEATHER_PRESETS[value] ? value : 'clear';
}

export function resolveWeather(condition, trackId) {
  const id=normalizeWeather(condition);
  if(id!=='auto') return id;
  if(trackId==='industrial') return 'night';
  if(trackId==='dakar') return 'dust';
  if(trackId==='coastal') return 'wet';
  return 'clear';
}

export function weatherPreset(condition, trackId) {
  return WEATHER_PRESETS[resolveWeather(condition, trackId)];
}

// Scene lighting and fog for a condition. null means the track keeps its
// authored daylight style.
export function weatherSceneLook(condition, trackId) {
  const id=resolveWeather(condition, trackId);
  if(id==='night') {
    if(trackId==='industrial') return Object.freeze({
      sky:0x070318,fog:0x1d1038,fogNear:16,fogFar:300,
      sun:0x9f72ff,sunIntensity:.8,hemiSky:0x4a3b82,hemiGround:0x1a122c,hemiIntensity:.6,
    });
    return Object.freeze({
      sky:0x070c1f,fog:0x11182f,fogNear:22,fogFar:260,
      sun:0xa8b8ff,sunIntensity:.58,hemiSky:0x4c5c8e,hemiGround:0x161b2a,hemiIntensity:.55,
    });
  }
  if(id==='wet') {
    if(trackId==='coastal') return Object.freeze({
      sky:0x273344,fog:0x68747d,fogNear:28,fogFar:470,
      sun:0xb9cbd5,sunIntensity:.72,hemiSky:0x9bb0ba,hemiGround:0x384650,hemiIntensity:1.05,
    });
    return Object.freeze({
      sky:0x3b4a57,fog:0x6a7780,fogNear:28,fogFar:420,
      sun:0xb7c8d2,sunIntensity:.72,hemiSky:0x9eafb8,hemiGround:0x3a444c,hemiIntensity:1.05,
    });
  }
  if(id==='dust') {
    if(trackId==='dakar') return Object.freeze({
      sky:0xb66c33,fog:0xd28c48,fogNear:6,fogFar:230,
      sun:0xffb867,sunIntensity:1,hemiSky:0xe6b47d,hemiGround:0x8b5834,hemiIntensity:1.35,
    });
    return Object.freeze({
      sky:0xb97b45,fog:0xd39554,fogNear:8,fogFar:300,
      sun:0xffc27a,sunIntensity:1.05,hemiSky:0xe8ba88,hemiGround:0x876044,hemiIntensity:1.3,
    });
  }
  return null;
}

export function weatherPalette(condition, trackId, base={}) {
  const id=resolveWeather(condition, trackId);
  if(id==='clear') return null;
  const range=Number(base.range)||900;
  if(id==='night') {
    if(trackId==='industrial') return {
      ...base,sky:0x0b0624,ground:0x18142e,fog:0x1d1038,sun:0x6d4bc9,
      road:0x1b1b2f,verge:0x2a2742,wall:0x51446e,accent:0xff4ba8,paint:0x92f4ff,
      range:Math.max(520,Math.round(range*.9)),
    };
    return {
      ...base,sky:0x070c1f,ground:0x1c2230,fog:0x11182f,sun:0x4c5a94,
      road:0x202331,verge:0x2b2f3d,wall:0x525a6b,accent:base.accent??0xff713a,
      paint:base.paint??0xfff2cf,range:Math.round(range*.8),
    };
  }
  if(id==='wet') {
    if(trackId==='coastal') return {
      ...base,sky:0x273344,ground:0x243542,fog:0x68747d,sun:0x56646e,
      road:0x2a323d,verge:0x50636c,wall:0x9caab0,accent:0x36b9cc,paint:0xe5f1ec,
      range:Math.round(range*.72),
    };
    return {
      ...base,sky:0x3b4a57,ground:0x26323a,fog:0x6a7780,sun:0x5c6972,
      road:0x2b333c,verge:0x58646b,wall:0xa8b3b6,accent:base.accent??0x337d91,
      paint:base.paint??0xffefcf,range:Math.round(range*.72),
    };
  }
  if(trackId==='dakar') return {
    ...base,sky:0xb66c33,ground:0xc88a48,fog:0xd28c48,sun:0x8c5a30,
    road:0xae7847,verge:0x99613a,wall:0xa77145,accent:0xffc247,paint:0xffe6b5,
    range:Math.round(range*.55),
  };
  return {
    ...base,sky:0xb97b45,ground:0xc08b58,fog:0xd39554,sun:0x8e623b,
    road:0xa87c58,verge:0x8b6b50,wall:0xb2835b,accent:base.accent??0xffc247,
    paint:base.paint??0xf5e4c2,range:Math.round(range*.55),
  };
}

export function applyWeatherToTrack(track, condition) {
  if(!track) return track;
  const id=resolveWeather(condition, track.id);
  if(id==='clear') return track;
  const palette=track.palette ? weatherPalette(id, track.id, track.palette) : undefined;
  return palette ? {...track, palette, weather:id} : {...track, weather:id};
}

// Lightweight weather layer: headlight pools and lamp glows, one player
// SpotLight, stars, rain streaks, dust particles and tire spray/dust plumes.
export function createWeatherEffects({THREE,scene}) {
  const root=new THREE.Group();
  root.name='weather-effects';
  root.visible=false;
  scene.add(root);
  const noop={root,setCondition(){},update(){},reset(){}};
  if(!THREE||!scene) return noop;
  const random=(()=>{let s=81293;return()=>((s=Math.imul(s,1664525)+1013904223>>>0)/4294967296);})();

  const beamGeometry=new THREE.PlaneGeometry(1,1);
  beamGeometry.rotateX(-Math.PI/2);
  beamGeometry.translate(.5,0,0);
  const beamVertex=`
    varying vec2 vUv;
    void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}
  `;
  const beamFragment=`
    uniform vec3 color;uniform float strength;varying vec2 vUv;
    void main(){
      float along=clamp(vUv.x,0.0,1.0);
      float side=abs(vUv.y-0.5);
      float spread=mix(0.075,0.44,along);
      float cone=1.0-smoothstep(spread*0.35,spread,side);
      float fade=pow(1.0-along,1.15);
      float a=cone*fade*strength;
      gl_FragColor=vec4(color*a,a);
    }
  `;
  const beams=[];
  for(let i=0;i<4;i++) {
    const material=new THREE.ShaderMaterial({
      transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,
      uniforms:{color:{value:new THREE.Color(0xffedc2)},strength:{value:0}},
      vertexShader:beamVertex,fragmentShader:beamFragment,
    });
    const mesh=new THREE.Mesh(beamGeometry,material);
    mesh.name='weather-beam-'+i;
    mesh.visible=false;mesh.renderOrder=3;mesh.frustumCulled=false;
    root.add(mesh);
    beams.push(mesh);
  }
  const lampGeometry=new THREE.SphereGeometry(.12,6,4);
  const lampMaterial=new THREE.MeshBasicMaterial({
    color:0xfff3d2,transparent:true,opacity:.95,depthWrite:false,blending:THREE.AdditiveBlending,
  });
  const lamps=[];
  for(let i=0;i<8;i++) {
    const mesh=new THREE.Mesh(lampGeometry,lampMaterial);
    mesh.name='weather-lamp-'+i;
    mesh.visible=false;
    root.add(mesh);
    lamps.push(mesh);
  }
  const spot=new THREE.SpotLight(0xfff0cc,0,85,.56,.68,2);
  spot.name='weather-spot';
  spot.visible=false;
  root.add(spot);
  root.add(spot.target);

  // Stars ride with the camera so the night sky never runs out of range.
  const starsGeometry=new THREE.BufferGeometry();
  const starPositions=new Float32Array(230*3);
  for(let i=0;i<230;i++) {
    const a=random()*Math.PI*2, y=.08+random()*.92, r=Math.sqrt(Math.max(0,1-y*y));
    starPositions[i*3]=Math.cos(a)*r*760;
    starPositions[i*3+1]=y*760;
    starPositions[i*3+2]=Math.sin(a)*r*760;
  }
  starsGeometry.setAttribute('position',new THREE.BufferAttribute(starPositions,3));
  const stars=new THREE.Points(starsGeometry,new THREE.PointsMaterial({
    color:0xd7e4ff,size:1.9,sizeAttenuation:false,transparent:true,opacity:.78,
    depthWrite:false,fog:false,
  }));
  stars.name='weather-stars';
  stars.visible=false;stars.renderOrder=-80;stars.frustumCulled=false;
  root.add(stars);

  const RAIN_COUNT=420,rainPositions=new Float32Array(RAIN_COUNT*6),rainState=[];
  for(let i=0;i<RAIN_COUNT;i++) {
    rainState.push({x:(random()*2-1)*26,y:-5+random()*19,z:(random()*2-1)*26,
      speed:15+random()*13,len:.45+random()*.55});
  }
  const rainGeometry=new THREE.BufferGeometry();
  rainGeometry.setAttribute('position',new THREE.BufferAttribute(rainPositions,3));
  const rain=new THREE.LineSegments(rainGeometry,new THREE.LineBasicMaterial({
    color:0xc3dbe8,transparent:true,opacity:.42,depthWrite:false,fog:false,
  }));
  rain.name='weather-rain';
  rain.visible=false;rain.frustumCulled=false;rain.renderOrder=2;
  root.add(rain);

  const DUST_COUNT=520,dustPositions=new Float32Array(DUST_COUNT*3),dustState=[];
  for(let i=0;i<DUST_COUNT;i++) {
    dustState.push({x:(random()*2-1)*34,y:-2+random()*17,z:(random()*2-1)*34,
      speed:12+random()*18,drift:(random()*2-1)*5});
  }
  const dustGeometry=new THREE.BufferGeometry();
  dustGeometry.setAttribute('position',new THREE.BufferAttribute(dustPositions,3));
  const dust=new THREE.Points(dustGeometry,new THREE.PointsMaterial({
    color:0xe0a15c,size:.5,transparent:true,opacity:.4,depthWrite:false,fog:false,
  }));
  dust.name='weather-dust';
  dust.visible=false;dust.frustumCulled=false;dust.renderOrder=2;
  root.add(dust);

  const TRAIL_COUNT=160,trailPositions=new Float32Array(TRAIL_COUNT*3);
  const trailLife=new Float32Array(TRAIL_COUNT),trailVelocity=new Float32Array(TRAIL_COUNT*3);
  for(let i=0;i<TRAIL_COUNT;i++) trailPositions[i*3+1]=-999;
  const trailGeometry=new THREE.BufferGeometry();
  trailGeometry.setAttribute('position',new THREE.BufferAttribute(trailPositions,3));
  const trailMaterial=new THREE.PointsMaterial({
    color:0xd8e8ee,size:.3,transparent:true,opacity:.34,depthWrite:false,fog:false,
  });
  const trail=new THREE.Points(trailGeometry,trailMaterial);
  trail.name='weather-trail';
  trail.visible=false;trail.frustumCulled=false;trail.renderOrder=2;
  root.add(trail);

  // Soft dark spray shadows sit on the road behind wet or dusty cars.
  const sprayShadowGeometry=new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2);
  const sprayShadows=[],sprayShadowMaterials=[];
  for(let i=0;i<4;i++){
    const material=new THREE.ShaderMaterial({
      transparent:true,depthWrite:false,side:THREE.DoubleSide,
      uniforms:{opacity:{value:0}},
      vertexShader:`
        varying vec2 vUv;
        void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}
      `,
      fragmentShader:`
        uniform float opacity;varying vec2 vUv;
        void main(){
          vec2 p=(vUv-.5)*vec2(1.0,1.35);
          float a=(1.0-smoothstep(.12,.56,length(p)))*opacity;
          gl_FragColor=vec4(0.02,0.025,0.04,a);
        }
      `,
    });
    const mesh=new THREE.Mesh(sprayShadowGeometry,material);
    mesh.name='weather-spray-shadow-'+i;
    mesh.visible=false;mesh.renderOrder=2;mesh.frustumCulled=false;
    root.add(mesh);
    sprayShadows.push(mesh);
    sprayShadowMaterials.push(material);
  }

  // Neon Industrial dressing: glowing arches, edge light bars and zone signs.
  const neonRoot=new THREE.Group();
  neonRoot.name='weather-neon';
  neonRoot.visible=false;
  root.add(neonRoot);
  const neonBoxGeometry=new THREE.BoxGeometry(1,1,1);
  const neonDummy=new THREE.Object3D();
  const neonPulse=[];
  let neonTrack=null;

  let active=WEATHER_PRESETS.clear,trackId='',trailCursor=0,trailAccumulator=0,clock=0;
  const defaultBounds={min:[-2,0,-1],max:[2,1.2,1]};

  function trackFrameAt(track,i) {
    const n=track.points.length;
    if(track.frames?.[i]) return track.frames[i];
    const closed=track.closed!==false;
    const prev=track.points[closed?(i-1+n)%n:Math.max(0,i-1)];
    const next=track.points[closed?(i+1)%n:Math.min(n-1,i+1)];
    const dx=next.x-prev.x,dz=next.y-prev.y,len=Math.hypot(dx,dz)||1;
    return {nx:-dz/len,nz:dx/len,slope:0};
  }
  function disposeGroup(group) {
    const materials=new Set();
    for(const child of [...group.children]) {
      group.remove(child);
      const material=Array.isArray(child.material)?child.material:[child.material];
      for(const item of material) if(item) materials.add(item);
    }
    for(const material of materials) material.dispose?.();
  }
  function neonMaterial(color,phase,opacity) {
    const material=new THREE.MeshBasicMaterial({
      color,transparent:true,opacity,depthWrite:false,blending:THREE.AdditiveBlending,
    });
    neonPulse.push({material,phase,opacity});
    return material;
  }
  function addNeonBox(x,y,z,sx,sy,sz,yaw,material,name) {
    const mesh=new THREE.Mesh(neonBoxGeometry,material);
    if(name) mesh.name=name;
    mesh.position.set(x,y,z);
    mesh.rotation.y=yaw;
    mesh.scale.set(sx,sy,sz);
    neonRoot.add(mesh);
    return mesh;
  }
  function buildNeon(track) {
    disposeGroup(neonRoot);
    neonPulse.length=0;
    if(!track?.points?.length || !track.halfWidth) return;
    const n=track.points.length,closed=track.closed!==false;
    const half=track.halfWidth+2.1;
    const archCount=Math.max(4,Math.min(9,Math.round((track.length??900)/130)));
    const palette=[0xff4ba8,0x66f7ff,0xffc247];
    for(let k=0;k<archCount;k++){
      const u=(k+.5)/archCount;
      const i=Math.floor(u*n)%n;
      const p=track.points[i],f=trackFrameAt(track,i),h=track.heights?.[i]??0,slope=f.slope??0;
      const yaw=Math.atan2(f.nx,f.nz);
      const material=neonMaterial(palette[k%palette.length],k*1.35,.9);
      const archHeight=5.6+((k%3)*.7);
      for(const side of [-1,1]){
        const d=half*side;
        addNeonBox(p.x+f.nx*d,h-slope*d+archHeight*.5,p.y+f.nz*d,
          .34,archHeight,.34,yaw,material,'weather-neon-arch-'+k);
      }
      addNeonBox(p.x,h+archHeight+.18,p.y,.56,.32,half*2+.4,yaw,material,'weather-neon-arch-'+k);
      const accent=neonMaterial(palette[(k+1)%palette.length],k*1.35+.7,.72);
      addNeonBox(p.x,h+archHeight-.55,p.y,.3,.2,half*1.7,yaw,accent,'weather-neon-arch-'+k);
    }
    // Pulsing side light bars.
    const barCount=Math.max(8,Math.min(28,Math.round((track.length??900)/48)));
    const barsMaterial=neonMaterial(0x9b6cff,0,.62);
    const bars=new THREE.InstancedMesh(neonBoxGeometry,barsMaterial,barCount*2);
    bars.name='weather-neon-bars';
    let inst=0;
    for(let k=0;k<barCount;k++){
      const u=(k+.5)/barCount,i=Math.floor(u*n)%n;
      const p=track.points[i],f=trackFrameAt(track,i),h=track.heights?.[i]??0,slope=f.slope??0;
      const yaw=Math.atan2(f.nx,f.nz);
      for(const side of [-1,1]){
        const d=(track.wall??(track.halfWidth+(track.shoulder??4)))+1.4;
        const edge=d*side;
        neonDummy.position.set(p.x+f.nx*edge,h-slope*edge+1.55,p.y+f.nz*edge);
        neonDummy.rotation.set(0,yaw,0);
        neonDummy.scale.set(1.5,.16,.16);
        neonDummy.updateMatrix();
        bars.setMatrixAt(inst++,neonDummy.matrix);
      }
    }
    bars.count=inst;
    bars.frustumCulled=false;
    neonRoot.add(bars);
    // Glowing chevron signs at each drift-zone entry.
    const signs=track.driftZones?.length?track.driftZones.map(([start])=>start):[.18,.52,.82];
    const backing=new THREE.MeshBasicMaterial({color:0x151024});
    for(let k=0;k<signs.length;k++){
      const u=signs[k],i=Math.floor(u*n)%n;
      const p=track.points[i],f=trackFrameAt(track,i),h=track.heights?.[i]??0,slope=f.slope??0;
      const side=k%2?1:-1,d=side*(half+1.1),yaw=Math.atan2(f.nx,f.nz);
      const sx=p.x+f.nx*d,sz=p.y+f.nz*d,sy=h-slope*d+3.4;
      const frame=new THREE.Mesh(neonBoxGeometry,backing);
      frame.position.set(sx,sy,sz);frame.rotation.y=yaw;frame.scale.set(2.8,1.55,.22);
      neonRoot.add(frame);
      const glowA=neonMaterial(palette[k%palette.length],k*1.1,.95);
      const glowB=neonMaterial(palette[(k+2)%palette.length],k*1.1+1.2,.85);
      for(const dy of [-.42,.42]) {
        const bar=new THREE.Mesh(neonBoxGeometry,glowA);
        bar.name='weather-neon-sign-'+k;
        bar.position.set(sx+f.nx*side*.18,sy+dy,sz+f.nz*side*.18);
        bar.rotation.y=yaw;bar.scale.set(2.2,.16,.16);
        neonRoot.add(bar);
      }
      const chevron=new THREE.Mesh(neonBoxGeometry,glowB);
      chevron.name='weather-neon-sign-'+k;
      chevron.position.set(sx+f.nx*side*.2,sy,sz+f.nz*side*.2);
      chevron.rotation.set(0,yaw,Math.PI/4);chevron.scale.set(.42,.42,.12);
      neonRoot.add(chevron);
    }
    neonTrack=track;
  }

  function setCondition(condition, track=null) {
    trackId=track?.id??trackId;
    active=weatherPreset(condition,trackId);
    root.visible=active.id!=='clear';
    const usesLights=active.headlights;
    const strength=active.id==='night'?.85:active.id==='dust'?.62:active.id==='wet'?.4:0;
    for(const beam of beams) {
      beam.material.uniforms.strength.value=strength;
      if(!usesLights) beam.visible=false;
    }
    if(!usesLights) for(const lamp of lamps) lamp.visible=false;
    spot.visible=false;
    spot.intensity=usesLights?(active.id==='night'?170:active.id==='dust'?130:85):0;
    spot.color.set(active.id==='night'?0xffefc8:0xfff0d0);
    stars.visible=active.night;
    rain.visible=active.rain;
    dust.visible=active.dust;
    trail.visible=Boolean(active.spray);
    for(const mesh of sprayShadows) mesh.visible=false;
    if(!active.spray) for(const material of sprayShadowMaterials) material.uniforms.opacity.value=0;
    trailMaterial.color.set(active.rain?0xd8e8ee:0xd09a62);
    trailMaterial.opacity=active.rain?.34:.28;
    if(active.rain) dust.visible=false;
    if(active.dust) rain.visible=false;
    neonRoot.visible=active.night && trackId==='industrial';
    if(neonRoot.visible && track?.points?.length && track!==neonTrack) buildNeon(track);
    clearTrail();
    return active;
  }
  function clearTrail() {
    trailLife.fill(0);
    for(let i=0;i<TRAIL_COUNT;i++) trailPositions[i*3+1]=-999;
    trailGeometry.attributes.position.needsUpdate=true;
  }
  function reset() {
    clearTrail();
    for(const mesh of sprayShadows) mesh.visible=false;
    for(const material of sprayShadowMaterials) material.uniforms.opacity.value=0;
    trailAccumulator=0;
    clock=0;
  }
  function vehicleState(item,playerModel) {
    const model=playerModel??item?.model;
    const bounds=model?.userData?.bounds??item?.model?.userData?.bounds??defaultBounds;
    const min=bounds.min??defaultBounds.min,max=bounds.max??defaultBounds.max;
    const width=Math.max(.7,(max[2]-min[2])*.5),height=Math.max(.7,max[1]-min[1]);
    return {
      model,
      x:Number(item?.x)||0,y:Number(item?.y)||0,z:Number(item?.z)||0,
      heading:Number.isFinite(item?.heading)?item.heading:(model?.rotation?.y??0),
      speed:Math.max(0,Number(item?.speed)||0),airborne:Boolean(item?.airborne),
      frontX:Math.max(1,max[0]-.1),rearX:Math.min(-1,min[0]+.1),
      halfWidth:Math.min(1.3,width),headY:Math.min(1.45,height*.32+.14+min[1]),
    };
  }
  function updateBeams(car,heading,playerModel,rivals,speed) {
    const vehicles=[
      {model:playerModel,x:car.position.x,y:car.position.y,z:car.position.z,heading,speed},
      ...rivals.slice(0,3).map(r=>({...r,heading:r.heading??r.model?.rotation?.y??0})),
    ];
    for(let i=0;i<4;i++) {
      const beam=beams[i];
      const item=vehicles[i];
      const lampA=lamps[i*2],lampB=lamps[i*2+1];
      if(!active.headlights || !item) {
        beam.visible=false;lampA.visible=false;lampB.visible=false;
        continue;
      }
      const v=vehicleState(item,i===0?playerModel:item.model);
      const c=Math.cos(v.heading),s=Math.sin(v.heading);
      const fx=v.x+c*v.frontX,fz=v.z-s*v.frontX;
      beam.visible=true;
      beam.position.set(fx,v.y+.075,fz);
      beam.rotation.y=v.heading;
      beam.scale.set(17+Math.min(4,v.speed*.08),1,4.8+v.halfWidth*.6);
      for(const [lamp,side] of [[lampA,-1],[lampB,1]]) {
        lamp.visible=true;
        lamp.position.set(fx+s*v.halfWidth*.62*side,v.y+v.headY,fz+c*v.halfWidth*.62*side);
      }
      if(i===0) {
        spot.position.set(fx,v.y+v.headY+.15,fz);
        spot.target.position.set(v.x+c*(v.frontX+20),v.y+.15,v.z-s*(v.frontX+20));
        spot.visible=true;
      }
    }
  }
  function updateNeon() {
    if(!neonRoot.visible) return;
    for(const item of neonPulse) {
      const pulse=.56+.44*(.5+.5*Math.sin(clock*2.4+item.phase));
      item.material.opacity=item.opacity*pulse;
    }
  }
  function updateSprayShadows(vehicles) {
    const strength=active.spray;
    for(let i=0;i<4;i++) {
      const mesh=sprayShadows[i],item=vehicles[i];
      if(!strength || !item || item.airborne || !(item.speed>=4)) {
        mesh.visible=false;
        sprayShadowMaterials[i].uniforms.opacity.value=0;
        continue;
      }
      const v=vehicleState(item,item.model);
      const length=3.2+Math.min(3.4,v.speed*.16);
      const width=Math.max(1.5,v.halfWidth*2.15);
      const c=Math.cos(v.heading),s=Math.sin(v.heading);
      const behind=Math.abs(v.rearX)+length*.4;
      mesh.position.set(v.x-c*behind,v.y+.11,v.z+s*behind);
      mesh.rotation.y=v.heading;
      mesh.scale.set(length,1,width);
      mesh.visible=true;
      sprayShadowMaterials[i].uniforms.opacity.value=(active.rain?.38:.24)*strength*Math.min(1,v.speed/20);
    }
  }
  function updateParticles(dt,focus) {
    const fx=focus?.x??0,fy=focus?.y??0,fz=focus?.z??0;
    if(active.rain) {
      for(let i=0;i<RAIN_COUNT;i++) {
        const p=rainState[i];
        p.y-=p.speed*dt;p.x-=2.4*dt;p.z+=.7*dt;
        if(p.y<-6) {p.y=14+random()*4;p.x=(random()*2-1)*26;p.z=(random()*2-1)*26;}
        if(p.x<-27) p.x+=54;
        if(p.z>27) p.z-=54;
        const wx=fx+p.x,wy=fy+p.y,wz=fz+p.z;
        const k=i*6;
        rainPositions[k]=wx;rainPositions[k+1]=wy;rainPositions[k+2]=wz;
        rainPositions[k+3]=wx+.11;rainPositions[k+4]=wy+p.len;rainPositions[k+5]=wz-.03;
      }
      rainGeometry.attributes.position.needsUpdate=true;
    }
    if(active.dust) {
      for(let i=0;i<DUST_COUNT;i++) {
        const p=dustState[i];
        p.x+=p.speed*dt;p.z+=p.drift*dt;p.y+=Math.sin(clock*1.7+i*.71)*.35*dt;
        if(p.x>35) p.x-=70;
        if(p.z>35) p.z-=70;
        if(p.z<-35) p.z+=70;
        const k=i*3;
        dustPositions[k]=fx+p.x;dustPositions[k+1]=fy+p.y;dustPositions[k+2]=fz+p.z;
      }
      dustGeometry.attributes.position.needsUpdate=true;
    }
  }
  function emitTrail(vehicles,dt) {
    if(!active.spray) return;
    trailAccumulator+=dt;
    const rate=active.rain?70:36;
    for(const v of vehicles) {
      if(v.speed<7||v.airborne) continue;
      const c=Math.cos(v.heading),s=Math.sin(v.heading);
      const px=v.x+c*v.rearX,pz=v.z-s*v.rearX;
      const amount=Math.min(4,Math.max(1,Math.floor(v.speed*dt*rate/60)));
      for(let n=0;n<amount;n++) {
        const i=trailCursor++%TRAIL_COUNT;
        const side=(random()*2-1)*v.halfWidth*.55;
        trailPositions[i*3]=px+s*side;
        trailPositions[i*3+1]=v.y+.18;
        trailPositions[i*3+2]=pz+c*side;
        trailVelocity[i*3]=-c*(1.4+v.speed*.12)+(random()*2-1)*1.1;
        trailVelocity[i*3+1]=.7+random()*1.3;
        trailVelocity[i*3+2]=s*(1.4+v.speed*.12)+(random()*2-1)*1.1;
        trailLife[i]=active.rain?.42+random()*.32:.55+random()*.4;
      }
    }
  }
  function updateTrail(dt) {
    if(!active.spray) return;
    for(let i=0;i<TRAIL_COUNT;i++) {
      if(trailLife[i]<=0) continue;
      trailLife[i]-=dt;
      if(trailLife[i]<=0) {trailPositions[i*3+1]=-999;continue;}
      trailPositions[i*3]+=trailVelocity[i*3]*dt;
      trailPositions[i*3+1]+=trailVelocity[i*3+1]*dt;
      trailPositions[i*3+2]+=trailVelocity[i*3+2]*dt;
      trailVelocity[i*3+1]-=(active.rain?2.6:1.2)*dt;
    }
    trailGeometry.attributes.position.needsUpdate=true;
  }

  function update({dt=0,car,heading=0,speed=0,playerModel=null,rivals=[],camera=null,started=true}={}) {
    if(!root.visible||!car) return;
    const step=clamp(dt,0,.08);
    clock+=step;
    const cameraPosition=camera?.position;
    const focus=cameraPosition??car.position;
    if(active.night) {
      stars.position.copy(focus);
    }
    updateBeams(car,heading,playerModel,rivals,speed);
    updateNeon();
    const shadowVehicles=[
      {model:playerModel,x:car.position.x,y:car.position.y,z:car.position.z,heading,speed},
      ...rivals.slice(0,3).map(r=>({...r,heading:r.heading??r.model?.rotation?.y??0})),
    ];
    updateSprayShadows(shadowVehicles);
    updateParticles(step,focus);
    if(started) {
      const vehicles=[
        vehicleState({x:car.position.x,y:car.position.y,z:car.position.z,heading,speed},playerModel),
        ...rivals.slice(0,3).map(r=>vehicleState({...r,heading:r.heading??r.model?.rotation?.y??0},r.model)),
      ];
      emitTrail(vehicles,step);
    }
    updateTrail(step);
  }

  return {root,setCondition,update,reset};
}
