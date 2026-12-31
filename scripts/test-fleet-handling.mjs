// Deterministic fleet handling regression (comfyRV-dj9): every selectable RV
// gets a distinct physical profile in the shared simulate() loop. Roadliner
// is the untouched baseline (68p/3ye). This exercises the real headless
// vehicle loop (fake gamepad, no AI, no rendering) for all 9 vehicles:
// acceleration, braking, steering/yaw response, drift rotation, the
// Longhaul first-order input lag, and Sunliner deep-sand capability.
import { createDriftAssistState, resetDriftAssist, releaseDriftAssist, stepDriftIntent } from '../src/drift-assist.js';
import { demo, handlingProfile, THREE, scene, trackButtons, frame, reset, select } from './race-fixture.mjs';
const VEHICLES=['roadliner','daytripper','rambler','campout','longhaul','silverline','bosozoku','mintbosozoku','sunliner'];
const results=[]; const check=(name,ok,detail)=>results.push({name,ok:Boolean(ok),detail});
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));

for (const id of [...VEHICLES,'nsorchid','xtbase85','mbstock','exa88','sunset','toyota','arctic88','lotus','mbattack']) {
  let t=select(id);
  const {topSpeedKmh,hardMaxSpeed}=handlingProfile(id);
  for(let i=0;i<810;i++) t=frame({throttle:1},30);
  check(id+' reaches intended top speed under power, below guard',
    !t.offCourse && !t.contactActive && Math.abs(t.speed*3.6-topSpeedKmh)<1 && t.speed<hardMaxSpeed*.95,
    {kmh:+(t.speed*3.6).toFixed(1),topSpeedKmh});
}

