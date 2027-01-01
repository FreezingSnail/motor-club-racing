// Exercise the same AI and vehicle update loop without a browser or WebGL.
import * as THREE from 'three';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

class Element {
  constructor() { this.handlers = {}; this.dataset = {}; this.classList = { toggle: (name, value) => { this[name] = value; } }; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  setAttribute(name, value) { this[name] = value; }
  focus() { document.activeElement = this; }
}
const elements = Object.fromEntries(['canvas', '.driving-status', '.drive-reset', '.drive-ai', '.drive-vectors', '.drive-vehicle', '.drive-speedo-caption'].map(key => [key,new Element()]));
// Mirror the server-rendered button labels; innerHTML assignment is a no-op here.
elements['.drive-ai'].textContent='WATCH AI DRIVE';
elements['.drive-vectors'].textContent='VECTORS ON';
const indicators = ['w','a','s','d','space','shift'].map(key => { const el = new Element(); el.dataset.key=key; return el; });
const section = { querySelector: selector => elements[selector], querySelectorAll: () => indicators };
const context = new Proxy({}, {get: (target,key) => target[key] ?? (()=>{}), set: (target,key,value) => {target[key]=value;return true;}});
globalThis.document = { activeElement: null, createElement: () => ({getContext:()=>context}) };
let scene;
class HeadlessScene extends THREE.Scene { constructor() { super(); scene=this; } }
class HeadlessRenderer { setPixelRatio() {} }
globalThis.drivingTestThree = {...THREE, Scene:HeadlessScene, WebGLRenderer:HeadlessRenderer};
globalThis.drivingTestCar = () => { const car = new THREE.Group(); car.name='test-car'; return car; };
globalThis.drivingTestMaterials = () => {};
globalThis.drivingTestPolicy = JSON.parse(await readFile(process.env.DRIVING_POLICY || new URL('../src/driving-policy.json',import.meta.url),'utf8'));
globalThis.drivingTestAkinaPolicy = JSON.parse(await readFile(process.env.DRIVING_AKINA_POLICY || new URL('../src/driving-policy-akina.json',import.meta.url),'utf8'));
globalThis.drivingTestPlaygroundPolicy = JSON.parse(await readFile(process.env.DRIVING_PLAYGROUND_POLICY || new URL('../src/driving-policy-playground.json',import.meta.url),'utf8'));
let source = await readFile(new URL('../src/driving.js',import.meta.url),'utf8');
source = source.replace("import * as THREE from 'three';",'const THREE = globalThis.drivingTestThree;')
  .replace(/from '\.\/models\/([^']+)'/g, (_,path) => `from '${new URL('../src/models/'+path,import.meta.url).href}'`)
  .replace("import { applyRetroMaterials } from './sol/retro.js';",'const applyRetroMaterials = globalThis.drivingTestMaterials;')
  .replace("import defaultPolicy from './driving-policy.json';",'const defaultPolicy = globalThis.drivingTestPolicy;')
  .replace("import akinaPolicy from './driving-policy-akina.json';",'const akinaPolicy = globalThis.drivingTestAkinaPolicy;')
  .replace("import playgroundPolicy from './driving-policy-playground.json';",'const playgroundPolicy = globalThis.drivingTestPlaygroundPolicy;')
   .replace(/from '\.\/(engine-audio|race-session|race-weather|models\/showcase)\.js'/g, (_,name) => `from '${new URL("../src/"+name+".js",import.meta.url).href}'`)
  .replace("from './drift-assist.js'",`from '${new URL('../src/drift-assist.js',import.meta.url).href}'`);
const { createDrivingDemo } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

