// comfyRV-5g2: suspension load / measured-slip surface feedback / restrained
// camera / hint copy. Pure helpers + real headless vehicle loop (mocked
// scene/renderer/canvas/gamepad; car factories stubbed like test-surface).
import * as THREE from 'three';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { asphaltSurface, dakarSurfaceAt, presentationFeedback, presentationSkidSpec, suspensionTargets, cameraTargets, presentationSurfaceKind } from '../src/drift-assist.js';

const results=[]; const check=(name,ok,detail)=>results.push({name,ok:Boolean(ok),...(detail===undefined?{}:{detail})});
const HW=12, A=asphaltSurface(), P=dakarSurfaceAt(0,HW), L=dakarSurfaceAt(HW+6,HW), D=dakarSurfaceAt(60,HW);

// ---- pure feedback: surface-specific, measured-slip driven, suppressed ----
{
  const base={alphaRear:.4,alphaFront:.1,speed:15,airborne:false,contact:true,dig:.5};
  const fa=presentationFeedback({...base,surface:A}), fp=presentationFeedback({...base,surface:P}),
        fl=presentationFeedback({...base,surface:L}), fd=presentationFeedback({...base,surface:D});
  check('pure kinds smoke/dust/dust/roost',fa.kind==='smoke'&&fp.kind==='dust'&&fl.kind==='dust'&&fd.kind==='roost',{fa:fa.kind,fp:fp.kind,fl:fl.kind,fd:fd.kind});
  check('pure skid opacity asphalt>packed>loose>deep',fa.skidOpacity>fp.skidOpacity&&fp.skidOpacity>fl.skidOpacity&&fl.skidOpacity>fd.skidOpacity,{fa:fa.skidOpacity,fp:fp.skidOpacity,fl:fl.skidOpacity,fd:fd.skidOpacity});
  check('pure roost only off asphalt, deep>loose>packed',fa.roostLevel===0&&fd.roostLevel>fl.roostLevel&&fl.roostLevel>=fp.roostLevel,{fa:fa.roostLevel,fp:fp.roostLevel,fl:fl.roostLevel,fd:fd.roostLevel});
  const slight=presentationFeedback({...base,surface:A,alphaRear:.05});
  const slide=presentationFeedback({...base,surface:A,alphaRear:.8,speed:25});
  check('light slip is quiet while visual feedback remains',slight.active && slight.tyreGainLevel===0);
  check('sustained slide scrub is bounded',slide.tyreGainLevel<=.042 && slide.tyreFilterFreq<=850);
  check('pure tyre freq asphalt>deep (muffled sand)',fa.tyreFilterFreq>fd.tyreFilterFreq&&fa.particleColor!==fd.particleColor,{fa:fa.tyreFilterFreq,fd:fd.tyreFilterFreq});
  check('pure tyre gain active >0, asphalt>loose>packed>deep',fa.tyreGainLevel>0&&fa.tyreGainLevel>fl.tyreGainLevel&&fl.tyreGainLevel>fp.tyreGainLevel&&fp.tyreGainLevel>fd.tyreGainLevel&&fd.tyreGainLevel>0,{fa:fa.tyreGainLevel,fp:fp.tyreGainLevel,fl:fl.tyreGainLevel,fd:fd.tyreGainLevel});
  check('pure tyre gain suppressed airborne/stopped/no-contact ==0',
    presentationFeedback({...base,surface:D,airborne:true}).tyreGainLevel===0 &&
    presentationFeedback({...base,surface:D,speed:1}).tyreGainLevel===0 &&
    presentationFeedback({...base,surface:D,contact:false}).tyreGainLevel===0);
  const sa=presentationSkidSpec('asphalt'),sp=presentationSkidSpec('packed-dirt'),sl=presentationSkidSpec('loose-sand'),sd=presentationSkidSpec('deep-sand');
  check('pure skid spec fixed per-kind asphalt>packed>loose>deep',sa.opacity>sp.opacity&&sp.opacity>sl.opacity&&sl.opacity>sd.opacity&&sa.color!==sp.color&&sp.color!==sd.color,{sa,sp,sl,sd});
  const lowSlip=presentationFeedback({...base,alphaRear:.01,surface:A});
  check('pure no slip -> no feedback (measured, not target)',!lowSlip.active&&lowSlip.level===0,lowSlip);
  check('pure suppressed airborne/stopped/no-contact',
    presentationFeedback({...base,surface:D,airborne:true}).level===0 &&
    presentationFeedback({...base,surface:D,speed:1}).level===0 &&
    presentationFeedback({...base,surface:D,contact:false}).level===0);
  check('pure surface kinds',presentationSurfaceKind(A)==='asphalt'&&presentationSurfaceKind(P)==='packed-dirt'&&presentationSurfaceKind(L)==='loose-sand'&&presentationSurfaceKind(D)==='deep-sand');
}
// ---- pure suspension targets ----
{
  const hard=suspensionTargets({latAccel:10,longAccel:8,dig:.8,surfaceKind:'deep-sand'});
  const firm=suspensionTargets({latAccel:10,longAccel:8,dig:.8,surfaceKind:'asphalt'});
  const loose=suspensionTargets({latAccel:0,longAccel:0,dig:.8,surfaceKind:'loose-sand'});
  const air=suspensionTargets({airborne:true,verticalVelocity:2});
  const digOnly=k=>suspensionTargets({latAccel:0,longAccel:0,dig:.8,surfaceKind:k}).heaveTarget;
  check('pure heave dig sink deep<loose<asphalt',digOnly('deep-sand')<digOnly('loose-sand')&&digOnly('loose-sand')<digOnly('asphalt'),{deep:digOnly('deep-sand'),loose:digOnly('loose-sand'),asphalt:digOnly('asphalt')});
  check('pure heave load compression under accel/brake',firm.heaveTarget<0);
  check('pure heave bounded & airborne unload positive',Math.abs(hard.heaveTarget)<=.075&&air.heaveTarget>0&&air.heaveTarget<=.075,{air:air.heaveTarget});
  check('pure load transfer signs',hard.latLoadTransfer===10&&hard.longLoadTransfer===8);
}
// ---- pure camera bounds over a grid ----
{
  let ok=true,max={sway:0,roll:0,fov:0,dist:0,h:0};
  for(const speed of [0,10,25,40,60,80]) for(const slide of [0,.3,.8,1.4]) for(const kind of ['asphalt','packed-dirt','loose-sand','deep-sand']){
    const c=cameraTargets({speed,slideAngle:slide,signedSlide:slide,surfaceKind:kind});
    max.sway=Math.max(max.sway,Math.abs(c.swayTarget)); max.roll=Math.max(max.roll,Math.abs(c.rollTarget));
    max.fov=Math.max(max.fov,c.fovTarget-52); max.dist=Math.max(max.dist,c.distanceExtra); max.h=Math.max(max.h,c.heightExtra);
    if(Math.abs(c.swayTarget)>1.6||Math.abs(c.rollTarget)>.025||c.fovTarget>67||c.distanceExtra>.6||c.heightExtra>.2) ok=false;
  }
  const sweep=[0,15,30,45,60].map(speed=>cameraTargets({speed}).fovTarget);
  check('speed widens field of view through 216 km/h',sweep.every((v,i)=>!i||v>sweep[i-1]),sweep);
  check('pure camera bounds sway<=1.6 roll<=.025 fov<=67 dist<=.6 h<=.2',ok,max);
}

