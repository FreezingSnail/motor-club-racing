// Scripted player-input acceptance scenarios for the arcade drift assist.
// Uses the real vehicle loop with a fake standard gamepad; no AI driving.
import * as THREE from 'three';
import { readFile } from 'node:fs/promises';
import { createDriftAssistState, resetDriftAssist, stepDriftIntent, computeDriftAssist, DRIFT_TUNING } from '../src/drift-assist.js';

class Element {
  constructor() { this.handlers = {}; this.dataset = {}; this.classList = { toggle: (name, value) => { this[name] = value; } }; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  setAttribute(name, value) { this[name] = value; }
  focus() { document.activeElement = this; }
}
const elements = Object.fromEntries(['canvas', '.driving-status', '.drive-reset', '.drive-ai', '.drive-vectors'].map(key => [key,new Element()]));
elements['.drive-ai'].textContent='WATCH AI DRIVE';
elements['.drive-vectors'].textContent='VECTORS ON';
const indicators = ['w','a','s','d','space','shift'].map(key => { const el = new Element(); el.dataset.key=key; return el; });
const section = { querySelector: selector => elements[selector], querySelectorAll: selector => selector==='[data-key]' ? indicators : [] };
globalThis.document = { activeElement: null };

const pad={connected:true,axes:[0],buttons:Array.from({length:8},()=>({pressed:false,value:0}))};
Object.defineProperty(globalThis,'navigator',{value:{getGamepads:()=>[pad]},configurable:true});
function setInput({steer=0,throttle=0,brake=0,drift=false,boost=false}={}) {
  pad.axes[0]=-steer;
  pad.buttons[7].value=Math.max(0,throttle);
  pad.buttons[6].value=Math.max(0,brake);
  pad.buttons[0].pressed=Boolean(drift);
  pad.buttons[2].pressed=Boolean(boost);
}

let scene;
class HeadlessScene extends THREE.Scene { constructor() { super(); scene=this; } }
class HeadlessRenderer { setPixelRatio() {} }
globalThis.drivingTestThree = {...THREE, Scene:HeadlessScene, WebGLRenderer:HeadlessRenderer};
globalThis.drivingTestCar = () => { const car = new THREE.Group(); car.name='test-car'; return car; };
globalThis.drivingTestMaterials = () => {};
globalThis.drivingTestPolicy = JSON.parse(await readFile(new URL('../src/driving-policy.json',import.meta.url),'utf8'));
globalThis.drivingTestAkinaPolicy = JSON.parse(await readFile(new URL('../src/driving-policy-akina.json',import.meta.url),'utf8'));
globalThis.drivingTestPlaygroundPolicy = JSON.parse(await readFile(new URL('../src/driving-policy-playground.json',import.meta.url),'utf8'));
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
const demo=createDrivingDemo(section,{testFixture:true,track:'test'});
let nowMs=0;
const results=[];
const check=(name,ok,detail)=>results.push({name,ok:Boolean(ok),...(detail===undefined?{}:{detail})});

function frame(input,fps=60) {
  setInput(input);
  demo.update(nowMs);
  nowMs+=1000/fps;
  const telemetry=demo.telemetry();
  if (process.env.DRIVING_DEBUG && !Number.isFinite(telemetry.speed)) {
    console.error('NaN telemetry at',nowMs.toFixed(3),JSON.stringify(telemetry));
    process.exit(2);
  }
  return telemetry;
}
function reset() {
  setInput({});
  for (let i=0;i<3;i++) frame({},60);
  elements['.drive-reset'].handlers.click();
  return frame({},60);
}
function runHold({side=1,fps=60,entryDelay=Number(process.env.DRIVING_ENTRY_DELAY || 4.5),entryTap=.2,holdSeconds=6,holdSteer=Number(process.env.DRIVING_HOLD_STEER || .3),counterSteer=null,counterAt=0,brakeAt=null,keepThrottleOnBrake=false,liftAt=null,boostAt=null}) {
  const start=reset();
  let telemetry;
  for (let t=0;t<entryDelay;t+=1/fps) telemetry=frame({throttle:1},fps);
  const entrySpeed=telemetry.speed;
  for (let t=0;t<entryTap;t+=1/fps) telemetry=frame({throttle:1,steer:side*.7,drift:true},fps);
  const samples=[];
  let counterDwell=0, brakeSupported=null;
  const total=holdSeconds+(counterSteer?.duration||0);
  for (let t=0;t<total;t+=1/fps) {
    const counter=counterSteer && t>=counterAt && t<counterAt+counterSteer.duration;
    const brake=brakeAt!==null && t>=brakeAt;
    const lift=liftAt!==null && t>=liftAt;
    const boost=boostAt!==null && t>=boostAt;
    const steer=counter ? -side*counterSteer.magnitude : side*holdSteer;
    telemetry=frame({throttle:(brake&&!keepThrottleOnBrake)||lift?0:1,brake:brake?.7:0,steer,drift:false,boost},fps);
    if (counter) counterDwell+=1/fps;
    if (brake && brakeSupported===null) brakeSupported=Math.abs(telemetry.assistSpeedAccel)<1e-9;
    samples.push({t:+t.toFixed(3),...telemetry});
  }
  return {entrySpeed,samples,counterDwell,brakeSupported,fps,resetCount0:start.resetCount??0,contactCount0:start.contactCount??0};
}

function metrics(run) {
  const samples=run.samples;
  if (process.env.DRIVING_DEBUG) console.error(JSON.stringify([samples[0],samples[30],samples[60],samples[180],samples[300]].map(s=>s&&({t:s.t,speed:s.speed,beta:s.driftBeta,yaw:s.yawRate,phase:s.driftPhase,blend:s.driftBlend,target:s.driftTargetBeta,retained:s.driftRetainedSpeed,support:s.assistSpeedAccel,normal:s.assistNormalAccel,yawA:s.assistYawAccel,baseN:s.baselineNormalAccel,wantN:s.desiredNormalAccel,baseT:s.baselineTravelAccel,curvature:s.driftCurvature}))));
  const hold=samples.filter(s=>s.t<6);
  const moving=hold.filter(s=>s.speed>=22.2);
  const inBand=hold.filter(s=>Math.abs(s.driftBeta)*180/Math.PI>=45 && Math.abs(s.driftBeta)*180/Math.PI<=65);
  const angles=hold.map(s=>Math.abs(s.driftBeta)*180/Math.PI);
  const early=hold.filter(s=>s.t<=1);
  const earlyAngles=early.map(s=>Math.abs(s.driftBeta)*180/Math.PI);
  const late=hold.slice(-Math.max(1,Math.round(hold.length/12)));
  const lateAngles=late.map(s=>Math.abs(s.driftBeta)*180/Math.PI);
  const speeds=hold.map(s=>s.speed);
  let heading=0,lastTravel=null,distance=0;
  for (let i=0;i<hold.length;i++) {
    const s=hold[i];
    const travel=s.heading-s.driftBeta;
    if (lastTravel!==null) heading+=Math.atan2(Math.sin(travel-lastTravel),Math.cos(travel-lastTravel));
    lastTravel=travel;
    if (i>0) distance+=s.speed/run.fps;
  }
  const radius=Math.abs(heading)>1e-6 ? distance/Math.abs(heading) : Infinity;
  const last=samples.at(-1) || {};
  const resetDelta=Math.max(0,(last.resetCount??run.resetCount0??0)-(run.resetCount0??0));
  const contactDelta=Math.max(0,(last.contactCount??run.contactCount0??0)-(run.contactCount0??0));
  return {
    entrySpeed:+run.entrySpeed.toFixed(2),
    samples:hold.length,
    inBandFraction:+(hold.length?inBand.length/hold.length:0).toFixed(3),
    fastFraction:+(hold.length?moving.length/hold.length:0).toFixed(3),
    maxAngle:+(Math.max(...angles,0)).toFixed(1),
    earlyMaxAngle:+(Math.max(...earlyAngles,0)).toFixed(1),
    finalAngle:+(lateAngles.reduce((a,b)=>a+b,0)/Math.max(1,lateAngles.length)).toFixed(1),
    meanAngle:+(angles.reduce((a,b)=>a+b,0)/Math.max(1,angles.length)).toFixed(1),
    meanSpeed:+(speeds.reduce((a,b)=>a+b,0)/Math.max(1,speeds.length)).toFixed(2),
    minSpeed:+(Math.min(...speeds,Infinity)).toFixed(2),
    maxSpeed:+(Math.max(...speeds,0)).toFixed(2),
    retainedFraction:+(speeds.reduce((a,b)=>a+b,0)/Math.max(1,speeds.length)/Math.max(.001,run.entrySpeed)).toFixed(3),
    accumulatedHeadingDeg:+Math.abs(heading*180/Math.PI).toFixed(1),
    radius:+radius.toFixed(1),
    resets:resetDelta,
    maxCollision:contactDelta,
    contactEvents:contactDelta,
    brakeSupported:run.brakeSupported,
  };
}

function windowMetrics(samples,start,end) {
  const window=samples.filter(s=>s.t>=start && s.t<=end);
  const angles=window.map(s=>Math.abs(s.driftBeta)*180/Math.PI);
  const speeds=window.map(s=>s.speed);
  let heading=0,lastTravel=null,distance=0;
  for (let i=0;i<window.length;i++) {
    const s=window[i];
    const travel=s.heading-s.driftBeta;
    if (lastTravel!==null) heading+=Math.atan2(Math.sin(travel-lastTravel),Math.cos(travel-lastTravel));
    lastTravel=travel;
    if (i>0) distance+=s.speed/60;
  }
  return {
    meanAngle:angles.reduce((a,b)=>a+b,0)/Math.max(1,angles.length),
    meanSpeed:speeds.reduce((a,b)=>a+b,0)/Math.max(1,speeds.length),
    maxAngle:Math.max(...angles,0),
    radius:Math.abs(heading)>1e-6 ? distance/Math.abs(heading) : Infinity,
  };
}

function runTransition({side=1,fps=60,tapSeconds=.1,linkedSides=[-side]}) {
  reset();
  for (let t=0;t<4.5;t+=1/fps) frame({throttle:1},fps);
  for (let t=0;t<.2;t+=1/fps) frame({throttle:1,steer:side*.7,drift:true},fps);
  for (let t=0;t<2;t+=1/fps) frame({throttle:1,steer:side*.3},fps);
  frame({throttle:1,steer:-side*.7},fps);
  for (let t=0;t<.12;t+=1/fps) frame({throttle:1,steer:-side*.7},fps);
  const pressSpeed=demo.telemetry().speed;
  const samples=[];
  // Measure from the countersteer press itself, including the brief tap.
  for (const [leg,newSide] of linkedSides.entries()) {
    for (let i=0;i<Math.ceil(2.5*fps);i++) {
      const t=i/fps, tapping=t<tapSeconds;
      samples.push({t:t+leg*2.5,leg,newSide,...frame({throttle:1,steer:newSide*(tapping?.7:.3),drift:tapping},fps)});
    }
  }
  return {samples,pressSpeed};
}

// Broad sweeper: both sides.
const left=runHold({side:1});
const right=runHold({side:-1});
const leftMetrics=metrics(left), rightMetrics=metrics(right);
results.push({scenario:'broad-hold-left',metrics:leftMetrics});
results.push({scenario:'broad-hold-right',metrics:rightMetrics});
for (const [side,data] of [['left',leftMetrics],['right',rightMetrics]]) {
  check(`${side} entry establishes >35deg within 1s`,data.earlyMaxAngle>35,data.earlyMaxAngle);
  check(`${side} hold band >=80%`,data.inBandFraction>=.8,data.inBandFraction);
  // Re-baselined (comfyRV-68p): artificial travel-direction speed support was
  // intentionally cut (speedSupportLimit 10->7.5, extreme-angle scrub added),
  // so a full-power aggressive hold now retains ~87% at ~19-21 m/s instead of
  // the old support-locked >=22.2 m/s. Retained fraction below stays the
  // binding speed check; the sweep scenario proves shallow angles out-carry
  // extreme angles, which the old flat expectation could not express.
  check(`${side} hold mean speed >=20.5`,data.meanSpeed>=20.5,data.meanSpeed);
  check(`${side} broad radius 40-110m`,data.radius>=40 && data.radius<=110,data.radius);
  check(`${side} heading change >=60deg`,data.accumulatedHeadingDeg>=60,data.accumulatedHeadingDeg);
  check(`${side} retained 80-110%`,data.retainedFraction>=.80 && data.retainedFraction<=1.1,data.retainedFraction);
  check(`${side} no spin >=75deg`,data.maxAngle<75,data.maxAngle);
  check(`${side} no resets/contact`,data.resets===0 && data.maxCollision===0,{resets:data.resets,contact:data.maxCollision});
}
const speedDelta=Math.abs(leftMetrics.meanSpeed-rightMetrics.meanSpeed)/Math.max(1,leftMetrics.meanSpeed);
const angleDelta=Math.abs(leftMetrics.meanAngle-rightMetrics.meanAngle)/Math.max(1,leftMetrics.meanAngle);
const radiusDelta=Math.abs(leftMetrics.radius-rightMetrics.radius)/Math.max(1,leftMetrics.radius);
check('left/right speed within 5%',speedDelta<.05,speedDelta);
check('left/right angle within 5%',angleDelta<.05,angleDelta);
check('left/right radius within 5%',radiusDelta<.05,radiusDelta);

// Dedicated boost: while a drift assist is active, Shift / gamepad X adds
// acceleration along the actual travel direction to retain speed.
const boosted=runHold({side:1,boostAt:0});
const boostedMetrics=metrics(boosted);
const boostWindow=boosted.samples.filter(s=>s.t>=.25 && s.t<6);
const boostActiveFraction=boostWindow.filter(s=>s.assistBoostAccel>0).length/Math.max(1,boostWindow.length);
const boostedNoInput=left.samples.every(s=>s.assistBoostAccel===0);
results.push({scenario:'boost-hold',metrics:{...boostedMetrics,boostActiveFraction:+boostActiveFraction.toFixed(3)}});
check('boost is inert without input',boostedNoInput);
check('boost raises drift mean speed',boostedMetrics.meanSpeed>leftMetrics.meanSpeed+.5,{base:leftMetrics.meanSpeed,boost:boostedMetrics.meanSpeed});
check('boost stays in the hold band',boostedMetrics.inBandFraction>=.7,boostedMetrics.inBandFraction);
check('boost adds travel-direction force',boostActiveFraction>.8,boostActiveFraction);
check('boost keeps the slide stable',boostedMetrics.maxAngle<75 && boostedMetrics.resets===0 && boostedMetrics.maxCollision===0,{maxAngle:boostedMetrics.maxAngle,resets:boostedMetrics.resets,contact:boostedMetrics.maxCollision});

// Keyboard Shift is wired to the same boost input without disturbing the drift.
reset();
for (let t=0;t<4.5;t+=1/60) frame({throttle:1},60);
for (let t=0;t<.2;t+=1/60) frame({throttle:1,steer:.7,drift:true},60);
for (let t=0;t<.35;t+=1/60) frame({throttle:1,steer:.3},60);
const shiftKey=(type,key)=>elements.canvas.handlers[type]({key,repeat:false,preventDefault(){},stopPropagation(){}});
shiftKey('keydown','Shift');
const keyboardBoost=frame({throttle:1,steer:.3},60);
shiftKey('keyup','Shift');
const keyboardBoostOff=frame({throttle:1,steer:.3},60);
results.push({scenario:'keyboard-boost',metrics:{phase:keyboardBoost.driftPhase,boostInput:keyboardBoost.boostInput,boostAccel:+keyboardBoost.assistBoostAccel.toFixed(3),offAccel:+keyboardBoostOff.assistBoostAccel.toFixed(3)}});
check('keyboard Shift boosts an active drift',keyboardBoost.driftPhase==='hold' && keyboardBoost.boostInput===true && keyboardBoost.assistBoostAccel>0,keyboardBoost.assistBoostAccel);
check('keyboard Shift release stops the boost',keyboardBoostOff.boostInput===false && keyboardBoostOff.assistBoostAccel===0,keyboardBoostOff.assistBoostAccel);

// Brief countersteer catches yaw without losing the slide.
const shortCounter=runHold({side:1,holdSeconds:3,counterAt:2,counterSteer:{duration:.2,magnitude:.8}});
const shortMetrics=metrics(shortCounter);
const shortAfter=shortCounter.samples.filter(s=>s.t>=2.2 && s.t<=2.7);
const shortMin=Math.min(...shortAfter.map(s=>Math.abs(s.driftBeta)*180/Math.PI));
results.push({scenario:'short-counter',metrics:{...shortMetrics,minAngleAfterCounter:+shortMin.toFixed(1)}});
check('short countersteer keeps >=30deg',shortMin>=30,shortMin);
check('short countersteer no spin',shortMetrics.maxAngle<75,shortMetrics.maxAngle);
const counterWindow=windowMetrics(shortCounter.samples,2.0,2.5);
const baseWindow=windowMetrics(left.samples,2.0,2.5);
check('brief countersteer widens radius',counterWindow.radius>baseWindow.radius*1.02,{counter:counterWindow.radius,base:baseWindow.radius});

// Sustained countersteer is a progressive exit, not an oscillation.
const sustained=runHold({side:1,holdSeconds:3,counterAt:2,counterSteer:{duration:2.2,magnitude:.8}});
const sustainedMetrics=metrics(sustained);
const sustainedFinal=sustained.samples.slice(-Math.max(1,Math.round(sustained.samples.length/12)));
const sustainedFinalAngle=Math.max(...sustainedFinal.map(s=>Math.abs(s.driftBeta)*180/Math.PI));
results.push({scenario:'sustained-counter',metrics:{...sustainedMetrics,minAngleAfterCounter:0,finalWindowMaxAngle:+sustainedFinalAngle.toFixed(1)}});
check('sustained countersteer recovers below 10deg',sustainedFinalAngle<10,sustainedFinalAngle);
check('sustained countersteer no spin',sustainedMetrics.maxAngle<75,sustainedMetrics.maxAngle);

// Lift and brake cut speed support immediately.
const lifted=runHold({side:1,holdSeconds:4,liftAt:2});
const liftMetrics=metrics(lifted);
const liftAfter=lifted.samples.filter(s=>s.t>=2.15);
results.push({scenario:'lift',metrics:{...liftMetrics,lateAssist:+Math.max(...liftAfter.map(s=>Math.abs(s.assistSpeedAccel))).toFixed(3)}});
check('lift removes speed support',liftAfter.every(s=>Math.abs(s.assistSpeedAccel)<1e-9),Math.max(...liftAfter.map(s=>Math.abs(s.assistSpeedAccel))));
check('lift recovers grip',Math.min(...liftAfter.slice(-30).map(s=>Math.abs(s.driftBeta)*180/Math.PI))<10,Math.min(...liftAfter.slice(-30).map(s=>Math.abs(s.driftBeta)*180/Math.PI)));

const braked=runHold({side:1,holdSeconds:3,brakeAt:2});
const brakeAfter=braked.samples.filter(s=>s.t>=2.15);
const brakeSpeedAt=braked.samples.find(s=>s.t>=2)?.speed ?? 0;
const brakeFinal=braked.samples.at(-1).speed;
results.push({scenario:'brake',metrics:{...metrics(braked),brakeSupported:braked.brakeSupported,brakeSpeedAt,brakeFinal}});
check('brake zeros speed support',braked.brakeSupported===true && brakeAfter.every(s=>Math.abs(s.assistSpeedAccel)<1e-9),{supported:braked.brakeSupported});
check('brake slows car',brakeFinal<brakeSpeedAt,{from:brakeSpeedAt,to:brakeFinal});

// Overlapping RT+LT must brake physically and cut retention immediately.
const overlap=runHold({side:1,holdSeconds:2.5,brakeAt:1.2,keepThrottleOnBrake:true});
const overlapAfter=overlap.samples.filter(s=>s.t>=1.22);
const overlapSpeedAt=overlap.samples.find(s=>s.t>=1.2)?.speed ?? 0;
const overlapFinal=overlap.samples.at(-1).speed;
results.push({scenario:'overlap-brake',metrics:{brakeSupported:overlap.brakeSupported,overlapSpeedAt,overlapFinal,brake:overlapAfter.at(-1)?.brake,throttleInput:overlapAfter.at(-1)?.throttleInput}});
check('overlap brake stays active',overlapAfter.every(s=>s.brake>=.6),Math.min(...overlapAfter.map(s=>s.brake)));
check('overlap throttle stays active',overlapAfter.every(s=>s.throttleInput>=.9),Math.min(...overlapAfter.map(s=>s.throttleInput)));
check('overlap cuts speed support',overlap.brakeSupported===true && overlapAfter.every(s=>Math.abs(s.assistSpeedAccel)<1e-9),{supported:overlap.brakeSupported});
check('overlap applies physical braking',overlapFinal<overlapSpeedAt,{from:overlapSpeedAt,to:overlapFinal});

// Keyboard throttle+brake, brake alone and reverse semantics.
const keyDown=key=>elements.canvas.handlers.keydown({key,repeat:false,preventDefault(){},stopPropagation(){}});
const keyUp=key=>elements.canvas.handlers.keyup({key});
setInput({});
reset();
keyDown('w');
for (let t=0;t<3;t+=1/60) frame({},60);
const keyboardSpeed=frame({},60).speed;
keyDown('s');
let keyboardOverlap=null;
for (let t=0;t<1;t+=1/60) keyboardOverlap=frame({},60);
results.push({scenario:'keyboard-overlap',metrics:{from:keyboardSpeed,speed:keyboardOverlap.speed,throttleInput:keyboardOverlap.throttleInput,brake:keyboardOverlap.brake}});
check('keyboard W+S keeps both intents',keyboardOverlap.throttleInput>0 && keyboardOverlap.brake>0,{throttle:keyboardOverlap.throttleInput,brake:keyboardOverlap.brake});
check('keyboard W+S brakes',keyboardOverlap.speed<keyboardSpeed,{from:keyboardSpeed,to:keyboardOverlap.speed});
keyUp('w');
for (let t=0;t<1;t+=1/60) keyboardOverlap=frame({},60);
check('keyboard brake alone has no throttle',keyboardOverlap.throttleInput===0 && keyboardOverlap.brake>0,{throttle:keyboardOverlap.throttleInput,brake:keyboardOverlap.brake});
let reverseTelemetry=null;
for (let t=0;t<3;t+=1/60) reverseTelemetry=frame({},60);
check('keyboard S reverses once stopped',reverseTelemetry.vLong<0 && reverseTelemetry.reverseRequest===true,{vLong:reverseTelemetry.vLong,reverse:reverseTelemetry.reverseRequest});
keyUp('s');
reset();
let triggerBrake=null;
for (let t=0;t<1.2;t+=1/60) triggerBrake=frame({brake:.7},60);
check('trigger brake alone does not reverse',triggerBrake.brake>=.6 && Math.abs(triggerBrake.vLong)<.5 && triggerBrake.reverseRequest===false,{vLong:triggerBrake.vLong,reverse:triggerBrake.reverseRequest});
setInput({});

// Linked slide: a fresh opposite press must establish a sustained new-side
// slide, not flip into hold while beta is still crossing zero.
function transitionAssessment(run,side) {
  const samples=run.samples;
  if (process.env.DRIVING_DEBUG) console.error(JSON.stringify(samples.filter((_,i)=>i%10===0).map(s=>({t:s.t,beta:+(s.driftBeta*180/Math.PI).toFixed(1),phase:s.driftPhase,target:+(s.driftTargetBeta*180/Math.PI).toFixed(1),speed:+s.speed.toFixed(1),steer:s.steerInput}))))
  const final=samples.slice(-Math.max(1,Math.round(samples.length/6)));
  const finalSigned=final.reduce((sum,s)=>sum+(s.driftBeta||0)*180/Math.PI,0)/Math.max(1,final.length);
  const flip=samples.find(s=>Math.sign(s.driftBeta)===-side && Math.abs(s.driftBeta)>=.2);
  const maxAngle=Math.max(...samples.map(s=>Math.abs(s.driftBeta)*180/Math.PI),0);
  const minSpeed=Math.min(...samples.map(s=>s.speed));
  return {finalSigned:+finalSigned.toFixed(1),flipSeconds:flip?.t ?? null,maxAngle:+maxAngle.toFixed(1),minSpeed,pressSpeed:run.pressSpeed,finalPhase:samples.at(-1)?.driftPhase};
}
for (const side of [1,-1]) {
  const linked=runTransition({side});
  const stats=transitionAssessment(linked,side);
  results.push({scenario:`linked-transition-${side>0?'left':'right'}`,metrics:stats});
  check(`linked ${side>0?'left':'right'} snaps within half a second of the tap`,stats.flipSeconds!==null && stats.flipSeconds<=.5,stats.flipSeconds);
  check(`linked ${side>0?'left':'right'} sustains new slide`,Math.sign(stats.finalSigned)===-side && Math.abs(stats.finalSigned)>=20,stats.finalSigned);
  check(`linked ${side>0?'left':'right'} holds new side`,stats.finalPhase==='hold',stats.finalPhase);
  check(`linked ${side>0?'left':'right'} keeps <25% speed loss`,stats.minSpeed>=stats.pressSpeed*.75,{press:stats.pressSpeed,min:stats.minSpeed});
  check(`linked ${side>0?'left':'right'} no spin`,stats.maxAngle<75,stats.maxAngle);
}

// S-bend links must respond to each fresh tap, including at low render rates.
for(const fps of [10,30,120]) for(const side of [1,-1]) {
  const linked=runTransition({side,fps});
  const stats=transitionAssessment(linked,side);
  check(`linked snap at ${fps}fps side ${side}`,stats.flipSeconds!==null && stats.flipSeconds<=.6 && stats.finalPhase==='hold' && stats.maxAngle<75,stats);
}
for(const side of [1,-1]) {
  const chain=runTransition({side,linkedSides:[-side,side,-side]});
  for(let leg=0;leg<3;leg++) {
    const samples=chain.samples.filter(s=>s.leg===leg).map(s=>({...s,t:s.t-leg*2.5}));
    const fromSide=leg%2===0 ? side : -side;
    const stats=transitionAssessment({samples,pressSpeed:samples[0].speed},fromSide);
    // 0.6 s (was 0.5 s): pass 1+2 adds deliberate pendulum/yaw-inertia lag, so
    // chained full links flip at ~0.52 s measured. Still a sub-0.6 s snap,
    // matching the existing low-fps linked criterion; first-tap flips remain
    // bound by the <=0.5 s check above.
    check(`S-bend tap ${leg+1} side ${side}`,stats.flipSeconds!==null && stats.flipSeconds<=.6 && stats.finalPhase==='hold' && stats.maxAngle<75 && stats.minSpeed>=stats.pressSpeed*.75,stats);
  }
}
const heldLink=runTransition({tapSeconds:1.5});
check('holding drift through crossover does not flip it back',heldLink.samples.filter(s=>s.t>=.65).every(s=>s.driftBeta<0));

function runTransitionTimeout({side=1,fps=60}) {
  reset();
  for (let t=0;t<4.5;t+=1/fps) frame({throttle:1},fps);
  for (let t=0;t<.2;t+=1/fps) frame({throttle:1,steer:side*.7,drift:true},fps);
  for (let t=0;t<2;t+=1/fps) frame({throttle:1,steer:side*.3},fps);
  frame({throttle:1,steer:-side*.7},fps);
  for (let t=0;t<.12;t+=1/fps) frame({throttle:1,steer:-side*.7},fps);
  for (let t=0;t<.2;t+=1/fps) frame({throttle:1,steer:-side*.7,drift:true},fps);
  const samples=[];
  for (let t=0;t<2.5;t+=1/fps) samples.push({t,...frame({throttle:1,steer:side*.9},fps)});
  return samples;
}
const timeout=runTransitionTimeout({side:1});
let transitionStart=null, maxTransitionSeconds=0;
for (const sample of timeout) {
  if (sample.driftPhase==='transition' && transitionStart===null) transitionStart=sample.t;
  if (sample.driftPhase!=='transition' && transitionStart!==null) {
    maxTransitionSeconds=Math.max(maxTransitionSeconds,sample.t-transitionStart);
    transitionStart=null;
  }
}
if (transitionStart!==null) maxTransitionSeconds=Math.max(maxTransitionSeconds,timeout.at(-1).t-transitionStart);
const timeoutFinal=timeout.slice(-30);
const timeoutMaxAngle=Math.max(...timeout.map(s=>Math.abs(s.driftBeta)*180/Math.PI),0);
results.push({scenario:'linked-timeout',metrics:{maxTransitionSeconds:+maxTransitionSeconds.toFixed(3),finalPhase:timeout.at(-1)?.driftPhase,maxAngle:+timeoutMaxAngle.toFixed(1)}});
check('blocked crossover is bounded by transitionMax',maxTransitionSeconds<=DRIFT_TUNING.transitionMax+.1,maxTransitionSeconds);
check('blocked crossover recovers to grip',timeout.at(-1)?.driftPhase==='grip',timeout.at(-1)?.driftPhase);
check('blocked crossover does not spin',timeoutMaxAngle<75,timeoutMaxAngle);
check('blocked crossover clears assistance',timeoutFinal.every(s=>s.driftPhase!=='transition'),timeoutFinal.map(s=>s.driftPhase));

// --- comfyRV-68p: throttle-mapped angle / friction-circle sweep ---
// Real loop: 4.5 s full acceleration, 0.2 s drift entry (.7 steer + drift),
// 1.5 s at full throttle, 2 s each at 65/30%, then 3 s at 10% to coast out.
// Old baseline (flat nominal lock): ~50/50/49/46 deg at 77/74/45/22 km/h.
function runThrottleSweep({side=1,fps=60}) {
  reset();
  let telemetry;
  for (let t=0;t<4.5;t+=1/fps) telemetry=frame({throttle:1},fps);
  for (let t=0;t<.2;t+=1/fps) telemetry=frame({throttle:1,steer:side*.7,drift:true},fps);
  const windows={};
  const levels=[[1,'100'],[.65,'65'],[.3,'30'],[.1,'10']];
  let elapsed=0;
  for (const [throttle,label] of levels) {
    const samples=[];
    const dur=label==='100'?1.5:label==='10'?3:2;
    for (let t=0;t<dur;t+=1/fps) {
      telemetry=frame({throttle,steer:side*.3},fps);
      samples.push({t:elapsed,...telemetry}); elapsed+=1/fps;
    }
    const tail=samples.slice(-Math.round(fps*.9));
    windows[label]={
      meanAngle:+(tail.reduce((a,s)=>a+Math.abs(s.driftBeta)*180/Math.PI,0)/Math.max(1,tail.length)).toFixed(1),
      meanSpeedKmh:+(tail.reduce((a,s)=>a+s.speed*3.6,0)/Math.max(1,tail.length)).toFixed(1),
      meanRearLat:+((tail.reduce((a,s)=>a+(s.driftRearLatCapacity||0),0)/Math.max(1,tail.length)).toFixed(2)),
      phase:tail.at(-1)?.driftPhase,
    };
  }
  return windows;
}
const sweepL=runThrottleSweep({side:1});
const sweepR=runThrottleSweep({side:-1});
results.push({scenario:'throttle-sweep-left',metrics:sweepL});
results.push({scenario:'throttle-sweep-right',metrics:sweepR});
const sweepOrdered=['100','65','30','10'];
for (const [label,sw] of [['left',sweepL],['right',sweepR]]) {
  check(`sweep ${label} full power rotates deepest`,sw['100'].meanAngle>sw['65'].meanAngle+4,{full:sw['100'].meanAngle,mod:sw['65'].meanAngle});
  // Accepted bands: 10-25 fast, 25-40 sustainable, 40-55 aggressive,
  // 55-70 risky, >70 protected.
  check(`sweep ${label} 100% angle in 40-55deg aggressive band`,sw['100'].meanAngle>=40&&sw['100'].meanAngle<=55,sw['100']);
  check(`sweep ${label} 65% angle in 25-40deg sustainable band`,sw['65'].meanAngle>=25&&sw['65'].meanAngle<=40,sw['65']);
  check(`sweep ${label} 30% angle in 10-40deg fast/sustainable`,sw['30'].meanAngle>=10&&sw['30'].meanAngle<=40,sw['30']);
  check(`sweep ${label} light throttle shallows to <=35deg`,sw['30'].meanAngle<=35 && sw['10'].meanAngle<=30,{p30:sw['30'].meanAngle,p10:sw['10'].meanAngle});
  check(`sweep ${label} angles strictly descend with throttle`,sw['100'].meanAngle>sw['65'].meanAngle&&sw['65'].meanAngle>sw['30'].meanAngle&&sw['30'].meanAngle>sw['10'].meanAngle,sw);
  check(`sweep ${label} rear lateral capacity rises as throttle falls`,sw['10'].meanRearLat>sw['100'].meanRearLat,{full:sw['100'].meanRearLat,light:sw['10'].meanRearLat});
  // Vs the old flat-target baseline (~50/50/49/46deg at 77/74/45/22 km/h):
  // shallower sustainable/light holds retain materially more speed.
  // Sequential sweep: 65% arrives after the 100% window, so compare retention
  // against this sweep's full-power speed (old flat baseline retained its
  // ~50deg angle at 74 km/h; here 65% holds a shallower sustainable angle).
  check(`sweep ${label} 65% retains >=75% of 100% speed at shallower angle`,sw['65'].meanSpeedKmh>=sw['100'].meanSpeedKmh*.75&&sw['65'].meanAngle<sw['100'].meanAngle-5,{s65:sw['65'],s100:sw['100']});
  check(`sweep ${label} 30% speed beats old 45km/h baseline`,sw['30'].meanSpeedKmh>45,sw['30']);
  check(`sweep ${label} 100% speed at/above old 77km/h baseline`,sw['100'].meanSpeedKmh>=77,sw['100']);
  // 10% legitimately ends in exit (not hold): light throttle shallows the
  // angle but cannot sustain the slide at speed (tail below disengage).
  check(`sweep ${label} 100/65/30 stay in hold, 10% exits shallow`,sw['100'].phase==='hold'&&sw['65'].phase==='hold'&&sw['30'].phase==='hold'&&(sw['10'].phase==='exit'||sw['10'].phase==='grip')&&sw['10'].meanAngle<=30,sw);
}
check('sweep left/right angles comparable (<=6deg)',sweepOrdered.every(k=>Math.abs(sweepL[k].meanAngle-sweepR[k].meanAngle)<=6),{l:sweepL,r:sweepR});
check('sweep left/right speeds comparable (<=12%)',sweepOrdered.every(k=>Math.abs(sweepL[k].meanSpeedKmh-sweepR[k].meanSpeedKmh)<=Math.max(6,sweepL[k].meanSpeedKmh*.12)),{l:sweepL,r:sweepR});

// Inline pure-controller counterpart: target angle is throttle-mapped, not locked.
{
  const probe=createDriftAssistState();
  const snap={speed:22,forwardSpeed:20,beta:.8,yawRate:0,travelCurvature:0,grounded:true,airborne:false,finished:false,roadFade:1,contact:false};
  stepDriftIntent(probe,snap,{throttle:1,brake:0,steer:.7,driftHeld:true,driftPressed:true},1/120);
  stepDriftIntent(probe,snap,{throttle:1,brake:0,steer:.3,driftHeld:false,driftPressed:false},1/120);
  check('pure hold established for throttle mapping',probe.phase==='hold',probe.phase);
  const targets={};
  for (const th of [1,.65,.3,.1]) {
    for(let i=0;i<60;i++) stepDriftIntent(probe,{...snap,beta:.5},{throttle:th,brake:0,steer:.3,driftHeld:false,driftPressed:false},1/120);
    targets[th]=+probe.targetMag.toFixed(3);
  }
  check('pure targetMag descends with throttle',targets[1]>targets[.65]&&targets[.65]>targets[.3]&&targets[.3]>targets[.1],targets);
  // Protective/extreme clamps: driving snapshot.beta beyond the thresholds
  // in hold must clamp the target to the protective/extreme target angles.
  const protProbe=createDriftAssistState();
  stepDriftIntent(protProbe,snap,{throttle:1,brake:0,steer:.7,driftHeld:true,driftPressed:true},1/120);
  stepDriftIntent(protProbe,snap,{throttle:1,brake:0,steer:.3,driftHeld:false,driftPressed:false},1/120);
  check('pure protective probe in hold',protProbe.phase==='hold',protProbe.phase);
  stepDriftIntent(protProbe,{...snap,beta:DRIFT_TUNING.protectiveAngle+.07},{throttle:1,brake:0,steer:.3,driftHeld:false,driftPressed:false},1/120);
  check('beta above protectiveAngle clamps target',protProbe.phase==='hold'&&protProbe.targetMag<=DRIFT_TUNING.protectiveTargetAngle+1e-9,{targetMag:protProbe.targetMag,cap:DRIFT_TUNING.protectiveTargetAngle});
  stepDriftIntent(protProbe,{...snap,beta:DRIFT_TUNING.extremeAngle+.1},{throttle:1,brake:0,steer:.3,driftHeld:false,driftPressed:false},1/120);
  check('beta above extremeAngle clamps target',protProbe.phase==='hold'&&protProbe.targetMag<=DRIFT_TUNING.extremeTargetAngle+1e-9,{targetMag:protProbe.targetMag,cap:DRIFT_TUNING.extremeTargetAngle});
}

// Fresh-level efficiency: same entry, then a held level. The sustainable
// 65% band should carry comparable speed to full power at a shallower angle
// (less scrub), i.e. shallow/efficient beats extreme sideways scrubbing.
function runFreshLevel({throttle,side=1}) {
  reset();
  let telemetry;
  for (let t=0;t<4.5;t+=1/60) telemetry=frame({throttle:1},60);
  for (let t=0;t<.2;t+=1/60) telemetry=frame({throttle:1,steer:side*.7,drift:true},60);
  const samples=[];
  for (let t=0;t<3.5;t+=1/60) samples.push({t,...frame({throttle,steer:side*.3},60)});
  const tail=samples.slice(-54);
  return {
    meanAngle:+(tail.reduce((a,s)=>a+Math.abs(s.driftBeta)*180/Math.PI,0)/tail.length).toFixed(1),
    meanSpeed:+(tail.reduce((a,s)=>a+s.speed,0)/tail.length).toFixed(2),
    phase:tail.at(-1)?.driftPhase,
  };
}
const fresh100=runFreshLevel({throttle:1});
const fresh65=runFreshLevel({throttle:.65});
const fresh30=runFreshLevel({throttle:.3});
results.push({scenario:'fresh-levels',metrics:{p100:fresh100,p65:fresh65,p30:fresh30}});
check('fresh 65% shallower than fresh 100%',fresh65.meanAngle<fresh100.meanAngle-3,{p65:fresh65,p100:fresh100});
check('fresh 65% out-carries full-power speed (shallow beats scrub)',fresh65.meanSpeed>fresh100.meanSpeed,{p65:fresh65,p100:fresh100});
check('fresh 30% shallow band 15-35deg',fresh30.meanAngle>=15&&fresh30.meanAngle<=35,fresh30);

// Feather/reapply: a 50 ms (and 200 ms) lift is recoverable — the same hold
// resumes with no exit/re-entry; a sustained lift still recovers to grip.
function runFeather({side=1,lift=0.05}) {
  reset();
  let telemetry;
  for (let t=0;t<4.5;t+=1/60) telemetry=frame({throttle:1},60);
  for (let t=0;t<.2;t+=1/60) telemetry=frame({throttle:1,steer:side*.7,drift:true},60);
  for (let t=0;t<1;t+=1/60) telemetry=frame({throttle:1,steer:side*.3},60);
  const phasesDuringLift=[];
  for (let t=0;t<lift;t+=1/60) { telemetry=frame({throttle:0,steer:side*.3},60); phasesDuringLift.push(telemetry.driftPhase); }
  const samples=[];
  for (let t=0;t<1.2;t+=1/60) samples.push({t,...frame({throttle:1,steer:side*.3},60)});
  const angleAfter=Math.max(...samples.slice(0,30).map(s=>Math.abs(s.driftBeta)*180/Math.PI));
  return {phasesDuringLift,samples,angleAfter,finalPhase:samples.at(-1)?.driftPhase,supportAfter:samples.slice(6).some(s=>s.assistSpeedAccel>0)};
}
for (const lift of [.05,.2]) {
  const f=runFeather({lift});
  results.push({scenario:`feather-${lift}s`,metrics:{phases:[...new Set(f.phasesDuringLift)],angleAfter:+f.angleAfter.toFixed(1),finalPhase:f.finalPhase,supportAfter:f.supportAfter}});
  check(`feather ${lift}s lift never exits hold`,f.phasesDuringLift.every(p=>p==='hold')&&f.finalPhase==='hold',{during:f.phasesDuringLift,final:f.finalPhase});
  check(`feather ${lift}s reapply restores angle+support`,f.angleAfter>=30&&f.supportAfter,{angle:f.angleAfter,support:f.supportAfter});
}

// No-Space weight-transfer link flips the slide ONLY as the deliberate
// gesture: lift begins before/independent of opposite steer, opposite steer
// arrives while still lifted, then reapply at power with opposite held.
// Ordinary catches must never flip: a countersteer that is already held when
// the driver lifts (~250 ms) or brakes, then reapplies, keeps the original
// side or exits to grip.
function runNoSpaceSetup() {
  reset();
  let telemetry;
  for (let t=0;t<4.5;t+=1/60) telemetry=frame({throttle:1},60);
  for (let t=0;t<.2;t+=1/60) telemetry=frame({throttle:1,steer:.7,drift:true},60);
  for (let t=0;t<1;t+=1/60) telemetry=frame({throttle:1,steer:.3},60);
  return telemetry;
}
{
  const pre=runNoSpaceSetup();
  let telemetry=pre;
  for (let t=0;t<.15;t+=1/60) telemetry=frame({throttle:0,steer:.3},60);   // lift BEFORE opposite steer
  for (let t=0;t<.15;t+=1/60) telemetry=frame({throttle:0,steer:-.7},60); // opposite arrives while lifted (total lift .3s < liftExit)
  for (let t=0;t<.2;t+=1/60) telemetry=frame({throttle:1,steer:-.7},60);  // reapply at power, opposite held
  const samples=[];
  for (let t=0;t<2;t+=1/60) samples.push({t,...frame({throttle:1,steer:-.3},60)});
  const finalSigned=samples.slice(-60).reduce((a,s)=>a+s.driftBeta*180/Math.PI,0)/60;
  const nopeMax=Math.max(...samples.map(s=>Math.abs(s.driftBeta)*180/Math.PI));
  results.push({scenario:'no-space-power-link',metrics:{prePhase:pre.driftPhase,finalSigned:+finalSigned.toFixed(1),finalPhase:samples.at(-1)?.driftPhase,maxAngle:+nopeMax.toFixed(1)}});
  check('no-Space deliberate lift-first link establishes opposite slide',finalSigned<=-20&&samples.at(-1)?.driftPhase==='hold',{finalSigned,phase:samples.at(-1)?.driftPhase});
  check('no-Space link no spin',nopeMax<75,nopeMax);
  const shortFinal=shortCounter.samples.slice(-60).reduce((a,s)=>a+s.driftBeta*180/Math.PI,0)/60;
  check('ordinary countersteer catch keeps original side',shortFinal>20,shortFinal);
}
// Regression: countersteer catch with brief lift, then reapply while still
// countersteering — must NOT flip to the opposite side.
for (const kind of ['lift','brake']) {
  runNoSpaceSetup();
  let telemetry;
  for (let t=0;t<.3;t+=1/60) telemetry=frame({throttle:1,steer:-.8},60); // countersteer first, at power
  if (kind==='lift') { for (let t=0;t<.25;t+=1/60) telemetry=frame({throttle:0,steer:-.8},60); }
  else { for (let t=0;t<.3;t+=1/60) telemetry=frame({throttle:0,brake:.7,steer:-.8},60); }
  for (let t=0;t<.3;t+=1/60) telemetry=frame({throttle:1,steer:-.8},60); // reapply while still countersteering
  const samples=[];
  for (let t=0;t<1.5;t+=1/60) samples.push({t,...frame({throttle:1,steer:.3},60)});
  const finalSigned=samples.slice(-60).reduce((a,s)=>a+s.driftBeta*180/Math.PI,0)/60;
  const maxAngle=Math.max(...samples.map(s=>Math.abs(s.driftBeta)*180/Math.PI));
  const finalPhase=samples.at(-1)?.driftPhase;
  results.push({scenario:`catch-with-${kind}`,metrics:{finalSigned:+finalSigned.toFixed(1),finalPhase,maxAngle:+maxAngle.toFixed(1)}});
  check(`countersteer catch with ${kind}+reapply keeps original side or exits to grip (no flip)`,
    (finalSigned>=15&&finalPhase==='hold')||finalPhase==='grip'||finalPhase==='exit', {finalSigned,finalPhase});
  check(`countersteer catch with ${kind} never establishes opposite slide`,finalSigned>-10,finalSigned);
}
// Regression: partial analog countersteer (-.35) while lifting, strengthened
// to -.8 and rethrottled within the link window, is an ordinary catch -- it
// must keep the original side or exit to grip, never link/flip opposite.
{
  runNoSpaceSetup();
  let telemetry;
  for (let t=0;t<.2;t+=1/60) telemetry=frame({throttle:0,steer:-.35},60);  // lift with partial countersteer
  for (let t=0;t<.1;t+=1/60) telemetry=frame({throttle:0,steer:-.8},60);   // strengthen, still lifted
  for (let t=0;t<.3;t+=1/60) telemetry=frame({throttle:1,steer:-.8},60);   // reapply at power, opposite held
  const samples=[];
  for (let t=0;t<1.5;t+=1/60) samples.push({t,...frame({throttle:1,steer:.3},60)});
  const finalSigned=samples.slice(-60).reduce((a,s)=>a+s.driftBeta*180/Math.PI,0)/60;
  const maxAngle=Math.max(...samples.map(s=>Math.abs(s.driftBeta)*180/Math.PI));
  const finalPhase=samples.at(-1)?.driftPhase;
  const oppEstablished=samples.some(s=>s.driftBeta<0 && Math.abs(s.driftBeta)>=.35 && s.driftPhase==='hold');
  results.push({scenario:'partial-countersteer-catch',metrics:{finalSigned:+finalSigned.toFixed(1),finalPhase,maxAngle:+maxAngle.toFixed(1)}});
  check('partial countersteer catch keeps original side or exits to grip (no flip)',
    ((finalSigned>=15&&finalPhase==='hold')||finalPhase==='grip'||finalPhase==='exit')&&!oppEstablished,{finalSigned,finalPhase,oppEstablished});
  check('partial countersteer catch never establishes opposite slide',finalSigned>-10,finalSigned);
}

// Real-loop hold-cap overshoot recovery (NOT the protected band): tap stacking
// / re-entry momentum overshoots the 1.02 rad hold-target cap, then the slide
// recovers. This scenario peaks below protectiveAngle; the seeded scenario
// below exercises the >70deg protected band in the real loop.
{
  reset();
  let telemetry;
  for (let t=0;t<7;t+=1/60) telemetry=frame({throttle:1},60);
  for (let t=0;t<.35;t+=1/60) telemetry=frame({throttle:1,steer:1,drift:true},60);
  const highSamples=[];
  // Repeated same-side fresh taps: each adds the tap angle bump + turn pulse
  // on top of the capped hold target, stacking yaw momentum past the cap.
  for (let t=0;t<2.5;t+=1/60) {
    const tapNow=(t%0.45)<(1/60);
    highSamples.push({t,...frame({throttle:1,steer:1,drift:tapNow,boost:true},60)});
  }
  // Lift into an exit, then re-enter at once while yaw momentum remains and
  // the assist blend (servo weight) is still ramping back up.
  for (let t=0;t<.5;t+=1/60) highSamples.push({t:t+2.5,...frame({throttle:0,steer:1},60)});
  for (let t=0;t<.3;t+=1/60) highSamples.push({t:t+3,...frame({throttle:1,steer:1,drift:true,boost:true},60)});
  for (let t=0;t<2;t+=1/60) {
    const tapNow=(t%0.45)<(1/60);
    highSamples.push({t:t+3.3,...frame({throttle:1,steer:1,drift:tapNow,boost:true},60)});
  }
  for (let t=0;t<.5;t+=1/60) telemetry=frame({throttle:1,steer:-.8},60);
  const recSamples=[];
  for (let t=0;t<1.5;t+=1/60) recSamples.push({t,...frame({throttle:1,steer:-.3},60)});
  const peak=Math.max(...highSamples.map(s=>Math.abs(s.driftBeta)*180/Math.PI));
  const recPeak=Math.max(...recSamples.map(s=>Math.abs(s.driftBeta)*180/Math.PI));
  const recFinalAngle=Math.abs(recSamples.at(-1)?.driftBeta||0)*180/Math.PI;
  results.push({scenario:'hold-cap-overshoot-recovery',metrics:{peak:+peak.toFixed(1),recoveryPeak:+recPeak.toFixed(1),finalAngle:+recFinalAngle.toFixed(1),finalPhase:recSamples.at(-1)?.driftPhase}});
  // Real-loop peak overshoots the 1.02 rad (58.5deg) hold-target cap via tap
  // stacking/re-entry momentum. It stays below the 1.18 rad protective
  // threshold, so this is hold-cap overshoot evidence only.
  check('hold-cap overshoot scenario overshoots hold cap (>58.5deg)',peak>58.5,peak);
  check('hold-cap overshoot peak stays below protectiveAngle (67.6deg)',peak<DRIFT_TUNING.protectiveAngle*180/Math.PI,peak);
  check('hold-cap overshoot recovery stays below 75deg spin gate',peak<75&&recPeak<75,{peak,recPeak});
  check('hold-cap overshoot recovery stays below 80deg max-slide safety',peak<80&&recPeak<80,{peak,recPeak});
  check('hold-cap overshoot recovery settles (angle <35deg or grip)',recFinalAngle<35||recSamples.at(-1)?.driftPhase==='grip',{angle:recFinalAngle,phase:recSamples.at(-1)?.driftPhase});
}

// Seeded real-loop protected recovery (>70deg band): a headless-only fixture
// seeds a 1.25 rad (71.6deg) slide through the real vehicle state, then real
// fixed-step forces + assist must engage the protective clamp and recover.
{
  runNoSpaceSetup();
  const startProtect=demo.telemetry();
  const seeded=demo.seedHighAngleSlideForTest(1.25,22);
  const protSamples=[];
  // Hold with into-slide steering briefly so the protective target clamp is
  // exercised in hold, then countersteer to catch/recover.
  for (let t=0;t<.6;t+=1/60) protSamples.push({t,...frame({throttle:1,steer:.3},60)});
  const peakProt=Math.max(...protSamples.map(s=>Math.abs(s.driftBeta)*180/Math.PI));
  const protFlagged=protSamples.filter(s=>s.driftProtectiveActive);
  const protMaxTargetAbove=protFlagged.length?Math.max(...protFlagged.map(s=>s.driftTargetMag??Infinity)):null;
  const recProt=[];
  for (let t=0;t<.6;t+=1/60) recProt.push({t,...frame({throttle:1,steer:-.8},60)});
  for (let t=0;t<1.6;t+=1/60) recProt.push({t:t+.6,...frame({throttle:1,steer:-.3},60)});
  const allProt=[...protSamples,...recProt];
  const overallPeak=Math.max(...allProt.map(s=>Math.abs(s.driftBeta)*180/Math.PI));
  const finalTail=recProt.slice(-30);
  const finalAngleProt=Math.max(...finalTail.map(s=>Math.abs(s.driftBeta)*180/Math.PI));
  const finalPhaseProt=recProt.at(-1)?.driftPhase;
  const resetDeltaProt=(recProt.at(-1)?.resetCount??0)-(startProtect.resetCount??0);
  const contactDeltaProt=(recProt.at(-1)?.contactCount??0)-(startProtect.contactCount??0);
  results.push({scenario:'seeded-protected-recovery',metrics:{seeded,seedBetaDeg:+(1.25*180/Math.PI).toFixed(1),peak:+overallPeak.toFixed(1),holdPeak:+peakProt.toFixed(1),protectiveActiveFrames:protFlagged.length,maxTargetMagWhileProtective:protMaxTargetAbove===null?null:+protMaxTargetAbove.toFixed(3),protectiveCap:DRIFT_TUNING.protectiveTargetAngle,finalAngle:+finalAngleProt.toFixed(1),finalPhase:finalPhaseProt,resets:resetDeltaProt,contact:contactDeltaProt}});
  check('seeded protected recovery fixture seeds high-angle state',seeded===true,seeded);
  check('seeded protected recovery peaks above protectiveAngle (>67.6deg, ideally >70deg)',overallPeak>70&&overallPeak>DRIFT_TUNING.protectiveAngle*180/Math.PI,overallPeak);
  check('seeded protected clamp actually engages in real loop (flag + target <= cap while above threshold)',protFlagged.length>0&&protMaxTargetAbove<=DRIFT_TUNING.protectiveTargetAngle+1e-9,{frames:protFlagged.length,maxTarget:protMaxTargetAbove,cap:DRIFT_TUNING.protectiveTargetAngle});
  check('seeded protected recovery stays below 75deg spin gate',overallPeak<75,overallPeak);
  check('seeded protected recovery stays below 80deg max-slide safety',overallPeak<80,overallPeak);
  check('seeded protected recovery settles below 35deg or grip/hold',finalAngleProt<35||finalPhaseProt==='grip'||finalPhaseProt==='hold',{angle:finalAngleProt,phase:finalPhaseProt});
  check('seeded protected recovery has no resets/contact',resetDeltaProt===0&&contactDeltaProt===0,{resets:resetDeltaProt,contact:contactDeltaProt});
}

// Render cadence: same scripted physics-time inputs.
const left30=runHold({side:1,fps:30});
const left120=runHold({side:1,fps:120});
const m30=metrics(left30), m120=metrics(left120);
const cadenceDelta=(a,b,key)=>Math.abs(a[key]-b[key])/Math.max(.001,Math.abs(b[key]));
results.push({scenario:'frame-30',metrics:m30});
results.push({scenario:'frame-120',metrics:m120});
check('30 FPS speed within 3%',cadenceDelta(m30,leftMetrics,'meanSpeed')<.03,cadenceDelta(m30,leftMetrics,'meanSpeed'));
check('30 FPS angle within 3%',cadenceDelta(m30,leftMetrics,'meanAngle')<.03,cadenceDelta(m30,leftMetrics,'meanAngle'));
check('120 FPS speed within 3%',cadenceDelta(m120,leftMetrics,'meanSpeed')<.03,cadenceDelta(m120,leftMetrics,'meanSpeed'));
check('120 FPS angle within 3%',cadenceDelta(m120,leftMetrics,'meanAngle')<.03,cadenceDelta(m120,leftMetrics,'meanAngle'));

// Partial analog steering changes the arc.
const partial=runHold({side:1,holdSteer:.6});
const partialMetrics=metrics(partial);
results.push({scenario:'partial-steer',metrics:partialMetrics});
check('more steering tightens radius',partialMetrics.radius<leftMetrics.radius*.97,{partial:partialMetrics.radius,base:leftMetrics.radius});

// Entry buffer: a Space/pad drift or brake press just before steering crosses
// entrySteer enters within 100ms of physics time while held.
function runBufferedEntry({fps=60,kind='drift',leadFrames=1,holdThroughCross=true}) {
  reset();
  for (let t=0;t<4.5;t+=1/fps) frame({throttle:1},fps);
  const press=kind==='brake' ? {brake:.7} : {drift:true};
  for (let i=0;i<leadFrames;i++) {
    const held=i===0 || holdThroughCross;
    frame({throttle:1,steer:.1,...(held?press:{})},fps);
  }
  return frame({throttle:1,steer:.7,...(holdThroughCross?press:{})},fps);
}
const bufferLeadFrames={30:2,60:3,120:7};
for (const fps of [30,60,120]) {
  for (const kind of ['drift','brake']) {
    const entered=runBufferedEntry({fps,kind,leadFrames:bufferLeadFrames[fps]});
    check(`buffered ${kind} entry at ${fps}fps`,(entered.driftPhase==='entry'||entered.driftPhase==='hold') && entered.driftEntrySpeed>=DRIFT_TUNING.minEntrySpeed,{phase:entered.driftPhase,entrySpeed:entered.driftEntrySpeed,leadFrames:bufferLeadFrames[fps]});
  }
}
for (const kind of ['drift','brake']) {
  const released=runBufferedEntry({fps:60,kind,leadFrames:2,holdThroughCross:false});
  check(`released ${kind} buffer cancels`,released.driftPhase==='grip',released.driftPhase);
  const timedOut=runBufferedEntry({fps:60,kind,leadFrames:Math.ceil(60*.12),holdThroughCross:true});
  check(`late ${kind} press times out`,timedOut.driftPhase==='grip',timedOut.driftPhase);
}

// Reset / AI ownership / track change leave no stale assist state.
reset();
let ownership=frame({},60);
check('reset clears assist',ownership.driftPhase==='grip' && ownership.driftBlend===0 && ownership.driftEntrySpeed===0 && ownership.assistNormalAccel===0 && ownership.assistYawAccel===0 && ownership.assistSpeedAccel===0,ownership);
elements['.drive-ai'].handlers.click();
for (let t=0;t<1.5;t+=1/60) frame({},60);
const aiSpeed=frame({},60).speed;
elements['.drive-ai'].handlers.click();
const handover=frame({},60);
check('AI toggle clears assist state',handover.profile==='player' && handover.driftPhase==='grip' && handover.driftBlend===0 && handover.driftEntrySpeed===0,handover);
check('AI handover preserves speed',Math.abs(handover.speed-aiSpeed)<.5,{ai:aiSpeed,player:handover.speed});
elements.canvas.handlers.keydown({key:'t',repeat:false,preventDefault(){},stopPropagation(){}});
elements.canvas.handlers.keyup({key:'t'});
const changed=frame({},60);
check('track change clears assist',changed.track==='figure' && changed.driftPhase==='grip' && changed.driftBlend===0,changed);

// Pure controller invalidation and symmetry checks.
const pureBase={speed:20,forwardSpeed:20,beta:.1,yawRate:0,travelCurvature:0,grounded:true,airborne:false,finished:false,roadFade:1,contact:false};
const entryInput={throttle:1,brake:0,steer:.5,driftHeld:true,driftPressed:true};
const heldInput={throttle:1,brake:0,steer:.3,driftHeld:false,driftPressed:false};
const makeHeld=()=>{ const state=createDriftAssistState(); stepDriftIntent(state,pureBase,entryInput,1/120); return state; };
let state=makeHeld();
check('pure entry starts assist',state.phase==='entry',state.phase);
const lowSpeed=createDriftAssistState();
check('pure low speed rejects entry',stepDriftIntent(lowSpeed,{...pureBase,speed:8,forwardSpeed:8},entryInput,1/120).phase==='grip');
const reverse=createDriftAssistState();
check('pure reverse rejects entry',stepDriftIntent(reverse,{...pureBase,forwardSpeed:-2},entryInput,1/120).phase==='grip');
state=makeHeld();
const contactIntent=stepDriftIntent(state,{...pureBase,beta:.6,contact:true},heldInput,1/120);
check('pure contact exits assist',contactIntent.phase==='exit' && state.requireFresh===true,contactIntent.phase);
state=makeHeld();
let airIntent=stepDriftIntent(state,{...pureBase,beta:.6,grounded:false,airborne:true},heldInput,1/120);
for (let i=0;i<200;i++) airIntent=stepDriftIntent(state,{...pureBase,beta:.6,grounded:false,airborne:true},heldInput,1/120);
check('pure airborne fades assist',airIntent.phase==='grip' && airIntent.weight===0,{phase:airIntent.phase,weight:airIntent.weight});

const symmetryIntent={phase:'hold',side:1,blend:1,weight:1,entrySpeed:20,targetBeta:.92,targetMag:.92,entryCurvature:0,speedSupportAllowed:true,transitions:{timer:0,from:0,to:0,newSide:0}};
const leftAssist=computeDriftAssist(symmetryIntent,{speed:20,beta:.85,yawRate:.3,steer:.3,throttle:1,brake:0,forwardSpeed:17,airborne:false,roadFade:1},{normalAccel:3,travelAccel:-2});
const rightAssist=computeDriftAssist({...symmetryIntent,side:-1,targetBeta:-.92},{speed:20,beta:-.85,yawRate:-.3,steer:-.3,throttle:1,brake:0,forwardSpeed:17,airborne:false,roadFade:1},{normalAccel:-3,travelAccel:-2});
check('assist normal is mirror-symmetric',Math.abs(leftAssist.normalAccel+rightAssist.normalAccel)<1e-9,{left:leftAssist.normalAccel,right:rightAssist.normalAccel});
check('assist yaw is mirror-symmetric',Math.abs(leftAssist.yawAccel+rightAssist.yawAccel)<1e-9,{left:leftAssist.yawAccel,right:rightAssist.yawAccel});
check('assist speed is mirror-symmetric',Math.abs(leftAssist.tangentAccel-rightAssist.tangentAccel)<1e-9,{left:leftAssist.tangentAccel,right:rightAssist.tangentAccel});
const boostSnapshot={speed:20,beta:.85,yawRate:.3,steer:.3,throttle:1,brake:0,boost:true,forwardSpeed:17,airborne:false,roadFade:1};
const boostBase={normalAccel:3,travelAccel:-2};
const boostOn=computeDriftAssist(symmetryIntent,boostSnapshot,boostBase);
const boostOff=computeDriftAssist(symmetryIntent,{...boostSnapshot,boost:false},boostBase);
const boostInactive=computeDriftAssist({...symmetryIntent,speedSupportAllowed:false},boostSnapshot,boostBase);
check('boost only applies while drift assist is active',boostOn.boostAccel>0 && boostOff.boostAccel===0 && boostInactive.boostAccel===0,{on:boostOn.boostAccel,off:boostOff.boostAccel,inactive:boostInactive.boostAccel});

// Entry buffer pure-state cancellation, reset, and single consumption.
const bufferPress={throttle:1,brake:0,steer:.1,driftHeld:true,driftPressed:true};
const bufferCross={throttle:1,brake:0,steer:.5,driftHeld:true,driftPressed:false};
const brakePress={throttle:1,brake:.7,steer:.1,driftHeld:false,driftPressed:false};
const brakeCross={throttle:1,brake:.7,steer:.5,driftHeld:false,driftPressed:false};
let buffered=createDriftAssistState();
stepDriftIntent(buffered,pureBase,bufferPress,1/120);
const bufferedEntry=stepDriftIntent(buffered,pureBase,bufferCross,1/120);
check('buffered drift entry consumes once',bufferedEntry.phase==='entry' && buffered.entryBufferDrift===0 && Math.abs(buffered.targetMag-DRIFT_TUNING.entryTarget)<1e-9,{phase:bufferedEntry.phase,buffer:buffered.entryBufferDrift});
stepDriftIntent(buffered,{...pureBase,beta:.6},{throttle:1,brake:0,steer:.3,driftHeld:true,driftPressed:false},1/120);
const queuedLink=stepDriftIntent(buffered,{...pureBase,beta:.6},{throttle:1,brake:0,steer:-.5,driftHeld:true,driftPressed:false},1/120);
check('buffered entry does not queue a link',queuedLink.phase==='hold' && buffered.entryBufferDrift===0,queuedLink.phase);
const brakeBufferState=createDriftAssistState();
stepDriftIntent(brakeBufferState,pureBase,brakePress,1/120);
const brakeBufferedEntry=stepDriftIntent(brakeBufferState,pureBase,brakeCross,1/120);
check('buffered brake entry uses brake target',brakeBufferedEntry.phase==='entry' && brakeBufferState.entryBufferBrake===0 && Math.abs(brakeBufferState.targetMag-DRIFT_TUNING.brakeEntryTarget)<1e-9,{phase:brakeBufferedEntry.phase,buffer:brakeBufferState.entryBufferBrake});
const instantBrakeState=createDriftAssistState();
const instantBrakeIntent=stepDriftIntent(instantBrakeState,pureBase,brakeCross,1/120);
check('instant brake entry preserved',instantBrakeIntent.phase==='entry' && Math.abs(instantBrakeState.targetMag-DRIFT_TUNING.brakeEntryTarget)<1e-9,instantBrakeIntent.phase);
const resetBuffered=createDriftAssistState();
stepDriftIntent(resetBuffered,pureBase,bufferPress,1/120);
resetDriftAssist(resetBuffered);
check('reset clears entry buffer',resetBuffered.entryBufferDrift===0 && resetBuffered.entryBufferBrake===0 && resetBuffered.phase==='grip');
const releasedBuffer=createDriftAssistState();
stepDriftIntent(releasedBuffer,pureBase,bufferPress,1/120);
stepDriftIntent(releasedBuffer,pureBase,{throttle:1,brake:0,steer:.1,driftHeld:false,driftPressed:false},1/120);
const releasedEntry=stepDriftIntent(releasedBuffer,pureBase,{throttle:1,brake:0,steer:.5,driftHeld:true,driftPressed:false},1/120);
check('released drift buffer cancels without replay',releasedBuffer.entryBufferDrift===0 && releasedEntry.phase==='grip',{phase:releasedEntry.phase,buffer:releasedBuffer.entryBufferDrift});
const releasedBrake=createDriftAssistState();
stepDriftIntent(releasedBrake,pureBase,brakePress,1/120);
stepDriftIntent(releasedBrake,pureBase,{throttle:1,brake:0,steer:.1,driftHeld:false,driftPressed:false},1/120);
const releasedBrakeEntry=stepDriftIntent(releasedBrake,pureBase,{throttle:1,brake:.1,steer:.5,driftHeld:false,driftPressed:false},1/120);
check('released brake buffer cancels without replay',releasedBrake.entryBufferBrake===0 && releasedBrakeEntry.phase==='grip',{phase:releasedBrakeEntry.phase,buffer:releasedBrake.entryBufferBrake});
const timedAccepted=createDriftAssistState();
stepDriftIntent(timedAccepted,pureBase,bufferPress,1/120);
for (let i=0;i<11;i++) stepDriftIntent(timedAccepted,pureBase,{throttle:1,brake:0,steer:.1,driftHeld:true,driftPressed:false},1/120);
const acceptedEntry=stepDriftIntent(timedAccepted,pureBase,bufferCross,1/120);
check('entry buffer accepts on 12th tick',acceptedEntry.phase==='entry',{phase:acceptedEntry.phase,buffer:timedAccepted.entryBufferDrift});
const timedBuffer=createDriftAssistState();
stepDriftIntent(timedBuffer,pureBase,bufferPress,1/120);
for (let i=0;i<12;i++) stepDriftIntent(timedBuffer,pureBase,{throttle:1,brake:0,steer:.1,driftHeld:true,driftPressed:false},1/120);
const timedEntry=stepDriftIntent(timedBuffer,pureBase,bufferCross,1/120);
check('entry buffer expires on 13th tick',timedBuffer.entryBufferDrift===0 && timedEntry.phase==='grip',{phase:timedEntry.phase,buffer:timedBuffer.entryBufferDrift});
const bufferInvalidCases=[
  ['low speed',{...pureBase,speed:8,forwardSpeed:8}],
  ['off road',{...pureBase,roadFade:.2}],
  ['reverse',{...pureBase,forwardSpeed:-1}],
  ['contact',{...pureBase,contact:true}],
  ['airborne',{...pureBase,grounded:false,airborne:true}],
];
for (const [label,snapshot] of bufferInvalidCases) {
  const bufferState=createDriftAssistState();
  stepDriftIntent(bufferState,pureBase,bufferPress,1/120);
  const out=stepDriftIntent(bufferState,snapshot,bufferCross,1/120);
  check(`entry buffer cancels on ${label}`,bufferState.entryBufferDrift===0 && out.phase!=='entry' && out.phase!=='hold',{phase:out.phase,buffer:bufferState.entryBufferDrift});
}
const brakeContactState=createDriftAssistState();
stepDriftIntent(brakeContactState,pureBase,brakePress,1/120);
const brakeContactOut=stepDriftIntent(brakeContactState,{...pureBase,contact:true},brakeCross,1/120);
check('brake entry buffer cancels on contact',brakeContactState.entryBufferBrake===0 && brakeContactOut.phase==='grip',{phase:brakeContactOut.phase,buffer:brakeContactState.entryBufferBrake});

// Real-loop reset/contact counters: a lot-boundary impact must increment the
// monotonic contact count, clear assistance, and require a fresh gesture.
const boundsElements=Object.fromEntries(['canvas', '.driving-status', '.drive-reset', '.drive-ai', '.drive-vectors'].map(key=>[key,new Element()]));
boundsElements['.drive-ai'].textContent='WATCH AI DRIVE';
boundsElements['.drive-vectors'].textContent='VECTORS ON';
const boundsIndicators=['w','a','s','d','space','shift'].map(key=>{const el=new Element();el.dataset.key=key;return el;});
const boundsSection={querySelector:selector=>boundsElements[selector],querySelectorAll:selector=>selector==='[data-key]'?boundsIndicators:[]};
const boundsDemo=createDrivingDemo(boundsSection,{testFixture:'test-bounds',track:'test-bounds'});
let boundsNow=0;
function boundsFrame(input,fps=60) {
  setInput(input);
  boundsDemo.update(boundsNow);
  boundsNow+=1000/fps;
  return boundsDemo.telemetry();
}
const boundsStart=boundsFrame({},60);
for (let t=0;t<4.5;t+=1/60) boundsFrame({throttle:1},60);
for (let t=0;t<.2;t+=1/60) boundsFrame({throttle:1,steer:.7,drift:true},60);
let contactSample=null;
const postContact=[];
for (let t=0;t<1.5;t+=1/60) {
  const sample=boundsFrame({throttle:1,steer:.7,drift:true},60);
  if (!contactSample && (sample.contactCount??0)>(boundsStart.contactCount??0)) contactSample=sample;
  if (contactSample) postContact.push(sample);
}
results.push({scenario:'bounds-contact',metrics:{contactDelta:(contactSample?.contactCount??boundsStart.contactCount)-(boundsStart.contactCount??0),resetDelta:0,phaseAtContact:contactSample?.driftPhase,postPhases:[...new Set(postContact.map(s=>s.driftPhase))]}});
check('bounds impact increments contact count',(contactSample?.contactCount??0)>(boundsStart.contactCount??0),contactSample?.contactCount);
check('bounds impact does not reset',(contactSample?.resetCount??0)===(boundsStart.resetCount??0),{before:boundsStart.resetCount,after:contactSample?.resetCount});
const afterImpact=postContact.slice(-12);
check('bounds impact clears assist',afterImpact.length>0 && afterImpact.every(s=>s.driftPhase!=='transition'&&s.driftPhase!=='hold'&&s.driftPhase!=='entry'),afterImpact.map(s=>s.driftPhase));
const boundsKey=(type,key)=>boundsElements.canvas.handlers[type]({key,repeat:false,preventDefault(){},stopPropagation(){}});
for (let t=0;t<.2;t+=1/60) boundsFrame({throttle:1,steer:0},60);
boundsKey('keydown','s');
for (let t=0;t<2.5;t+=1/60) boundsFrame({throttle:0,steer:0},60);
boundsKey('keyup','s');
let recovered=null;
for (let t=0;t<6;t+=1/60) {
  recovered=boundsFrame({throttle:1,steer:-.8},60);
  // Drive clear of the bound AND back above entry speed before the fresh
  // gesture; pass 1+2 scrub/support tuning makes the old time-only recovery
  // exit still touching the bound at entry speed.
  if (t>1 && !recovered.contactActive && recovered.speed>=13) break;
}
for (let t=0;t<1.2;t+=1/60) boundsFrame({throttle:1,steer:-.8},60);
for (let t=0;t<.3;t+=1/60) boundsFrame({throttle:1,steer:.7,drift:true},60);
const refreshed=boundsFrame({throttle:1,steer:.3,drift:true},60);
check('fresh gesture re-enables assist after impact',refreshed.driftPhase==='entry'||refreshed.driftPhase==='hold',{phase:refreshed.driftPhase,speed:refreshed.speed,contact:refreshed.contactActive});
const beforeResetCount=boundsDemo.telemetry().resetCount;
boundsElements['.drive-reset'].handlers.click();
const afterReset=boundsFrame({},60);
check('reset increments monotonic count',(afterReset.resetCount??0)===(beforeResetCount??0)+1,{before:beforeResetCount,after:afterReset.resetCount});

const result={ok:results.every(r=>r.ok!==false),results};
console.log(JSON.stringify(result,null,2));
if (!result.ok) process.exitCode=1;
