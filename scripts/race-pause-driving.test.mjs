// Focused headless acceptance for shared pause/audio gating and road events.
// Run: node --test poc/scripts/race-pause-driving.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { showcaseModels } from '../src/models/showcase.js';

class Element {
  constructor() { this.handlers={}; this.dataset={}; this.classList={ toggle:(name,value)=>{ this[name]=value; } }; }
  addEventListener(type,fn) { this.handlers[type]=fn; }
  setAttribute(name,value) { this[name]=value; }
  focus() { document.activeElement=this; }
}
const elements=Object.fromEntries(['canvas','.driving-status','.drive-reset','.drive-ai','.drive-vectors','.drive-vehicle','.drive-speedo-caption'].map(key=>[key,new Element()]));
elements['.drive-ai'].textContent='WATCH AI DRIVE';
elements['.drive-vectors'].textContent='VECTORS ON';
const indicators=['w','a','s','d','space','shift'].map(key=>{ const el=new Element(); el.dataset.key=key; return el; });
const trackButtons=['figure','ridge','playground','akina','irohazaka','usui','hakone','endless','dakar','portside','switchyard','coastal','industrial','akina-sprint','redstone','alpine','outback','audio-wall'].map(id=>{ const el=new Element(); el.dataset.track=id; return el; });
const section={ querySelector:s=>elements[s], querySelectorAll:s=>s==='.drive-track'?trackButtons:indicators };
globalThis.document={ activeElement:null };
const pad={ connected:true, axes:[0], buttons:Array.from({length:8},()=>({pressed:false,value:0})) };
Object.defineProperty(globalThis,'navigator',{ value:{ getGamepads:()=>[pad] }, configurable:true });
function setInput({steer=0,throttle=0,brake=0,drift=false,boost=false}={}) {
  pad.axes[0]=-steer; pad.buttons[7].value=Math.max(0,throttle); pad.buttons[6].value=Math.max(0,brake);
  pad.buttons[0].pressed=Boolean(drift); pad.buttons[2].pressed=Boolean(boost);
}

// Minimal WebAudio fake for the shared audio graph and node/parameter calls.
class Param {
  constructor(value=0) { this.value=value; this.calls=[]; }
  cancelScheduledValues(t) { this.calls.push({op:'cancel',args:[t]}); return this; }
  setValueAtTime(v,t) { this.value=v; this.calls.push({op:'set',args:[v,t]}); return this; }
  linearRampToValueAtTime(v,t) { this.value=v; this.calls.push({op:'linear',args:[v,t]}); return this; }
  exponentialRampToValueAtTime(v,t) { this.value=v; this.calls.push({op:'exponential',args:[v,t]}); return this; }
  setTargetAtTime(v,t,c) { this.value=v; this.calls.push({op:'target',args:[v,t,c]}); return this; }
}
class BaseNode { constructor(context) { this.context=context; this.outputs=[]; } connect(node) { this.outputs.push(node); return node; } disconnect() { this.outputs=[]; } }
class GainNode extends BaseNode { constructor(context,value=1) { super(context); this.gain=new Param(value); context.gains.push(this); } }
class FilterNode extends BaseNode {
  constructor(context) { super(context); this.type='lowpass'; this.frequency=new Param(350); this.Q=new Param(1); this.gain=new Param(0); context.filters.push(this); }
}
class OscNode extends BaseNode {
  constructor(context) { super(context); this.type='sine'; this.frequency=new Param(440); this.detune=new Param(0); context.oscs.push(this); }
  start() { this.started=true; } stop() { this.stopped=true; } setPeriodicWave() {}
}
class NoiseNode extends BaseNode {
  constructor(context) { super(context); this.buffer=null; this.loop=false; this.started=false; context.sources.push(this); }
  start() { this.started=true; } stop() { this.stopped=true; }
}
const audioContexts=[];
let activeContext=null;
class FakeAudioContext {
  constructor() {
    this.currentTime=0; this.sampleRate=800; this.state='suspended'; this.destination={};
    this.gains=[]; this.filters=[]; this.oscs=[]; this.sources=[]; this.resumeCalls=0;
    audioContexts.push(this); activeContext=this;
  }
  createGain() { return new GainNode(this); }
  createBiquadFilter() { return new FilterNode(this); }
  createOscillator() { return new OscNode(this); }
  createBufferSource() { return new NoiseNode(this); }
  createBuffer(channels,length,rate) { const data=new Float32Array(Math.min(length,800)); return { duration:length/rate, getChannelData:()=>data }; }
  createPeriodicWave() { return {}; }
  resume() { this.resumeCalls++; this.state='running'; return Promise.resolve(); }
}
globalThis.AudioContext=FakeAudioContext;