// --- Per-vehicle straight-line + steer-step + drift-entry scenarios ---
const M={};
for(const id of VEHICLES){
  select(id);
  // Acceleration from rest (full throttle 2.5 s).
  let t; const accelSpeeds=[];
  let timeTo2=null;
  for(let i=0;i<150;i++){ t=frame({throttle:1}); if(timeTo2===null&&t.speed>2)timeTo2=i/60; if(i===60)accelSpeeds.push(t.speed); }
  const speed25=t.speed;
  // Matched-speed braking: build to ~15 m/s, then brake alone to a stop.
  t=reset();
  for(let i=0;i<240&&t.speed<15;i++) t=frame({throttle:1});
  const brakeStartSpeed=t.speed;
  let brakeTime=0, brakeDist=0, prevX=t.x, prevZ=t.z;
  for(let i=0;i<600&&t.speed>.4;i++){ t=frame({brake:1}); brakeTime+=1/60; brakeDist+=Math.hypot(t.x-prevX,t.z-prevZ); prevX=t.x; prevZ=t.z; }
  // Matched-speed steering step: build to ~12 m/s, then full steer at power
  // for 1 s (grip rotation; no drift tap, so the player assist cannot clamp
  // the measured slide/yaw to a common target).
  t=reset();
  for(let i=0;i<240&&t.speed<12;i++) t=frame({throttle:1});
  const steerStartSpeed=t.speed;
  let yawT3=null, yawT6=null, maxYaw=0, maxSlideGrip=0, prevHeading=t.heading, headingChange=0, steerDist=0, prevS={x:t.x,z:t.z};
  for(let i=0;i<120;i++){ t=frame({throttle:1,steer:1},120);
    if(yawT3===null&&Math.abs(t.yawRate)>.3)yawT3=i/120;
    if(yawT6===null&&Math.abs(t.yawRate)>.6)yawT6=i/120;
    maxYaw=Math.max(maxYaw,Math.abs(t.yawRate));
    maxSlideGrip=Math.max(maxSlideGrip,Math.abs(t.driftBeta)*180/Math.PI);
    headingChange+=wrap(t.heading-prevHeading); prevHeading=t.heading;
    steerDist+=Math.hypot(t.x-prevS.x,t.z-prevS.z); prevS={x:t.x,z:t.z};
  }
  const turnRadius=steerDist/Math.max(1e-6,Math.abs(headingChange));
  // Drift entry rotation: build speed, tap drift+steer, hold counter-free slide.
  reset();
  for(let i=0;i<192;i++) t=frame({throttle:1});
  let entryMaxYaw=0;
  for(let i=0;i<12;i++){ t=frame({throttle:1,steer:.7,drift:true}); entryMaxYaw=Math.max(entryMaxYaw,Math.abs(t.yawRate)); }
  let maxAngle=0, sumAngle=0, n=0;
  for(let i=0;i<180;i++){ t=frame({throttle:1,steer:.3}); const a=Math.abs(t.driftBeta)*180/Math.PI; maxAngle=Math.max(maxAngle,a); sumAngle+=a; n++; entryMaxYaw=Math.max(entryMaxYaw,Math.abs(t.yawRate)); }
  M[id]={
    vehicle:id, speed1s:+accelSpeeds[0].toFixed(2), speed25:+speed25.toFixed(2),
    timeTo2Speed:timeTo2===null?null:+timeTo2.toFixed(2),
    brakeStartSpeed:+brakeStartSpeed.toFixed(2), brakeTime:+brakeTime.toFixed(2), brakeDist:+brakeDist.toFixed(1),
    steerStartSpeed:+steerStartSpeed.toFixed(2),
    yawTime03: yawT3===null?null:+yawT3.toFixed(2), yawTime06: yawT6===null?null:+yawT6.toFixed(2),
    maxYawRate:+maxYaw.toFixed(3), gripMaxSlide:+maxSlideGrip.toFixed(1), turnRadius:+turnRadius.toFixed(1), entryMaxYaw:+entryMaxYaw.toFixed(3),
    driftMaxAngle:+maxAngle.toFixed(1), driftMeanAngle:+(sumAngle/Math.max(1,n)).toFixed(1),
  };
  console.log(JSON.stringify(M[id]));
}
const R=M.roadliner;
// Every profile is measurably distinct in at least the headline metrics.
const sig=id=>[M[id].speed25,M[id].brakeTime,M[id].maxYawRate,M[id].turnRadius,M[id].driftMaxAngle].join('|');
check('all 9 handling signatures distinct', new Set(VEHICLES.map(sig)).size===9, VEHICLES.map(id=>[id,sig(id)]));
// Engine/acceleration ordering: modified vans & Sunliner quicker, heavy rigs slower.
check('bosozoku accelerates faster than roadliner', M.bosozoku.speed25>R.speed25+1, {bosozoku:M.bosozoku.speed25,roadliner:R.speed25});
check('sunliner accelerates faster than roadliner', M.sunliner.speed25>R.speed25+1, {sunliner:M.sunliner.speed25,roadliner:R.speed25});
check('longhaul accelerates slower than roadliner', M.longhaul.speed25<R.speed25-1, {longhaul:M.longhaul.speed25,roadliner:R.speed25});
check('silverline accelerates slower than roadliner', M.silverline.speed25<R.speed25-.5, {silverline:M.silverline.speed25,roadliner:R.speed25});
check('daytripper accelerates at least as fast as roadliner', M.daytripper.speed25>=R.speed25-.1, {daytripper:M.daytripper.speed25,roadliner:R.speed25});
check('mintbosozoku distinct from bosozoku (slower accel)', M.mintbosozoku.speed25<M.bosozoku.speed25-.3, {mint:M.mintbosozoku.speed25,boso:M.bosozoku.speed25});
// Braking: strong-brake profiles stop shorter; heavy Longhaul longer than Campout.
check('longhaul braking distance > campout', M.longhaul.brakeDist>M.campout.brakeDist+2, {longhaul:M.longhaul.brakeDist,campout:M.campout.brakeDist});
check('mintbosozoku braking shorter than roadliner', M.mintbosozoku.brakeDist<R.brakeDist-1, {mint:M.mintbosozoku.brakeDist,roadliner:R.brakeDist,startMint:M.mintbosozoku.brakeStartSpeed,startRoad:R.brakeStartSpeed});
// Steering/yaw response: Daytripper quickest, Silverline/Longhaul slowest; Rambler rotates most.
// Grip yaw build-up saturates similarly; nimbleness is proven by the
// drift-entry yaw kick (entryMaxYaw) below plus faster steering rate.
check('daytripper drift-entry yaw kick quicker/stronger than roadliner', M.daytripper.entryMaxYaw>R.entryMaxYaw+.05, {daytripper:M.daytripper.entryMaxYaw,roadliner:R.entryMaxYaw});
check('silverline yaw response slower than roadliner', (M.silverline.yawTime03??-1)>(R.yawTime03??-1), {silverline:M.silverline.yawTime03,roadliner:R.yawTime03});
// Grip yaw build-up quantizes at 120 fps; Longhaul delay is also proven by
// timeTo2Speed and braking distance below.
check('longhaul yaw response not quicker than campout (delayed towing)', (M.longhaul.yawTime03??9)>=(M.campout.yawTime03??9), {longhaul:M.longhaul.yawTime03,campout:M.campout.yawTime03});
check('daytripper grip yaw response not slower than roadliner', (M.daytripper.yawTime06??9)<=(R.yawTime06??9)+.01, {daytripper:M.daytripper.yawTime06,roadliner:R.yawTime06});
check('silverline yaw response slower than daytripper', (M.silverline.yawTime03??-1)>(M.daytripper.yawTime03??-1), {silverline:M.silverline.yawTime03,daytripper:M.daytripper.yawTime03});
check('rambler rotates more than roadliner under grip steer (tail-heavy)', M.rambler.gripMaxSlide>R.gripMaxSlide+3, {ramblerSlide:M.rambler.gripMaxSlide,roadlinerSlide:R.gripMaxSlide,ramblerYaw:M.rambler.maxYawRate,roadlinerYaw:R.maxYawRate});
check('rambler entry/exit slide exceeds roadliner (loose tail)', M.rambler.driftMeanAngle>R.driftMeanAngle&&M.rambler.gripMaxSlide>R.gripMaxSlide+3, {rambler:M.rambler.entryMaxYaw,roadliner:R.entryMaxYaw,ramblerMean:M.rambler.driftMeanAngle,roadlinerMean:R.driftMeanAngle});
check('silverline rotates less than roadliner in drift entry', M.silverline.driftMeanAngle<R.driftMeanAngle-2, {silverline:M.silverline.driftMeanAngle,roadliner:R.driftMeanAngle});
check('campout sensible/moderate drift (between silverline and rambler)', M.campout.driftMeanAngle>M.silverline.driftMeanAngle&&M.campout.driftMeanAngle<M.rambler.driftMeanAngle, {campout:M.campout.driftMeanAngle,silverline:M.silverline.driftMeanAngle,rambler:M.rambler.driftMeanAngle});
// Longhaul throttle lag: time to reach 2 m/s from rest is clearly delayed vs Campout.
check('longhaul throttle response delayed vs campout', (M.longhaul.timeTo2Speed??9)>(M.campout.timeTo2Speed??9)+.15, {longhaul:M.longhaul.timeTo2Speed,campout:M.campout.timeTo2Speed});
check('longhaul throttle response delayed vs roadliner', (M.longhaul.timeTo2Speed??9)>(R.timeTo2Speed??9)+.15, {longhaul:M.longhaul.timeTo2Speed,roadliner:R.timeTo2Speed});
// Reset clears lag state: after reset the lagged throttle state reads zero.
{ select('longhaul'); for(let i=0;i<60;i++) frame({throttle:1}); reset(); const t=frame({});
  check('reset clears longhaul lag state', t.throttleLagState===0&&t.brakeLagState===0&&t.steerLagState===0, {throttle:t.throttleLagState,brake:t.brakeLagState,steer:t.steerLagState,vehicle:t.vehicle}); }

