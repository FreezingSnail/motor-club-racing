import * as THREE from 'three';
import gmVan from './models/gmVan.js';
import { applyRetroMaterials } from './sol/retro.js';
import defaultPolicy from './driving-policy.json';
import akinaPolicy from './driving-policy-akina.json';
import playgroundPolicy from './driving-policy-playground.json';
import { createDriftAssistState, resetDriftAssist, releaseDriftAssist, stepDriftIntent, computeDriftAssist } from './drift-assist.js';

// Arcade vehicle model. Units are metres, seconds and mass-normalised forces.
// The numbers are deliberately tunable: grip, slip peaks and assists are the
// handling spec, not a claim of tyre-accurate simulation.
const V = Object.freeze({
  mass: 1,
  g: 9.81,
  wheelbase: 2.6,
  frontAxle: 1.2,
  rearAxle: 1.4,
  cgHeight: 0.56,
  yawInertia: 2.2,
  engineForce: 11.0,
  brakeForce: 12,
  reverseForce: 3.2,
  maxReverse: 5.5,
  drag: 0.009,
  rolling: 0.07,
  offCourseDrag: 0.55,
  offCourseGrip: 0.62,
  muFront: 2.8,
  muRear: 2.2,
  peakFront: 0.14,
  peakRear: 0.17,
  slideRatio: 0.68,
  handbrakeGrip: 0.22,
  handbrakeDrag: 0.9,
  maxSteerLow: 0.62,
  maxSteerHigh: 0.3,
  steerRate: 7,
  steerReturn: 10,
  entryKick: 9.0,
  counterAssist: 0.3,
  highSlideDamping: 5.5,
  slideDamping: 1.0,
  spinDamping: 3.2,
  handbrakeOffRate: 1.5,
  scrub: 0.06,
  driftGrip: 2.4,
  driftTarget: 0.88,
  driftBuild: 5.5,
  exitBoost: 0.9,
  exitBoostCooldown: 1.4,
  yawDamping: 0.12,
  hardMaxSpeed: 50,
  lotX: 58,
  lotZ: 43,
  fixedStep: 1 / 120,
});
const MAX_FRAME_SECONDS = .1;
// The frame clamp accepts at most .1 s, so the step budget must cover all of
// it (12 steps at 120 Hz). A smaller cap banks unspent time and slows physics.
const MAX_FIXED_STEPS = Math.ceil(MAX_FRAME_SECONDS / V.fixedStep);

function wrapAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

// Normalised lateral tyre curve: linear to a peak, then a smooth fall to the
// sliding plateau. Sign follows the slip angle.
function tyreCurve(alpha, capacity, peak, slideRatio) {
  const magnitude = Math.abs(alpha);
  const sign = alpha < 0 ? -1 : 1;
  if (magnitude <= peak) return sign * capacity * (magnitude / peak);
  const fallStart = peak;
  const fallEnd = peak * 3;
  if (magnitude >= fallEnd) return sign * capacity * slideRatio;
  const t = (magnitude - fallStart) / (fallEnd - fallStart);
  const smooth = t * t * (3 - 2 * t);
  return sign * capacity * (1 - (1 - slideRatio) * smooth);
}

function smooth01(value) {
  const t = THREE.MathUtils.clamp(value,0,1);
  return t*t*(3-2*t);
}

// A rise, a plateau, then a fall. Used to shape the ridge track without
// creating a seam where the closed loop joins itself.
function ridgeBump(t,start,riseEnd,fallStart,end) {
  return smooth01((t-start)/(riseEnd-start))*(1-smooth01((t-fallStart)/(end-fallStart)));
}

const TRACK_DEFS = {
  figure: {
    id: 'figure',
    label: 'FIGURE EIGHT',
    elevated: false,
    closed: true,
    style: 'lot',
    halfWidth: 10,
    segments: 240,
    bounds: {x:58,z:43},
    point: t => new THREE.Vector2(30*Math.sin(t),17*Math.sin(2*t)),
    height: () => 0,
  },
  ridge: {
    id: 'ridge',
    label: 'RIDGELINE RUN',
    elevated: true,
    closed: true,
    style: 'ridge',
    halfWidth: 10.5,
    shoulder: 3.2,
    segments: 240,
    bounds: {x:58,z:43},
    point: t => new THREE.Vector2(34*Math.cos(t),24*Math.sin(t)),
    height: t => 4.2*ridgeBump(t,.03,.15,.24,.36)
      +1.8*ridgeBump(t,.60,.675,.69,.76)
      +1.1*ridgeBump(t,.83,.88,.91,.97),
    jump: { t:.69, launch:3.8, minSpeed:8.5 },
  },
  playground: {
    id: 'playground',
    label: 'DRIFT PLAYGROUND',
    elevated: true,
    closed: true,
    style: 'park',
    halfWidth: 15,
    shoulder: 8,
    segments: 720,
    bounds: {x:170,z:110},
    // A wide, closed drift park. The spline mixes a fast kink, a long
    // carousel, a decreasing-radius crest, a chicane, a double-apex climb,
    // a crest kink, a tight hairpin and a final sweeper.
    spline: [
      [0,-95,0],[55,-95,.4],[100,-88,.9],[130,-75,1.4],[145,-55,2],
      [145,-30,3],[130,-5,4.5],[100,15,6],[72,30,7],[55,46,7.5],
      [35,50,7.6],[18,62,7.5],[-10,68,7],[-45,65,6.5],
      [-78,58,6],[-105,48,5],[-128,38,4.5],[-145,16,4],
      [-146,-10,3.5],[-130,-32,3],[-105,-46,2.5],[-82,-62,2],
      [-58,-78,1.5],[-30,-90,1],[-8,-93,.5],
    ],
    curbs: [
      {start:.17,end:.265,side:1},
      {start:.38,end:.40,side:-1},
      {start:.41,end:.432,side:1},
      {start:.44,end:.46,side:-1},
      {start:.47,end:.49,side:1},
      {start:.67,end:.815,side:1},
      {start:.95,end:.97,side:1}
    ]
  },
  akina: {
    id: 'akina',
    label: 'MT. AKINA',
    subtitle: 'HARUNA TOUGE · DOWNHILL',
    elevated: true,
    closed: false,
    style: 'akina',
    map: true,
    halfWidth: 7.5,
    shoulder: 3.2,
    segments: 720,
    bounds: {x:370,z:360},
    splineScale: 1.4,
    // A stylised Akina/Haruna descent: lake-side start at the bottom-left,
    // four consecutive switchbacks through the forest, then the winding
    // run to the Ikaho-side finish at the top-right.
    spline: [
      [-230,215,118],[-238,175,116],[-232,130,113],[-215,95,110],[-185,72,106],[-150,62,102],
      [-110,55,99],[-60,50,96],[-20,40,93],[-2,22,90],[-8,2,87],[-32,-8,84],
      [-70,-12,81],[-110,-18,78],[-150,-22,75],[-176,-34,72],[-182,-56,69],[-158,-66,66],
      [-112,-70,63],[-60,-75,60],[-18,-82,57],[2,-96,54],[-4,-118,51],[-30,-128,48],
      [-70,-133,45],[-110,-138,42],[-150,-142,39],[-176,-154,36],[-182,-176,33],[-158,-186,30],
      [-112,-190,27],[-60,-195,24],[-20,-198,21],[20,-210,18],[60,-220,15],[100,-218,12],
      [130,-205,10],[150,-188,8],[160,-168,6],[175,-150,5],[200,-148,4],[220,-162,3],
      [225,-185,2.5],[218,-205,2],[228,-225,1.5],[245,-235,.7],
    ],
  },
  // Headless-only flat sweep for player-assist measurement. Not exposed in
  // TRACK_ORDER or the product track selector.
  test: {
    id: 'test',
    label: 'DRIFT TEST',
    elevated: false,
    closed: true,
    style: 'lot',
    halfWidth: 300,
    segments: 360,
    bounds: {x:600,z:600},
    point: t => new THREE.Vector2(100*Math.cos(t),100*Math.sin(t)),
    height: () => 0,
  },
};

const TRACK_ORDER = ['figure','ridge','playground','akina'];

function makeTrack(id) {
  const def = TRACK_DEFS[id] || TRACK_DEFS.figure;
  const points = [], heights = [];
  if (def.spline) {
    const scale=def.splineScale ?? 1;
    const curve=new THREE.CatmullRomCurve3(
      def.spline.map(([x,z,y])=>new THREE.Vector3(x*scale,y,z*scale)),
      Boolean(def.closed), 'centripetal'
    );
    const samples=curve.getSpacedPoints(def.closed ? def.segments : def.segments-1);
    if (def.closed) samples.pop();
    for (const sample of samples) {
      points.push(new THREE.Vector2(sample.x,sample.z));
      heights.push(sample.y);
    }
  } else {
    for (let i=0;i<def.segments;i++) {
      const t=i/def.segments*Math.PI*2, u=i/def.segments;
      points.push(def.point(t));
      heights.push(def.height(u));
    }
  }
  const spawn=points[0].clone();
  const next=points[1];
  const spawnHeading=Math.atan2(-(next.y-spawn.y),next.x-spawn.x);
  const jumpIndex=def.jump ? Math.round(def.jump.t*def.segments) : null;
  return {...def,points,heights,spawn,spawnHeading,jumpIndex,finishIndex:def.closed ? null : points.length-1};
}