let demo, root;
let now=0;
const key=(type,k)=>elements.canvas.handlers[type]({key:k,repeat:false,preventDefault(){},stopPropagation(){}});
// The revised tow profiles need five seconds to reach the old turn-entry
// speed. Keep the full six seconds of articulation after initiating the turn.
function drive(choice,side,fps=60,gripTurn=false) {
  demo=createDrivingDemo(section,{testFixture:true,track:'test'});
  root=scene.children.find(child=>child.children.some(part=>part.userData.steeringWheel));
  assert.ok(root);
  now=0;
  elements['.drive-vehicle'].value=choice; elements['.drive-vehicle'].handlers.change();
  const model=choice==='roadliner' ? root : root.children.find(part=>part.visible && part.isGroup && !part.userData.steeringWheel);
  const axles=[]; let pivot;
  model.traverse(part=>{if(part.userData.steeringWheel) axles.push(part);if(part.userData.trailerPivot) pivot=part;});
  // Roadliner root also contains cached models; count only active axles.
  const activeAxles=axles.filter(part=>{let p=part;while(p!==root){if(!p.visible)return false;p=p.parent;}return true;});
  assert.equal(activeAxles.length,2,choice+' front wheels');
  demo.update(now); now+=1000/fps;
  if(choice==='longhaul' || choice==='bosozoku' || choice==='mintbosozoku') {
    scene.updateMatrixWorld(true);demo.camera.updateMatrixWorld(true);
    model.traverse(part=>{
      if(!part.geometry) return;
      part.geometry.computeBoundingBox();
      const {min,max}=part.geometry.boundingBox;
      for(const x of [min.x,max.x]) for(const y of [min.y,max.y]) for(const z of [min.z,max.z]) {
        const point=part.localToWorld(new THREE.Vector3(x,y,z)).project(demo.camera);
        assert.ok(Math.abs(point.x)<1 && Math.abs(point.y)<1 && point.z>-1 && point.z<1,choice+' fits the reset camera');
      }
    });
  }
  key('keydown','w');
  const samples=[]; let maxSwing=0, maxSteer=0, ordinaryTurnTrail=false;
  for(let i=0;i<fps*11;i++) {
    if(i===Math.round(fps*5)) {key('keydown',side>0?'a':'d');if(!gripTurn) key('keydown',' ');}
    if(i===Math.round(fps*5.2)) key('keyup',' ');
    demo.update(now);now+=1000/fps;
    const t=demo.telemetry();
    samples.push([t.x,t.z,t.heading,t.speed,t.yawRate]);
    maxSteer=Math.max(maxSteer,...activeAxles.map(p=>Math.abs(p.rotation.y)));
    if(pivot) {
      if(pivot.userData.groundContacts && !t.airborne) {
        scene.updateMatrixWorld(true);
        for(const point of pivot.userData.groundContacts) {
          const world=pivot.localToWorld(new THREE.Vector3().fromArray(point));
          assert.ok(world.y>=-1e-6,'Longhaul contacts stay above the flat driving surface');
        }
      }
      assert.ok(Math.abs(pivot.rotation.y)<=.9);
      maxSwing=Math.max(maxSwing,Math.abs(pivot.rotation.y));
      if(t.slideAngle<.12 && Math.abs(t.yawRate)>.05 && Math.abs(pivot.rotation.y)>.005) {
        assert.equal(Math.sign(pivot.rotation.y),-Math.sign(t.yawRate),'grip turn trails behind steering');
        ordinaryTurnTrail=true;
      }
    }
  }
  assert.ok(maxSteer>.1,choice+' wheels visibly steer');
  if(pivot) {
    assert.ok(maxSwing>(gripTurn ? .08 : .6),'large drifts produce a pronounced trailer swing');
    if(gripTurn) assert.ok(ordinaryTurnTrail,'trailer trails ordinary turns before drifting');
    if(!gripTurn) {
      assert.equal(Math.sign(pivot.rotation.y),side,'drift reverses articulation from ordinary trailing');
      const trailerTail=new THREE.Vector3(-2.41,0,0).applyQuaternion(pivot.quaternion);
      assert.equal(Math.sign(trailerTail.z),side,'tail swings outward around the hitch');
      assert.ok(Math.abs(pivot.rotation.y)>.5,'outward swing remains established during the drift');
    }
    const hitch=pivot.position.clone();
    assert.deepEqual(hitch.toArray(),choice==='longhaul' ? [1,1.4,0] : [.36,.46,0]);
    elements['.drive-reset'].handlers.click();
    assert.equal(pivot.rotation.y,0,'reset straightens trailer');
    assert.ok(activeAxles.every(p=>p.rotation.y===0));
  }
  return samples;
}
// comfyRV-dj9: selectable RVs now have distinct physical handling profiles,
// so the former identical-trajectory parity across models is intentionally
// obsolete. Each model must instead (a) render/sync its own simulated state
// deterministically (same vehicle twice = identical samples, checked inside
// drive() via steering/trailer assertions and here by a repeat run per model,
// Roadliner above and each other model below, all asserted <1e-8), and (b) show
// measurably different physics from the Roadliner baseline for the tuned
// profiles. Trailer bounds/reset and wheel-steer checks above are unchanged.
// Intentional handling differences are proven in test-fleet-handling.mjs.
const baseline=drive('roadliner',1);
const baselineRepeat=drive('roadliner',1);
let repeatError=0;
baselineRepeat.forEach((sample,i)=>sample.forEach((v,j)=>{repeatError=Math.max(repeatError,Math.abs(v-baseline[i][j]));}));
assert.ok(repeatError<1e-8,'roadliner repeat run is deterministic: '+repeatError);
for(const name of ['daytripper','rambler','campout','longhaul','silverline','bosozoku','mintbosozoku','sunliner']) {
  const samples=drive(name,1);
  const repeat=drive(name,1);
  let modelRepeatError=0;
  repeat.forEach((sample,i)=>sample.forEach((v,j)=>{modelRepeatError=Math.max(modelRepeatError,Math.abs(v-samples[i][j]));}));
  assert.ok(modelRepeatError<1e-8,name+' repeat run is deterministic: '+modelRepeatError);
  let error=0;
  samples.forEach((sample,i)=>sample.forEach((v,j)=>{error=Math.max(error,Math.abs(v-baseline[i][j]));}));
  assert.ok(error>1e-3,name+' intentionally distinct physics from roadliner baseline: '+error);
}
drive('bosozoku',-1);
drive('longhaul',-1);
drive('longhaul',1,60,true);
drive('longhaul',-1,60,true);
drive('campout',-1);
drive('campout',1,60,true);
drive('campout',-1,60,true);
for(const name of ['campout','longhaul']) for(const fps of [10,30]) drive(name,1,fps);