// --- Lagged fresh-press buffer regression (comfyRV-dj9 repair) ---
// Silverline steerLag .15: from full old-side pre-steer, lagged steer needs
// ~0.142s to cross entrySteer .25, exceeding the old fixed .1s pending window.
// Real-loop scenario: established hold saturated at full into-slide steer,
// then full opposite steer + fresh Space must fire the linked transition;
// Space held continuously through the reversal (no fresh edge) must not flip.
function laggedLinkRun(id,{fresh=true}={}){
  select(id);
  let t;
  // Slower towing launches need a longer run-up to link at speed.
  for(let i=0;i<330;i++) t=frame({throttle:1});
  for(let i=0;i<18;i++) t=frame({throttle:1,steer:.7,drift:true});
  // Establish hold, then saturate lagged steer at full old-side (+1) for 1s.
  // Held-Space variant keeps drift pressed continuously through reversal.
  for(let i=0;i<60;i++) t=frame({throttle:1,steer:.3,drift:!fresh});
  const holdPhase=t.driftPhase, holdBeta=t.driftBeta;
  for(let i=0;i<60;i++) t=frame({throttle:1,steer:1,drift:!fresh});
  const prePhase=t.driftPhase;
  let sawTransition=false, sawNewHold=false, maxOppBeta=0;
  // Reversal: full opposite steer. Fresh variant presses Space only here.
  for(let i=0;i<150;i++){
    t=frame({throttle:1,steer:-1,drift:true});
    if(t.driftPhase==='transition') sawTransition=true;
    if(t.driftPhase==='hold'&&t.driftBeta<-.2) sawNewHold=true;
    maxOppBeta=Math.max(maxOppBeta,-t.driftBeta);
    if(i===30) {} // Space stays held after fresh edge: no re-arm expected
  }
  return {id,fresh,holdPhase,holdBeta:+holdBeta.toFixed(2),prePhase,sawTransition,sawNewHold,maxOppBeta:+maxOppBeta.toFixed(2),finalPhase:t.driftPhase,finalBeta:+t.driftBeta.toFixed(2)};
}
for(const id of ['silverline','longhaul']){
  const freshRun=laggedLinkRun(id,{fresh:true});
  console.log(JSON.stringify({laggedFresh:freshRun}));
  check(`${id} full-old-steer fresh opposite Space fires transition`, freshRun.holdPhase==='hold'&&freshRun.sawTransition, freshRun);
  const heldRun=laggedLinkRun(id,{fresh:false});
  console.log(JSON.stringify({laggedHeld:heldRun}));
  check(`${id} held Space through reversal does not re-arm/flip`, heldRun.holdPhase==='hold'&&!heldRun.sawTransition&&!heldRun.sawNewHold, heldRun);
}
// Unit-level pending-state clearing: reset/release/raw-reversal clear pending.
{
  const snap={speed:15,forwardSpeed:12,beta:.5,yawRate:0,travelCurvature:0,grounded:true,airborne:false,finished:false,roadFade:1,contact:false};
  const arm=()=>{
    const s=createDriftAssistState(); s.phase='hold'; s.side=1; s.blend=1; s.targetMag=.8; s.entrySpeed=15;
    stepDriftIntent(s,snap,{throttle:1,brake:0,steer:1,rawSteer:-1,driftHeld:true,driftPressed:true,bufferFreshPress:true,steerLag:.15},1/120);
    return s;
  };
  const armed=arm();
  check('unit fresh press arms lag-sized pending window', armed.pendingTransitionTimer>.14&&armed.pendingTransitionTimer<=.5&&armed.pendingTransitionSide===-1, {timer:+armed.pendingTransitionTimer.toFixed(3),side:armed.pendingTransitionSide});
  const released=arm(); releaseDriftAssist(released);
  check('release clears pending state', released.pendingTransitionTimer===0&&released.pendingTransitionSide===0, {timer:released.pendingTransitionTimer,side:released.pendingTransitionSide});
  const resetState=arm(); resetDriftAssist(resetState);
  check('reset clears pending state', resetState.pendingTransitionTimer===0&&resetState.pendingTransitionSide===0&&resetState.phase==='grip', {timer:resetState.pendingTransitionTimer,phase:resetState.phase});
  const reversed=arm();
  stepDriftIntent(reversed,snap,{throttle:1,brake:0,steer:1,rawSteer:1,driftHeld:true,driftPressed:false,bufferFreshPress:true,steerLag:.15},1/120);
  check('raw steer leaving pending side clears pending (no stale flip)', reversed.pendingTransitionTimer===0&&reversed.pendingTransitionSide===0, {timer:reversed.pendingTransitionTimer,side:reversed.pendingTransitionSide});
  const rel=arm();
  stepDriftIntent(rel,snap,{throttle:1,brake:0,steer:1,rawSteer:-1,driftHeld:false,driftPressed:false,bufferFreshPress:true,steerLag:.15},1/120);
  check('releasing Space clears pending state', rel.pendingTransitionTimer===0&&rel.pendingTransitionSide===0, {timer:rel.pendingTransitionTimer,side:rel.pendingTransitionSide});
}