// ---- real vehicle loop harness (mirrors test-surface.mjs) ----
class Element{constructor(){this.handlers={};this.dataset={};this.classList={toggle:(n,v)=>{this[n]=v;}};}addEventListener(t,f){this.handlers[t]=f;}setAttribute(n,v){this[n]=v;}focus(){document.activeElement=this;}}
const elements=Object.fromEntries(['canvas','.driving-status','.drive-reset','.drive-ai','.drive-vectors','.drive-vehicle','.drive-speedo-caption'].map(k=>[k,new Element()]));
elements['.drive-ai'].textContent='WATCH AI DRIVE'; elements['.drive-vectors'].textContent='VECTORS ON';
const indicators=['w','a','s','d','space','shift'].map(key=>{const el=new Element();el.dataset.key=key;return el;});
const trackButtons=['figure','ridge','playground','akina','irohazaka','usui','hakone','endless','dakar'].map(id=>{const el=new Element();el.dataset.track=id;return el;});
const section={querySelector:s=>elements[s],querySelectorAll:s=>s==='.drive-track'?trackButtons:indicators};
globalThis.document={activeElement:null};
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
// hint copy (in the generated DOM string) is asserted from source
for(const phrase of ['feather the throttle to hold it','lift off to regain grip','countersteer (steer opposite the slide) continuously to catch it','lift the throttle, steer opposite while lifted, then reapply throttle','V toggles heading/travel vectors','LIFT = GRIP','COUNTERSTEER TO CATCH','Shift boosts a drift'])
  check('hint copy: '+phrase.slice(0,34),source.includes(phrase));
