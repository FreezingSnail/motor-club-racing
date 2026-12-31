// Geometry for the eight closed circuits. Each venue owns its route, light
// palette, landmarks and signage. This file supplies common construction.
function sky(THREE,track,group) {
  const {sky,sun,fog}=track.palette;
  const dome=new THREE.Mesh(new THREE.SphereGeometry(1,32,18),new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,
    uniforms:{
      high:{value:new THREE.Color(sky)},haze:{value:new THREE.Color(fog)},
      light:{value:new THREE.Color(sun)},sunHeight:{value:track.id==='coastal' ? .13 : .32},
    },
    vertexShader:`
      varying vec3 direction;
      void main(){
        direction=position;
        vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position=p.xyww;
      }`,
    fragmentShader:`
      varying vec3 direction;
      uniform vec3 high,haze,light;
      uniform float sunHeight;
      void main(){
        vec3 d=normalize(direction);
        vec3 c=mix(haze,high,smoothstep(-.04,.32,d.y));
        float delta=max(0.,dot(d,normalize(vec3(.94,sunHeight,-.31))));
        c=mix(c,light,.32*pow(delta,27.));
        c=mix(c,light,smoothstep(.9984,.99865,delta));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  }));
  dome.renderOrder=-100;
  dome.frustumCulled=false;
  group.add(dome);
}

// Batch contiguous triangles together and keep paint on the surface, even
// through bank reversals. Road diagonals match heightAt in circuit-road.js.
function triangles(THREE,group,name,unlit=false) {
  const vertices=[],colors=[],color=new THREE.Color();
  function quad(a,b,c,d,tint) {
    color.set(tint);
    for (const v of [a,b,c,c,b,d]) {
      vertices.push(v.x,v.y,v.z);
      colors.push(color.r,color.g,color.b);
    }
  }
  function finish() {
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    const Material=unlit ? THREE.MeshBasicMaterial : THREE.MeshLambertMaterial;
    const material=new Material({vertexColors:true,side:THREE.DoubleSide});
    if (unlit) {
      material.polygonOffset=true;
      material.polygonOffsetFactor=-1;
      material.polygonOffsetUnits=-1;
    } else geo.computeVertexNormals();
    const mesh=new THREE.Mesh(geo,material);
    mesh.name=name;
    group.add(mesh);
  }
  return {quad,finish};
}

function buildRoad(THREE,track,group) {
  const {segments:n,palette:p,vertex,edges,wall,step}=track;
  const road=triangles(THREE,group,'circuit-surface');
  const sides=triangles(THREE,group,'circuit-barriers');
  const snow=track.style==='snow',raid=track.style==='dakar';
  const gravel=track.style==='gravel';
  const h=snow ? .84 : raid ? .54 : gravel ? .75 : 1.03;
  const raised=(v,dy)=>({x:v.x,y:v.y+dy,z:v.z});
  const ice=new THREE.Color(0x87bad7);
  const asphalt=new THREE.Color(p.road);
  const shoulder=new THREE.Color(p.verge);
  for (let i=0;i<n;i++) {
    const j=(i+1)%n;
    const isIce=track.iceZones?.some(([a,b])=>i/n>=a && i/n<b);
    for (let lane=0;lane<edges.length-1;lane++) {
      const a=edges[lane],b=edges[lane+1];
      const verge=lane===0 || lane===edges.length-2;
      let tint=verge ? shoulder : isIce ? ice : asphalt;
      if (!verge && (raid || gravel || snow)) {
        // Vary the loose surface gently along the direction of travel.
        const noise=.039*Math.sin(i*.081+lane*3.7)+.02*Math.cos(i*.25+lane);
        tint=tint.clone().multiplyScalar(1+noise);
      }
      road.quad(vertex(i,a),vertex(j,a),vertex(i,b),vertex(j,b),tint);
    }
    for (const side of [-1,1]) {
      const edge=wall*side,outer=(wall+.38)*side;
      const a=vertex(i,edge),b=vertex(j,edge);
      const c=vertex(i,outer),d=vertex(j,outer);
      const topA=raised(a,h),topB=raised(b,h),topC=raised(c,h),topD=raised(d,h);
      const accent=Math.floor(i*step/5)%6===0;
      sides.quad(a,b,topA,topB,accent && !snow ? p.accent : p.wall);
      sides.quad(topA,topB,topC,topD,p.wall);
      sides.quad({...c,y:-1},{...d,y:-1},topC,topD,p.verge);
    }
  }
  road.finish();sides.finish();
}

function courseMarkers({track,at,band,box,sign},p) {
  const {wall,halfWidth:w,length,id}=track;
  const white=0xfff5d9,black=0x1f2531;
  const paved=['portside','coastal','switchyard','industrial'].includes(id);
  if (paved) for (const side of [-1,1]) {
    const d=(w-.22)*side;
    for (let i=0;i<8;i++) band(i/8,(i+1)/8,d-.083,d+.083,.027,p.paint);
  }
  function portal(u,title,main=false) {
    const origin=at(u),beam=main ? 7.2 : 6.7;
    const width=Math.min(2*wall-2,Math.max(6,title.length*1.1));
    for (const s of [-1,1]) {
      const d=s*(wall+.44);
      box(origin,0,beam/2-1,d,.74,beam+3,.6,black);
      box(origin,-.4,2.4,d,.14,4.8,.7,p.accent,0,0,0,true);
      if (main) {
        box(origin,0,beam-1.25,d-s*1.14,.51,.4,3.54,black,0,-s*.75);
        for(let j=0;j<3;j++) box(origin,-.44,beam-.45,s*(width*.5+.7+j*.72),.16,.27,.5,p.paint,0,0,0,true);
      }
    }
    box(origin,0,beam,0,.84,1.1,2*wall+2.2,black);
    box(origin,0,beam+.69,0,.9,.29,2*wall+2.5,p.accent,0,0,0,true);
    sign(origin,-.48,beam,0,width,main?1.9:1.45,title,black,white);
    if (!main) band(u,u+.44/length,-w,w,.042,p.paint);
  }
  portal(0,track.mapTitle,true);
  for (let i=0;i<2;i++) for (let j=0;j<24;j++) {
    band(i*.7/length,(i+1)*.7/length,(j-12)*w/12,(j-11)*w/12,.052,(i+j)%2 ? white : black);
  }
  if (id==='outback') for (let i=1;i<8;i++) portal(i/8,'GATE 0'+i);
  if (id==='coastal') portal(.18,'SPEED TRAP');
  if (id==='switchyard') for (const i of [1,2]) portal(i/3,'SECTOR '+(i+1));
  for(const index of track.ramps ?? (track.jump ? [track.jumpIndex] : [])) {
    const u=index/track.segments;
    for(let j=0;j<3;j++) band(u-(5*j+1)/length,u-5*j/length,-w*.91,w*.91,.069,white);
    for(const s of [-1,1]) {
      const pole=at(u,s*(w+.24));
      box(pole,0,1.71,0,.16,3.5,.16,black);
      box(pole,0,3,s*.82,.15,1.12,1.66,0xff6a24,0,0,0,true);
    }
  }
}

export function addCircuitScenery(THREE,track,group) {
  sky(THREE,track,group);
  buildRoad(THREE,track,group);
  const {segments:n,frames,points,heights,palette,halfWidth:w,wall,length}=track;
  const marks=triangles(THREE,group,'circuit-paint',true);
  const batches=new Map(),textures=new Map(),dummy=new THREE.Object3D();
  const geometries={
    box:new THREE.BoxGeometry(),cone:new THREE.ConeGeometry(.5,1,7),
    rock:new THREE.DodecahedronGeometry(.5),cylinder:new THREE.CylinderGeometry(.5,.5,1,10),
  };
  const diffuse=new THREE.MeshLambertMaterial({flatShading:true});
  const light=new THREE.MeshBasicMaterial();
  let seed=n*37+track.id.length;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  function at(u,d=0) {
    const position=(u-Math.floor(u))*n;
    const i=Math.floor(position)%n,j=(i+1)%n,t=position-Math.floor(position);
    const f=frames[i],g=frames[j];
    const mix=(a,b)=>a+(b-a)*t;
    const nx=mix(f.nx,g.nx),nz=mix(f.nz,g.nz);
    return {x:mix(points[i].x,points[j].x)+d*nx,z:mix(points[i].y,points[j].y)+d*nz,
      y:mix(heights[i],heights[j])-THREE.MathUtils.clamp(d,-wall,wall)*mix(f.slope,g.slope),
      yaw:Math.atan2(nx,nz)};
  }
  function clear(p,radius) {
    const threshold=(radius+wall+1+track.step*.5)**2;
    for (const v of points) if ((p.x-v.x)**2+(p.z-v.y)**2<threshold) return false;
    return true;
  }
  function move(p,forward,up,right,yaw,pitch,roll) {
    const c=Math.cos(p.yaw),s=Math.sin(p.yaw);
    dummy.position.set(p.x+c*forward+s*right,p.y+up,p.z-s*forward+c*right);
    dummy.rotation.set(pitch,p.yaw+yaw,roll,'YXZ');
  }
  function shape(kind,p,forward,up,right,l,h,w,tint,yaw=0,pitch=0,roll=0,bright=false) {
    move(p,forward,up,right,yaw,pitch,roll);
    dummy.scale.set(l,h,w);dummy.updateMatrix();
    const {x,z}=dummy.position;
    const key=[kind,bright,Math.floor(x/480),Math.floor(z/480)].join('/');
    if (!batches.has(key)) batches.set(key,{geometry:geometries[kind],material:bright?light:diffuse,rows:[]});
    batches.get(key).rows.push([dummy.matrix.clone(),tint]);
  }
  const box=(...args)=>shape('box',...args);
  function band(start,end,left,right,lift,tint) {
    if (end<start) end+=1;
    const count=Math.max(1,Math.ceil((end-start)*length/1.5));
    function point(u,d) {
      const p=at(u,d);p.y+=lift;
      return p;
    }
    for (let i=0;i<count;i++) {
      const a=start+(end-start)*i/count,b=start+(end-start)*(i+1)/count;
      marks.quad(point(a,left),point(b,left),point(a,right),point(b,right),tint);
    }
  }
  function sign(p,forward,up,right,width,height,text,bg,ink,yaw=0) {
    const key=[text,bg,ink].join('/');
    if (!textures.has(key)) {
      const canvas=globalThis.document?.createElement?.('canvas'),ctx=canvas?.getContext?.('2d');
      if (!ctx?.fillText) return;
      canvas.width=512;canvas.height=128;
      const css=n=>'#'+new THREE.Color(n).getHexString();
      ctx.fillStyle=css(bg);ctx.fillRect(0,0,512,128);
      ctx.fillStyle=css(ink);ctx.fillRect(6,6,500,116);
      ctx.fillStyle=css(bg);ctx.fillRect(10,10,492,108);
      ctx.fillStyle=css(ink);ctx.font='900 82px sans-serif';
      ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.fillText(text,256,68,460);
      const map=new THREE.CanvasTexture(canvas);
      map.colorSpace=THREE.SRGBColorSpace;
      textures.set(key,map);
    }
    move(p,forward,up,right,yaw-Math.PI/2,0,0);
    const panel=new THREE.Mesh(new THREE.PlaneGeometry(width,height),
      new THREE.MeshBasicMaterial({map:textures.get(key)}));
    panel.position.copy(dummy.position);panel.rotation.copy(dummy.rotation);
    group.add(panel);
  }
  const kit={track,THREE,at,box,shape,band,sign,clear,random};
  courseMarkers(kit,palette);
  track.scenery(kit);
  marks.finish();
  const color=new THREE.Color();
  for (const {geometry,material,rows} of batches.values()) {
    const mesh=new THREE.InstancedMesh(geometry,material,rows.length);
    rows.forEach(([matrix,tint],i)=>{
      mesh.setMatrixAt(i,matrix);
      mesh.setColorAt(i,color.set(tint));
    });
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return ()=>{for(const map of textures.values()) map.dispose()};
}
