const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));

export function createRoadVisuals({THREE,scene}) {
  const postGeometry=new THREE.BoxGeometry(.13,1,.13);
  const curbGeometry=new THREE.BoxGeometry(.26,.035,1);
  const seamGeometry=new THREE.BoxGeometry(1,.018,.055);
  const grateGeometry=new THREE.BoxGeometry(.9,.025,.28);
  const grateSlotGeometry=new THREE.BoxGeometry(.74,.027,.025);
  const postMaterial=new THREE.MeshLambertMaterial({color:0xffffff,flatShading:true});
  const curbMaterial=new THREE.MeshBasicMaterial({color:0xffffff});
  const seamMaterial=new THREE.MeshBasicMaterial({color:0x262c31,transparent:true,opacity:.32,depthWrite:false});
  const grateMaterial=new THREE.MeshBasicMaterial({color:0x34393d,transparent:true,opacity:.58,depthWrite:false});
  const dummy=new THREE.Object3D(), color=new THREE.Color();
  const cueState={lastIndex:null,lastBucket:-1,cooldown:0,trackId:''};
  let activeTrack=null,activeGroup=null,activeTrackFrame=()=>({dx:0,dz:1,nx:-1,nz:0}),surfaceHeightAt=()=>0,postStep=1,trackLength=0;
  let dayFactor=0;
  const brakeLamps=[],brakeLampMaterials=[],spills=[],spillMaterials=[];
  const brakeLampGeometry=new THREE.BoxGeometry(.024,.075,.19);
  const tailCache=new WeakMap();
  const tailPoint=new THREE.Vector3();
  const authoredTails={
    lotus:{x:-2.175,y:.78,z:.805},mbattack:{x:-1.552,y:.604,z:.55},
    arctic88:{x:-2.07,y:.75,z:.6},nsorchid:{x:-2.15,y:.66,z:.47},
    toyota:{x:-2.235,y:1.435,z:.782},
  };
  const spillGeometry=new THREE.PlaneGeometry(3.3,5.8).rotateX(-Math.PI/2);
  const spillBaseMaterial=new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,
    uniforms:{intensity:{value:0},color:{value:new THREE.Color(0xff2025)}},vertexShader:`
    varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}
    `,fragmentShader:`
    uniform float intensity;uniform vec3 color;varying vec2 vUv;
    void main(){vec2 p=(vUv-.5)*vec2(1.0,1.22);float r=dot(p,p);float a=pow(max(0.0,1.0-smoothstep(.08,.48,r)),2.0)*intensity;
    gl_FragColor=vec4(color*a,a);}
    `});

  function tailLayout(model,vehicle='') {
    if(!model) return {x:-1.55,y:.55,z:.62};
    const key=String(vehicle||'').replace(/-second$/,'');
    if(authoredTails[key]) return authoredTails[key];
    const cached=tailCache.get(model);
    if(cached?.has(vehicle)) return cached.get(vehicle);
    const named=[];model.updateMatrixWorld?.(true);
    const rootInverse=model.matrixWorld?.clone?.().invert?.();
    model.traverse?.(part=>{
      if(!part.isMesh || !part.geometry) return;
      const namedTail=/tail|ruby|optic|lamp/i.test(part.name);
      const materials=Array.isArray(part.material)?part.material:[part.material];
      const red=materials.some(m=>{
        const c=m?.color;if(!c) return false;const hex=c.getHex();
        const r=(hex>>16)&255,g=(hex>>8)&255,b=hex&255;
        return r>150 && r>g*1.4 && r>b*1.3;
      });
      if(!namedTail && !red) return;
      part.geometry.computeBoundingBox?.();
      if(!part.geometry.boundingBox || !rootInverse) return;
      const relative=new THREE.Matrix4().multiplyMatrices(rootInverse,part.matrixWorld);
      const b=part.geometry.boundingBox.clone().applyMatrix4(relative);
      const volume=(b.max.x-b.min.x)*(b.max.y-b.min.y)*(b.max.z-b.min.z);
      if(!namedTail && volume>.25) return;
      named.push(b);
    });
    if(named.length) {
      const b=named.reduce((box,next)=>box.union(next),named[0].clone());
      const layout={x:b.min.x-.015,y:(b.min.y+b.max.y)*.5,z:Math.max(.28,(b.max.z-b.min.z)*.34)};
      if(!tailCache.has(model)) tailCache.set(model,new Map());
      tailCache.get(model).set(vehicle,layout);return layout;
    }
    const bounds=model.userData?.bounds;
    const fallback=bounds?.min && bounds?.max
      ? {x:bounds.min[0]+.055,y:bounds.min[1]+(bounds.max[1]-bounds.min[1])*.66,z:Math.max(.28,(bounds.max[2]-bounds.min[2])*.32)}
      : {x:-1.55,y:.55,z:.62};
    if(!tailCache.has(model)) tailCache.set(model,new Map());
    tailCache.get(model).set(vehicle,fallback);return fallback;
  }

  function addInstances(geometry,material,rows,group,paint=false) {
    if (!rows.length) return null;
    const mesh=new THREE.InstancedMesh(geometry,material,rows.length);
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    for(let i=0;i<rows.length;i++) {
      const row=rows[i];
      dummy.position.set(row.x,row.y,row.z);
      dummy.rotation.set(row.rx||0,row.ry||0,row.rz||0,'YXZ');
      dummy.scale.set(row.sx||1,row.sy||1,row.sz||1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i,dummy.matrix);
      if(paint) mesh.setColorAt(i,color.set(row.color));
    }
    mesh.count=rows.length;
    mesh.computeBoundingSphere();
    group.add(mesh);
    return mesh;
  }
  function setTrack({track,trackGroup,trackFrame,surfaceHeightAt:heightAt}) {
    for(let i=0;i<spills.length;i++) {spills[i].visible=false;spillMaterials[i].uniforms.intensity.value=0;}
    activeTrack=track; activeGroup=trackGroup; activeTrackFrame=trackFrame || activeTrackFrame; surfaceHeightAt=heightAt || surfaceHeightAt;
    cueState.lastIndex=null;cueState.lastBucket=-1;cueState.cooldown=0;cueState.trackId=track.id;
    const {points,segments,halfWidth,shoulder}=track;
    if(!points?.length || !segments) return;
    const closed=Boolean(track.closed),n=segments;
    const prev=i=>closed?(i-1+n)%n:Math.max(0,i-1);
    const next=i=>closed?(i+1)%n:Math.min(n-1,i+1);
    const distanceAt=i=>{
      const p=points[i],q=points[next(i)];return Math.hypot(q.x-p.x,q.y-p.y);
    };
    trackLength=0;for(let i=0;i<(closed?n:n-1);i++) trackLength+=distanceAt(i);
    const desiredStep=track.style==='snow'||track.style==='dakar'||track.style==='gravel'?24:28;
    postStep=Math.max(1,Math.round(desiredStep/(trackLength/n)));
    const paved=!['snow','dakar','gravel'].includes(track.style);
    const snow=track.style==='snow',raid=track.style==='dakar',gravel=track.style==='gravel';
    const posts=[],curbs=[],seams=[],grates=[],slots=[];
    const sideOffset=halfWidth+clamp((shoulder||2)*.42,1.15,3.4);
    for(let i=0;i<n;i+=postStep) {
      const f=activeTrackFrame(i),p=points[i];
      const yaw=Math.atan2(f.dx,f.dz);
      const spacing=distanceAt(i)||1;
      const grade=Math.atan2((track.heights?.[next(i)]??0)-(track.heights?.[prev(i)]??0),spacing*2);
      for(const side of [-1,1]) {
        const d=side*sideOffset,x=p.x+f.nx*d,z=p.y+f.nz*d;
        const bankSlope=track.frames?.[i]?.slope ?? 0;
        const ground=(track.heights?.[i] ?? 0)-bankSlope*clamp(d,-(track.wall??halfWidth),track.wall??halfWidth);
        posts.push({x,y:ground+((snow||raid||gravel)?.88:.52),z,rx:-grade,ry:yaw,rz:0,
          sx:1,sy:snow||raid||gravel?1.76:1.04,sz:1,color:snow?0xe4f3f2:raid?0xe8bb67:gravel?0xd9d2b8:(i/postStep)%4===0?0xe6e6d9:0xd86b59});
      }
    }
    const curbEvery=Math.max(1,Math.round(4/(trackLength/n)));
    const segmentScale=Math.max(.65,4/(trackLength/n));
    for(let i=0;i<n;i+=curbEvery) {
      const f=activeTrackFrame(i),p=points[i],yaw=Math.atan2(f.dx,f.dz);
      const dstep=distanceAt(i)||1;
      const grade=Math.atan2((track.heights?.[next(i)]??0)-(track.heights?.[prev(i)]??0),dstep*2);
      const bank=Math.atan(track.frames?.[i]?.slope ?? 0);
      for(const side of [-1,1]) {
        const d=side*(halfWidth-.18),x=p.x+f.nx*d,z=p.y+f.nz*d;
        const ground=(track.heights?.[i] ?? 0)-(track.frames?.[i]?.slope ?? 0)*clamp(d,-(track.wall??halfWidth),track.wall??halfWidth);
        if(paved) curbs.push({x,y:ground+.045,z,rx:-grade,ry:yaw,rz:bank,
          sx:1,sy:1,sz:segmentScale,color:Math.floor(i/curbEvery/2)%2===0?0xd75551:0xf0e5c5});
      }
      if(paved && i%(curbEvery*6)===0) {
        const x=p.x,y=(track.heights?.[i] ?? 0)+.04,z=p.y;
        seams.push({x,y,z,rx:-grade,ry:yaw,rz:bank,sx:halfWidth*1.83,sy:1,sz:1});
      }
      if(paved && i%(curbEvery*12)===0) {
        for(const side of [-1,1]) {
          const d=side*(halfWidth-.62),x=p.x+f.nx*d,z=p.y+f.nz*d;
          const ground=(track.heights?.[i] ?? 0)-(track.frames?.[i]?.slope ?? 0)*clamp(d,-(track.wall??halfWidth),track.wall??halfWidth);
          grates.push({x,y:ground+.052,z,rx:-grade,ry:yaw,rz:bank,sx:1,sy:1,sz:1});
          const tangentLength=Math.hypot(f.dx,f.dz)||1;
          for(const along of [-.09,-.03,.03,.09]) slots.push({x:x+f.dx/tangentLength*along,y:ground+.066,z:z+f.dz/tangentLength*along,
            rx:-grade,ry:yaw,rz:bank,sx:1,sy:1,sz:1});
        }
      }
    }
    addInstances(postGeometry,postMaterial,posts,trackGroup,true);
    addInstances(curbGeometry,curbMaterial,curbs,trackGroup,true);
    if(seams.length) addInstances(seamGeometry,seamMaterial,seams,trackGroup);
    if(grates.length) addInstances(grateGeometry,grateMaterial,grates,trackGroup);
    if(slots.length) addInstances(grateSlotGeometry,grateMaterial,slots,trackGroup);
    const sun=new THREE.Color(track.palette?.sun ?? 0xffffff);
    dayFactor=clamp((.82-(sun.r*.2126+sun.g*.7152+sun.b*.0722))/.6,0,1);
    if(track.style==='coastal') dayFactor=Math.max(dayFactor,.3);
    if(track.style==='industrial') dayFactor=Math.max(dayFactor,.56);
    if(!brakeLamps.length) for(let i=0;i<8;i++) {
      const material=new THREE.MeshBasicMaterial({color:0xff1612,transparent:true,opacity:0,depthWrite:false});
      const mesh=new THREE.Mesh(brakeLampGeometry,material);
      scene.add(mesh);brakeLamps.push(mesh);brakeLampMaterials.push(material);
    }
    for(let i=spills.length;i<4;i++) {
      const material=spillBaseMaterial.clone();material.uniforms={intensity:{value:0},color:{value:new THREE.Color(0xff2025)}};
      const mesh=new THREE.Mesh(spillGeometry,material);mesh.visible=false;mesh.renderOrder=2;scene.add(mesh);
      spills.push(mesh);spillMaterials.push(material);
    }
  }
  function reset() {
    cueState.lastIndex=null;cueState.lastBucket=-1;cueState.cooldown=0;
    for(let i=0;i<spills.length;i++) {spills[i].visible=false;spillMaterials[i].uniforms.intensity.value=0;}
    for(let i=0;i<brakeLampMaterials.length;i++) {brakeLampMaterials[i].opacity=0;brakeLamps[i].visible=false;}
    for(let i=0;i<spills.length;i++) {spills[i].visible=false;spillMaterials[i].uniforms.intensity.value=0;}
  }
  function update({dt=0,index=0,car,heading=0,speed=0,brake=0,airborne=false,tunnelBlend=0,
    interior=false,cameraMode=0,started=false,finished=false,rivals=[],vehicle=''}={}) {
    if(!activeTrack || !car) return null;
    const safeDt=clamp(Number(dt)||0,0,.08);
    cueState.cooldown=Math.max(0,cueState.cooldown-safeDt);
    const n=activeTrack.segments;
    const finiteIndex=Number.isFinite(index)?clamp(index,0,n-.001):0;
    const bucket=Math.floor(finiteIndex/postStep);
    let cue=null;
    if(cueState.lastIndex!==null && started && !finished && !airborne && cueState.cooldown<=0 && finiteIndex>n*.04) {
      const change=finiteIndex-cueState.lastIndex;
      const wrapped=activeTrack.closed && change < -n*.5 ? change+n : activeTrack.closed && change>n*.5 ? change-n : change;
      if(Math.abs(wrapped)<=Math.max(16,n*.012) && bucket!==cueState.lastBucket) {
        const i=Math.round(finiteIndex)%n,p=activeTrack.points[i],f=activeTrackFrame(i);
        const lateral=(car.position.x-p.x)*f.nx+(car.position.z-p.y)*f.nz;
        const side=lateral<-.25?-1:1;
        const postOffset=activeTrack.halfWidth+clamp((activeTrack.shoulder||2)*.42,1.15,3.4);
        const distanceToPost=Math.abs(lateral-side*postOffset);
        if(Math.abs(lateral)<=activeTrack.halfWidth && distanceToPost<postOffset+1 && speed>6) {
          const verge=activeTrack.halfWidth-Math.abs(lateral);
          const edgeGain=1-clamp(verge/Math.max(1,activeTrack.halfWidth*.55),0,1);
          cue={side,strength:clamp(.26+speed/105+edgeGain*.34,0,.92),kind:'verge-post'};
          cueState.cooldown=.62;
        }
      }
    }
    cueState.lastIndex=finiteIndex;cueState.lastBucket=bucket;
    const cameraClear=!interior && cameraMode!==2 && cameraMode!==3;
    const spillStrength=Math.max(dayFactor,clamp(tunnelBlend,0,1)*.9);
    const vehicles=[{model:car,heading,brake,airborne},...rivals.slice(0,3)];
    for(let v=0;v<4;v++) {
      const item=vehicles[v],model=item?.model;
      if(!model?.position) {
        for(let sideIndex=0;sideIndex<2;sideIndex++) {const k=v*2+sideIndex;brakeLampMaterials[k].opacity=0;brakeLamps[k].visible=false;}
        spills[v].visible=false;spillMaterials[v].uniforms.intensity.value=0;continue;
      }
      const viewAllowed=v===0?cameraClear:!finished;
      const vehicleAirborne=v===0?airborne:Boolean(item.airborne);
      const active=Boolean(item.braking!==false && !vehicleAirborne && !finished && started && viewAllowed && (v===0 ? brake>.04 : item.braking));
      const tail=tailLayout(model,v===0?vehicle:item?.id),tailX=tail.x,tailY=tail.y,halfWidth=tail.z;
      const h=Number.isFinite(item?.heading) ? item.heading : (model?.rotation?.y ?? heading);
      const level=active ? clamp(v===0?brake:1,0,1)*Math.max(.18,spillStrength) : 0;
      for(let sideIndex=0;sideIndex<2;sideIndex++) {
        const side=sideIndex===0?-1:1,mesh=brakeLamps[v*2+sideIndex];
        if(model?.localToWorld) {
          tailPoint.set(tailX,tailY,side*halfWidth);model.localToWorld(tailPoint);mesh.position.copy(tailPoint);
          mesh.quaternion.copy(model.quaternion);
        } else {
          mesh.position.set(model?.position.x+Math.cos(h)*tailX+side*Math.sin(h)*halfWidth,
            model?.position.y+tailY,model?.position.z-Math.sin(h)*tailX+side*Math.cos(h)*halfWidth);
          mesh.rotation.y=h+Math.PI/2;
        }
        brakeLampMaterials[v*2+sideIndex].opacity=level;
        mesh.visible=level>.01;
      }
      const patch=spills[v],mat=spillMaterials[v],behind=Math.abs(tailX)+.5;
      const x=model?.position.x-Math.cos(h)*behind,z=model?.position.z+Math.sin(h)*behind;
      patch.visible=level>.04;
      mat.uniforms.intensity.value=patch.visible ? level*.62 : 0;
      if(patch.visible && model) {
        patch.position.set(x,surfaceHeightAt(x,z)+.06,z);
        const k=Math.round(finiteIndex)%n,prev=(k-1+n)%n,next=(k+1)%n;
        const p0=activeTrack.points[prev],p1=activeTrack.points[next];
        const horizontal=Math.hypot(p1.x-p0.x,p1.y-p0.y)||1;
        const grade=Math.atan2((activeTrack.heights?.[next]??0)-(activeTrack.heights?.[prev]??0),horizontal);
        const f=activeTrackFrame(k),yaw=Math.atan2(f.dx,f.dz);
        patch.rotation.set(-grade,yaw,Math.atan(activeTrack.frames?.[k]?.slope||0),'YXZ');
      }
    }
    return cue;
  }
  return {setTrack,reset,update};
}