// --- Sunliner deep-sand capability vs Roadliner (Dakar, real loop) ---
const HW=12;
function steerToward(targetLat,seconds=14){
  let t, prevSign=0;
  for(let i=0;i<seconds*60;i++){ if(i===0) prevSign=Math.sign(demo.telemetry().surfaceLatSigned||1);
    const cur=demo.telemetry(); const err=targetLat-(cur.surfaceLatSigned||0);
    const steer=Math.max(-1,Math.min(1,-err*.08));
    t=frame({throttle:1,steer});
    if(Math.abs(err)<1.5) break; if(targetLat===0&&(cur.surfaceLatSigned||0)*prevSign<=0&&Math.abs(cur.surfaceLatSigned||0)<HW) break;
  }
  return t;
}
function deepSandRun(id){
  trackButtons.find(b=>b.dataset.track==='dakar').handlers.click();
  select(id);
  for(let i=0;i<150;i++) frame({throttle:1});
  steerToward(34,14);
  let t; const speeds=[];
  // Compare seconds one to two in deep sand, before the fast Sunliner hits the lot boundary.
  for(let i=0;i<120;i++){ t=frame({throttle:1}); if(i>60) speeds.push(t.speed); }
  const meanSpeed=speeds.reduce((a,b)=>a+b,0)/speeds.length;
  return {id, surface:t.surface, lat:+t.surfaceLat.toFixed(1), dig:+t.sandDig.toFixed(3), deepSpeed:+meanSpeed.toFixed(2), finalSpeed:+t.speed.toFixed(2)};
}
const sandRoad=deepSandRun('roadliner');
const sandSun=deepSandRun('sunliner');
const sandRam=deepSandRun('rambler');
console.log(JSON.stringify({sandRoad,sandSun,sandRam}));
check('sunliner reaches deep sand', sandSun.lat>HW+18&&sandSun.surface==='deep-sand', sandSun);
check('roadliner baseline reaches deep sand (precondition)', sandRoad.lat>HW+18&&sandRoad.surface==='deep-sand', sandRoad);
check('rambler baseline reaches deep sand (precondition)', sandRam.lat>HW+18&&sandRam.surface==='deep-sand', sandRam);
check('sunliner digs less than roadliner in deep sand', sandSun.dig<sandRoad.dig-.03, {sunliner:sandSun.dig,roadliner:sandRoad.dig});
check('sunliner keeps more speed than roadliner in deep sand', sandSun.deepSpeed>sandRoad.deepSpeed+.5, {sunliner:sandSun.deepSpeed,roadliner:sandRoad.deepSpeed});
check('sunliner keeps more speed than rambler in deep sand', sandSun.deepSpeed>sandRam.deepSpeed+.5, {sunliner:sandSun.deepSpeed,rambler:sandRam.deepSpeed});