const { createRoadAudio }=await import('../src/race-road-audio.js');
const { createRaceEvent }=await import('../src/race-event.js');
const { createOpponents }=await import('../src/opponents.js');
const { createRaceDynamics }=await import('../src/race-dynamics.js');
const setupApi=await import('../src/race-setup.js');
const roadCalls={ createCalls:0, updateCount:0, lastUpdate:null, hits:[], resets:0, master:null };
function spyRoadAudio(context,noise,master) {
  roadCalls.createCalls++; roadCalls.master=master;
  const road=createRoadAudio(context,noise,master);
  return {
    update(spec={}) { roadCalls.updateCount++; roadCalls.lastUpdate=spec; return road.update(spec); },
    hit(kind,strength) { roadCalls.hits.push({kind,strength,time:context.currentTime}); return road.hit(kind,strength); },
    reset() { roadCalls.resets++; return road.reset(); },
  };
}

let scene;
class HeadlessScene extends THREE.Scene { constructor() { super(); scene=this; } }
class HeadlessRenderer { setPixelRatio() {} }
globalThis.drivingTestThree={ ...THREE, Scene:HeadlessScene, WebGLRenderer:HeadlessRenderer };
globalThis.drivingTestCar=()=>{ const car=new THREE.Group(); car.name='test-car'; return car; };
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
  .replace(/from '\.\/(engine-audio|race-session|race-weather|models\/showcase)\.js'/g,(_,name)=>`from '${new URL('../src/'+name+'.js',import.meta.url).href}'`)
  .replace("from './drift-assist.js'",`from '${new URL('../src/drift-assist.js',import.meta.url).href}'`);
source=source.replace('const TRACK_DEFS = {', `const TRACK_DEFS = {
  'audio-wall': { id:'audio-wall', label:'AUDIO WALL', style:'lot', closed:false, elevated:false, halfWidth:100, shoulder:3, segments:20, bounds:{x:12,z:8}, point:t=>new THREE.Vector2(t*600/(2*Math.PI),0), height:()=>0 },
`).replace('halfWidth: 300,','halfWidth: 5000,').replace('bounds: {x:600,z:600}','bounds: {x:5000,z:5000}');
const driving=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const dynamics=createRaceDynamics();
const demo=driving.createDrivingDemo(section,{
  showcaseModels, testFixture:'portside', track:'portside',
  createRaceEvent, createOpponents:make=>createOpponents({make,onPosition(){}}),
  dynamics, createRoadAudio:spyRoadAudio,
});
let nowMs=0, volumeGain=null;
function syncAudioTime() { if (activeContext) activeContext.currentTime=nowMs/1000; }
function frame(input={},fps=60) {
  setInput(input); syncAudioTime();
  demo.update(nowMs); nowMs+=1000/fps;
  return demo.telemetry();
}
function reset() { setInput({}); for(let i=0;i<3;i++) frame({}); elements['.drive-reset'].handlers.click(); return frame({}); }
function select(id) { elements['.drive-vehicle'].value=id; elements['.drive-vehicle'].handlers.change(); return reset(); }
const key=(name,down,timeStamp=nowMs,repeat=false)=>{
  syncAudioTime();
  return elements.canvas.handlers[down?'keydown':'keyup']({ key:name, timeStamp, repeat, preventDefault(){}, stopPropagation(){} });
};
function course(id) { trackButtons.find(button=>button.dataset.track===id).handlers.click(); }

