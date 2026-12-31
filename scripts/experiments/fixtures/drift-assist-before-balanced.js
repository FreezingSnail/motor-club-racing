// Deterministic player-only drift assistance. Pure state and force requests:
// this module never touches the scene, track, or world velocity directly.
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const smooth01=value=>{ const t=clamp(value,0,1); return t*t*(3-2*t); };
const lerp=(a,b,t)=>a+(b-a)*t;
const wrap=angle=>Math.atan2(Math.sin(angle),Math.cos(angle));

export const DRIFT_TUNING=Object.freeze({
  minEntrySpeed:14,
  disengageSpeed:9,
  entrySteer:.25,
  establishedAngle:.31,
  entryTarget:.65,
  brakeEntryTarget:.5,
  nominalAngle:.92,
  maxHoldAngle:1.13,
  counterShortAngle:.78,
  protectiveAngle:1.15,
  protectiveTargetAngle:.8,
  extremeAngle:1.3,
  extremeTargetAngle:.45,
  lowAngleExit:.175,
  lowAngleDwell:.15,
  entryWindow:.8,
  counterDwell:.6,
  exitRamp:.55,
  transitionDuration:.85,
  transitionMax:1.2,
  blendInRate:3.6,
  exitRate:1.5,
  angleGain:2.5,
  yawGain:5,
  yawAccelLimit:5,
  // The initial broad arc was too gentle for the Figure Eight. Give neutral
  // hold a tighter baseline and enough steering range to make into-slide
  // input change the travel path clearly at speed.
  curvatureNeutral:1/65,
  curvatureGain:.014,
  curvatureMin:1/220,
  curvatureMax:1/55,
  residualNormalLimit:10,
  totalNormalAccelLimit:16,
  retainedFraction:1,
  speedApproachTau:.3,
  speedSupportLimit:12,
  maxRetainedSpeed:31,
  entryGrip:.22,
  holdGrip:.36,
  holdDragScale:.15,
});

export function createDriftAssistState() {
  return {
    phase:'grip', side:0, blend:0, weight:0,
    entrySpeed:0, entryTimer:0, entryCurvature:0,
    targetMag:0, holdTime:0, counterDwell:0, lowAngleTimer:0,
    transitionTimer:0, transitionFrom:0, transitionTo:0, transitionNewSide:0,
    prevDriftHeld:false, prevBrake:0, requireFresh:false,
    exitBoostSuppressed:false,
  };
}

export function resetDriftAssist(state) {
  Object.assign(state,createDriftAssistState());
}

export function releaseDriftAssist(state) {
  if (state.phase==='grip' || state.phase==='exit') return;
  state.phase='exit';
}

function beginExit(state) {
  if (state.phase==='grip' || state.phase==='exit') return;
  state.phase='exit';
}

