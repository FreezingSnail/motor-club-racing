// Exercise the same AI and vehicle update loop without a browser or WebGL.
import * as THREE from 'three';
import { readFile } from 'node:fs/promises';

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
const trackButtons=['figure','ridge','playground','akina','irohazaka','usui','hakone','suzuka','endless','dakar','portside','redstone','coastal','alpine','industrial','outback','akina-sprint','usui-sprint','switchyard'].map(id=>{ const el=new Element(); el.dataset.track=id; return el; });
const section = { querySelector: selector => elements[selector], querySelectorAll: selector => selector==='.drive-track' ? trackButtons : indicators };
globalThis.document = { activeElement: null };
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
  // Every default car model import (current and future) shares one safe stub;
  // named helper imports such as trailerGrounding are preserved below.
  .replace(/^import ([A-Za-z_$][\w$]*) from ['"]\.\/models\/[^'"]+\.js['"];?[ \t]*$/gm,'const $1 = globalThis.drivingTestCar;')
  .replace("from './models/trailerGrounding.js'",`from '${new URL('../src/models/trailerGrounding.js',import.meta.url).href}'`)
  .replace("import { applyRetroMaterials } from './sol/retro.js';",'const applyRetroMaterials = globalThis.drivingTestMaterials;')
  .replace("import defaultPolicy from './driving-policy.json';",'const defaultPolicy = globalThis.drivingTestPolicy;')
  .replace("import akinaPolicy from './driving-policy-akina.json';",'const akinaPolicy = globalThis.drivingTestAkinaPolicy;')
  .replace("import playgroundPolicy from './driving-policy-playground.json';",'const playgroundPolicy = globalThis.drivingTestPlaygroundPolicy;')
   .replace(/from '\.\/(engine-audio|race-session|race-weather|models\/showcase)\.js'/g, (_,name) => `from '${new URL("../src/"+name+".js",import.meta.url).href}'`)
  .replace("from './drift-assist.js'",`from '${new URL('../src/drift-assist.js',import.meta.url).href}'`);
const { createDrivingDemo } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const args=process.argv.slice(2).filter(arg=>!arg.startsWith('--'));
const check=process.argv.includes('--check');
const mode=args[1] || 'ai';
const trainingSeed=Number(args[2] || 7249), trials=[];
// Shared slip-angle definitions: a spin frame is a fast frame with a slide of
// at least 75 degrees. --check must reject any spin, including 75-80 degrees
// where the separate maxSlide<80 gate used to let a large slide pass.
const isSpin=(speed,angle)=>speed>2 && angle>=75;
const spinCheck=spinFrames=>spinFrames===0;
if (mode==='self') {
  const spinCases=[[5,75,true],[5,79.9,true],[5,80,true],[2,80,false],[5,74.9,false],[1,90,false]];
  const spinResults=spinCases.map(([speed,angle,expected])=>({speed,angle,expected,actual:isSpin(speed,angle),ok:isSpin(speed,angle)===expected}));
  const spinGate={zeroPasses:spinCheck(0)===true,oneFails:spinCheck(1)===false};
  const ok=spinResults.every(item=>item.ok) && spinGate.zeroPasses && spinGate.oneFails;
  console.log(JSON.stringify({mode,spinResults,spinGate,check:{ok}},null,2));
  if (!ok) process.exitCode=1;
  process.exit();
}
const physicsStats={steps:0,nonFinite:0,maxSpeed:0,maxSlideDegrees:0,spinSteps:0,contactSteps:0,resetEvents:0,lastResetCount:0,maxHeightJump:0,lastY:null,lastReset:null,maxTunnels:0,maxBuildMs:0};
const demo = createDrivingDemo(section,{learning:mode==='train',trainingSeed,onTrial:result => trials.push(result),track:process.env.DRIVING_TRACK,endlessSeed:Number(process.env.DRIVING_ENDLESS_SEED || 1),trialSeconds:Number(process.env.DRIVING_TRIAL_SECONDS || (process.env.DRIVING_TRACK==='akina' ? 220 : 60)),
  onPhysicsStep:step=>{
    physicsStats.steps++;
    if (!['x','z','heading','speed','beta','yawRate'].every(key=>Number.isFinite(step[key]))) physicsStats.nonFinite++;
    if (Number.isFinite(step.y) && physicsStats.lastY!==null && step.resetCount===physicsStats.lastReset) {
      physicsStats.maxHeightJump=Math.max(physicsStats.maxHeightJump,Math.abs(step.y-physicsStats.lastY));
    }
    if (Number.isFinite(step.y)) { physicsStats.lastY=step.y; physicsStats.lastReset=step.resetCount; }
    physicsStats.maxSpeed=Math.max(physicsStats.maxSpeed,step.speed);
    const degrees=Math.abs(step.beta||0)*180/Math.PI;
    physicsStats.maxSlideDegrees=Math.max(physicsStats.maxSlideDegrees,degrees);
    if (isSpin(step.speed,degrees)) physicsStats.spinSteps++;
    if (step.contact) physicsStats.contactSteps++;
    if (step.resetCount>physicsStats.lastResetCount) {
      physicsStats.resetEvents+=step.resetCount-physicsStats.lastResetCount;
      physicsStats.lastResetCount=step.resetCount;
    }
  }});
