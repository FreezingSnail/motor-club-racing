// Shared player test fixture. Use a fresh Node process per suite.
import { showcaseModels } from '../src/models/showcase.js';
import * as THREE from 'three';
import { readFile } from 'node:fs/promises';

class Element{constructor(){this.handlers={};this.dataset={};this.classList={toggle:(n,v)=>{this[n]=v;}};}addEventListener(t,f){this.handlers[t]=f;}setAttribute(n,v){this[n]=v;}focus(){document.activeElement=this;}}
const elements=Object.fromEntries(['canvas','.driving-status','.drive-reset','.drive-ai','.drive-vectors','.drive-vehicle','.drive-speedo-caption'].map(k=>[k,new Element()]));
elements['.drive-ai'].textContent='WATCH AI DRIVE'; elements['.drive-vectors'].textContent='VECTORS ON';
const indicators=['w','a','s','d','space','shift'].map(key=>{const el=new Element();el.dataset.key=key;return el;});
const trackButtons=['figure','ridge','playground','akina','irohazaka','usui','hakone','endless','dakar','portside','switchyard','coastal','industrial','akina-sprint','redstone','alpine','outback'].map(id=>{const el=new Element();el.dataset.track=id;return el;});
const section={querySelector:s=>elements[s],querySelectorAll:s=>s==='.drive-track'?trackButtons:indicators};
globalThis.document={activeElement:null};
if (new URL(import.meta.url).searchParams.has('assist')) {
  elements.assist=new Element();
  globalThis.Option=class {};
  elements['.drive-vehicle'].append=()=>{};
  elements['.drive-vehicle'].parentElement={after(){}};
  document.createElement=()=>({style:{},querySelector:s=>s==='select'?elements.assist:{}});
}
const pad={connected:true,axes:[0],buttons:Array.from({length:8},()=>({pressed:false,value:0}))};
Object.defineProperty(globalThis,'navigator',{value:{getGamepads:()=>[pad]},configurable:true});
function setInput({steer=0,throttle=0,brake=0,drift=false,boost=false}={}){pad.axes[0]=-steer;pad.buttons[7].value=Math.max(0,throttle);pad.buttons[6].value=Math.max(0,brake);pad.buttons[0].pressed=Boolean(drift);pad.buttons[2].pressed=Boolean(boost);}
let scene; class HS extends THREE.Scene{constructor(){super();scene=this;}} class HR{setPixelRatio(){}}
globalThis.drivingTestThree={...THREE,Scene:HS,WebGLRenderer:HR};
globalThis.drivingTestCar=()=>{const c=new THREE.Group();c.name='test-car';return c;};
globalThis.drivingTestMaterials=()=>{};
globalThis.drivingTestPolicy=JSON.parse(await readFile(new URL('../src/driving-policy.json',import.meta.url),'utf8'));
globalThis.drivingTestAkinaPolicy=JSON.parse(await readFile(new URL('../src/driving-policy-akina.json',import.meta.url),'utf8'));
globalThis.drivingTestPlaygroundPolicy=JSON.parse(await readFile(new URL('../src/driving-policy-playground.json',import.meta.url),'utf8'));
let source=await readFile(new URL('../src/driving.js',import.meta.url),'utf8');
source=source.replace("import * as THREE from 'three';",'const THREE = globalThis.drivingTestThree;')
 .replace(/^import ([A-Za-z_$][\w$]*) from ['"]\.\/models\/[^'"]+\.js['"];?[ \t]*$/gm,'const $1 = globalThis.drivingTestCar;')
 .replace("from './models/trailerGrounding.js'",`from '${new URL('../src/models/trailerGrounding.js',import.meta.url).href}'`)
 .replace("import { applyRetroMaterials } from './sol/retro.js';",'const applyRetroMaterials = globalThis.drivingTestMaterials;')
 .replace("import defaultPolicy from './driving-policy.json';",'const defaultPolicy = globalThis.drivingTestPolicy;')
 .replace("import akinaPolicy from './driving-policy-akina.json';",'const akinaPolicy = globalThis.drivingTestAkinaPolicy;')
 .replace("import playgroundPolicy from './driving-policy-playground.json';",'const playgroundPolicy = globalThis.drivingTestPlaygroundPolicy;')
  .replace(/from '\.\/(engine-audio|race-session|race-ghost|race-weather|models\/showcase)\.js'/g, (_,name) => `from '${new URL("../src/"+name+".js",import.meta.url).href}'`)
  .replace("from './drift-assist.js'",`from '${new URL('../src/drift-assist.js',import.meta.url).href}'`);
// Enlarge only the flat headless fixture for a 27-second acceleration run.
source=source.replace('halfWidth: 300,','halfWidth: 5000,')
  .replace('bounds: {x:600,z:600}', 'bounds: {x:5000,z:5000}');
const driving=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const {createDrivingDemo,handlingProfile}=driving;
const options={showcaseModels,testFixture:true,track:'figure'};
if (new URL(import.meta.url).searchParams.has('weather')) options.condition=new URL(import.meta.url).searchParams.get('weather');
export let akinaPass;
if (new URL(import.meta.url).searchParams.has('akinaPass')) {
  const { makeAkinaPass }=await import('../src/akina-pass.js');
  options.makeAkinaPass=(three,parent)=>akinaPass=makeAkinaPass(three,parent);
}
export const roadHits=[];
if (new URL(import.meta.url).searchParams.has('roadAudio')) {
  options.createRoadAudio=()=>({
    update(){}, reset(){ roadHits.length=0; },
    hit(kind,strength){ roadHits.push({kind,strength,t:nowMs}); return true; },
  });
}
export let circuit;
if (new URL(import.meta.url).searchParams.has('circuits')) {
  const { circuitPack }=await import('../src/circuit-pack.js');
  options.circuitPack={...circuitPack,
    makeCircuit:(...args)=>circuit=circuitPack.makeCircuit(...args)};
}
if (new URL(import.meta.url).searchParams.has('events')) {
  const {createRaceEvent}=await import('../src/race-event.js');
  const {createOpponents}=await import('../src/opponents.js');
  options.testFixture='portside';
  options.createRaceEvent=createRaceEvent;
  options.createOpponents=make=>createOpponents({make,onPosition(){}});
}
if (new URL(import.meta.url).searchParams.has('soloLine')) {
  const { createSoloLine }=await import('../src/solo-line.js');
  options.createSoloLine=createSoloLine;
  options.soloLineEnabled=true;
}
// Shared race dynamics wiring for the event and dedicated dynamics fixtures.
export let dynamics;
if (new URL(import.meta.url).searchParams.has('events') || new URL(import.meta.url).searchParams.has('dynamics')) {
  const { createRaceDynamics }=await import('../src/race-dynamics.js');
  dynamics=createRaceDynamics();
  options.dynamics=dynamics;
}
const demo=createDrivingDemo(section,options);
let nowMs=0;
function frame(input,fps=60){setInput(input);demo.update(nowMs);nowMs+=1000/fps;return demo.telemetry();}
function reset(){setInput({});for(let i=0;i<3;i++)frame({});elements['.drive-reset'].handlers.click();return frame({});}
function select(id){elements['.drive-vehicle'].value=id;elements['.drive-vehicle'].handlers.change();return reset();}

export { driving, demo, handlingProfile, THREE, scene, trackButtons, elements, frame, select, reset, setInput };