export function stepDriftIntent(state,snapshot,input,dt,tuning=DRIFT_TUNING) {
  const speed=Math.max(0,snapshot.speed || 0);
  const grounded=Boolean(snapshot.grounded) && !snapshot.airborne;
  const roadFade=snapshot.roadFade ?? 1;
  const invalid=!grounded || Boolean(snapshot.finished) || roadFade<=0 || (snapshot.forwardSpeed || 0)<=0 || speed<tuning.disengageSpeed;
  const contact=Boolean(snapshot.contact);

  // Blend target only after the phase for this step has been decided. Entry
  // starts from zero on the next step, which avoids a one-step force spike.
  const wantBlend=state.phase==='grip' || state.phase==='exit' ? 0 : 1;
  const rate=wantBlend>state.blend ? tuning.blendInRate : tuning.exitRate;
  state.blend=clamp(state.blend+clamp(wantBlend-state.blend,-rate*dt,rate*dt),0,1);

  if (contact) {
    state.requireFresh=true;
    beginExit(state);
  }
  if (invalid) beginExit(state);

  const steer=clamp(input.steer || 0,-1,1);
  const throttle=clamp(input.throttle || 0,-1,1);
  const brake=clamp(input.brake ?? Math.max(0,-throttle),0,1);
  const driftHeld=Boolean(input.driftHeld);
  const driftEdge=Boolean(input.driftPressed) && driftHeld && !state.prevDriftHeld && !contact && !invalid;
  const brakeEdge=brake>.2 && state.prevBrake<=.2 && !contact && !invalid;
  const canEnter=speed>=tuning.minEntrySpeed && Math.abs(steer)>=tuning.entrySteer && roadFade>.4 && !contact && !invalid;

  // A fresh opposite press during an established slide is the only path to a
  // linked transition. Holding the button through countersteer cannot flip it.
  if (driftEdge && canEnter && (state.phase==='entry' || state.phase==='hold') && Math.sign(steer)===-state.side) {
    state.phase='transition';
    state.transitionTimer=0;
    state.transitionFrom=state.side*state.targetMag;
    state.transitionTo=-state.side*tuning.nominalAngle;
    state.transitionNewSide=-state.side;
  } else if (canEnter && (driftEdge || (brakeEdge && brake>.2)) && (state.phase==='grip' || state.phase==='exit')) {
    state.phase='entry';
    state.side=Math.sign(steer) || 1;
    state.entrySpeed=speed;
    state.entryTimer=tuning.entryWindow;
    state.entryCurvature=clamp(Number(snapshot.travelCurvature) || 0,-tuning.curvatureMax*1.2,tuning.curvatureMax*1.2);
    state.targetMag=driftEdge ? tuning.entryTarget : tuning.brakeEntryTarget;
    state.holdTime=0; state.counterDwell=0; state.lowAngleTimer=0;
    state.transitionTimer=0; state.requireFresh=false;
    state.exitBoostSuppressed=true;
    state.blend=Math.max(state.blend,.05);
  }

  if (state.phase==='entry') {
    if (Math.abs(snapshot.beta || 0)>=tuning.establishedAngle) {
      state.phase='hold';
      state.holdTime=0;
      state.targetMag=tuning.nominalAngle;
    } else {
      state.entryTimer-=dt;
      if (state.entryTimer<=0) beginExit(state);
    }
  }

  if (state.phase==='hold') {
    state.holdTime+=dt;
    const side=state.side;
    const into=Math.max(0,steer*side);
    const counter=Math.max(0,-steer*side);
    if (counter>.05) state.counterDwell+=dt*counter;
    else state.counterDwell=Math.max(0,state.counterDwell-dt*2.5);
    if (state.counterDwell>=tuning.counterDwell) {
      beginExit(state);
    } else {
      let target=tuning.nominalAngle+into*(tuning.maxHoldAngle-tuning.nominalAngle);
      if (counter>.05) target=lerp(target,tuning.counterShortAngle,clamp(state.counterDwell/tuning.counterDwell,0,1));
      if (throttle<=.05 && brake<=.05) beginExit(state);
      const measured=Math.abs(snapshot.beta || 0);
      if (measured>tuning.extremeAngle) target=Math.min(target,tuning.extremeTargetAngle);
      else if (measured>tuning.protectiveAngle) target=Math.min(target,tuning.protectiveTargetAngle);
      state.targetMag=target;
      if (measured<tuning.lowAngleExit) {
        state.lowAngleTimer+=dt;
        if (state.lowAngleTimer>=tuning.lowAngleDwell) beginExit(state);
      } else state.lowAngleTimer=0;
    }
  }

  if (state.phase==='transition') {
    state.transitionTimer+=dt;
    if (state.transitionTimer>=tuning.transitionDuration) {
      state.side=state.transitionNewSide;
      state.phase='hold';
      state.targetMag=tuning.nominalAngle;
      state.counterDwell=0;
      state.lowAngleTimer=0;
    } else if (state.transitionTimer>tuning.transitionMax || invalid || contact) beginExit(state);
  }

  if (state.phase==='exit') {
    state.targetMag=Math.max(0,state.targetMag-tuning.exitRamp*dt);
    if (state.blend<=.01) {
      state.phase='grip'; state.blend=0; state.side=0; state.targetMag=0;
      state.counterDwell=0; state.lowAngleTimer=0; state.holdTime=0;
    }
  }

  state.prevDriftHeld=driftHeld;
  state.prevBrake=brake;
  state.weight=smooth01(state.blend);

  const active=state.phase==='entry' || state.phase==='hold' || state.phase==='transition';
  return {
    phase:state.phase,
    side:state.side,
    blend:state.blend,
    weight:state.weight,
    entrySpeed:state.entrySpeed,
    entryCurvature:state.entryCurvature,
    targetMag:state.targetMag,
    counterDwell:state.counterDwell,
    transitions:{ timer:state.transitionTimer, from:state.transitionFrom, to:state.transitionTo, newSide:state.transitionNewSide },
    handbrakeGrip:state.phase==='hold' || state.phase==='transition' ? tuning.holdGrip : tuning.entryGrip,
    handbrakeDragScale:active && state.phase!=='entry' ? tuning.holdDragScale : 1,
    speedSupportAllowed:active,
  };
}