if (mode === 'routes') {
  const key=key=>elements.canvas.handlers.keydown({key,repeat:false,preventDefault(){},stopPropagation(){}});
  for (const id of ['irohazaka','usui','hakone']) {
    const button=trackButtons.find(item=>item.dataset.track===id);
    button.handlers.click();
    let state=demo.telemetry();
    if (state.track!==id || state.closed || state.elapsed!==0 || button['aria-pressed']!=='true') throw new Error(`Selection failed: ${id}`);
    if (id!=='irohazaka' && !scene.getObjectByName(`${id}-landmark`)) throw new Error(`Missing safe landmark: ${id}`);
    elements['.drive-ai'].handlers.click();
    for (let i=0;i<360;i++) demo.update(i*1000/60);
    state=demo.telemetry();
    if (state.elapsed<=0 || state.routeIndex<=0 || !Number.isFinite(state.x)) throw new Error(`Route did not advance: ${id}`);
    key('r'); state=demo.telemetry();
    if (state.elapsed!==0 || state.routeIndex!==0) throw new Error(`Reset failed: ${id}`);
    elements['.drive-ai'].handlers.click();
  }
  // Dakar Desert: closed flat rally loop with open sand roaming inside bounds.
  {
    const dakarButton=trackButtons.find(item=>item.dataset.track==='dakar');
    const previous=demo.telemetry().track;
    let clock=360*1000/60;
    const step=frames=>{ for (let i=0;i<frames;i++) demo.update(clock+=1000/60); };
    dakarButton.handlers.click();
    let state=demo.telemetry();
    if (state.track!=='dakar' || !state.closed || state.elapsed!==0 || dakarButton['aria-pressed']!=='true') throw new Error('Selection failed: dakar');
    const previousButton=trackButtons.find(item=>item.dataset.track===previous);
    if (previousButton?.['aria-pressed']!=='false') throw new Error('Previous track button stayed pressed');
    if (!scene.getObjectByName('dakar-landmark')) throw new Error('Missing Dakar start gate landmark');
    const meshes=[]; scene.traverse(node=>{ if (node.isMesh || node.isInstancedMesh) meshes.push(node); });
    if (!meshes.some(node=>node.isInstancedMesh)) throw new Error('Dakar scenery was not instanced');
    elements['.drive-ai'].handlers.click();
    step(360);
    state=demo.telemetry();
    if (state.elapsed<=0 || state.routeIndex<=0 || !Number.isFinite(state.x)) throw new Error('Dakar route did not advance');
    // Sand runoff beyond the marked course stays drivable, and the generous
    // bounds let the car roam far off the loop before hitting the edge.
    if (Math.abs(state.x)>=340 || Math.abs(state.z)>=255) throw new Error('Dakar car left the drivable bounds');
    key('r'); state=demo.telemetry();
    if (state.elapsed!==0 || state.routeIndex!==0) throw new Error('Reset failed: dakar');
    elements['.drive-ai'].handlers.click();
    // Switching back to an existing circuit keeps its course and AI intact.
    trackButtons.find(item=>item.dataset.track==='playground').handlers.click();
    state=demo.telemetry();
    if (state.track!=='playground' || !state.closed || dakarButton['aria-pressed']!=='false') throw new Error('Switch back failed: playground');
    elements['.drive-ai'].handlers.click();
    step(180);
    if (demo.telemetry().routeIndex<=0) throw new Error('Switch-back route did not advance');
    elements['.drive-ai'].handlers.click();
  }
  trackButtons.find(item=>item.dataset.track==='akina').handlers.click();
  for (const id of ['irohazaka','usui','hakone','suzuka','endless','dakar','portside','redstone','coastal','alpine','industrial','outback','akina-sprint','usui-sprint','switchyard','figure']) {
    key('t');
    if (demo.telemetry().track!==id) throw new Error(`Cycle failed: ${id}`);
  }
  console.log('Route selection, progress, reset and cycling passed');
  process.exit();
}
if (mode === 'vehicles') {
  const select=elements['.drive-vehicle'];
  const car=scene.getObjectByName('test-car');
  const labels={daytripper:'DAYTRIPPER',rambler:'RAMBLER',campout:'CAMPOUT',longhaul:'LONGHAUL',silverline:'SILVERLINE',bosozoku:'BOSOZOKU CAMPER',mintbosozoku:'MINT BOSOZOKU',roadliner:'ROADLINER'};
  for (const [value,label] of Object.entries(labels)) {
    const before=demo.telemetry().resetCount;
    select.value=value; select.handlers.change();
    if (elements['.drive-speedo-caption'].textContent!==label || demo.telemetry().resetCount!==before+1) throw new Error(`Vehicle switch failed: ${value}`);
    const visible=car.children.filter(child=>child.visible);
    if (visible.length!==(value==='roadliner' ? 0 : 1)) throw new Error(`Wrong visible model: ${value}`);
    demo.update(1000/60);
  }
  console.log('Vehicle selection passed');
  process.exit();
}
if (mode === 'ai' || mode === 'train' || mode === 'fps' || mode === 'vectors') elements['.drive-ai'].handlers.click();
physicsStats.lastResetCount=demo.telemetry?.().resetCount ?? 0;
const initialResetCount=physicsStats.lastResetCount;
const initialContactCount=demo.telemetry?.().contactCount ?? 0;
const keyEvent = (type,key) => elements.canvas.handlers[type]({key,repeat:false,preventDefault(){},stopPropagation(){}});
if (mode === 'tap' || mode === 'drift' || mode === 'hold') { elements.canvas.focus(); keyEvent('keydown','w'); }
let vectorCheck;
if (mode === 'vectors') {
  demo.update(1000/60);
  const aiStarted=elements['.drive-ai'].textContent;
  const vectorsStarted=elements['.drive-vectors'].textContent;
  keyEvent('keydown','v'); keyEvent('keyup','v');
  const aiAfterV=elements['.drive-ai'].textContent;
  const vectorsAfterV=elements['.drive-vectors'].textContent;
  elements['.drive-vectors'].handlers.click();
  const aiAfterButton=elements['.drive-ai'].textContent;
  const vectorsAfterButton=elements['.drive-vectors'].textContent;
  keyEvent('keydown','w');
  const aiAfterDrive=elements['.drive-ai'].textContent;
  keyEvent('keyup','w');
  vectorCheck={
    aiStarted:aiStarted==='TAKE CONTROL',
    vectorKeyToggles:vectorsStarted==='VECTORS ON' && vectorsAfterV==='VECTORS OFF',
    vectorKeyPreservesAI:aiAfterV==='TAKE CONTROL',
    vectorButtonToggles:vectorsAfterButton==='VECTORS ON',
    vectorButtonPreservesAI:aiAfterButton==='TAKE CONTROL',
    drivingInputTakesControl:aiAfterDrive==='WATCH AI DRIVE',
  };
}
const car = scene.getObjectByName('test-car');
let totalSpeed=0, maxSpeed=0, maxAngle=0, driftFrames=0, slideFrames=0, poweredCounterFrames=0, offCourseFrames=0, activeFrames=0;
let driftSpeedSum=0, driftSpeedFrames=0, spinFrames=0, driftEvents=0, wasSliding=false;
let airborneFrames=0, maxHeight=0, trackId=null, maxPitch=0, trackClosed=true, trackSegments=240, finishedRun=false, finishSeconds=0, guardrailFrames=0;
const slideBands=[0,0,0,0,0,0];
let routeIndex=0, routeProgress=0;
const distances=[];
const fps=mode==='fps' ? Number(process.env.DRIVING_FPS || 60) : 60;
if (!(fps>0)) throw new Error(`Invalid DRIVING_FPS: ${process.env.DRIVING_FPS}`);
const dt=1/fps, seconds=Number(args[0] || 90);
const frameCount=mode==='fps' ? Math.round(seconds/dt)+1 : Math.round(seconds/dt);
let lastElapsed=0, maxElapsedStep=0;
for (let frame=0;frame<frameCount;frame++) {
  if (mode === 'tap') {
    if (frame===150) { keyEvent('keydown','a'); keyEvent('keydown',' '); }
    if (frame===156) keyEvent('keyup',' ');
    if (frame===210) { keyEvent('keyup','a'); keyEvent('keydown','d'); keyEvent('keydown',' '); }
    if (frame===216) keyEvent('keyup',' ');
    if (frame===270) keyEvent('keyup','d');
    if (frame===330) { keyEvent('keyup','w'); keyEvent('keydown','s'); }
    if (frame===420) keyEvent('keyup','s');
  }
  if (mode === 'hold') {
    if (frame===180) { keyEvent('keydown','a'); keyEvent('keydown',' '); }
    if (frame===300) { keyEvent('keyup','a'); keyEvent('keydown','d'); }
    if (frame===420) { keyEvent('keyup','d'); keyEvent('keyup',' '); }
    if (frame===480) { keyEvent('keyup','w'); keyEvent('keydown','s'); }
    if (frame===570) keyEvent('keyup','s');
  }
  if (mode === 'drift') {
    if (frame===180) { keyEvent('keydown','a'); keyEvent('keydown',' '); }
    if (frame===300) keyEvent('keyup',' ');
    if (frame===330) { keyEvent('keyup','a'); keyEvent('keydown','d'); }
    if (frame===420) { keyEvent('keyup','d'); keyEvent('keyup','w'); keyEvent('keydown','s'); }
    if (frame===510) keyEvent('keyup','s');
  }
  demo.update(mode==='fps' ? frame*1000/fps : frame*dt*1000);
  const telemetry=demo.telemetry?.() || {};
  const physicalSpeed=Number.isFinite(telemetry.speed) ? telemetry.speed : 0;
  const physicalX=Number.isFinite(telemetry.x) ? telemetry.x : car.position.x;
  const physicalZ=Number.isFinite(telemetry.z) ? telemetry.z : car.position.z;
  if (mode==='fps') {
    const nowElapsed=telemetry.elapsed ?? 0;
    if (frame>0) maxElapsedStep=Math.max(maxElapsedStep,nowElapsed-lastElapsed);
    lastElapsed=nowElapsed;
  }
  if (process.env.DRIVING_TRACE && frame%30===0) console.error(JSON.stringify({t:+(frame*dt).toFixed(2),x:+physicalX.toFixed(2),z:+physicalZ.toFixed(2),heading:+(telemetry.heading||0).toFixed(2),speed:+physicalSpeed.toFixed(2),...telemetry,w:indicators[0].active,a:indicators[1].active,s:indicators[2].active,d:indicators[3].active,space:indicators[4].active}));
  const speed = physicalSpeed;
  const signedAngle = physicalSpeed>.5 && Number.isFinite(telemetry.driftBeta) ? telemetry.driftBeta*180/Math.PI : 0;
  const angle = speed>2 ? Math.abs(signedAngle) : 0;
  totalSpeed += speed; maxSpeed=Math.max(maxSpeed,speed); maxAngle=Math.max(maxAngle,angle);
  if (indicators[4].active) driftFrames++;
  const sliding=speed>2 && angle>=15;
  if (sliding) slideFrames++;
  if (sliding) { driftSpeedSum+=speed; driftSpeedFrames++; }
  if (sliding && !wasSliding) driftEvents++;
  wasSliding=sliding;
  if (isSpin(speed,angle)) spinFrames++;
  if (speed>2) { const edges=[10,20,30,45,60,Infinity]; slideBands[edges.findIndex(edge=>angle<edge)]+=dt; }
  if (sliding && indicators[0].active && ((signedAngle>0 && indicators[3].active) || (signedAngle<0 && indicators[1].active))) poweredCounterFrames++;
  let nearest=Infinity;
  if (Number.isInteger(telemetry.routeSegments)) trackSegments=telemetry.routeSegments;
  if (Number.isFinite(telemetry.endlessTunnels)) physicsStats.maxTunnels=Math.max(physicsStats.maxTunnels,telemetry.endlessTunnels);
  if (Number.isFinite(telemetry.endlessBuildMs)) physicsStats.maxBuildMs=Math.max(physicsStats.maxBuildMs,telemetry.endlessBuildMs);
  if (telemetry.track) { trackId=telemetry.track; maxHeight=Math.max(maxHeight,telemetry.height||0); maxPitch=Math.max(maxPitch,Math.abs(telemetry.pitch||0)); if (telemetry.airborne) airborneFrames++; if (telemetry.barrierHit>0) guardrailFrames++; }
  if (typeof telemetry.closed==='boolean') trackClosed=telemetry.closed;
  if (telemetry.finished) { finishedRun=true; finishSeconds=telemetry.finishTime||0; }
  if (Number.isFinite(telemetry.courseDistance)) nearest=telemetry.courseDistance;
  else {
    for (let i=0;i<240;i++) {
      const t=i/240*Math.PI*2;
      nearest=Math.min(nearest,Math.hypot(physicalX-30*Math.sin(t),physicalZ-17*Math.sin(2*t)));
    }
  }
  distances.push(nearest); if ((telemetry.track && telemetry.track!=='figure') ? telemetry.offCourse : nearest>10) offCourseFrames++;
  if (telemetry.track && telemetry.track!=='figure' && Number.isInteger(telemetry.routeIndex)) {
    const advance=(telemetry.routeIndex-routeIndex+telemetry.routeSegments)%telemetry.routeSegments;
    routeIndex=telemetry.routeIndex; routeProgress+=advance;
  } else {
    let forwardDistance=Infinity, advance=0;
    for (let step=0;step<=18;step++) {
      const t=((routeIndex+step)%240)/240*Math.PI*2;
      const distance=Math.hypot(physicalX-30*Math.sin(t),physicalZ-17*Math.sin(2*t));
      if (distance<forwardDistance) { forwardDistance=distance; advance=step; }
    }
    routeIndex=(routeIndex+advance)%240; routeProgress+=advance;
  }
  if (speed>2) activeFrames++;
}
distances.sort((a,b)=>a-b);
const finalTelemetry=demo.telemetry?.() || {};
const runResetCount=(finalTelemetry.resetCount ?? initialResetCount)-initialResetCount;
const runContactCount=(finalTelemetry.contactCount ?? initialContactCount)-initialContactCount;
const result={mode,seconds,trainingSeed,trainingStatus:mode!=='tap'&&mode!=='drift' ? elements['.driving-status'].textContent : undefined,trials:mode==='train' ? trials : undefined,track:trackId,closed:trackClosed,finished:finishedRun,finishSeconds:+finishSeconds.toFixed(1),endlessDistance:finalTelemetry.endlessDistance,endlessTrims:finalTelemetry.endlessTrims,endlessTunnels:finalTelemetry.endlessTunnels,maxTunnels:physicsStats.maxTunnels,endlessBuildMs:finalTelemetry.endlessBuildMs,maxBuildMs:physicsStats.maxBuildMs,endlessDescent:finalTelemetry.endlessDescent,approximateLaps:+(trackClosed ? routeProgress/Math.max(1,trackSegments) : routeProgress/Math.max(1,trackSegments)).toFixed(2), meanSpeed:+(totalSpeed/(seconds/dt)).toFixed(2), maxSpeed:+maxSpeed.toFixed(2), maxSlideDegrees:+maxAngle.toFixed(1), slidingOver15DegreesSeconds:+(slideFrames*dt).toFixed(1), slideBandsSeconds:slideBands.map(value=>+value.toFixed(1)), averageDriftSpeed:+(driftSpeedFrames ? driftSpeedSum/driftSpeedFrames : 0).toFixed(2), driftEvents, spinSeconds:+(spinFrames*dt).toFixed(1), poweredCountersteerSeconds:+(poweredCounterFrames*dt).toFixed(1), driftInputSeconds:+(driftFrames*dt).toFixed(1), movingSeconds:+(activeFrames*dt).toFixed(1), outsidePaintSeconds:+(offCourseFrames*dt).toFixed(1), airborneSeconds:+(airborneFrames*dt).toFixed(1), maxHeight:+maxHeight.toFixed(2), maxPitchDegrees:+(maxPitch*180/Math.PI).toFixed(1), guardrailSeconds:+(guardrailFrames*dt).toFixed(1), trackDistance95thPercentile:+distances[Math.floor(distances.length*.95)].toFixed(2), estimatedResets:runResetCount,contactEvents:runContactCount,physicsSteps:physicsStats.steps,physicsMaxSlideDegrees:+physicsStats.maxSlideDegrees.toFixed(2),physicsMaxHeightJump:+physicsStats.maxHeightJump.toFixed(2),physicsSpinSteps:physicsStats.spinSteps,physicsContactSteps:physicsStats.contactSteps,physicsResetEvents:physicsStats.resetEvents,nonFinitePhysicsSteps:physicsStats.nonFinite,physicsSubstepPeakGap:+(physicsStats.maxSlideDegrees-maxAngle).toFixed(2)};
if (mode==='fps') { result.fps=fps; result.elapsedSeconds=+lastElapsed.toFixed(3); result.maxElapsedStepSeconds=+maxElapsedStep.toFixed(4); }
if (mode==='vectors') result.vectors=vectorCheck;
if (check) {
  if (mode==='fps') {
    const expectedSeconds=(frameCount-1)*dt;
    const expectedSteps=Math.round(seconds*120);
    const checks={
      elapsed:Math.abs(lastElapsed-expectedSeconds)<=0.2,
      // One extra fixed step may land in a frame from accumulator residue;
      // a real backlog would show several frames of extra simulation.
      noBurst:maxElapsedStep<=dt+1/120+0.001,
      stepCount:Math.abs(physicsStats.steps-expectedSteps)<=2,
      finite:physicsStats.nonFinite===0 && Number.isFinite(totalSpeed) && Number.isFinite(maxSpeed),
      collectorPeak:physicsStats.maxSlideDegrees+1e-6>=maxAngle,
    };
    result.check={ok:Object.values(checks).every(Boolean),expectedSeconds:+expectedSeconds.toFixed(3),expectedSteps,...checks};
  } else if (mode==='vectors') {
    result.check={ok:Object.values(vectorCheck).every(Boolean),...vectorCheck};
  } else {
    // The four finite mountain routes are about five times their original 3D
    // length. Require a meaningful fraction of one extended descent instead of
    // four laps of the old short course. The racing driver must avoid contact.
    const extendedRoute=['akina','irohazaka','usui','hakone'].includes(trackId);
    const checks={resets:runResetCount===0,offCourse:offCourseFrames*dt<2,laps:routeProgress/Math.max(1,trackSegments)>=(extendedRoute ? 0.3 : 4),contacts:runContactCount===0,maxSlide:maxAngle<80,spins:physicsStats.spinSteps===0,speed:totalSpeed/(seconds/dt)>8};
    if (trackId==='ridge') { checks.laps=routeProgress/Math.max(1,trackSegments)>=3; checks.jump=airborneFrames*dt>0.15; checks.tilt=maxPitch>.15; }
    if (trackId==='playground') { checks.laps=routeProgress/Math.max(1,trackSegments)>=1; checks.offCourse=offCourseFrames*dt<15; checks.tilt=maxPitch>.05; }
    if (trackId==='dakar') { checks.laps=routeProgress/Math.max(1,trackSegments)>=1; checks.offCourse=offCourseFrames*dt<15; }
    if (trackId==='akina') { checks.laps=routeProgress/Math.max(1,trackSegments)>=0.3; checks.tilt=maxPitch>.13; checks.offCourse=offCourseFrames*dt<10; }
    if (trackId==='endless') {
      checks.laps=true;
      checks.finished=!finishedRun;
      checks.window=(finalTelemetry.endlessTrims ?? 0)>0;
      checks.tunnels=physicsStats.maxTunnels>0;
      checks.build=physicsStats.maxBuildMs<60;
      checks.distance=(finalTelemetry.endlessDistance ?? 0)>1500;
      checks.descent=(finalTelemetry.endlessDescent ?? 0)>100;
      checks.heightJump=physicsStats.maxHeightJump<.75;
      checks.offCourse=offCourseFrames*dt<10;
    }
    result.check={ok:Object.values(checks).every(Boolean),...checks};
  }
  if (!result.check.ok && (mode==='ai' || mode==='fps' || mode==='vectors')) process.exitCode=1;
}
console.log(JSON.stringify(result,null,2));
