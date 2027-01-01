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
// Straight fixtures make wall clearances independent of curve approximation.
source=source.replace('const TRACK_DEFS = {', `const TRACK_DEFS = {
  'collision-bounds': {id:'collision-bounds',label:'Bounds',style:'lot',closed:false,elevated:false,halfWidth:100,shoulder:3,segments:20,bounds:{x:12,z:8},point:t=>new THREE.Vector2(t*600/(2*Math.PI),0),height:()=>0},
  'collision-rail': {id:'collision-rail',label:'Rail',style:'akina',closed:false,elevated:false,halfWidth:3,shoulder:3,segments:20,bounds:{x:600,z:600},point:t=>new THREE.Vector2(t*600/(2*Math.PI),0),height:()=>0},
`);
const { createDrivingDemo } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);


const key=(type,k)=>elements.canvas.handlers[type]({key:k,repeat:false,preventDefault(){},stopPropagation(){}});
function scenario(track,side=0,reverse=false,disableTrailerConstraint=false,fps=60,vehicle='campout') {
  let footprint, contacts=0, maxError=0;
  const samples=[];
  const demo=createDrivingDemo(section,{testFixture:track,onPhysicsStep:t=>{
    if(!footprint) return;
    if(t.contact) contacts++;
    const c=Math.cos(t.heading),s=Math.sin(t.heading);
    for(const [lx,lz] of footprint) {
      const x=t.x+lx*c+lz*s,z=t.z-lx*s+lz*c;
      maxError=Math.max(maxError,track==='collision-bounds' ? Math.max(Math.abs(x)-12,Math.abs(z)-8) : Math.abs(z)-3.14);
    }
    samples.push([t.x,t.z,t.heading,t.speed]);
  }});
  elements['.drive-vehicle'].value=vehicle;elements['.drive-vehicle'].handlers.change();
  const root=scene.children.find(child=>child.children.some(part=>part.userData.steeringWheel));
  const model=root.children.find(child=>child.visible && child.userData.collisionFootprint);
  footprint=model.userData.collisionFootprint;
  assert.ok(Math.min(...footprint.map(p=>p[0]))>.3,'footprint starts at pickup rear, not hitch origin');
  assert.ok(Math.max(...footprint.map(p=>p[0]))>3.2,'footprint covers pickup nose');
  const pivot=model.getObjectByName(vehicle==='longhaul' ? 'longhaul-trailer' : 'campout-trailer');
  const trailerShape=pivot.userData.wallFootprint;
  if(disableTrailerConstraint) delete pivot.userData.wallFootprint;
  let trailerChecks=0;
  key('keydown',reverse?'s':'w');
  for(let i=0;i<=fps*12;i++) {
    if(side && i===fps) {key('keydown',side>0?'a':'d');key('keydown',' ');}
    if(side && i===Math.round(fps*1.2)) key('keyup',' ');
    demo.update(i*1000/fps);
    if(track==='collision-rail' && !disableTrailerConstraint) {
      const c=Math.cos(root.rotation.y),s=Math.sin(root.rotation.y);
      const intrusion=angle=>Math.max(...trailerShape.map(([x,z])=>{
        const lx=pivot.position.x+x*Math.cos(angle)+z*Math.sin(angle);
        const lz=pivot.position.z-x*Math.sin(angle)+z*Math.cos(angle);
        return Math.abs(root.position.z-lx*s+lz*c)-3.14;
      }));
      const feasible=Array.from({length:61},(_,j)=>-.9+j*.03).some(a=>intrusion(a)<=0);
      if(feasible) {assert.ok(intrusion(pivot.rotation.y)<=1e-8,'trailer stays inside rails when articulation has room');trailerChecks++;}
    }
  }
  assert.ok(contacts>0,'scenario reaches a wall');
  assert.ok(maxError<1e-6,'pickup corners stay inside wall: '+maxError);
  if(track==='collision-rail' && !disableTrailerConstraint) assert.ok(trailerChecks>fps*1.5,'check at least 1.5 seconds of feasible trailer clearance');
  return samples;
}
scenario('collision-bounds');
scenario('collision-bounds',0,true);
scenario('collision-bounds',1);
scenario('collision-bounds',-1);
for(const side of [-1,1]) {
  const constrained=scenario('collision-rail',side);
  const decorative=scenario('collision-rail',side,false,true);
  assert.deepEqual(constrained,decorative,'trailer wall avoidance never affects physics');
}
scenario('collision-rail',1,false,false,10);
for(const side of [-1,1]) {
  const constrained=scenario('collision-rail',side,false,false,60,'longhaul');
  const decorative=scenario('collision-rail',side,false,true,60,'longhaul');
  assert.deepEqual(constrained,decorative,'long trailer wall avoidance never affects physics');
}
scenario('collision-rail',1,false,false,10,'longhaul');
console.log('Pickup front/rear/rotated wall bounds and both rails pass; trailer avoids rails where articulation permits, with identical physics.');