export function createDrivingDemo(section, options = {}) {
  section.innerHTML = `<p class="eyebrow">ROADLINER / DRIVING PROTOTYPE</p><h2>A little practice run.</h2><p class="player-intro">Click the course to drive. Use W / S to accelerate and brake, A / D to steer, and hold Space (or brake while steering) to start a drift; release Space to hold the slide. Press T to cycle tracks: open lot, Ridgeline jump, the Drift Playground circuit, and the much longer Mt. Akina downhill touge. R resets; Watch AI drives.</p><div class="driving-stage"><canvas tabindex="0" aria-label="Roadliner driving practice: click to focus, W and S accelerate and brake, A and D steer, Space or brake plus steering drifts, T changes track, R resets"></canvas><div class="driving-hint">CLICK TO DRIVE · W S A D · SPACE TO DRIFT · T TRACK · V VECTORS</div><div class="drive-map-wrap" hidden><div class="drive-map-title">AKINA <span>秋名</span></div><canvas class="drive-map" width="220" height="170" aria-label="Mt. Akina downhill map with car position"></canvas><div class="drive-map-meta"><span class="drive-map-time">0:00.0</span><span class="drive-map-progress">0%</span></div></div><div class="drive-speedo" role="img" aria-label="Speedometer"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="drive-speedo-track" cx="60" cy="60" r="48" transform="rotate(135 60 60)"/><circle class="drive-speedo-fill" cx="60" cy="60" r="48" transform="rotate(135 60 60)" stroke-dasharray="0 302"/><text x="22" y="100">0</text><text x="60" y="20" text-anchor="middle">60</text><text x="98" y="100" text-anchor="end">120</text></svg><div class="drive-speedo-readout"><span class="drive-speedo-number">0</span><span class="drive-speedo-unit">KM/H</span></div><div class="drive-speedo-caption">ROADLINER</div></div><div class="drive-drift" aria-label="Drift angle"><div class="drive-drift-head"><span>DRIFT ANGLE</span><span class="drive-drift-side"></span></div><div class="drive-drift-row"><span class="drive-drift-number">0</span><span class="drive-drift-degree">°</span><span class="drive-drift-state">GRIP</span></div><div class="drive-drift-track"><i class="drive-drift-fill"></i></div><div class="drive-drift-scale"><span>0</span><span>20</span><span>40</span><span>70</span></div><div class="drive-drift-legend">GOLD HEADING · CYAN TRAVEL</div></div><div class="drive-inputs" aria-label="Current driving inputs"><div class="drive-key-row"><span class="drive-key" data-key="w">W</span></div><div class="drive-key-row"><span class="drive-key" data-key="a">A</span><span class="drive-key" data-key="s">S</span><span class="drive-key" data-key="d">D</span></div><div class="drive-key-row"><span class="drive-key drive-space" data-key="space">SPACE / DRIFT</span></div></div></div><p class="driving-status" role="status">Click the course to start driving.</p><div class="drive-actions"><button class="drive-reset" type="button">RESET ROADLINER</button><button class="drive-reset drive-track" type="button" data-track="figure" aria-pressed="true">FIGURE EIGHT</button><button class="drive-reset drive-track" type="button" data-track="ridge" aria-pressed="false">RIDGELINE RUN</button><button class="drive-reset drive-track" type="button" data-track="playground" aria-pressed="false">PLAYGROUND</button><button class="drive-reset drive-track" type="button" data-track="akina" aria-pressed="false">MT. AKINA</button><button class="drive-reset drive-ai" type="button" aria-pressed="false">WATCH AI DRIVE</button><button class="drive-reset drive-vectors" type="button" aria-pressed="true">VECTORS ON</button></div>`;
  const canvas = section.querySelector('canvas');
  const status = section.querySelector('.driving-status');
  const mapWrap = section.querySelector('.drive-map-wrap');
  const mapCanvas = section.querySelector('.drive-map');
  const mapContext = mapCanvas?.getContext ? mapCanvas.getContext('2d') : null;
  const mapTime = section.querySelector('.drive-map-time');
  const mapProgress = section.querySelector('.drive-map-progress');
  const speedoNumber = section.querySelector('.drive-speedo-number');
  const speedoFill = section.querySelector('.drive-speedo-fill');
  const driftGauge = section.querySelector('.drive-drift');
  const driftNumber = section.querySelector('.drive-drift-number');
  const driftFill = section.querySelector('.drive-drift-fill');
  const driftSide = section.querySelector('.drive-drift-side');
  const driftState = section.querySelector('.drive-drift-state');
  const renderer = new THREE.WebGLRenderer({canvas,antialias:false,alpha:true});
  renderer.setPixelRatio(1); renderer.outputColorSpace = THREE.SRGBColorSpace;
  const resolution = new THREE.Vector2(1,1), scene = new THREE.Scene();
  scene.background = new THREE.Color(0x838b80);
  const camera = new THREE.PerspectiveCamera(52,1,.1,1300);
  scene.add(new THREE.HemisphereLight(0xfff6df,0x889a82,2.2));
  const sun = new THREE.DirectionalLight(0xfff6dd,2.5); sun.position.set(-3,15,8); scene.add(sun);
  const mat = color => new THREE.MeshLambertMaterial({color,flatShading:true});
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900,850),mat(0x656c64)); ground.rotation.x=-Math.PI/2; scene.add(ground);
  let track = makeTrack(options.testFixture ? 'test' : options.track);
  let points = track.points, segments = track.segments, heights = track.heights;
  const trackGroup = new THREE.Group(); scene.add(trackGroup);
  const trackButtons = [...section.querySelectorAll('.drive-track')];
  const segmentTotal = () => track.closed ? segments : segments-1;
  function pathNext(index) {
    return track.closed ? (index+1)%segments : Math.min(segments-1,index+1);
  }
  function pathPrevious(index) {
    return track.closed ? (index-1+segments)%segments : Math.max(0,index-1);
  }
  function pathPoint(index) {
    if (track.closed) return points[((index%segments)+segments)%segments];
    return points[THREE.MathUtils.clamp(index,0,segments-1)];
  }
  function trackFrame(i) {
    const previousPoint=points[pathPrevious(i)], nextPoint=points[pathNext(i)];
    const dx=nextPoint.x-previousPoint.x, dz=nextPoint.y-previousPoint.y;
    const length=Math.hypot(dx,dz)||1;
    return {dx,dz,nx:-dz/length,nz:dx/length};
  }
  function terrainHeightAt(x,z,knownNearest) {
    const base=Math.max(0,(z+380)*.17+8*Math.sin(x*.018)+5*Math.cos((x+z)*.015));
    const nearest=knownNearest || nearestSegment(x,z);
    const shelfWidth=track.halfWidth+track.shoulder+8;
    const shelf=Math.max(0,nearest.height-.55);
    if (nearest.distance<=shelfWidth) return shelf;
    return shelf+(base-shelf)*smooth01((nearest.distance-shelfWidth)/30);
  }
  function addStrip(offset,width,yOffset,color) {
    const vertices=[], indices=[];
    for (let i=0;i<segments;i++) {
      const frame=trackFrame(i), y=heights[i]+yOffset;
      for (const side of [-1,1]) {
        const edge=offset+side*width*.5;
        vertices.push(points[i].x+frame.nx*edge,y,points[i].y+frame.nz*edge);
      }
    }
    for (let i=0;i<segmentTotal();i++) {
      const next=pathNext(i), a=i*2, b=next*2;
      indices.push(a,b,a+1,a+1,b,b+1);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    const material=mat(color); material.side=THREE.DoubleSide; material.flatShading=false;
    material.polygonOffset=true; material.polygonOffsetFactor=-1; material.polygonOffsetUnits=-1;
    trackGroup.add(new THREE.Mesh(geometry,material));
  }
  function addShoulders() {
    const shoulder=track.shoulder || 3;
    for (const side of [-1,1]) {
      const vertices=[], indices=[];
      for (let i=0;i<segments;i++) {
        const frame=trackFrame(i);
        const inner=track.halfWidth*side, outer=(track.halfWidth+shoulder)*side;
        const outerX=points[i].x+frame.nx*outer, outerZ=points[i].y+frame.nz*outer;
        const outerY=track.style==='akina' ? terrainHeightAt(outerX,outerZ) : 0;
        vertices.push(points[i].x+frame.nx*inner,heights[i],points[i].y+frame.nz*inner);
        vertices.push(outerX,outerY,outerZ);
      }
      for (let i=0;i<segmentTotal();i++) {
        const next=pathNext(i), a=i*2, b=next*2;
        indices.push(a,b,a+1,a+1,b,b+1);
      }
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
      geometry.setIndex(indices); geometry.computeVertexNormals();
      const material=mat(track.style==='akina' ? 0x4b5749 : track.style==='park' ? 0x4c504e : track.elevated ? 0x5b6355 : 0x656c64);
      material.side=THREE.DoubleSide; material.flatShading=false;
      material.polygonOffset=true; material.polygonOffsetFactor=-1; material.polygonOffsetUnits=-1;
      trackGroup.add(new THREE.Mesh(geometry,material));
    }
  }
  function addDashes() {
    const markings=mat(0xe8dfbd);
    for (let i=0;i<segmentTotal();i+=5) {
      // Leave the crossing clear so markings do not obscure one another.
      if (track.id==='figure' && (i<8 || Math.abs(i-segments/2)<8 || i>segments-8)) continue;
      const frame=trackFrame(i);
      const dash=new THREE.Mesh(new THREE.BoxGeometry(.8,.025,.10),markings);
      dash.position.set(points[i].x,heights[i]+.05,points[i].y);
      dash.rotation.y=Math.atan2(-frame.dz,frame.dx);
      trackGroup.add(dash);
    }
  }
  function addAkinaTerrain() {
    const minX=-track.bounds.x-40, maxX=track.bounds.x+40;
    const minZ=-track.bounds.z-40, maxZ=track.bounds.z+40;
    const cols=130, rows=120, vertices=[], indices=[];
    for (let row=0;row<=rows;row++) {
      const z=THREE.MathUtils.lerp(minZ,maxZ,row/rows);
      for (let col=0;col<=cols;col++) {
        const x=THREE.MathUtils.lerp(minX,maxX,col/cols);
        vertices.push(x,terrainHeightAt(x,z),z);
      }
    }
    for (let row=0;row<rows;row++) for (let col=0;col<cols;col++) {
      const a=row*(cols+1)+col, b=a+1, c=a+cols+1, d=c+1;
      indices.push(a,c,b,b,c,d);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    const material=mat(0x4a5a4a); material.flatShading=true;
    trackGroup.add(new THREE.Mesh(geometry,material));
  }
  function addAkinaGuardrails() {
    for (const side of [-1,1]) {
      addStrip(side*(track.halfWidth+.28),.10,.74,0xd6d3bf);
      addStrip(side*(track.halfWidth-.38),.24,.018,0x585b52);
    }
    const posts=[];
    for (let i=0;i<segmentTotal();i+=7) for (const side of [-1,1]) {
      const frame=trackFrame(i);
      posts.push({
        x:points[i].x+frame.nx*(track.halfWidth+.28)*side,
        y:heights[i]+.38,
        z:points[i].y+frame.nz*(track.halfWidth+.28)*side,
        yaw:Math.atan2(-frame.dz,frame.dx)
      });
    }
    const geometry=new THREE.BoxGeometry(.09,.76,.09);
    const material=mat(0x707468);
    const mesh=new THREE.InstancedMesh(geometry,material,posts.length);
    const dummy=new THREE.Object3D();
    posts.forEach((post,index)=>{ dummy.position.set(post.x,post.y,post.z); dummy.rotation.set(0,post.yaw,0); dummy.updateMatrix(); mesh.setMatrixAt(index,dummy.matrix); });
    mesh.instanceMatrix.needsUpdate=true; trackGroup.add(mesh);
  }
  function addAkinaRetainingWalls() {
    const items=[];
    for (let i=4;i<segmentTotal();i+=9) {
      const frame=trackFrame(i);
      const left={x:points[i].x+frame.nx*(track.halfWidth+18),z:points[i].y+frame.nz*(track.halfWidth+18)};
      const right={x:points[i].x-frame.nx*(track.halfWidth+18),z:points[i].y-frame.nz*(track.halfWidth+18)};
      const side=terrainHeightAt(left.x,left.z)>terrainHeightAt(right.x,right.z) ? -1 : 1;
      items.push({
        x:points[i].x+frame.nx*(track.halfWidth+.65)*side,
        y:heights[i]+.65,
        z:points[i].y+frame.nz*(track.halfWidth+.65)*side,
        yaw:Math.atan2(-frame.dz,frame.dx)
      });
    }
    const geometry=new THREE.BoxGeometry(.42,1.3,3.4);
    const material=mat(0x777a6c);
    const mesh=new THREE.InstancedMesh(geometry,material,items.length);
    const dummy=new THREE.Object3D();
    items.forEach((item,index)=>{ dummy.position.set(item.x,item.y,item.z); dummy.rotation.set(0,item.yaw+Math.PI/2,0); dummy.updateMatrix(); mesh.setMatrixAt(index,dummy.matrix); });
    mesh.instanceMatrix.needsUpdate=true; trackGroup.add(mesh);
  }
  function addAkinaTrees() {
    let treeSeed=0x51a7c3;
    const randomTree=()=>{ treeSeed=(Math.imul(treeSeed,1664525)+1013904223)>>>0; return treeSeed/4294967296; };
    const trees=[];
    for (let i=2;i<segmentTotal();i+=4) {
      const frame=trackFrame(i);
      for (const side of [-1,1]) {
        if (randomTree()<.20) continue;
        const offset=track.halfWidth+4.5+randomTree()*17;
        const x=points[i].x+frame.nx*offset*side;
        const z=points[i].y+frame.nz*offset*side;
        if (nearestSegment(x,z).distance<track.halfWidth+2.2) continue;
        trees.push({x,z,y:terrainHeightAt(x,z),scale:.75+randomTree()*.9,rotation:randomTree()*Math.PI*2});
      }
    }
    const trunkGeometry=new THREE.CylinderGeometry(.16,.27,2.8,5);
    const trunkMaterial=mat(0x4b342a);
    const canopyGeometry=new THREE.IcosahedronGeometry(1.55,0);
    const canopyMaterial=new THREE.MeshLambertMaterial({color:0xffffff,flatShading:true});
    const trunks=new THREE.InstancedMesh(trunkGeometry,trunkMaterial,trees.length);
    const canopies=new THREE.InstancedMesh(canopyGeometry,canopyMaterial,trees.length);
    const dummy=new THREE.Object3D(), color=new THREE.Color();
    trees.forEach((tree,index)=>{
      dummy.position.set(tree.x,tree.y+1.3*tree.scale,tree.z);
      dummy.rotation.set(0,tree.rotation,0); dummy.scale.setScalar(tree.scale); dummy.updateMatrix();
      trunks.setMatrixAt(index,dummy.matrix);
      dummy.position.set(tree.x,tree.y+3.15*tree.scale,tree.z);
      dummy.scale.set(tree.scale*1.05,tree.scale*.82,tree.scale*1.05); dummy.updateMatrix();
      canopies.setMatrixAt(index,dummy.matrix);
      color.setHex(index%7===0 ? 0x91a886 : index%5===0 ? 0xe6a0b3 : 0xf0b6c5);
      canopies.setColorAt(index,color);
    });
    trunks.instanceMatrix.needsUpdate=true; canopies.instanceMatrix.needsUpdate=true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate=true;
    trackGroup.add(trunks,canopies);
  }
  function addAkinaTorii() {
    const index=7, point=points[index], frame=trackFrame(index);
    const gate=new THREE.Group();
    gate.position.set(point.x,heights[index],point.y);
    gate.rotation.y=Math.atan2(-frame.dz,frame.dx);
    const red=mat(0xa64035);
    const box=(w,h,d,x,y,z)=>{ const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),red); mesh.position.set(x,y,z); gate.add(mesh); };
    for (const side of [-1,1]) box(.38,4.6,.38,0,2.3,side*(track.halfWidth+1.1));
    box(.44,.35,(track.halfWidth+1.45)*2,0,4.55,0);
    box(.32,.22,(track.halfWidth+1.0)*2,0,3.95,0);
    trackGroup.add(gate);
  }
  function addAkinaStartFinish() {
    const line=mat(0xf1efe0);
    for (const index of [2,track.finishIndex-2]) {
      if (index<1) continue;
      const frame=trackFrame(index);
      const bar=new THREE.Mesh(new THREE.BoxGeometry(track.halfWidth*2,.03,.48),line);
      bar.position.set(points[index].x,heights[index]+.045,points[index].y);
      bar.rotation.y=Math.atan2(-frame.dz,frame.dx)+Math.PI/2;
      trackGroup.add(bar);
    }
  }
  function addAkinaMarkings() {
    const paint=0xf3f0df;
    for (const side of [-1,1]) addStrip(side*(track.halfWidth-.18),.18,.035,paint);
    // Long white centre dashes are the classic Japanese mountain-road read.
    const material=mat(paint);
    for (let i=0;i<segmentTotal();i+=4) {
      const frame=trackFrame(i);
      const dash=new THREE.Mesh(new THREE.BoxGeometry(2.8,.025,.17),material);
      dash.position.set(points[i].x,heights[i]+.055,points[i].y);
      dash.rotation.y=Math.atan2(-frame.dz,frame.dx);
      trackGroup.add(dash);
    }
  }
  function addParkInfield() {
    const ringMaterial=mat(0xd3ad55);
    ringMaterial.side=THREE.DoubleSide;
    ringMaterial.polygonOffset=true; ringMaterial.polygonOffsetFactor=-1; ringMaterial.polygonOffsetUnits=-1;
    const ring=new THREE.Mesh(new THREE.RingGeometry(18,19,64),ringMaterial);
    ring.rotation.x=-Math.PI/2; ring.position.y=.025; trackGroup.add(ring);
    const inner=new THREE.Mesh(new THREE.RingGeometry(9,9.35,48),mat(0x5c625e));
    inner.rotation.x=-Math.PI/2; inner.position.y=.028; trackGroup.add(inner);
  }
  function addParkCurbs() {
    const zones=track.curbs || [];
    const groups=[[],[]];
    for (const zone of zones) {
      const start=Math.floor(zone.start*segments), end=Math.ceil(zone.end*segments);
      for (let i=start;i<end;i++) {
        const frame=trackFrame(i), side=zone.side, color=Math.floor((i-start)/2)%2;
        groups[color].push({i,side});
      }
    }
    const geometry=new THREE.BoxGeometry(.9,.085,1.18);
    const materials=[mat(0xe0b24d),mat(0x242a28)];
    groups.forEach((entries,color)=>{
      if (!entries.length) return;
      const mesh=new THREE.InstancedMesh(geometry,materials[color],entries.length);
      const dummy=new THREE.Object3D();
      entries.forEach(({i,side},index)=>{
        const frame=trackFrame(i);
        dummy.position.set(
          points[i].x+frame.nx*(track.halfWidth-.44)*side,
          heights[i]+.06,
          points[i].y+frame.nz*(track.halfWidth-.44)*side
        );
        dummy.rotation.set(0,Math.atan2(-frame.dz,frame.dx),0);
        dummy.updateMatrix(); mesh.setMatrixAt(index,dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate=true; trackGroup.add(mesh);
    });
  }
  function addParkStartFinish() {
    const index=2, frame=trackFrame(index), yaw=Math.atan2(-frame.dz,frame.dx);
    const paint=[mat(0xf1efe0),mat(0x2e3533)];
    for (let row=0;row<2;row++) for (let col=0;col<8;col++) {
      const tile=new THREE.Mesh(new THREE.BoxGeometry(track.halfWidth*2/8,.025,.55),paint[(row+col)%2]);
      const across=(col+.5)/8*2-1;
      tile.position.set(
        points[index].x+frame.nx*across*track.halfWidth+frame.dx*(row-.5)*.55,
        heights[index]+.045,
        points[index].y+frame.nz*across*track.halfWidth+frame.dz*(row-.5)*.55
      );
      tile.rotation.y=yaw+Math.PI/2; trackGroup.add(tile);
    }
    const postMaterial=mat(0x3c4443), beamMaterial=mat(0xd7a83f);
    const gantryIndex=0, gframe=trackFrame(gantryIndex), gy=heights[gantryIndex];
    for (const side of [-1,1]) {
      const post=new THREE.Mesh(new THREE.BoxGeometry(.28,5.2,.28),postMaterial);
      post.position.set(points[gantryIndex].x+gframe.nx*(track.halfWidth+1.1)*side,gy+2.6,points[gantryIndex].y+gframe.nz*(track.halfWidth+1.1)*side);
      trackGroup.add(post);
    }
    const beam=new THREE.Mesh(new THREE.BoxGeometry((track.halfWidth+1.8)*2,.55,.55),beamMaterial);
    beam.position.set(points[gantryIndex].x,gy+5.3,points[gantryIndex].y);
    beam.rotation.y=Math.atan2(-gframe.nz,gframe.nx); trackGroup.add(beam);
  }
  function addParkProps() {
    const box=(w,h,d,x,y,z,color,rotation=0)=>{
      const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat(color));
      mesh.position.set(x,y,z); mesh.rotation.y=rotation; trackGroup.add(mesh); return mesh;
    };
    const addContainer=(x,z,color,rotation=0,stacked=false)=>{
      box(7.2,2.7,3.1,x,1.35,z,color,rotation);
      // Dark corrugation bands and a door panel keep the boxes from reading as flat cubes.
      for (let i=-2;i<=2;i++) box(.22,2.2,.08,x+Math.cos(rotation)*i*1.25,1.35,z-Math.sin(rotation)*i*1.25,0x202524,rotation);
      box(1.35,2.25,.09,x-Math.cos(rotation)*3.55,1.3,z+Math.sin(rotation)*3.55,0x1d2221,rotation);
      if (stacked) {
        box(7.2,2.7,3.1,x,4.05,z,0x4b5557,rotation);
        box(1.35,2.25,.09,x-Math.cos(rotation)*3.55,4,z+Math.sin(rotation)*3.55,0x1d2221,rotation);
      }
    };
    const putOutside=(index,side,offset,fn)=>{
      const frame=trackFrame(index);
      const x=points[index].x+frame.nx*side*offset, z=points[index].y+frame.nz*side*offset;
      fn(x,z,surfaceHeightAt(x,z));
    };
    const addDrum=(x,z,color,y=0)=>{
      const drum=new THREE.Mesh(new THREE.CylinderGeometry(.36,.36,.92,10),mat(color));
      drum.position.set(x,y+.46,z); trackGroup.add(drum);
    };
    // Outer industrial yard: containers, warehouses, drums and concrete blocks.
    const containers=[[-170,55,0x355b68,.18,false],[-170,40,0x75483c,.18,true],[160,55,0x46574d,-.2,false],[160,30,0x6b583a,-.2,true],[105,92,0x3d4a55,.04,false],[-95,90,0x724b42,.05,false],[-10,-118,0x3f555e,0,true],[-150,-70,0x61523c,.1,false],[-150,80,0x355b68,.1,false],[150,80,0x4b5557,0,false],[100,80,0x75483c,.2,false],[-130,65,0x3f555e,-.15,false],[130,65,0x6b583a,.2,false]];
    for (const [x,z,color,rotation,stacked] of containers) addContainer(x,z,color,rotation,stacked);
    const warehouses=[[-181,18,26,7,13,0x3b4243],[179,4,24,8,14,0x444a48],[12,112,30,9,15,0x3c4344],[-12,-127,30,8,14,0x464c49]];
    for (const [x,z,w,h,d,color] of warehouses) {
      box(w,h,d,x,h/2,z,color);
      box(w*.72,1.7,.16,x,h*.62,z+d/2+.09,0x242b2d);
      box(w*.72,1.7,.16,x,h*.62,z-d/2-.09,0x242b2d);
    }
    const drumColors=[0xcf783f,0x3c6c88,0xcf783f];
    for (const [index,side] of [[100,-1],[260,1],[430,-1],[620,1]]) putOutside(index,side,track.halfWidth+4.5,(x,z,y)=>{
      addDrum(x,z,drumColors[index%3],y);
      addDrum(x+.85,z+.35,drumColors[(index+1)%3],y);
    });
    const tyreGeometry=new THREE.CylinderGeometry(.38,.38,.52,10);
    const tyreMaterial=mat(0x202422);
    const addTyreStack=(x,z,y,height=3)=>{
      for (let level=0;level<height;level++) {
        const tyre=new THREE.Mesh(tyreGeometry,tyreMaterial);
        tyre.position.set(x,y+.26+level*.54,z); trackGroup.add(tyre);
      }
    };
    for (const [index,side] of [[52,-1],[148,1],[275,-1],[392,1],[512,-1],[628,1]]) putOutside(index,side,track.halfWidth+4.2,(x,z,y)=>addTyreStack(x,z,y,2+(index%2)));
    const coneGeometry=new THREE.ConeGeometry(.2,.58,10);
    const coneMaterial=mat(0xde7d38);
    for (const [index,side] of [[112,1],[210,-1],[330,1],[455,-1],[585,1],[690,-1]]) {
      putOutside(index,side,track.halfWidth+1.1,(x,z,y)=>{
        const cone=new THREE.Mesh(coneGeometry,coneMaterial);
        cone.position.set(x,y+.29,z); trackGroup.add(cone);
      });
    }
    // Low concrete blocks and pallets on the paved outer apron.
    for (const [index,side] of [[70,1],[170,-1],[300,1],[410,-1],[540,1],[660,-1]]) putOutside(index,side,track.halfWidth+3.1,(x,z,y)=>{
      const rotation=Math.atan2(-trackFrame(index).dz,trackFrame(index).dx);
      box(2.8,.55,.8,x,y+.28,z,0x666b67,rotation);
      box(2.5,.16,1.05,x,y+.67,z,0x5b5f5c,rotation);
    });
    const poleMaterial=mat(0x666b67), lightMaterial=mat(0xf0c766);
    for (const [x,z] of [[-44,0],[44,0],[-30,-46],[0,15]]) {
      box(.22,8.5,.22,x,4.25,z,0x666b67);
      box(.7,.35,.7,x,8.55,z,0x3d4442);
      const lamp=new THREE.Mesh(new THREE.BoxGeometry(1.7,.22,.5),lightMaterial);
      lamp.position.set(x,8.35,z); trackGroup.add(lamp);
    }
  }
  function buildTrackVisuals() {
    if (track.style==='akina') {
      addAkinaTerrain();
      addStrip(0,track.halfWidth*2,0,0x4c4e49);
      addShoulders();
      addAkinaMarkings();
      addAkinaGuardrails();
      addAkinaRetainingWalls();
      addAkinaTrees();
      addAkinaTorii();
      addAkinaStartFinish();
      return;
    }
    if (track.style==='park') {
      addStrip(0,track.halfWidth*2,0,0x414844);
      addShoulders();
      for (const side of [-1,1]) addStrip(side*(track.halfWidth-.14),.18,.028,0xe8dfbd);
      addDashes();
      addParkInfield();
      addParkCurbs();
      addParkStartFinish();
      addParkProps();
      return;
    }
    if (track.elevated) {
      addStrip(0,track.halfWidth*2,0,0x756b5b);
      addShoulders();
      for (const side of [-1,1]) addStrip(side*(track.halfWidth-.14),.18,.028,0xe8dfbd);
      const jumpIndex=track.jumpIndex;
      if (jumpIndex!==null) {
        // Two painted bars and edge posts make the launch lip readable.
        const warning=mat(0xf0d98b);
        for (const back of [16,11]) {
          const index=(jumpIndex-back+segments)%segments, frame=trackFrame(index);
          const bar=new THREE.Mesh(new THREE.BoxGeometry(track.halfWidth*1.5,.025,.42),warning);
          bar.position.set(points[index].x,heights[index]+.055,points[index].y);
          bar.rotation.y=Math.atan2(-frame.dz,frame.dx)+Math.PI/2;
          trackGroup.add(bar);
        }
        const postMaterial=mat(0xd99a48);
        for (const side of [-1,1]) {
          const frame=trackFrame(jumpIndex), edge=track.halfWidth-.4;
          const post=new THREE.Mesh(new THREE.BoxGeometry(.22,1.1,.22),postMaterial);
          post.position.set(points[jumpIndex].x+frame.nx*edge*side,heights[jumpIndex]+.55,points[jumpIndex].y+frame.nz*edge*side);
          trackGroup.add(post);
        }
      }
    } else {
      for (const side of [-1,1]) addStrip(side*track.halfWidth,.2,.025,0xe8dfbd);
    }
    addDashes();
  }
  buildTrackVisuals();
  const car = gmVan(); applyRetroMaterials(car,resolution); scene.add(car);
  car.rotation.order='YXZ';
  // A soft blob shadow makes the jump readable by showing the ground under the RV.
  const shadowGroup=new THREE.Group(); scene.add(shadowGroup);
  const shadowMesh=new THREE.Mesh(
    new THREE.CircleGeometry(1,24),
    new THREE.MeshBasicMaterial({color:0x20251f,transparent:true,opacity:0,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2})
  );
  shadowMesh.rotation.x=-Math.PI/2; shadowMesh.scale.set(2.2,1.15,1);
  shadowGroup.add(shadowMesh); shadowGroup.visible=false;
  // World-space debug vectors: heading (gold) and travel (cyan).
  const debugGroup=new THREE.Group(); scene.add(debugGroup);
  const facingArrow=new THREE.ArrowHelper(new THREE.Vector3(1,0,0),new THREE.Vector3(),8,0xf1c85b,1.5,.7);
  const travelArrow=new THREE.ArrowHelper(new THREE.Vector3(1,0,0),new THREE.Vector3(),8,0x7ed4cf,1.5,.7);
  debugGroup.add(facingArrow,travelArrow);
  let vectorsVisible=true;
  const vectorsButton=section.querySelector('.drive-vectors');
  function setVectors(enabled) {
    vectorsVisible=enabled;
    debugGroup.visible=enabled;
    if (vectorsButton) { vectorsButton.setAttribute('aria-pressed',String(enabled)); vectorsButton.textContent=enabled ? 'VECTORS ON' : 'VECTORS OFF'; }
  }
  if (vectorsButton) vectorsButton.addEventListener('click',()=>setVectors(!vectorsVisible));
  const frontWheels = [];
  car.traverse(part => { if (part.userData.steeringWheel) frontWheels.push(part); });
  const smokeGeometry = new THREE.SphereGeometry(.22,6,4), smoke = [];
  let smokeTimer=0;
  function puff() {
    car.updateMatrixWorld();
    for (const side of [-1,1]) {
      const material = new THREE.MeshLambertMaterial({color:0xe5e1d3,transparent:true,opacity:.65,depthWrite:false,flatShading:true});
      const particle = new THREE.Mesh(smokeGeometry,material);
      particle.position.copy(car.localToWorld(new THREE.Vector3(-1.22,.35,side*.9)));
      scene.add(particle); smoke.push({particle,age:0});
    }
  }
  const skidGeometry = new THREE.BoxGeometry(.18,.015,.5);
  const skidMaterial = new THREE.MeshBasicMaterial({color:0x30342f,transparent:true,opacity:.42,depthWrite:false});
  const skidMarks = new THREE.InstancedMesh(skidGeometry,skidMaterial,240);
  skidMarks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  skidMarks.count=0; scene.add(skidMarks);
  const skidDummy = new THREE.Object3D(), skidPosition = new THREE.Vector3();
  let skidIndex=0, skidTimer=0;
  function addSkid() {
    car.updateMatrixWorld();
    for (const side of [-1,1]) {
      skidPosition.copy(car.localToWorld(new THREE.Vector3(-1.22,.03,side*.84)));
      skidDummy.position.copy(skidPosition);
      skidDummy.rotation.set(0,heading+Math.PI/2,0);
      skidDummy.updateMatrix();
      skidMarks.setMatrixAt(skidIndex%240,skidDummy.matrix);
      skidIndex++;
    }
    skidMarks.count=Math.min(240,skidIndex);
    skidMarks.instanceMatrix.needsUpdate=true;
  }
  const keys = new Set(), aiKeys = new Set(), velocity = new THREE.Vector2(), cameraDirection = new THREE.Vector2();
  const aiButton = section.querySelector('.drive-ai');
  const indicators = Object.fromEntries([...section.querySelectorAll('[data-key]')].map(element => [element.dataset.key,element]));
  let aiEnabled=false, pathIndex=0;
  let baselinePolicy={...(track.id==='akina' ? akinaPolicy : track.id==='playground' ? playgroundPolicy : defaultPolicy)};
  let policy={...baselinePolicy}, bestPolicy={...baselinePolicy}, bestScore=-Infinity;
  let trial=1, trialTime=0, trialProgress=0, trialSlide=0, trialOffCourse=0, seed=options.trainingSeed ?? 7249;
  let trialDriftAngle=0, trialDriftSpeed=0, trialSpeedSum=0, trialSpeedTime=0, trialLowSpeed=0, trialRail=0, trialRailEvents=0, trialSpin=0;
  let trialCornerDriftDistance=0, trialCornerDriftTime=0, trialCornerDriftSpeed=0, trialCornerDriftAngle=0;
  let trialCornerBandDistance=0, trialCornerBandTime=0, trialCornerBandSpeed=0, trialAngleMiss=0, trialMaxSpeed=0;
  const trialSeconds = options.trialSeconds ?? 60;
  function random() { seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; }
  function clearTrial() { trialTime=0; trialProgress=0; trialSlide=0; trialOffCourse=0; trialDriftAngle=0; trialDriftSpeed=0; trialSpeedSum=0; trialSpeedTime=0; trialLowSpeed=0; trialRail=0; trialRailEvents=0; trialSpin=0; trialCornerDriftDistance=0; trialCornerDriftTime=0; trialCornerDriftSpeed=0; trialCornerDriftAngle=0; trialCornerBandDistance=0; trialCornerBandTime=0; trialCornerBandSpeed=0; trialAngleMiss=0; trialMaxSpeed=0; }
  let heading=0, yawRate=0, steerAngle=0, handbrakeBlend=0, driftEntryTimer=0;
  let previousSpace=false, previousAssist=false, wasDrifting=false, driftPeak=0, driftExitCooldown=0, driftImpulse=0;
  let roll=0, rollVelocity=0, pitch=0, pitchVelocity=0;
  const cameraLook=new THREE.Vector3(0,1,0);
  let cameraSway=0, cameraRoll=0;
  let longAccel=0, latAccel=0, slideAngle=0, signedSlide=0, drifting=false, offCourse=false, elapsed=0;
  let previous=null, accumulator=0, padSteer=0, padThrottle=0, padDrift=false;
  const driftAssist=createDriftAssistState();
  let driftIntent=null, driftForces=null, boundsHit=0;
  let aiTargetSpeed=0, aiWantDrift=false, lastThrottle=0, lastSteerInput=0, audio=null;
  let simX=0, simZ=0, previousX=0, previousZ=0, previousHeading=0;
  let carY=0, simY=0, previousY=0, verticalVelocity=0, airborne=false, groundPitch=0, jumpCooldown=0, lastRouteIndex=0, barrierHit=0, barrierContact=false, curbHit=0;
  let finished=false, started=false, finishTime=0, bestFinishTimes={}, mapProjection=null;
  function nearestSegment(x,z) {
    let nearest=Infinity, bestIndex=0, bestS=0, bestHeight=0;
    let bestNormalX=0, bestNormalZ=0, bestPointX=0, bestPointZ=0;
    for (let i=0;i<segmentTotal();i++) {
      const next=pathNext(i);
      const ax=points[i].x, az=points[i].y;
      const bx=points[next].x, bz=points[next].y;
      const vx=bx-ax, vz=bz-az;
      const lengthSquared=vx*vx+vz*vz || 1;
      const s=THREE.MathUtils.clamp(((x-ax)*vx+(z-az)*vz)/lengthSquared,0,1);
      const px=ax+vx*s, pz=az+vz*s;
      const distance=(x-px)**2+(z-pz)**2;
      if (distance<nearest) {
        nearest=distance; bestIndex=i; bestS=s;
        bestHeight=heights[i]+(heights[next]-heights[i])*s;
        const inverseLength=1/Math.sqrt(lengthSquared);
        bestNormalX=-vz*inverseLength; bestNormalZ=vx*inverseLength;
        bestPointX=px; bestPointZ=pz;
      }
    }
    return {
      distance:Math.sqrt(nearest),index:bestIndex,s:bestS,height:bestHeight,
      normalX:bestNormalX,normalZ:bestNormalZ,pointX:bestPointX,pointZ:bestPointZ,
      lateral:(x-bestPointX)*bestNormalX+(z-bestPointZ)*bestNormalZ
    };
  }
  function surfaceHeightAt(x,z,knownNearest) {
    if (!track.elevated) return 0;
    const nearest=knownNearest || nearestSegment(x,z);
    const shoulder=track.shoulder || 3;
    if (nearest.distance>track.halfWidth+shoulder) {
      return track.style==='akina' ? terrainHeightAt(x,z,nearest) : 0;
    }
    const centerHeight=nearest.height ?? heights[nearest.index] ?? 0;
    if (nearest.distance<=track.halfWidth) return centerHeight;
    const blend=(nearest.distance-track.halfWidth)/shoulder;
    const outerHeight=track.style==='akina' ? terrainHeightAt(x,z,nearest) : 0;
    return centerHeight+(outerHeight-centerHeight)*smooth01(blend);
  }
  function surfacePitchAt(x,z,forward) {
    if (!track.elevated || airborne) return 0;
    const sample=1.1;
    const ahead=surfaceHeightAt(x+forward.x*sample,z+forward.y*sample);
    const behind=surfaceHeightAt(x-forward.x*sample,z-forward.y*sample);
    return Math.atan2(ahead-behind,sample*2);
  }
  function formatTime(seconds) {
    const whole=Math.max(0,Math.floor(seconds));
    return `${Math.floor(whole/60)}:${String(whole%60).padStart(2,'0')}.${Math.floor((seconds-Math.floor(seconds))*10)}`;
  }
  function updateMapProjection() {
    if (!track.map) { mapProjection=null; return; }
    let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    for (const point of points) {
      minX=Math.min(minX,point.x); maxX=Math.max(maxX,point.x);
      minZ=Math.min(minZ,point.y); maxZ=Math.max(maxZ,point.y);
    }
    const padding=14, width=mapCanvas?.width ?? 220, height=mapCanvas?.height ?? 170;
    const scale=Math.min((width-padding*2)/Math.max(1,maxX-minX),(height-padding*2)/Math.max(1,maxZ-minZ));
    const offsetX=(width-(maxX-minX)*scale)/2;
    const offsetY=(height-(maxZ-minZ)*scale)/2;
    mapProjection={minX,minZ,scale,offsetX,offsetY,width,height};
  }
  function drawMap() {
    if (!mapContext || !track.map || !mapProjection) {
      if (mapWrap) mapWrap.hidden=true;
      return;
    }
    if (mapWrap) mapWrap.hidden=false;
    const {minX,minZ,scale,offsetX,offsetY,width,height}=mapProjection;
    const toX=x=>(x-minX)*scale+offsetX;
    const toY=z=>(z-minZ)*scale+offsetY;
    const context=mapContext;
    context.setTransform(1,0,0,1,0,0);
    context.clearRect(0,0,width,height);
    const background=context.createLinearGradient(0,0,0,height);
    background.addColorStop(0,'#2a3b31'); background.addColorStop(.55,'#24332a'); background.addColorStop(1,'#18231c');
    context.fillStyle=background; context.fillRect(0,0,width,height);
    // Faint contour bands make the small map read as a mountain rather than a diagram.
    context.strokeStyle='rgba(213,225,205,.075)'; context.lineWidth=1;
    for (let row=0;row<7;row++) {
      context.beginPath();
      const base=18+row*23;
      for (let x=0;x<=width;x+=8) {
        const y=base+Math.sin(x*.033+row*1.9)*4+Math.cos(x*.014+row*.7)*2.5;
        if (x===0) context.moveTo(x,y); else context.lineTo(x,y);
      }
      context.stroke();
    }
    context.strokeStyle='rgba(235,230,214,.28)'; context.lineWidth=1; context.strokeRect(4.5,4.5,width-9,height-9);
    const routePath=(last=points.length-1)=>{ context.beginPath(); for (let i=0;i<=last;i++) { const point=points[i]; if (i===0) context.moveTo(toX(point.x),toY(point.y)); else context.lineTo(toX(point.x),toY(point.y)); } };
    context.lineJoin='round'; context.lineCap='round';
    routePath(); context.strokeStyle='rgba(10,18,13,.75)'; context.lineWidth=8; context.stroke();
    routePath(); context.strokeStyle='#eee8d4'; context.lineWidth=4; context.stroke();
    const progressIndex=finished ? points.length-1 : THREE.MathUtils.clamp(lastRouteIndex,0,points.length-1);
    if (progressIndex>0) { routePath(progressIndex); context.strokeStyle='#e8b85f'; context.lineWidth=2; context.stroke(); }
    const start=points[0], finish=points[track.finishIndex];
    const sx=toX(start.x), sy=toY(start.y), fx=toX(finish.x), fy=toY(finish.y);
    context.font='700 7px "DM Sans", sans-serif'; context.textAlign='left';
    context.fillStyle='#9ed09b'; context.beginPath(); context.arc(sx,sy,4,0,Math.PI*2); context.fill();
    context.fillStyle='#c8dfc3'; context.fillText('LAKE HARUNA',sx+7,sy-5);
    context.fillStyle='#a9b8a1'; context.fillText('118m',sx+7,sy+7);
    context.fillStyle='#d8796c'; context.beginPath(); context.arc(fx,fy,4,0,Math.PI*2); context.fill();
    context.textAlign='right'; context.fillStyle='#e3b1a7'; context.fillText('IKAHO FINISH',fx-7,fy-5);
    context.fillStyle='#a9b8a1'; context.fillText('0m',fx-7,fy+7);
    const hairpin=points[Math.floor(segments*.30)];
    context.textAlign='left'; context.fillStyle='rgba(238,232,212,.82)'; context.font='700 6px "DM Sans", sans-serif'; context.fillText('HAIRPINS',toX(hairpin.x)+8,toY(hairpin.y)-7);
    // Compass.
    context.textAlign='center'; context.fillStyle='#d9d4c2'; context.fillText('N',width-14,17);
    context.strokeStyle='#d9d4c2'; context.lineWidth=1; context.beginPath(); context.moveTo(width-14,21); context.lineTo(width-14,31); context.moveTo(width-14,21); context.lineTo(width-18,26); context.moveTo(width-14,21); context.lineTo(width-10,26); context.stroke();
    const carX=toX(car.position.x), carYMap=toY(car.position.z);
    context.save(); context.translate(carX,carYMap); context.rotate(-heading);
    context.fillStyle='#f1c85b'; context.beginPath(); context.moveTo(6,0); context.lineTo(-4,3.5); context.lineTo(-4,-3.5); context.closePath(); context.fill();
    context.restore();
    if (mapTime) mapTime.textContent=finished ? formatTime(finishTime) : formatTime(elapsed);
    if (mapProgress) mapProgress.textContent=finished ? 'FINISH' : `${Math.round(100*lastRouteIndex/Math.max(1,segments-1))}%`;
  }
  function applyTrackStyle() {
    if (track.style==='akina') {
      scene.background.set(0x8d9990);
      scene.fog=new THREE.Fog(0x9aa69a,180,850);
      ground.material.color.set(0x4f5b4c);
      sun.color.set(0xf2ead6); sun.intensity=2.1;
    } else if (track.style==='park') {
      scene.fog=null;
      scene.background.set(0x667174);
      ground.material.color.set(0x4e5352);
      sun.color.set(0xffe1ad); sun.intensity=2.4;
    } else {
      scene.fog=null;
      scene.background.set(0x838b80);
      ground.material.color.set(0x656c64);
      sun.color.set(0xfff6dd); sun.intensity=2.5;
    }
    updateMapProjection();
  }
  function reset() {
    const spawn=track.spawn;
    carY=heights[0] || 0;
    car.position.set(spawn.x,carY,spawn.y); heading=track.spawnHeading; yawRate=0; steerAngle=0; handbrakeBlend=0; driftEntryTimer=0;
    simX=spawn.x; simZ=spawn.y; simY=carY; previousX=spawn.x; previousZ=spawn.y; previousY=carY; previousHeading=heading;
    verticalVelocity=0; airborne=false; groundPitch=0; jumpCooldown=0; lastRouteIndex=0;
    elapsed=0; finished=false; started=false; finishTime=0; barrierHit=0; barrierContact=false; curbHit=0;
    shadowGroup.visible=false; shadowMesh.material.opacity=0;
    debugGroup.visible=vectorsVisible;
    previousSpace=false; previousAssist=false; wasDrifting=false; driftPeak=0; driftExitCooldown=0; driftImpulse=0;
    resetDriftAssist(driftAssist); driftIntent=null; driftForces=null; boundsHit=0;
    roll=0; rollVelocity=0; pitch=0; pitchVelocity=0; longAccel=0; latAccel=0; slideAngle=0; signedSlide=0; drifting=false; offCourse=false;
    velocity.set(0,0); car.rotation.set(0,heading,0);
    cameraDirection.set(Math.cos(heading),-Math.sin(heading));
    cameraSway=0; cameraRoll=0;
    pathIndex=0; aiKeys.clear();
    camera.position.set(spawn.x-Math.cos(heading)*11,carY+8,spawn.y+Math.sin(heading)*11); cameraLook.set(spawn.x,carY+1.2,spawn.y); camera.lookAt(cameraLook);
    for (const {particle} of smoke) { scene.remove(particle); particle.material.dispose(); } smoke.length=0;
    skidIndex=0; skidMarks.count=0; skidTimer=0;
    if (speedoNumber) speedoNumber.textContent='0';
    if (speedoFill) speedoFill.setAttribute('stroke-dasharray','0 302');
    if (driftNumber) driftNumber.textContent='0';
    if (driftFill) driftFill.style.width='0%';
    if (driftSide) driftSide.textContent='';
    if (driftState) driftState.textContent='GRIP';
    status.textContent=`${track.label} reset. Click the course to drive.`;
    updateTrackButtons();
    drawMap();
  }
  function disposeTrackVisuals() {
    trackGroup.traverse(child => {
      child.geometry?.dispose();
      if (Array.isArray(child.material)) child.material.forEach(material => material.dispose());
      else child.material?.dispose();
    });
    for (const child of [...trackGroup.children]) trackGroup.remove(child);
  }
  function updateTrackButtons() {
    for (const button of trackButtons) button.setAttribute('aria-pressed',String(button.dataset?.track===track.id));
  }
  function switchTrack(id) {
    if (!TRACK_DEFS[id]) return;
    disposeTrackVisuals();
    track=makeTrack(id);
    points=track.points; segments=track.segments; heights=track.heights;
    baselinePolicy={...(track.id==='akina' ? akinaPolicy : track.id==='playground' ? playgroundPolicy : defaultPolicy)};
    policy={...baselinePolicy}; bestPolicy={...baselinePolicy}; bestScore=-Infinity;
    applyTrackStyle();
    buildTrackVisuals();
    updateTrackButtons();
    clearTrial(); reset();
  }
  applyTrackStyle();
  reset();
  function ensureAudio() {
    const AudioCtor=globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audio) {
      const context=new AudioCtor();
      const engine=context.createOscillator(); engine.type='sawtooth'; engine.frequency.value=42;
      const engineGain=context.createGain(); engineGain.gain.value=0;
      engine.connect(engineGain).connect(context.destination); engine.start();
      const buffer=context.createBuffer(1,context.sampleRate,context.sampleRate);
      const samples=buffer.getChannelData(0);
      for (let i=0;i<samples.length;i++) samples[i]=Math.random()*2-1;
      const noise=context.createBufferSource(); noise.buffer=buffer; noise.loop=true;
      const filter=context.createBiquadFilter(); filter.type='bandpass'; filter.frequency.value=1000; filter.Q.value=.7;
      const tyreGain=context.createGain(); tyreGain.gain.value=0;
      noise.connect(filter).connect(tyreGain).connect(context.destination); noise.start();
      audio={context,engine,engineGain,filter,tyreGain};
    }
    if (audio.context.state==='suspended') audio.context.resume();
    return audio;
  }
  canvas.addEventListener('pointerdown', () => { canvas.focus(); ensureAudio(); });
  canvas.addEventListener('keydown', event => {
    const key=event.key.toLowerCase();
    if (['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright',' ','r','t','v'].includes(key)) {
      event.preventDefault(); event.stopPropagation();
      ensureAudio();
      if (key === 'r') { if (!event.repeat) reset(); }
      else if (key === 't') {
        if (!event.repeat) {
          const nextIndex=(TRACK_ORDER.indexOf(track.id)+1)%TRACK_ORDER.length;
          switchTrack(TRACK_ORDER[nextIndex]);
        }
      }
      else if (key === 'v') { if (!event.repeat) setVectors(!vectorsVisible); }
      else {
        // Only real driving input hands control back from the AI. Command and
        // visualisation keys (R, T, V) must not stop the demonstration.
        if (aiEnabled) setAI(false);
        keys.add(key);
      }
    }
  });
  canvas.addEventListener('keyup', event => { keys.delete(event.key.toLowerCase()); });
  canvas.addEventListener('blur', () => {
    keys.clear();
    if (Math.abs(padSteer)<=.05 && Math.abs(padThrottle)<=.05 && !padDrift) releaseDriftAssist(driftAssist);
  });
  section.querySelector('.drive-reset').addEventListener('click', () => { clearTrial(); reset(); });
  for (const button of trackButtons) button.addEventListener('click', () => { if (button.dataset?.track) { keys.clear(); switchTrack(button.dataset.track); canvas.focus(); } });
  function setAI(enabled) {
    aiEnabled=enabled; keys.clear(); aiKeys.clear();
    resetDriftAssist(driftAssist); driftIntent=null; driftForces=null; boundsHit=0;
    if (!enabled) {
      // Taking over a moving AI car preserves position and velocity, but not
      // AI handbrake/yaw transients or an inherited drift target.
      handbrakeBlend=0; driftEntryTimer=0; driftImpulse=0;
      previousSpace=false; previousAssist=false; wasDrifting=false;
      driftPeak=0; driftExitCooldown=0;
    }
    aiButton.setAttribute('aria-pressed',String(enabled));
    aiButton.textContent=enabled ? 'TAKE CONTROL' : 'WATCH AI DRIVE';
    if (enabled) { policy={...baselinePolicy}; bestPolicy={...baselinePolicy}; bestScore=-Infinity; trial=1; seed=options.trainingSeed ?? 7249; clearTrial(); reset(); }
    else { status.textContent='You have control. Click the course and use WASD, Space or brake to drift.'; canvas.focus(); }
  }
  aiButton.addEventListener('click', () => setAI(!aiEnabled));
  function finishTrial(failed=false,completed=false) {
    // Closed courses reward progress and controlled slides. The Akina
    // point-to-point run rewards finishing and then rewards a lower time.
    let score;
    const driftSeconds=Math.max(.01,trialSlide);
    const driftAngleAverage=trialDriftAngle/driftSeconds;
    const driftSpeedAverage=trialDriftSpeed/driftSeconds;
    const movingAverage=trialSpeedSum/Math.max(.01,trialSpeedTime);
    const cornerSpeed=trialCornerDriftSpeed/Math.max(.01,trialCornerDriftTime);
    let bandSpeed=0;
    if (!track.closed) {
      score=completed
        ? 1200-finishTime*4+driftAngleAverage*35+driftSpeedAverage*3+movingAverage*4-trialLowSpeed*12-trialRail*30-trialRailEvents*500-trialSpin*40-trialOffCourse*20
        : trialProgress*.2+driftAngleAverage*20+driftSpeedAverage*2+movingAverage*3-trialLowSpeed*12-trialRail*30-trialRailEvents*500-trialSpin*40-trialOffCourse*20-400-(failed ? 60 : 0);
    } else if (track.id==='playground') {
      bandSpeed=trialCornerBandSpeed/Math.max(.01,trialCornerBandTime);
      score=trialProgress*.03
        +trialCornerBandDistance*8
        +trialCornerBandTime*20
        +bandSpeed*15
        +trialCornerDriftDistance*2
        +movingAverage*4
        +trialMaxSpeed*5
        -trialAngleMiss*6
        -trialLowSpeed*25
        -trialOffCourse*15
        -trialSpin*60
        -trialRail*30-trialRailEvents*500
        -(failed ? 100 : 0);
    } else {
      score=trialProgress*.18+trialSlide*1.1-trialOffCourse*1.8-trialRail*30-trialRailEvents*500-(failed ? 60 : 0);
    }
    if (score>bestScore) { bestScore=score; bestPolicy={...policy}; }
    options.onTrial?.({trial,score,policy:{...policy},bestScore,bestPolicy:{...bestPolicy},duration:trialTime,progress:trialProgress,slideSeconds:trialSlide,offCourseSeconds:trialOffCourse,failed,completed,finishTime,driftAngleAverage,driftSpeedAverage,movingAverage,lowSpeedSeconds:trialLowSpeed,railSeconds:trialRail,railEvents:trialRailEvents,spinSeconds:trialSpin,cornerDriftDistance:trialCornerDriftDistance,cornerDriftSeconds:trialCornerDriftTime,cornerDriftSpeed:cornerSpeed,cornerDriftAngle:trialCornerDriftAngle/Math.max(.01,trialCornerDriftTime),bandDistance:trialCornerBandDistance,bandSeconds:trialCornerBandTime,bandSpeed:bandSpeed,angleMiss:trialAngleMiss,maxSpeed:trialMaxSpeed});
    trial++;
    // Keep returning to the champion; periodically retest it unchanged.
    policy={...bestPolicy};
    if (trial%6!==0) {
      const vary=(key,amount,min,max) => { policy[key]=THREE.MathUtils.clamp(policy[key]+(random()*2-1)*amount,min,max); };
      vary('lookahead',.3,.8,2.2); vary('wide',.8,1,5); vary('angle',.2,.1,.8);
      vary('yaw',.25,.25,1.5); vary('speed',1.6,11,20);
      if (track.style==='akina') vary('pace',.08,.85,1.25);
    }
    clearTrial(); reset();
  }
  function driveAI(dt) {
    aiKeys.clear();
    if (finished) {
      if (options.learning) { finishTrial(false,true); return; }
      if (velocity.length()>1.2) aiKeys.add('s');
      return;
    }
    // Follow successive points in order, so the crossing cannot switch loops.
    let best=Infinity, bestOffset=0;
    for (let offset=0;offset<=18;offset++) {
      const index=track.closed ? (pathIndex+offset)%segments : Math.min(segments-1,pathIndex+offset);
      const point=points[index];
      const distance=(point.x-car.position.x)**2+(point.y-car.position.z)**2;
      if (distance<best) { best=distance; bestOffset=offset; }
    }
    pathIndex=track.closed ? (pathIndex+bestOffset)%segments : Math.min(segments-1,pathIndex+bestOffset);
    if (options.learning) {
      trialTime+=dt;
      if (best<100) trialProgress+=bestOffset;
      else trialOffCourse+=dt;
      const testSpeed=velocity.length();
      const travelHeading=testSpeed>.5 ? Math.atan2(-velocity.y,velocity.x) : heading;
      const testSlide=Math.abs(Math.atan2(Math.sin(heading-travelHeading),Math.cos(heading-travelHeading)));
      if (testSpeed>2) { trialSpeedSum+=testSpeed*dt; trialSpeedTime+=dt; }
      trialMaxSpeed=Math.max(trialMaxSpeed,testSpeed);
      if (trialTime>3 && testSpeed<4 && !finished) trialLowSpeed+=dt;
      if (best<100 && testSpeed>8 && testSlide>.2 && testSlide<1.25) { trialSlide+=dt; trialDriftAngle+=testSlide*dt; trialDriftSpeed+=testSpeed*dt; }
      if (testSlide>1.2) trialSpin+=dt;
      if (trialTime>=trialSeconds || best>400) { finishTrial(best>400); return; }
    } else if (best>400) { reset(); return; }
    const akina=track.style==='akina', park=track.style==='park';
    const lookahead=akina
      ? Math.max(4,Math.min(15,Math.round(3+velocity.length()*.35+(policy.lookahead-2.2)*3)))
      : park
        ? Math.max(8,Math.min(18,Math.round(2.5+velocity.length()*.32)))
        : Math.max(12,Math.min(30,Math.round(velocity.length()*policy.lookahead)));
    const target=pathPoint(pathIndex+lookahead);
    const next=pathPoint(pathIndex+16), further=pathPoint(pathIndex+(akina ? 20 : 30));
    const direction1=Math.atan2(-(next.y-car.position.z),next.x-car.position.x);
    const direction2=Math.atan2(-(further.y-next.y),further.x-next.x);
    const signedCurve=Math.atan2(Math.sin(direction2-direction1),Math.cos(direction2-direction1));
    const curve=Math.abs(signedCurve), speed=velocity.length();
    // Aim toward the outside of approaching bends for a wider drift line.
    const tangent=further.clone().sub(next).normalize();
    const wideOffset=akina
      ? THREE.MathUtils.clamp(curve*1.1,0,policy.wide*.35)*Math.sign(signedCurve)
      : park
        ? THREE.MathUtils.clamp(curve*2,0,policy.wide*.5)*Math.sign(signedCurve)
        : THREE.MathUtils.clamp(curve*4,0,policy.wide)*Math.sign(signedCurve);
    const wideTarget=target.clone().add(new THREE.Vector2(-tangent.y,tangent.x).multiplyScalar(wideOffset));
    const desired=Math.atan2(-(wideTarget.y-car.position.z),wideTarget.x-car.position.x);
    // Aim the nose into the corner while the velocity follows the route;
    // opposing steering then catches the yaw as the desired angle is reached.
    const velocityHeading=speed>.5 ? Math.atan2(-velocity.y,velocity.x) : heading;
    const slide=Math.abs(Math.atan2(Math.sin(heading-velocityHeading),Math.cos(heading-velocityHeading)));
    const wantDrift=speed>11 && curve>(park ? .32 : .5) && slide<.85;
    aiWantDrift=wantDrift;
    if (options.learning && track.id==='playground' && !finished && best<100 && speed>6 && slide>.15 && slide<1.25 && Math.abs(signedCurve)>.12) {
      trialCornerDriftDistance+=speed*dt;
      trialCornerDriftTime+=dt;
      trialCornerDriftSpeed+=speed*dt;
      trialCornerDriftAngle+=slide*dt;
      const angleDegrees=slide*180/Math.PI;
      if (angleDegrees>=40 && angleDegrees<=60) {
        trialCornerBandDistance+=speed*dt;
        trialCornerBandTime+=dt;
        trialCornerBandSpeed+=speed*dt;
      } else {
        trialAngleMiss+=(angleDegrees<40 ? 40-angleDegrees : angleDegrees-60)*dt;
      }
    }
    const angleTarget=wantDrift ? Math.sign(signedCurve)*Math.min(akina ? .28 : track.style==='ridge' ? .17 : park ? .46 : .3,Math.max(policy.angle,curve*(akina ? 1.2 : 1.4))) : 0;
    const aim=desired+angleTarget;
    const error=Math.atan2(Math.sin(aim-heading),Math.cos(aim-heading));
    const correction=error-yawRate*policy.yaw;
    if (correction>(akina ? .045 : park ? .055 : .07)) aiKeys.add('a');
    if (correction<-(akina ? .045 : park ? .055 : .07)) aiKeys.add('d');
    if (wantDrift && slide<(park ? .5 : .7)) aiKeys.add(' ');
    const jumpAhead=track.jumpIndex===null ? Infinity : (track.jumpIndex-pathIndex+segments)%segments;
    const jumpSpeed=track.jumpIndex!==null && jumpAhead<20 ? 13.5 : Infinity;
    const pace=akina ? THREE.MathUtils.clamp(policy.pace ?? 1,.85,1.25) : 1;
    // Do not cap the AI below the car's terminal speed when the next stretch
    // is genuinely clear. Near a bend it keeps a handling-speed target instead
    // of the old fixed 28 m/s straight cap, so it carries as much speed as the
    // current line allows.
    let clearStraight=!park;
    if (park) {
      clearStraight=true;
      for (let ahead=10;ahead<=50;ahead+=8) {
        const a=pathPoint(pathIndex+ahead-8), b=pathPoint(pathIndex+ahead), c=pathPoint(pathIndex+ahead+8);
        const leg1=Math.atan2(-(b.y-a.y),b.x-a.x), leg2=Math.atan2(-(c.y-b.y),c.x-b.x);
        const bend=Math.abs(Math.atan2(Math.sin(leg2-leg1),Math.cos(leg2-leg1)));
        if (bend>.06) { clearStraight=false; break; }
      }
    }
    const targetSpeed=Math.min(jumpSpeed,
      (curve>.7 ? (akina ? 14 : park ? 13.5 : track.elevated ? 14 : 14)
        : wantDrift ? (akina ? Math.min(policy.speed*.8,15.5) : park ? Math.min(policy.speed+4,24) : track.elevated ? Math.min(policy.speed+3,20) : Math.min(policy.speed+2,20))
        : (curve>.3 ? (akina ? 16.5 : park ? 19 : track.elevated ? 19 : 19) : (park ? (clearStraight ? V.hardMaxSpeed : 29) : (akina ? V.hardMaxSpeed : track.elevated ? 26 : 28))))*pace);
    aiTargetSpeed=targetSpeed;
    if (speed>targetSpeed+2.5) aiKeys.add('s');
    else if (slide<1 && speed<targetSpeed-.5) aiKeys.add('w');
  }
  function routeDistance(x,z) {
    return nearestSegment(x,z).distance;
  }
  function pollGamepad() {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const pads=navigator.getGamepads();
    const pad=pads && Array.from(pads).find(candidate => candidate && candidate.connected);
    if (!pad) { padSteer=0; padThrottle=0; padDrift=false; return; }
    const axis=pad.axes && pad.axes[0] || 0;
    padSteer=Math.abs(axis)>.08 ? -axis : 0;
    // Standard gamepad: RT is button 7, LT is button 6, A/B drift.
    const rt=pad.buttons?.[7]?.value || 0, lt=pad.buttons?.[6]?.value || 0;
    padThrottle=Math.abs(rt-lt)>.05 ? rt-lt : 0;
    padDrift=Boolean(pad.buttons?.[0]?.pressed || pad.buttons?.[1]?.pressed);
  }
  function simulate(dt) {
    if (dt<=0) return;
    car.position.x=simX; car.position.y=simY; car.position.z=simZ; car.rotation.y=heading;
    previousX=simX; previousY=simY; previousZ=simZ; previousHeading=heading;
    if (aiEnabled) driveAI(dt);
    const input=aiEnabled ? aiKeys : keys;
    let throttle=Number(input.has('w') || input.has('arrowup'))-Number(input.has('s') || input.has('arrowdown'));
    let steerInput=Number(input.has('a') || input.has('arrowleft'))-Number(input.has('d') || input.has('arrowright'));
    if (!aiEnabled) {
      if (Math.abs(padSteer)>.05) steerInput=padSteer;
      if (Math.abs(padThrottle)>.05) throttle=padThrottle;
    }
    const speed=velocity.length();
    if (!started && (Math.abs(throttle)>.05 || Math.abs(steerInput)>.05 || speed>.5)) started=true;
    if (started) elapsed+=dt;
    lastThrottle=throttle; lastSteerInput=steerInput;
    const forward = new THREE.Vector2(Math.cos(heading),-Math.sin(heading));
    const right = new THREE.Vector2(Math.sin(heading),Math.cos(heading));
    const vLong=velocity.dot(forward), vLat=velocity.dot(right);
    const maxSteer=THREE.MathUtils.lerp(V.maxSteerLow,V.maxSteerHigh,THREE.MathUtils.clamp(speed/20,0,1));
    // The arc assist controls the travel path; keep the front wheels responsive
    // so they can still tighten a Figure Eight line during a player drift.
    const targetSteer=steerInput*maxSteer;
    const steerRate=Math.abs(targetSteer)>Math.abs(steerAngle) ? V.steerRate : V.steerReturn;
    steerAngle += THREE.MathUtils.clamp(targetSteer-steerAngle,-steerRate*dt,steerRate*dt);
    const brake=throttle<0 ? -throttle : 0;
    const assistBrakeDrift=brake>.2 && Math.abs(steerInput)>.25 && speed>6 && vLong>1;
    const space=Boolean(input.has(' ')) || (!aiEnabled && padDrift);
    const driftPressed=Boolean(space && !previousSpace);
    if ((space && !previousSpace) || (assistBrakeDrift && !previousAssist)) { driftEntryTimer=.3; driftImpulse=.38; }
    driftImpulse=Math.max(0,driftImpulse-dt);
    const handbrakeTarget=Math.max(space ? 1 : 0, assistBrakeDrift ? .35 : 0, driftImpulse>0 ? .55 : 0);
    previousSpace=space; previousAssist=assistBrakeDrift;
    const handbrakeOffRate=V.handbrakeOffRate;
    handbrakeBlend += (handbrakeTarget-handbrakeBlend)*(1-Math.exp(-(handbrakeTarget>handbrakeBlend ? 18 : handbrakeOffRate)*dt));
    const preSurface=nearestSegment(car.position.x,car.position.z);
    const lateralDistance=Math.abs(preSurface.lateral);
    const roadFade=THREE.MathUtils.clamp((track.halfWidth-lateralDistance)/2,0,1);
    const preTravelHeading=speed>1 ? Math.atan2(-velocity.y,velocity.x) : heading;
    const preBeta=wrapAngle(heading-preTravelHeading);
    const contact=barrierHit>0 || curbHit>0 || boundsHit>0;
    let driftIntentStep=null;
    if (!aiEnabled) {
      driftIntentStep=stepDriftIntent(driftAssist,{
        speed,forwardSpeed:vLong,beta:preBeta,yawRate,
        travelCurvature:speed>1 ? yawRate/speed : 0,
        grounded:!airborne,airborne,finished,
        roadFade,contact,
      },{throttle,brake,steer:steerInput,driftHeld:space,driftPressed},dt);
    }
    driftIntent=driftIntentStep;
    const playerAssist=!aiEnabled && driftIntentStep ? driftIntentStep.weight : 0;
    const suppressEntryImpulse=!aiEnabled && driftIntentStep && driftIntentStep.phase==='transition';
    const entryKickScale=!aiEnabled ? .35 : 1;
    if (driftEntryTimer>0 && !suppressEntryImpulse) {
      yawRate += steerInput*THREE.MathUtils.clamp(speed/8,0,1)*V.entryKick*entryKickScale*dt;
      driftEntryTimer-=dt;
    }
    offCourse=lateralDistance>track.halfWidth && speed>1;
    const gripScale=offCourse ? (track.style==='park' ? .96 : V.offCourseGrip) : 1;
    let driveForce=0;
    if (throttle>0) driveForce=throttle*V.engineForce;
    else if (throttle<0) driveForce=vLong>.5 ? throttle*V.brakeForce : throttle*V.reverseForce;
    const handbrakeDragScale=playerAssist>0 ? driftIntentStep.handbrakeDragScale : 1;
    if (handbrakeBlend>0) driveForce -= handbrakeBlend*V.handbrakeDrag*handbrakeDragScale*Math.sign(vLong || 1);
    longAccel=THREE.MathUtils.clamp(driveForce,-14,14);
    const loadFront=THREE.MathUtils.clamp(V.g*V.rearAxle/V.wheelbase-longAccel*V.cgHeight/V.wheelbase,.3,12);
    const loadRear=THREE.MathUtils.clamp(V.g*V.frontAxle/V.wheelbase+longAccel*V.cgHeight/V.wheelbase,.3,12);
    const frontCapacity=V.muFront*loadFront*gripScale;
    const handbrakeGrip=playerAssist>0 ? driftIntentStep.handbrakeGrip : V.handbrakeGrip;
    const rearCapacity=V.muRear*loadRear*gripScale*(1-(1-handbrakeGrip)*handbrakeBlend);
    const frontBrake=Math.max(0,-throttle)*V.brakeForce*.45;
    const fxFront=THREE.MathUtils.clamp(frontBrake,-frontCapacity,frontCapacity);
    const fxRear=THREE.MathUtils.clamp(driveForce,-rearCapacity*.75,rearCapacity*.75);
    const frontLatCapacity=Math.sqrt(Math.max(0,frontCapacity**2-fxFront**2));
    const rearLatCapacity=Math.sqrt(Math.max(0,rearCapacity**2-fxRear**2));
    const slipFront=vLat-yawRate*V.frontAxle+vLong*Math.tan(steerAngle);
    const slipRear=vLat+yawRate*V.rearAxle;
    const denominator=Math.max(1,Math.abs(vLong));
    const alphaFront=Math.atan2(slipFront,denominator);
    const alphaRear=Math.atan2(slipRear,denominator);
    const forceFront=-tyreCurve(alphaFront,frontLatCapacity,V.peakFront,V.slideRatio);
    const forceRear=-tyreCurve(alphaRear,rearLatCapacity,V.peakRear,V.slideRatio);
    const driftGrip=V.driftGrip;
    const gripAssist=(slideAngle>.12 && speed>3 ? -steerInput*driftGrip*(throttle>0?1:.55)*THREE.MathUtils.smoothstep(slideAngle,.12,.55) : 0)*(1-playerAssist);
    let latAccelBase=forceFront+forceRear+gripAssist;
    let yawAccel=(-forceFront*V.frontAxle+forceRear*V.rearAxle)/V.yawInertia;
    const travelDirection=speed>1 ? velocity.clone().normalize() : forward.clone();
    const travelNormal=new THREE.Vector2(travelDirection.y,-travelDirection.x);
    const baseAccelX=right.x*latAccelBase+forward.x*driveForce;
    const baseAccelZ=right.y*latAccelBase+forward.y*driveForce;
    driftForces=driftIntentStep ? computeDriftAssist(driftIntentStep,{
      speed,beta:preBeta,yawRate,steer:steerInput,throttle,brake,
      forwardSpeed:vLong,airborne,roadFade,
    },{
      normalAccel:baseAccelX*travelNormal.x+baseAccelZ*travelNormal.y,
      travelAccel:baseAccelX*travelDirection.x+baseAccelZ*travelDirection.y,
    }) : null;
    velocity.addScaledVector(right,latAccelBase*dt);
    if (driftForces && driftForces.normalAccel!==0) velocity.addScaledVector(travelNormal,driftForces.normalAccel*dt);
    const travelHeading=speed>1 ? Math.atan2(-velocity.y,velocity.x) : heading;
    signedSlide=wrapAngle(heading-travelHeading);
    slideAngle=Math.abs(signedSlide);
    const countersteering=steerInput*signedSlide<0 && speed>2;
    const counterAmount=countersteering ? Math.min(1,Math.abs(steerInput)*THREE.MathUtils.smoothstep(slideAngle,.12,.6)) : 0;
    yawAccel -= signedSlide*V.counterAssist*counterAmount*(1-playerAssist);
    if (handbrakeBlend>.25 && throttle>0 && speed>4 && !countersteering) {
      const direction=Math.sign(signedSlide)||Math.sign(steerInput);
      if (slideAngle<V.driftTarget) yawAccel += direction*V.driftBuild*(1-slideAngle/V.driftTarget)*(1-playerAssist);
      else if (slideAngle>V.driftTarget+.12) yawAccel -= direction*V.slideDamping*THREE.MathUtils.smoothstep(slideAngle,V.driftTarget+.12,1.2)*(1-playerAssist);
    }
    yawAccel -= signedSlide*V.slideDamping*THREE.MathUtils.smoothstep(slideAngle,.6,1.2)*(1-playerAssist);
    if (slideAngle>.95) yawAccel -= signedSlide*V.highSlideDamping*THREE.MathUtils.smoothstep(slideAngle,.95,1.45)*(1-playerAssist);
    if (driftForces && driftForces.yawAccel!==0) yawAccel += driftForces.yawAccel;
    yawRate += yawAccel*dt;
    const spinDamping=V.spinDamping;
    yawRate *= Math.exp(-(V.yawDamping+spinDamping*THREE.MathUtils.smoothstep(slideAngle,.7,1.3))*dt);
    const yawLimit=THREE.MathUtils.lerp(2.1,1.3,THREE.MathUtils.smoothstep(slideAngle,.7,1.3));
    yawRate=THREE.MathUtils.clamp(yawRate,-yawLimit,yawLimit);
    velocity.addScaledVector(forward,driveForce*dt);
    const offCourseDrag=track.style==='park' ? .12 : V.offCourseDrag;
    velocity.multiplyScalar(Math.exp(-(V.drag*velocity.length()+V.rolling+(offCourse?offCourseDrag:0))*dt));
    velocity.multiplyScalar(Math.exp(-V.scrub*Math.abs(Math.sin(signedSlide))*dt));
    // Arcade speed retention: throttle offsets the worst scrub while the RV
    // is sideways. This acts along travel, never rotates the path. The player
    // assist supplies its own speed support, so the generic bonus fades out.
    if (throttle>0 && speed>2 && slideAngle>.12) {
      velocity.addScaledVector(velocity.clone().normalize(),6.0*THREE.MathUtils.smoothstep(slideAngle,.12,.9)*(1-playerAssist)*dt);
    }
    if (driftForces && driftForces.tangentAccel>0) velocity.addScaledVector(travelDirection,driftForces.tangentAccel*dt);
    if (velocity.length()>V.hardMaxSpeed) velocity.setLength(V.hardMaxSpeed);
    if (vLong<-V.maxReverse) velocity.addScaledVector(forward,(-V.maxReverse-vLong)*Math.min(1,dt*4));
    heading=wrapAngle(heading+yawRate*dt);
    const nextX=car.position.x+velocity.x*dt, nextZ=car.position.z+velocity.y*dt;
    const boundX=track.bounds?.x ?? V.lotX, boundZ=track.bounds?.z ?? V.lotZ;
    if (nextX<-boundX || nextX>boundX) { velocity.x*=-.35; car.position.x=THREE.MathUtils.clamp(nextX,-boundX,boundX); boundsHit=.2; }
    else car.position.x=nextX;
    if (nextZ<-boundZ || nextZ>boundZ) { velocity.y*=-.35; car.position.z=THREE.MathUtils.clamp(nextZ,-boundZ,boundZ); boundsHit=.2; }
    else car.position.z=nextZ;
    boundsHit=Math.max(0,boundsHit-dt);
    let surface=nearestSegment(car.position.x,car.position.z);
    let barrierContactStep=false;
    if (track.style==='akina' && !airborne) {
      const limit=track.halfWidth-.8;
      const lateral=surface.lateral;
      if (Math.abs(lateral)>limit) {
        const side=Math.sign(lateral), penetration=Math.abs(lateral)-limit;
        car.position.x-=surface.normalX*penetration*side;
        car.position.z-=surface.normalZ*penetration*side;
        const vDotN=velocity.x*surface.normalX+velocity.y*surface.normalZ;
        const outwardSpeed=vDotN*side;
        if (outwardSpeed>0) {
          velocity.x-=surface.normalX*side*outwardSpeed*1.08;
          velocity.y-=surface.normalZ*side*outwardSpeed*1.08;
          velocity.multiplyScalar(.94);
        }
        barrierContactStep=true;
        if (!barrierContact) { barrierContact=true; trialRailEvents++; }
        barrierHit=.35;
        surface=nearestSegment(car.position.x,car.position.z);
        offCourse=Math.abs(surface.lateral)>track.halfWidth && velocity.length()>1;
      }
    }
    if (!barrierContactStep) barrierContact=false;
    if (options.learning && barrierContactStep) trialRail+=dt;
    barrierHit=Math.max(0,barrierHit-dt);
    if (track.style==='park' && !airborne && velocity.length()>2) {
      const fraction=surface.index/segments;
      const zone=(track.curbs || []).find(zone => fraction>=zone.start && fraction<=zone.end && Math.sign(surface.lateral)===zone.side);
      if (zone && Math.abs(surface.lateral)>track.halfWidth-.95) {
        curbHit=.12;
        velocity.multiplyScalar(Math.exp(-.35*dt));
      }
    }
    curbHit=Math.max(0,curbHit-dt);
    const previousRouteIndex=lastRouteIndex;
    lastRouteIndex=surface.index;
    const groundHeight=surfaceHeightAt(car.position.x,car.position.z,surface);
    if (!track.closed && !finished) {
      const finishPoint=points[track.finishIndex];
      const finishDistance=Math.hypot(car.position.x-finishPoint.x,car.position.z-finishPoint.y);
      if ((surface.index>=segments-3 && surface.s>.5) || finishDistance<track.halfWidth+.8) {
        finished=true; finishTime=elapsed;
        bestFinishTimes[track.id]=Math.min(bestFinishTimes[track.id] ?? Infinity,finishTime);
        aiKeys.clear();
      }
    }
    jumpCooldown=Math.max(0,jumpCooldown-dt);
    if (!airborne && track.jump && jumpCooldown<=0 && velocity.length()>track.jump.minSpeed && !offCourse) {
      const routeDelta=(surface.index-previousRouteIndex+segments)%segments;
      const lipDelta=(track.jumpIndex-previousRouteIndex+segments)%segments;
      const forwardCrossing=routeDelta>0 && routeDelta<segments/2 && lipDelta>0 && lipDelta<=routeDelta;
      if (forwardCrossing) {
        airborne=true; verticalVelocity=track.jump.launch; jumpCooldown=2.2;
      }
    }
    if (!airborne) {
      if (carY>groundHeight+.32) { airborne=true; verticalVelocity=0; }
      else carY=groundHeight;
    }
    if (airborne) {
      verticalVelocity-=V.g*dt;
      carY+=verticalVelocity*dt;
      if (carY<=groundHeight && verticalVelocity<=0) { carY=groundHeight; verticalVelocity=0; airborne=false; }
    }
    car.position.y=carY;
    groundPitch=airborne ? 0 : surfacePitchAt(car.position.x,car.position.z,new THREE.Vector2(Math.cos(heading),-Math.sin(heading)));
    const newTravelHeading=velocity.length()>1 ? Math.atan2(-velocity.y,velocity.x) : heading;
    signedSlide=wrapAngle(heading-newTravelHeading);
    slideAngle=Math.abs(signedSlide);
    drifting=velocity.length()>2.5 && slideAngle>.12;
    const was=wasDrifting;
    driftPeak=Math.max(driftPeak,slideAngle);
    const suppressExitBoost=!aiEnabled && driftAssist.exitBoostSuppressed;
    if (was && !drifting && throttle>0 && driftPeak>.2 && driftExitCooldown<=0 && !suppressExitBoost) {
      velocity.addScaledVector(forward,V.exitBoost);
      driftExitCooldown=V.exitBoostCooldown;
    }
    if (!drifting) driftPeak=0;
    wasDrifting=drifting;
    driftExitCooldown=Math.max(0,driftExitCooldown-dt);
    latAccel=latAccelBase+(driftForces?.normalAccel || 0);
    car.rotation.y=heading;
    simX=car.position.x; simZ=car.position.z; simY=carY;
    if (drifting && slideAngle>.12 && !airborne) {
      smokeTimer-=dt;
      if (smokeTimer<=0) { puff(); smokeTimer=.09; }
      skidTimer-=dt;
      if (skidTimer<=0) { addSkid(); skidTimer=.045; }
    }
  }
  function update(now) {
    pollGamepad();
    const frameDt=previous===null ? 0 : Math.min((now-previous)/1000,MAX_FRAME_SECONDS);
    previous=now;
    if (frameDt<=0) { updateVisuals(0); return; }
    accumulator+=frameDt;
    let steps=0;
    while (accumulator>=V.fixedStep && steps<MAX_FIXED_STEPS) {
      simulate(V.fixedStep);
      accumulator-=V.fixedStep; steps++;
    }
    // The step budget covers the full frame clamp; any remainder at the cap
    // is float error, not deferred gameplay. Drop whole-step residue so the
    // accumulator cannot bank a later catch-up burst.
    if (accumulator>=V.fixedStep) accumulator%=V.fixedStep;
    updateVisuals(frameDt);
  }
  function updateVisuals(dt) {
    const alpha=THREE.MathUtils.clamp(accumulator/V.fixedStep,0,1);
    car.position.set(previousX+(simX-previousX)*alpha,previousY+(simY-previousY)*alpha,previousZ+(simZ-previousZ)*alpha);
    car.rotation.y=previousHeading+wrapAngle(heading-previousHeading)*alpha;
    const shadowGround=surfaceHeightAt(car.position.x,car.position.z);
    const altitude=Math.max(0,car.position.y-shadowGround);
    const showShadow=airborne || altitude>.25;
    shadowGroup.visible=showShadow;
    if (showShadow) {
      const spread=1+Math.min(altitude*.12,.55);
      shadowGroup.position.set(car.position.x,shadowGround+.04,car.position.z);
      shadowGroup.rotation.y=car.rotation.y;
      shadowMesh.scale.set(2.2*spread,1.15*spread,1);
      shadowMesh.material.opacity=Math.min(.42,.18+altitude*.06);
    } else {
      shadowMesh.material.opacity=0;
    }
    for (const wheel of frontWheels) wheel.rotation.y += (steerAngle*.9-wheel.rotation.y)*(1-Math.exp(-12*dt));
    const input=aiEnabled ? aiKeys : keys;
    indicators.w.classList.toggle('active',input.has('w') || input.has('arrowup') || padThrottle>.2);
    indicators.s.classList.toggle('active',input.has('s') || input.has('arrowdown') || padThrottle<-.2);
    indicators.a.classList.toggle('active',input.has('a') || input.has('arrowleft') || padSteer>.2);
    indicators.d.classList.toggle('active',input.has('d') || input.has('arrowright') || padSteer<-.2);
    indicators.space.classList.toggle('active',input.has(' ') || (!aiEnabled && padDrift));
    const targetRoll=THREE.MathUtils.clamp(-latAccel*.016,-.14,.14);
    rollVelocity += ((targetRoll-roll)*36-rollVelocity*9)*dt;
    roll += rollVelocity*dt;
    const airPitch=airborne ? THREE.MathUtils.clamp(verticalVelocity*.045,-.28,.28) : 0;
    const targetPitch=THREE.MathUtils.clamp((airborne ? airPitch : groundPitch)+longAccel*.007,-.5,.5);
    pitchVelocity += ((targetPitch-pitch)*34-pitchVelocity*8)*dt;
    pitch += pitchVelocity*dt;
    car.rotation.x=roll; car.rotation.z=pitch;
    for (let i=smoke.length-1;i>=0;i--) {
      const entry=smoke[i]; entry.age+=dt; entry.particle.position.y+=dt*.5;
      entry.particle.scale.setScalar(1+entry.age*2); entry.particle.material.opacity=Math.max(0,.65*(1-entry.age/1.1));
      if (entry.age>=1.1) { scene.remove(entry.particle); entry.particle.material.dispose(); smoke.splice(i,1); }
    }
    const speed=velocity.length();
    const facing3=new THREE.Vector3(Math.cos(heading),0,-Math.sin(heading));
    const travelLength=velocity.length();
    const travel3=travelLength>.5 ? new THREE.Vector3(velocity.x/travelLength,0,velocity.y/travelLength) : facing3.clone();
    const debugOrigin=new THREE.Vector3(car.position.x,car.position.y+2.55,car.position.z);
    facingArrow.position.copy(debugOrigin); facingArrow.setDirection(facing3); facingArrow.visible=vectorsVisible;
    travelArrow.position.copy(debugOrigin); travelArrow.setDirection(travel3); travelArrow.visible=vectorsVisible && travelLength>.4;
    debugGroup.visible=vectorsVisible;
    const kmh=Math.round(speed*3.6);
    if (speedoNumber) speedoNumber.textContent=String(kmh);
    if (speedoFill) {
      const ratio=THREE.MathUtils.clamp(kmh/120,0,1);
      speedoFill.setAttribute('stroke-dasharray',`${(ratio*226.2).toFixed(1)} 302`);
    }
    const driftDegrees=slideAngle*180/Math.PI;
    if (driftNumber) driftNumber.textContent=String(Math.round(driftDegrees));
    if (driftFill) {
      driftFill.style.width=`${THREE.MathUtils.clamp(driftDegrees/70,0,1)*100}%`;
      driftFill.style.background=driftDegrees>45 ? '#e8b85f' : driftDegrees>15 ? '#e6a7b8' : 'rgba(230,167,184,.55)';
    }
    if (driftSide) driftSide.textContent=driftDegrees>8 ? (signedSlide>0 ? 'L' : 'R') : '';
    if (driftState) driftState.textContent=driftDegrees>45 ? 'BIG ANGLE' : driftDegrees>15 ? 'DRIFT' : 'GRIP';
    const facing = new THREE.Vector2(Math.cos(heading),-Math.sin(heading));
    const travel = speed>2 && velocity.dot(facing)>0 ? velocity.clone().normalize() : facing.clone();
    const desiredDirection = facing.clone().lerp(travel,.65).normalize();
    cameraDirection.lerp(desiredDirection,1-Math.exp(-3*dt)).normalize();
    const camRight = new THREE.Vector2(-cameraDirection.y,cameraDirection.x);
    const driftStrength=THREE.MathUtils.smoothstep(slideAngle,.08,.95);
    const swayTarget=THREE.MathUtils.clamp(signedSlide*3.6,-4,4);
    cameraSway += (swayTarget-cameraSway)*(1-Math.exp(-5*dt));
    const lateralOffset=cameraSway;
    const distance=10.5+speed*.035+driftStrength*1.4;
    const height=7.5+speed*.02+driftStrength*.4;
    const cameraTarget = new THREE.Vector3(
      car.position.x-cameraDirection.x*distance+camRight.x*lateralOffset,
      car.position.y+height,
      car.position.z-cameraDirection.y*distance+camRight.y*lateralOffset
    );
    camera.position.lerp(cameraTarget,1-Math.exp(-7*dt));
    const lookTarget=new THREE.Vector3(
      car.position.x+cameraDirection.x*2+camRight.x*lateralOffset*.55,
      car.position.y+1.2,
      car.position.z+cameraDirection.y*2+camRight.y*lateralOffset*.55
    );
    cameraLook.lerp(lookTarget,1-Math.exp(-8*dt));
    camera.lookAt(cameraLook);
    const rollTarget=THREE.MathUtils.clamp(signedSlide*.045,-.06,.06);
    cameraRoll += (rollTarget-cameraRoll)*(1-Math.exp(-4*dt));
    camera.rotateZ(cameraRoll);
    const fovTarget=52+THREE.MathUtils.clamp(speed*.3,0,7)+slideAngle*7+driftStrength*2.5;
    camera.fov += (fovTarget-camera.fov)*(1-Math.exp(-3*dt));
    camera.updateProjectionMatrix();
    if (audio) {
      const now=audio.context.currentTime;
      audio.engine.frequency.setTargetAtTime(38+speed*4.5+(lastThrottle>0?12:0),now,.08);
      audio.engineGain.gain.setTargetAtTime(.018+Math.abs(lastThrottle)*.018,now,.1);
      audio.filter.frequency.setTargetAtTime(850+slideAngle*1500,now,.08);
      audio.tyreGain.gain.setTargetAtTime(drifting?Math.min(.075,slideAngle*.11):0,now,.06);
    }
    if (aiEnabled || document.activeElement === canvas) {
      if (track.style==='akina') {
        const progress=Math.round(100*(finished ? 1 : lastRouteIndex/Math.max(1,segments-1)));
        status.textContent=finished
          ? `${track.label} · FINISH · ${formatTime(finishTime)}`
          : `${aiEnabled ? 'AI TOUGE' : track.label} · ${formatTime(elapsed)} · ${progress}% · ${barrierHit>0 ? 'GUARDRAIL' : curbHit>0 ? 'CURB' : offCourse ? 'OFF ROAD' : drifting ? `${(slideAngle*180/Math.PI).toFixed(0)}° DRIFT` : 'DOWNHILL'}`;
      } else {
        status.textContent = aiEnabled
          ? (options.learning ? `AI LEARNING · Trial ${trial} · ${Math.max(0,trialSeconds-trialTime).toFixed(0)}s left · Best score ${Number.isFinite(bestScore) ? bestScore.toFixed(1) : '—'}` : 'AI DRIVER · Running the saved policy.')
          : (offCourse ? 'OFF COURSE · GRIP REDUCED' : airborne ? 'AIRBORNE' : drifting ? `DRIFTING · ${(slideAngle*180/Math.PI).toFixed(0)}° · COUNTERSTEER TO CATCH` : `${track.label} · HOLD SPACE OR BRAKE WHILE STEERING TO DRIFT.`);
      }
    }
    drawMap();
  }
  function resize(w,h) {
    const aspect=w/h;
    if (camera.aspect !== aspect) { camera.aspect=aspect; camera.updateProjectionMatrix(); }
  }
  return {canvas,renderer,resolution,scene,camera,update,resize,telemetry:()=>({speed:velocity.length(),vLong:velocity.dot(new THREE.Vector2(Math.cos(heading),-Math.sin(heading))),slideAngle,yawRate,steerAngle,handbrakeBlend,throttle:lastThrottle,steerInput:lastSteerInput,offCourse,aiTargetSpeed,aiWantDrift,track:track.id,closed:track.closed,finished,finishTime,elapsed,routeIndex:lastRouteIndex,routeSegments:segments,height:carY,airborne,groundPitch,pitch,barrierHit,curbHit,courseDistance:routeDistance(car.position.x,car.position.z),heading,x:car.position.x,z:car.position.z,profile:aiEnabled?'ai':'player',driftPhase:driftAssist.phase,driftBlend:driftAssist.blend,driftBeta:signedSlide,driftTargetBeta:driftForces?.targetBeta ?? 0,driftEntrySpeed:driftAssist.entrySpeed,driftRetainedSpeed:driftForces?.targetSpeed ?? 0,driftCurvature:driftForces?.curvature ?? 0,assistNormalAccel:driftForces?.normalAccel ?? 0,assistYawAccel:driftForces?.yawAccel ?? 0,assistSpeedAccel:driftForces?.tangentAccel ?? 0,baselineNormalAccel:driftForces?.baselineNormalAccel ?? 0,baselineTravelAccel:driftForces?.baselineTravelAccel ?? 0,desiredNormalAccel:driftForces?.totalNormalAccel ?? 0})};
}