test('pause freezes the busy race, rebases time and clears stale input while loading silent',()=>{
  assert.equal(audioContexts.length,0,'no AudioContext on load');
  assert.equal(roadCalls.createCalls,0,'no road audio before interaction');
  demo.setMasterVolume(.4);
  demo.setMasterVolume(2);
  assert.equal(audioContexts.length,0,'setting volume never creates AudioContext');
  demo.setMasterVolume(1);
  assert.equal(demo.setMasterVolume(-.2),0);
  demo.setMasterVolume(1);

  select('mbattack');
  demo.setEventMode('race',true);
  syncAudioTime(); key('w',true,nowMs,false); // valid user gesture unlocks once
  assert.equal(audioContexts.length,1,'one shared AudioContext after a gesture');
  assert.equal(roadCalls.createCalls,1,'road voices created on the shared graph');
  assert.equal(audioContexts[0].resumeCalls,1,'gesture resumes suspended context');
  volumeGain=audioContexts[0].gains.find(gain=>gain.gain.value===1);
  assert.ok(volumeGain,'default master volume is 1 on the separate volume node');
  // Drive through the countdown and into a busy race with traffic.
  let snapshot;
  for (let i=0;i<400;i++) {
    frame({ throttle:1, steer:.15 },60);
    snapshot=demo.eventSnapshot();
    if (snapshot.phase==='running' && snapshot.elapsed>.35) break;
  }
  assert.equal(snapshot.phase,'running');
  assert.equal(audioContexts[0].resumeCalls,1,'no per-frame resume calls');
  assert.equal(audioContexts.length,1,'no extra contexts while driving');
  const beforeSnapshot=demo.eventSnapshot();
  const beforeTelemetry=demo.telemetry();
  const beforeUpdates=roadCalls.updateCount;
  const beforeHits=roadCalls.hits.length;
  const beforeResets=roadCalls.resets;

  demo.setPaused(true);
  assert.ok(roadCalls.resets>beforeResets,'pause cancels one-shots and rolling texture');
  assert.equal(roadCalls.master.gain.value,0,'pause closes the shared playback gate');
  for (let i=0;i<50;i++) frame({ throttle:1, steer:-1, drift:true, boost:true },20);
  assert.deepEqual(demo.eventSnapshot(),beforeSnapshot,'event clock, score, countdown and place stay frozen');
  // Pause rebases transient turbo pressure so stale lift/afterfire cues cannot
  // replay; every physics, input and competitor field must still be frozen.
  const freezeFields = telemetry => {
    const { boost, boostPsi, boostMaxPsi, antiLag, ...frozen } = telemetry;
    return frozen;
  };
  assert.deepEqual(freezeFields(demo.telemetry()),freezeFields(beforeTelemetry),
    'physics, inputs and competitors stay frozen');
  assert.equal(roadCalls.updateCount,beforeUpdates,'no road audio updates while paused');
  assert.equal(roadCalls.hits.length,beforeHits,'no new hits while paused');
  assert.equal(audioContexts[0].resumeCalls,1,'paused frames never resume audio');

  // Stale repeated keydown, hotkeys and touch changes are ignored while paused.
  const resetCount=beforeTelemetry.resetCount;
  key('r',true,nowMs,true);
  key('t',true,nowMs,true);
  key('v',true,nowMs,true);
  key('w',true,nowMs,true);
  key('q',true,nowMs,true);
  demo.setTouchInput({ throttle:1, steer:1, handbrake:true },nowMs);
  for (let i=0;i<10;i++) frame({},60);
  assert.equal(demo.telemetry().resetCount,resetCount,'paused hotkeys do not reset');
  assert.equal(demo.telemetry().track,'portside','paused hotkeys do not switch track');
  assert.deepEqual(demo.eventSnapshot(),beforeSnapshot);

  demo.setPaused(false);
  // Release pad and keys before resuming: nothing stale may replay.
  setInput({});
  const first=frame({},60);
  assert.ok(Math.abs(first.elapsed-beforeTelemetry.elapsed)<1e-9,'resume rebases time with no jump');
  for (let i=0;i<3;i++) frame({},60);
  const fresh=demo.telemetry();
  assert.equal(fresh.throttleInput,0,'held throttle/touch cleared across pause');
  assert.equal(fresh.steerInput,0,'held steer/touch cleared across pause');
  for (let i=0;i<60;i++) frame({},60);
  const resumed=demo.telemetry();
  assert.ok(resumed.elapsed-beforeTelemetry.elapsed<1.2,'only fresh time after pause is simulated');
  assert.ok(demo.eventSnapshot().place>=1 && demo.eventSnapshot().total===4,'competitors remain in the race');
  const afterUpdates=roadCalls.updateCount;
  assert.ok(afterUpdates>=beforeUpdates,'normal updates continue after silence');
  frame({ throttle:1 },60);
  assert.ok(roadCalls.updateCount>afterUpdates,'road audio continues after resume');
  assert.ok(roadCalls.lastUpdate.active,'road audio active while driving after resume');
  assert.ok(roadCalls.master.gain.value>0,'playback gate reopens for fresh driving');
});