export function computeDriftAssist(intent,snapshot,baseline,tuning=DRIFT_TUNING) {
  const weight=intent.weight;
  const speed=Math.max(1,snapshot.speed || 0);
  if (weight<=0) {
    return {normalAccel:0,yawAccel:0,tangentAccel:0,targetBeta:0,curvature:0,targetSpeed:0,weight:0,baselineNormalAccel:0,baselineTravelAccel:0,totalNormalAccel:0};
  }
  const steer=clamp(snapshot.steer || 0,-1,1);
  const kappaFor=side=>side*clamp(tuning.curvatureNeutral+(steer*side)*tuning.curvatureGain,tuning.curvatureMin,tuning.curvatureMax);

  let curvature,targetBeta;
  if (intent.phase==='transition') {
    const t=smooth01(intent.transitions.timer/tuning.transitionDuration);
    const oldSide=Math.sign(intent.transitions.from) || intent.side;
    const newSide=intent.transitions.newSide || -oldSide;
    curvature=lerp(kappaFor(oldSide),kappaFor(newSide),t);
    targetBeta=lerp(intent.transitions.from,intent.transitions.to,t);
  } else {
    targetBeta=intent.side*intent.targetMag;
    curvature=kappaFor(intent.side);
    if (intent.phase==='entry') curvature=lerp(intent.entryCurvature,curvature,smooth01(intent.blend));
    if (intent.phase==='exit') curvature*=intent.targetMag/Math.max(.001,tuning.nominalAngle);
  }

  let totalNormal=curvature*speed*speed;
  totalNormal=clamp(totalNormal,-tuning.totalNormalAccelLimit,tuning.totalNormalAccelLimit);
  const normalAccel=clamp(totalNormal-(baseline.normalAccel || 0),-tuning.residualNormalLimit,tuning.residualNormalLimit)*weight;

  const travelYawRate=totalNormal/speed;
  const desiredYawRate=travelYawRate+tuning.angleGain*wrap(targetBeta-(snapshot.beta || 0));
  const yawAccel=clamp((desiredYawRate-(snapshot.yawRate || 0))*tuning.yawGain,-tuning.yawAccelLimit,tuning.yawAccelLimit)*weight;

  const throttle=clamp(snapshot.throttle || 0,0,1);
  const brake=clamp(snapshot.brake || 0,0,1);
  let tangentAccel=0,targetSpeed=0;
  if (intent.speedSupportAllowed && throttle>.05 && brake<=.05 && (snapshot.roadFade ?? 1)>0 && !snapshot.airborne && (snapshot.forwardSpeed || 0)>0) {
    targetSpeed=Math.min(tuning.maxRetainedSpeed,(intent.entrySpeed || speed)*tuning.retainedFraction);
    if (speed<targetSpeed) {
      const required=(targetSpeed-speed)/tuning.speedApproachTau;
      tangentAccel=clamp(required-(baseline.travelAccel || 0),0,tuning.speedSupportLimit)*weight*throttle;
    }
  }

  return {normalAccel,yawAccel,tangentAccel,targetBeta,curvature,targetSpeed,weight,baselineNormalAccel:baseline.normalAccel||0,baselineTravelAccel:baseline.travelAccel||0,totalNormalAccel:totalNormal};
}