// Moderate trailer motion must still follow an S-bend promptly; the pickup
// keeps its immediate countersteer response.
function measureTrailerResponse(choice,side,fps) {
  demo=createDrivingDemo(section,{testFixture:true});
  elements['.drive-vehicle'].value=choice;elements['.drive-vehicle'].handlers.change();
  const pivot=scene.getObjectByName(choice==='longhaul' ? 'longhaul-trailer' : 'campout-trailer');
  let previousYaw=0,previousRate=0,maxRate=0,maxAcceleration=0,entrySeconds=null,reverseSeconds=null,pickupReverseSeconds=null,pickupYawReverseSeconds=null;
  key('keydown','w');
  for(let i=0;i<=fps*13;i++) {
    if(i===fps*5) {key('keydown',side>0?'a':'d');key('keydown',' ');}
    if(i===Math.round(fps*5.2)) key('keyup',' ');
    if(i===fps*7) {key('keyup',side>0?'a':'d');key('keydown',side>0?'d':'a');key('keydown',' ');}
    if(i===Math.round(fps*7.1)) key('keyup',' ');
    demo.update(i*1000/fps);
    const yaw=pivot.rotation.y,rate=(yaw-previousYaw)*fps,t=i/fps;
    maxRate=Math.max(maxRate,Math.abs(rate));
    maxAcceleration=Math.max(maxAcceleration,Math.abs(rate-previousRate)*fps);
    if(t>=5 && entrySeconds===null && yaw*side>=.5) entrySeconds=t-5;
    if(t>=7 && reverseSeconds===null && yaw*side<=-.2) reverseSeconds=t-7;
    if(t>=7 && pickupReverseSeconds===null && demo.telemetry().driftBeta*side<=-.2) pickupReverseSeconds=t-7;
    if(t>=7 && pickupYawReverseSeconds===null && demo.telemetry().yawRate*side<0) pickupYawReverseSeconds=t-7;
    previousYaw=yaw;previousRate=rate;
  }
  // Link after two seconds of drift, while the heavier rig still has
  // enough speed for a transition. Compare pickup and trailer separately.
  if(choice==='longhaul') {
    assert.ok(pickupYawReverseSeconds!==null && pickupYawReverseSeconds<=1.0,'longhaul pickup yaw reverses promptly despite input lag');
  } else {
    assert.ok(pickupReverseSeconds!==null && pickupReverseSeconds<=.75,'pickup countersteer still snaps promptly');
  }
  assert.ok(reverseSeconds!==null,'trailer eventually follows the next drift');
  elements['.drive-reset'].handlers.click();
  assert.equal(pivot.rotation.y,0,'reset immediately clears heavy trailer motion');
  return {entrySeconds,reverseSeconds,maxRate,maxAcceleration};
}
const quickTrailer=measureTrailerResponse('campout',1,60);
const heavyResponses=[];
for(const fps of [10,30,60,120]) for(const side of [-1,1]) {
  const result=measureTrailerResponse('longhaul',side,fps);
  assert.ok(result.entrySeconds>quickTrailer.entrySeconds && result.entrySeconds<1.8,'Longhaul eases into drift without excessive lag');
  assert.ok(result.reverseSeconds>quickTrailer.reverseSeconds && result.reverseSeconds<1.65,'Longhaul follows the next drift promptly');
  assert.ok(result.maxRate<quickTrailer.maxRate*.6,'Longhaul swings more gently than the short trailer');
  assert.ok(result.maxAcceleration<quickTrailer.maxAcceleration*.3,'Longhaul softens abrupt changes without hard rate limits');
  heavyResponses.push({fps,side,...result});
}
for(const metric of ['entrySeconds','reverseSeconds']) {
  const values=heavyResponses.map(result=>result[metric]);
  assert.ok(Math.max(...values)-Math.min(...values)<.15,'heavy trailer timing stays consistent across frame rates and sides');
}
console.log(JSON.stringify({campout:quickTrailer,longhaul:heavyResponses}));
console.log('All nine models steer; trailer swings both ways, stays bounded and resets at 10/30/60 fps; each model deterministically syncs its own (intentionally distinct, dj9) physics.');