test('held gamepad triggers, drift and stale manual shifts do not stick across pause',()=>{
  demo.setPaused(false);
  demo.setTouchMenuOpen(false);
  select('mbattack');
  demo.setEventMode('drift');
  frame({ throttle:1, steer:.4, drift:true },60);
  const moving=demo.telemetry();
  assert.ok(moving.speed>0 && moving.handbrakeBlend>0,'gamepad inputs are active before pause');
  demo.setPaused(true);
  setInput({}); // physical release happens while frames are frozen
  for (let i=0;i<20;i++) frame({},30);
  demo.setPaused(false);
  frame({},60);
  for (let i=0;i<90;i++) frame({},60);
  const released=demo.telemetry();
  assert.equal(released.throttleInput,0,'throttle does not stick after release during pause');
  assert.equal(released.steerInput,0,'steer does not stick after release during pause');
  assert.ok(released.handbrakeBlend<.2,`handbrake does not stick after release during pause (${released.handbrakeBlend})`);

  // Manual gearbox: a Y press held across pause must not fire a stale upshift.
  try {
    dynamics.setMode('custom');
    dynamics.save('mbattack',{ mode:'custom', tune:setupApi.defaultTune('mbattack'),
      aids:{ ...setupApi.defaultAids('custom'), automatic:false } });
    select('mbattack');
    demo.setEventMode('drift');
    pad.buttons[3].pressed=true;
    frame({},60);
    frame({},60);
    assert.equal(demo.telemetry().gear,2,'fresh Y press upshifts');
    demo.setPaused(true);
    for (let i=0;i<10;i++) frame({},60);
    demo.setPaused(false);
    frame({},60); frame({},60);
    assert.equal(demo.telemetry().gear,2,'held stale Y does not upshift again on resume');
    pad.buttons[3].pressed=false;
    frame({},60); frame({},60);
    pad.buttons[3].pressed=true;
    frame({},60); frame({},60);
    assert.equal(demo.telemetry().gear,3,'a fresh Y press works after resume');
    pad.buttons[3].pressed=false;
  } finally {
    pad.buttons[3].pressed=false;
    dynamics.setMode('auto');
    dynamics.save('mbattack',{ mode:'auto', tune:setupApi.defaultTune('mbattack'), aids:setupApi.defaultAids('auto') });
    select('mbattack');
  }
});

