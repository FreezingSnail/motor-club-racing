// Run candidate controllers against the actual RV physics, imported in memory.
// All candidate hooks, initial-state injection and automated-driver hooks exist
// only in this runner. The production viewer and saved policies are untouched.
import * as THREE from 'three';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {profile} from './drift-candidates.mjs';
import * as live from '../../src/drift-assist.js';
const root=new URL('../../',import.meta.url);
const source=await readFile(new URL('scripts/experiments/fixtures/driving-before-balanced.js',root),'utf8');
for(const hook of ['const entryKickScale=!aiEnabled ? .35 : 1;',
  'normalAccel:baseAccelX*travelNormal.x+baseAccelZ*travelNormal.y,',
  'const frontCapacity=V.muFront*loadFront*gripScale;',
  'velocity.addScaledVector(forward,driveForce*dt);',
  'velocity.set(0,0); car.rotation.set(0,heading,0);']) {
  if(!source.includes(hook))throw new Error(`Production source changed; review experiment hook: ${hook}`);
}
const policies=await Promise.all(['','-akina','-playground'].map(async id=>JSON.parse(await readFile(new URL(`src/driving-policy${id}.json`,root),'utf8'))));
let serial=0;
async function harness(candidate,{speed=0,figure=false}={}) {
  class Element {
    constructor(){this.handlers={};this.dataset={};this.classList={toggle(){}};}
    addEventListener(t,f){this.handlers[t]=f;} setAttribute(){} focus(){document.activeElement=this;}
  }
  const elements=Object.fromEntries(['canvas','.driving-status','.drive-reset','.drive-ai','.drive-vectors'].map(k=>[k,new Element()]));
  const indicators=['w','a','s','d','space','shift'].map(key=>{const e=new Element();e.dataset.key=key;return e;});
  const section={querySelector:k=>elements[k],querySelectorAll:k=>k==='[data-key]'?indicators:[]};
  globalThis.document={activeElement:elements.canvas};
  const pad={connected:true,axes:[0],buttons:Array.from({length:8},()=>({value:0,pressed:false}))};
  Object.defineProperty(globalThis,'navigator',{value:{getGamepads:()=>[pad]},configurable:true});
  globalThis.driftExperiment={THREE:{...THREE,WebGLRenderer:class{setPixelRatio(){}}},
    car:()=>new THREE.Group(),materials:()=>{},policies,controller:candidate==='live'?live:profile(candidate,JSON.parse(process.env.DRIFT_OVERRIDES||'{}')),speed};
  let s=(candidate==='live'?await readFile(new URL('src/driving.js',root),'utf8'):source).replace("import * as THREE from 'three';",'const THREE=globalThis.driftExperiment.THREE;')
    // Every default car model import (current and future) shares one safe stub;
    // named helper imports such as trailerGrounding are preserved below.
    .replace(/^import ([A-Za-z_$][\w$]*) from ['"]\.\/models\/[^'"]+\.js['"];?[ \t]*$/gm,'const $1=globalThis.driftExperiment.car;')
    .replace(/from '\.\/(engine-audio|race-session|models\/showcase)\.js'/g, (_,name) => `from '${new URL('src/'+name+'.js',root).href}'`)
    .replace("from './models/trailerGrounding.js'",`from '${new URL('../../src/models/trailerGrounding.js',import.meta.url).href}'`)
    .replace("import { applyRetroMaterials } from './sol/retro.js';",'const applyRetroMaterials=globalThis.driftExperiment.materials;')
    .replace("import defaultPolicy from './driving-policy.json';",'const defaultPolicy=globalThis.driftExperiment.policies[0];')
    .replace("import akinaPolicy from './driving-policy-akina.json';",'const akinaPolicy=globalThis.driftExperiment.policies[1];')
    .replace("import playgroundPolicy from './driving-policy-playground.json';",'const playgroundPolicy=globalThis.driftExperiment.policies[2];')
    .replace(/^import \{ createDriftAssistState.*$/m,'const {createDriftAssistState,resetDriftAssist,releaseDriftAssist,stepDriftIntent,computeDriftAssist,DRIFT_TUNING}=globalThis.driftExperiment.controller;')
;
  if(candidate!=='live') s=s.replace('const entryKickScale=!aiEnabled ? .35 : 1;','const entryKickScale=globalThis.driftExperiment.controller.entryKickScale;')
    .replace('normalAccel:baseAccelX*travelNormal.x+baseAccelZ*travelNormal.y,','yawAccel, normalAccel:baseAccelX*travelNormal.x+baseAccelZ*travelNormal.y,')
    .replace('speed,beta:preBeta,yawRate,steer:steerInput,throttle,brake,','speed,beta:preBeta,yawRate,steer:steerInput,throttle,brake,yawLoss:yawRate*(V.yawDamping+V.spinDamping*THREE.MathUtils.smoothstep(Math.abs(preBeta),.7,1.3)),')
    .replace('velocity.set(0,0); car.rotation.set(0,heading,0);',`velocity.set(Math.cos(heading)*globalThis.driftExperiment.speed,-Math.sin(heading)*globalThis.driftExperiment.speed); car.rotation.set(0,heading,0);`);
  // Retaps in experimental profiles tighten the line instead of restarting the
  // legacy handbrake/grip-cut sequence. Initial entry remains the same.
  if(candidate!=='live') s=s.replace('const driftPressed=Boolean(space && !previousSpace);',`const driftPressed=Boolean(space && !previousSpace);
    const experimentalRetap=globalThis.driftExperiment.controller.tapMode && space && (driftPressed ? driftAssist.phase==='hold' : driftAssist.experimentalRetapHeld);
    driftAssist.experimentalRetapHeld=experimentalRetap;`)
    .replace('if ((space && !previousSpace) || (assistBrakeDrift && !previousAssist))','if ((space && !previousSpace && !experimentalRetap) || (assistBrakeDrift && !previousAssist))')
    .replace('Math.max(space ? 1 : 0, assistBrakeDrift','Math.max(space && !experimentalRetap ? 1 : 0, assistBrakeDrift')
    .replace('const frontCapacity=V.muFront*loadFront*gripScale;',`const experimentTyreScale=1-playerAssist*(1-(globalThis.driftExperiment.controller.tyreScaleNeutral??1))*(1-Math.max(0,steerInput*driftAssist.side));
    const frontCapacity=V.muFront*loadFront*gripScale*experimentTyreScale;`)
    .replace('const rearCapacity=V.muRear*loadRear*gripScale*','const rearCapacity=V.muRear*loadRear*gripScale*experimentTyreScale*')
    .replace('const baseAccelX=right.x*latAccelBase+forward.x*driveForce;',`const experimentDrive=forward.clone().lerp(travelDirection,(globalThis.driftExperiment.controller.engineTravelBlend||0)*playerAssist).normalize();
    const baseAccelX=right.x*latAccelBase+experimentDrive.x*driveForce;`)
    .replace('right.y*latAccelBase+forward.y*driveForce','right.y*latAccelBase+experimentDrive.y*driveForce')
    .replace('velocity.addScaledVector(forward,driveForce*dt);','velocity.addScaledVector(experimentDrive,driveForce*dt);');
  s=s.replace('velocity.set(0,0); car.rotation.set(0,heading,0);',`velocity.set(Math.cos(heading)*globalThis.driftExperiment.speed,-Math.sin(heading)*globalThis.driftExperiment.speed); car.rotation.set(0,heading,0);`);
  if(figure) s=s.replace('if (aiEnabled) driveAI(dt);','driveAI(dt);').replaceAll('const input=aiEnabled ? aiKeys : keys;','const input=aiKeys;');
  s+=`\n// experiment ${++serial}`;
  const {createDrivingDemo}=await import(`data:text/javascript;base64,${Buffer.from(s).toString('base64')}`);
  const demo=createDrivingDemo(section,figure?{track:'figure'}:{testFixture:true});
  let time=0;
  const step=({steer=0,throttle=1,brake=0,drift=false}={})=>{
    pad.axes[0]=-steer;pad.buttons[7].value=throttle;pad.buttons[6].value=brake;pad.buttons[0].pressed=drift;
    demo.update(time*1000);time+=1/120;
    return {...demo.telemetry(),t:time};
  };
  step({});return {step};
}
const round=x=>Number.isFinite(x)?+x.toFixed(3):null;
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
function metrics(samples,entrySpeed,goal=0) {
  let turn=0,distance=0,maxCross=0,previous=null,completion=null,spins=0,off=0,toGoalRadius=null;
  for(const s of samples){
    const travel=s.heading-s.driftBeta;
    if(previous!==null) turn+=wrap(travel-previous);previous=travel;
    distance+=s.speed/120;
    if(goal&&completion===null&&Math.abs(turn)>=goal) {completion=s.t-samples[0].t;toGoalRadius=distance/Math.abs(turn);}
    if(Math.abs(s.driftBeta)>=75*Math.PI/180&&s.speed>2)spins++;
    if(s.offCourse)off++;
    maxCross=Math.max(maxCross,s.courseDistance);
  }
  const mean=key=>samples.reduce((n,s)=>n+s[key],0)/samples.length;
  return {entrySpeed,meanSpeed:round(mean('speed')),finalSpeed:round(samples.at(-1).speed),
    meanSlide:round(samples.reduce((n,s)=>n+Math.abs(s.driftBeta)*180/Math.PI,0)/samples.length),
    maxSlide:round(Math.max(...samples.map(s=>Math.abs(s.driftBeta)*180/Math.PI))),
    turnDegrees:round(turn*180/Math.PI),radius:round(distance/Math.abs(turn)),
    completionSeconds:completion===null?null:round(completion),toGoalRadius:round(toGoalRadius),spinSeconds:round(spins/120),offCourseSeconds:round(off/120),
    assistActiveSeconds:round(samples.filter(s=>s.driftBlend>.5).length/120),
    finalX:round(samples.at(-1).x),finalZ:round(samples.at(-1).z),maxCourseDistance:round(maxCross)};
}
const scenarios=[
  {id:'grip-control',speed:18,steer:1,seconds:3,noEntry:true},
  {id:'sweeper-light',speed:25,steer:.1,seconds:6},
  {id:'sweeper',speed:25,steer:.3,seconds:6},
  {id:'sweeper-medium',speed:25,steer:.6,seconds:6},
  {id:'sweeper-full',speed:25,steer:1,seconds:6},
  {id:'right-angle',speed:18,steer:1,seconds:3,goal:Math.PI/2},
  {id:'hairpin',speed:14,steer:1,seconds:4,goal:Math.PI},
  {id:'hairpin-mirror',speed:14,steer:1,seconds:4,goal:Math.PI,side:-1},
  {id:'hairpin-retap',speed:14,steer:1,seconds:4,goal:Math.PI,retap:true},
  {id:'right-angle-retap',speed:18,steer:1,seconds:3,goal:Math.PI/2,retap:true},
  {id:'hairpin-slow',speed:12,steer:1,seconds:4,goal:Math.PI},
  {id:'right-angle-fast',speed:22,steer:1,seconds:3,goal:Math.PI/2},
  {id:'repeated-taps',speed:18,steer:1,seconds:4,goal:Math.PI,spam:true},
];
const results=[],traces=[];
for(const candidate of (process.env.DRIFT_CANDIDATES||'current,legacy,steering,steering-tap,balanced-tap').split(',')) {
  for(const sc of scenarios){
    const {step}=await harness(candidate,{speed:sc.speed});const samples=[];
    for(let i=0;i<sc.seconds*120;i++){
      const t=i/120;
      const drift=!sc.noEntry&&(t<.15||(sc.retap&&t>=1&&t<1.12)||(sc.spam&&t>=1&&t%0.5<.12));
      const s=step({steer:(t<.15?.7:sc.steer)*(sc.side||1),drift});samples.push(s);
      if(![s.speed,s.heading,s.driftBeta,s.x,s.z].every(Number.isFinite))throw new Error(`Non-finite physics in ${candidate}/${sc.id}`);
      if(i%6===0) traces.push({candidate,scenario:sc.id,...s});
    }
    results.push({candidate,scenario:sc.id,...metrics(samples,sc.speed,sc.goal)});
  }
  const {step}=await harness(candidate,{figure:true});const samples=[];
  let progress=0,idx=0,resets=0,prev=null;
  for(let i=0;i<90*120;i++){
    const s=step({throttle:0});samples.push(s);
    const advance=(s.routeIndex-idx+240)%240;
    if(advance<=18)progress+=advance;idx=s.routeIndex;
    if(prev&&Math.hypot(s.x-prev.x,s.z-prev.z)>2)resets++;
    prev=s;if(i%12===0)traces.push({candidate,scenario:'figure-policy',...s});
  }
  results.push({candidate,scenario:'figure-policy',...metrics(samples,0),laps:round(progress/240),resets});
}
const output=new URL(process.env.DRIFT_OUTPUT||'docs/experiments/drift-comparison/',root);await mkdir(output,{recursive:true});
const paired=[];
for(const candidate of [...new Set(results.map(s=>s.candidate))])for(const corner of ['hairpin','right-angle']) {
  function window(scenario){
    const s=traces.filter(s=>s.candidate===candidate&&s.scenario===scenario&&s.t>=1&&s.t<=1.6);
    let turn=0,distance=0;
    for(let i=1;i<s.length;i++){turn+=wrap((s[i].heading-s[i].driftBeta)-(s[i-1].heading-s[i-1].driftBeta));distance+=s[i].speed*(s[i].t-s[i-1].t);}
    return {turnDegrees:round(turn*180/Math.PI),radius:round(distance/Math.abs(turn))};
  }
  paired.push({candidate,corner,noTap:window(corner),retap:window(corner+'-retap')});
}
const report={createdAt:new Date().toISOString(),sourceHash:createHash('sha256').update(source).digest('hex'),
  candidatesHash:createHash('sha256').update(await readFile(new URL('scripts/experiments/drift-candidates.mjs',root))).digest('hex'),
  liveSourceHash:createHash('sha256').update(await readFile(new URL('src/driving.js',root))).digest('hex'),
  liveControllerHash:createHash('sha256').update(await readFile(new URL('src/drift-assist.js',root))).digest('hex'),
  overrides:JSON.parse(process.env.DRIFT_OVERRIDES||'{}'),
  note:'Open-loop identical inputs; corner completion means travel-heading change only, not track gate clearance. Figure-policy feeds the saved AI input policy through the PLAYER physics profile. Legacy reconstructs the pre-assist handling path; it is not a historical source checkout.',results,paired};
await writeFile(new URL('results.json',output),JSON.stringify(report,null,2)+'\n');
await writeFile(new URL('traces.json',output),JSON.stringify(traces)+'\n');
console.log(JSON.stringify(report,null,2));