check('hint copy: no obsolete tap-Space-again-only claim',!source.includes('tap Space again for an extra push. Hold Shift')&&!source.includes('SPACE TO DRIFT · SHIFT BOOST · T TRACK · V VECTORS<'));
source=source.replace("import * as THREE from 'three';",'const THREE = globalThis.drivingTestThree;')
  .replace(/^import ([A-Za-z_$][\w$]*) from ['"]\.\/models\/[^'"]+\.js['"];?[ \t]*$/gm,'const $1 = globalThis.drivingTestCar;')
  .replace("from './models/trailerGrounding.js'",`from '${new URL('../src/models/trailerGrounding.js',import.meta.url).href}'`)
  .replace("import { applyRetroMaterials } from './sol/retro.js';",'const applyRetroMaterials = globalThis.drivingTestMaterials;')
  .replace("import defaultPolicy from './driving-policy.json';",'const defaultPolicy = globalThis.drivingTestPolicy;')
  .replace("import akinaPolicy from './driving-policy-akina.json';",'const akinaPolicy = globalThis.drivingTestAkinaPolicy;')
  .replace("import playgroundPolicy from './driving-policy-playground.json';",'const playgroundPolicy = globalThis.drivingTestPlaygroundPolicy;')
   .replace(/from '\.\/(engine-audio|race-session|race-weather|models\/showcase)\.js'/g, (_,name) => `from '${new URL("../src/"+name+".js",import.meta.url).href}'`)
  .replace("from './drift-assist.js'",`from '${new URL('../src/drift-assist.js',import.meta.url).href}'`);
const {createDrivingDemo}=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const demo=createDrivingDemo(section,{testFixture:true,track:'figure'});
elements.canvas.focus();
let nowMs=0;
function frame(input,fps=60){setInput(input);demo.update(nowMs);nowMs+=1000/fps;return demo.telemetry();}
function reset(){setInput({});for(let i=0;i<3;i++)frame({});elements['.drive-reset'].handlers.click();return frame({});}
function run(seconds,input,fps=60){const s=[];const n=Math.round(seconds*fps);for(let i=0;i<n;i++)s.push(frame(input,fps));return s;}
function driftEntry(fps=60){ // accelerate, then Space+steer tap, then hold
  run(3,{throttle:1},fps);
  const tap=run(.25,{throttle:1,steer:.7,drift:true},fps);
  const hold=run(2.5,{throttle:1,steer:.35},fps);
  return [...tap,...hold];
}
const maxOf=(s,k)=>Math.max(...s.map(t=>Math.abs(t[k]||0)));
const maxVal=(s,k)=>Math.max(...s.map(t=>t[k]||0));