test('fixed-step wall hits, volume gating and finish silence stay enclosed',()=>{
  demo.setPaused(false);
  demo.setTouchMenuOpen(false);
  select('mbattack');
  demo.setEventMode('drift');
  course('audio-wall');
  const idleStart=roadCalls.hits.length;
  frame({},60);
  assert.equal(roadCalls.hits.length,idleStart,'at rest on the grid no hit fires');
  assert.equal(roadCalls.lastUpdate.speed,0,'at rest rolling texture is silent');
  const updatesBeforeStart=roadCalls.updateCount;
  // Slow 10 fps render frames still simulate fixed steps and catch the wall.
  let hitCount=0;
  for (let i=0;i<100 && !hitCount;i++) {
    frame({ throttle:1 },10);
    hitCount=roadCalls.hits.filter(hit=>hit.kind==='wall').length;
  }
  const wall=roadCalls.hits.find(hit=>hit.kind==='wall');
  assert.ok(wall,'slow frames detect the wall hit at fixed step');
  assert.ok(wall.strength>0 && wall.strength<=1,'wall strength is bounded by impact velocity');
  assert.equal(roadCalls.hits.filter(hit=>hit.kind==='curb' || hit.kind==='landing' || hit.kind==='opponent').length,0,
    'no unrelated hits during a straight wall impact');
  assert.ok(roadCalls.updateCount>updatesBeforeStart);

  // Volume is separate from the playback gate: mute wins while driving.
  assert.ok(volumeGain,'shared graph exposes volume gain');
  demo.setMasterVolume(0);
  const muteTargets=volumeGain.gain.calls.filter(call=>call.op==='target').at(-1);
  assert.equal(muteTargets.args[0],0,'mute sets the user volume to zero');
  assert.ok(roadCalls.master.gain.value>0,'mute does not depend on the playback gate');
  demo.setMasterVolume(1);
  const unmuteTargets=volumeGain.gain.calls.filter(call=>call.op==='target').at(-1);
  assert.equal(unmuteTargets.args[0],1,'unmute restores the user volume');

  // Pause closes gate and cancels one-shots; event finish also silences.
  const hitsBeforePause=roadCalls.hits.length;
  demo.setPaused(true);
  for (let i=0;i<30;i++) frame({ throttle:1, steer:1 },20);
  assert.equal(roadCalls.hits.length,hitsBeforePause,'paused incident records no new hits');
  assert.equal(roadCalls.master.gain.value,0,'pause gate closed');
  demo.setPaused(false);

  // Finish a real event with AI and confirm every voice is gated afterwards.
  course('portside');
  select('mbattack');
  demo.setEventMode('race',true);
  elements['.drive-ai'].handlers.click();
  for (let i=0;i<2500 && !demo.telemetry().finished;i++) frame({},10);
  assert.equal(demo.eventSnapshot().phase,'finished','event finishes');
  const resetsAtFinish=roadCalls.resets;
  const updatesAtFinish=roadCalls.updateCount;
  const hitsAtFinish=roadCalls.hits.length;
  assert.ok(resetsAtFinish>0,'finish cancels one-shots');
  for (let i=0;i<12;i++) frame({},60);
  assert.equal(roadCalls.updateCount,updatesAtFinish,'no road audio updates after finish');
  assert.equal(roadCalls.hits.length,hitsAtFinish,'no hits after finish');
  assert.equal(roadCalls.master.gain.value,0,'shared gate stays silent after finish');

  // Retry fresh driving: sound must reopen cleanly.
  elements['.drive-reset'].handlers.click();
  demo.setEventMode('drift');
  course('audio-wall');
  frame({},60);
  const staleUpdates=roadCalls.updateCount;
  for (let i=0;i<8;i++) frame({ throttle:1 },60);
  assert.ok(roadCalls.updateCount>staleUpdates,'road updates resume after retry');
  assert.ok(roadCalls.lastUpdate.active && roadCalls.lastUpdate.speed>0,'rolling texture active on fresh drive');
});