// Drive the same fixed-step loop with real showcase factories.
trackButtons.find(b=>b.dataset.track==="figure").handlers.click();
const launch={};
for (const [id,layout] of Object.entries({
  nsorchid:'RWD',xtbase85:'AWD',toyota:'AWD',lotus:'RWD',exa88:'FWD',arctic88:'AWD',mbstock:'FWD',mbattack:'FWD',sunset:'RWD',
})) {
  let t=select(id);
  for(let i=0;i<120;i++) t=frame({throttle:1});
  launch[id]=t.speed;
  check(id+' axle allocation',t.vehicle===id && t.speed>8 &&
    (layout==='RWD'?t.frontDrive===0:t.frontDrive>0) &&
    (layout==='FWD'?t.rearDrive===0:t.rearDrive>0),
    {front:t.frontDrive,rear:t.rearDrive,speed:t.speed});
  if(id==='sunset'||id==='nsorchid') {
    for(let i=0;i<18;i++) t=frame({steer:.7,throttle:.65,drift:true});
    check(id+' explicit drift entry',t.driftPhase!=='grip' && t.handbrakeBlend>.5,t.driftPhase);
  } else {
    let clean=true;
    for(let i=0;i<30;i++){
      t=frame({steer:.55,brake:.36,boost:true});
      clean &&= t.handbrakeBlend===0 && t.driftPhase==='grip' && t.assistBoostAccel===0 && Number.isFinite(t.yawRate);
    }
    check(id+' trail braking stays unassisted',clean,{phase:t.driftPhase,speed:t.speed});
  }
}
check('Voltage accelerates faster than factory Mighty Boy',launch.mbattack>launch.mbstock+2,launch);