// Roadliner on pavement (figure/asphalt), suspension + feedback + camera
trackButtons.find(b=>b.dataset.track==='figure').handlers.click(); reset();
const accel=run(2,{throttle:1});
const accelTail=accel.slice(-30);
const heaveAccel=accelTail.reduce((a,t)=>a+t.pitchHeave,0)/accelTail.length;
check('loop accel squat heave negative & bounded',heaveAccel<-.002&&maxOf(accel,'pitchHeave')<=.09,{heaveAccel,maxHeave:maxOf(accel,'pitchHeave')});
const coast=run(1.5,{throttle:0});
check('loop heave settles toward 0 on coast',Math.abs(coast.at(-1).pitchHeave)<.03,{end:coast.at(-1).pitchHeave});
reset();
const gripTurn=[...run(3,{throttle:1}),...run(1.2,{throttle:1,steer:.7})];
check('loop roll responds in grip turn & bounded',maxOf(gripTurn,'roll')>.02&&maxOf(gripTurn,'roll')<=.2,{maxRoll:maxOf(gripTurn,'roll')});
reset();
const aspDrift=driftEntry();
const aspActive=aspDrift.filter(t=>t.feedbackActive);
check('loop asphalt drift feedback smoke active',aspActive.length>10&&aspActive.some(t=>t.feedbackKind==='smoke'&&t.feedbackSurface==='asphalt'),{active:aspActive.length,maxLevel:maxVal(aspDrift,'feedbackLevel')});
check('loop asphalt skid marks emitted, roost zero',maxVal(aspDrift,'skidCount')>0&&maxVal(aspDrift,'roostLevel')===0,{skids:maxVal(aspDrift,'skidCount')});
const skidMeshes=scene.children.filter(node=>node.isInstancedMesh&&node.material?.color);
const visibleSkidBounds=skidMeshes.filter(mesh=>mesh.count>0&&mesh.boundingSphere&&mesh.boundingSphere.radius>0);
check('loop emitted skid pools refresh nonempty instance bounds',visibleSkidBounds.length>0&&visibleSkidBounds.every(mesh=>{
  const matrix=new THREE.Matrix4();mesh.getMatrixAt(mesh.count-1,matrix);
  return mesh.boundingSphere.containsPoint(new THREE.Vector3().setFromMatrixPosition(matrix));
}),{emitted:skidMeshes.filter(mesh=>mesh.count>0).length,bounded:visibleSkidBounds.length});
check('loop camera bounds during drift',maxOf(aspDrift,'cameraSway')<=1.65&&maxOf(aspDrift,'cameraRoll')<=.03&&maxVal(aspDrift,'cameraFov')<=67.01&&maxVal(aspDrift,'cameraDistanceExtra')<=.61,{sway:maxOf(aspDrift,'cameraSway'),roll:maxOf(aspDrift,'cameraRoll'),fov:maxVal(aspDrift,'cameraFov'),dist:maxVal(aspDrift,'cameraDistanceExtra')});
let aspStatus='';
trackButtons.find(b=>b.dataset.track==='playground').handlers.click(); reset(); run(3,{throttle:1}); run(.25,{throttle:1,steer:.7,drift:true});
for(let i=0;i<240;i++){ const t=frame({throttle:1,steer:.35}); if(t.slideAngle>.25&&!t.offCourse){ aspStatus=elements['.driving-status'].textContent; break; } }
check('loop status copy truthful (drift/lift)',/DRIFTING/.test(aspStatus)&&/LIFT TO REGAIN GRIP/.test(aspStatus),aspStatus.slice(0,90));
trackButtons.find(b=>b.dataset.track==='figure').handlers.click();
// reset clears presentation state
const afterReset=reset(); run(.3,{});
const cleared=demo.telemetry();
check('loop asphalt drift tyre gain >0 active',maxVal(aspDrift,'tyreGainLevel')>0,{maxGain:maxVal(aspDrift,'tyreGainLevel'),maxFreq:maxVal(aspDrift,'tyreFilterFreq')});
check('reset clears particles/skids/heave/feedback/fov/tyreGain',cleared.smokeCount===0&&cleared.skidCount===0&&Math.abs(cleared.pitchHeave)<.02&&cleared.feedbackLevel===0&&cleared.tyreGainLevel===0&&Math.abs(cleared.cameraFov-52)<.5,{smoke:cleared.smokeCount,skids:cleared.skidCount,heave:cleared.pitchHeave,fov:cleared.cameraFov,tyreGainLevel:cleared.tyreGainLevel});

// frame-rate sweep: bounds + smoothness (sway rate) at 10/30/60/120 fps
for(const fps of [10,30,60,120]){
  reset();
  const s=driftEntry(fps);
  let maxRate=0; for(let i=1;i<s.length;i++) maxRate=Math.max(maxRate,Math.abs(s[i].cameraSway-s[i-1].cameraSway)*fps);
  check(`loop@${fps}fps camera bounded & smooth`,maxOf(s,'cameraSway')<=1.65&&maxOf(s,'cameraRoll')<=.03&&maxVal(s,'cameraFov')<=67.01&&maxRate<12,{maxRate,maxSway:maxOf(s,'cameraSway'),maxFov:maxVal(s,'cameraFov')});
}

// Sunliner on Dakar: packed drift feedback, then deep-sand roost/dust
elements['.drive-vehicle'].value='sunliner'; elements['.drive-vehicle'].handlers.change(); reset();
trackButtons.find(b=>b.dataset.track==='dakar').handlers.click(); reset();
const pakDrift=driftEntry();
const pakActive=pakDrift.filter(t=>t.feedbackActive);
check('loop Sunliner packed-dirt dust feedback',pakActive.some(t=>t.feedbackSurface==='packed-dirt'&&t.feedbackKind==='dust'),{surfaces:[...new Set(pakActive.map(t=>t.feedbackSurface))],maxLevel:maxVal(pakDrift,'feedbackLevel')});
const pakStatus=elements['.driving-status'].textContent;
// steer out to deep sand (closed loop on signed lateral, as test-surface)
function steerToward(targetLat,seconds=14){
  let t; for(let i=0;i<seconds*60;i++){ const cur=demo.telemetry(); const err=targetLat-(cur.surfaceLatSigned||0);
    const steer=Math.max(-1,Math.min(1,-err*.08)); t=frame({throttle:1,steer});
    if(Math.abs(err)<1.5) break; }
  return t;
}
// No reset here: packed marks laid by pakDrift must survive the move to deep.
const packedBeforeDeep={...demo.telemetry().skidLayers['packed-dirt']}, deepCountBeforeDeep=demo.telemetry().skidLayers['deep-sand'].count;
const deep=steerToward(34,20);
check('loop reached deep sand',deep.surfaceLat>HW+18&&presentationSurfaceKind({name:deep.surface})==='deep-sand',{lat:deep.surfaceLat,surface:deep.surface,dig:deep.sandDig,packedBeforeDeep});
const deepDrift=[...run(.25,{throttle:1,steer:.7,drift:true}),...run(2,{throttle:1,steer:.35})];
const deepEnd=demo.telemetry(), packedAfterDeep={...deepEnd.skidLayers['packed-dirt']};
check('loop packed skid layer immutable in deep sand (color/opacity/count persists)',packedBeforeDeep.count>0&&packedAfterDeep.color===packedBeforeDeep.color&&packedAfterDeep.opacity===packedBeforeDeep.opacity&&packedAfterDeep.count>=packedBeforeDeep.count&&deepEnd.skidLayers['deep-sand'].count>deepCountBeforeDeep,{packedBeforeDeep,packedAfterDeep,deepBefore:deepCountBeforeDeep,deepAfter:deepEnd.skidLayers['deep-sand']});
check('loop skid layers per-surface fixed spec (packed/deep)',packedAfterDeep.color===presentationSkidSpec('packed-dirt').color&&packedAfterDeep.opacity===presentationSkidSpec('packed-dirt').opacity&&deepEnd.skidLayers['deep-sand'].color===presentationSkidSpec('deep-sand').color&&deepEnd.skidLayers['deep-sand'].opacity===presentationSkidSpec('deep-sand').opacity,{packed:packedAfterDeep,deep:deepEnd.skidLayers['deep-sand']});
const deepActive=deepDrift.filter(t=>t.feedbackActive);
check('loop deep sand roost/dust feedback, faint skids',deepActive.some(t=>t.feedbackSurface==='deep-sand'&&(t.feedbackKind==='roost'||t.roostLevel>0)),{kinds:[...new Set(deepActive.map(t=>t.feedbackKind))],maxRoost:maxVal(deepDrift,'roostLevel'),maxSkidOp:maxVal(deepDrift,'skidOpacity')});
check('loop asphalt-vs-deep grounded differences (skid/roost/color)',maxVal(aspDrift,'skidOpacity')>maxVal(deepDrift,'skidOpacity')&&maxVal(deepDrift,'roostLevel')>maxVal(aspDrift,'roostLevel')&&aspActive[0].particleColor!==deepActive[0].particleColor,{aspSkid:maxVal(aspDrift,'skidOpacity'),deepSkid:maxVal(deepDrift,'skidOpacity'),aspColor:aspActive[0].particleColor,deepColor:deepActive[0].particleColor});
check('loop deep drift tyre gain >0 active',deepActive.length>0&&maxVal(deepDrift,'tyreGainLevel')>0,{maxGain:maxVal(deepDrift,'tyreGainLevel'),active:deepActive.length});
{
  const maxDig=maxVal(deepDrift,'sandDig'), minHeave=Math.min(...deepDrift.map(t=>t.pitchHeave)), minHeaveTarget=Math.min(...deepDrift.map(t=>t.heaveTarget));
  const deepSamples=deepDrift.filter(t=>t.feedbackSurface==='deep-sand');
  const deepMinHeave=deepSamples.length?Math.min(...deepSamples.map(t=>t.pitchHeave)):0;
  check('loop deep suspension sink present (dig built, negative heave)',maxDig>.05&&(minHeave<-.01||deepMinHeave<-.01)&&minHeaveTarget<-.01&&maxOf(deepDrift,'pitchHeave')<=.09,{maxDig,minHeave,minHeaveTarget,deepMinHeave,deepSamples:deepSamples.length,appliedBound:maxOf(deepDrift,'pitchHeave')});
}
check('loop Sunliner heave target/applied bounds (heaveScale 1.25 clamped)',maxOf(pakDrift,'heaveTarget')<=.075&&maxOf(deepDrift,'heaveTarget')<=.075&&maxOf(pakDrift,'pitchHeave')<=.09&&maxOf(deepDrift,'pitchHeave')<=.09,{pakTarget:maxOf(pakDrift,'heaveTarget'),deepTarget:maxOf(deepDrift,'heaveTarget'),pakApplied:maxOf(pakDrift,'pitchHeave'),deepApplied:maxOf(deepDrift,'pitchHeave')});
// vehicle selection clears presentation
elements['.drive-vehicle'].value='roadliner'; elements['.drive-vehicle'].handlers.change();
const sel=demo.telemetry();
check('vehicle change clears presentation',sel.smokeCount===0&&sel.skidCount===0&&Math.abs(sel.cameraFov-52)<1.01,{smoke:sel.smokeCount,skids:sel.skidCount,fov:sel.cameraFov});

let failed=0;
for(const r of results){ if(!r.ok){failed++; console.log('FAIL',r.name,JSON.stringify(r.detail));} else console.log('ok',r.name); }
console.log(JSON.stringify({checks:results.length,failed,aspStatus:aspStatus.slice(0,90),pakStatus:pakStatus.slice(0,90)}));
assert.equal(failed,0,failed+' presentation checks failed');