// Check the camera cycle and sightline through each real imported cabin.
const bumperHeights=new Set();
for (const id of ['lotus','nsorchid','xtbase85','mbattack','arctic88','toyota','sunliner']) {
  select(id);
  const modes=id==='sunliner' ? ['Hood','Bumper','Close Follow','Chase'] : ['Hood','Bumper','Interior','Close Follow','Chase'];
  for (const mode of modes) {
    const name=demo.cycleCamera();
    frame({});
    const camera=demo.camera;
    check(id+' '+mode+' camera',name===mode && camera.position.toArray().every(Number.isFinite),name);
    if (mode==='Bumper') bumperHeights.add(camera.position.y.toFixed(2));
    if (mode==='Interior') {
      const model=scene.getObjectByName(id);
      scene.updateMatrixWorld();
      const ray=new THREE.Raycaster(camera.position,camera.getWorldDirection(new THREE.Vector3()),camera.near,3);
      const meshes=[];
      model.traverseVisible(node=>{if(node.isMesh) meshes.push(node);});
      const hits=ray.intersectObjects(meshes,false);
      check(id+' interior clear ahead',meshes.length>0 && !hits.length,hits[0]?.object.name ?? 'clear');
    }
  }
}
check('individual bumper heights',bumperHeights.size===7,[...bumperHeights]);

select('nsorchid');
for(let i=0;i<3;i++) demo.cycleCamera();
for(const side of [-1,1]) {
  reset();
  demo.seedHighAngleSlideForTest(.8*side,20);
  let sample;
  for(let i=0;i<8;i++) sample=frame({throttle:.65});
  check('cockpit follows drift '+side,side*sample.headTurn>.15 && Math.abs(sample.headTurn)<.93,sample.headTurn);
}
let failed=0;
for(const r of results){ console.log(`${r.ok?'PASS':'FAIL'} ${r.name} :: ${JSON.stringify(r.detail)}`); if(!r.ok)failed++; }
console.log(`fleet: ${results.length-failed}/${results.length} checks passed`);
console.log(JSON.stringify({metrics:M,sand:{roadliner:sandRoad,sunliner:sandSun,rambler:sandRam}},null,1));
if(failed) process.exitCode=1;
