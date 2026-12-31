// Deterministic player-only drift assistance. Pure state and force requests:
// this module never touches the scene, track, or world velocity directly.
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const smooth01=value=>{ const t=clamp(value,0,1); return t*t*(3-2*t); };
const lerp=(a,b,t)=>a+(b-a)*t;
const wrap=angle=>Math.atan2(Math.sin(angle),Math.cos(angle));

export const DRIFT_TUNING=Object.freeze({
  minEntrySpeed:9,
  disengageSpeed:6,
  entrySteer:.25,
  establishedAngle:.2,
  entryTarget:.65,
  brakeEntryTarget:.5,
  nominalAngle:.8,
  maxHoldAngle:1.02,
  counterShortAngle:.78,
  protectiveAngle:1.18,
  protectiveTargetAngle:.8,
  extremeAngle:1.3,
  extremeTargetAngle:.45,
  lowAngleExit:.175,
  lowAngleDwell:.15,
  entryWindow:1,
  entryBuffer:.1,
  counterDwell:.6,
  exitRamp:.55,
  transitionDuration:.18,
  transitionMax:.85,
  transitionTargetSmoothing:24,
  transitionAngleGain:7,
  transitionYawGain:10,
  transitionYawAccelLimit:20,
  transitionYawRateLimit:3.4,
  transitionEstablishedAngle:.25,
  blendInRate:3.6,
  exitRate:1.5,
  angleGain:2.5,
  yawGain:6,
  yawAccelLimit:10,
  normalGain:8,
  tapNormal:10,
  tapDuration:.28,
  tapCooldown:.45,
  tapAngle:.08,
  targetSmoothing:6,
  // Hold-target lag (tau ~0.29 s) gives the RV pendulum/weight-transfer feel;
  // transitions keep the fast smoothing below so links stay crisp.
  holdTargetSmoothing:4.5,
  engineTravelBlend:.5,
  tyreScaleNeutral:.4,
  speedApproachTau:.4,
  // Artificial travel-direction support is deliberately capped so shallow,
  // efficient angles can out-carry extreme sideways scrub (see scrub in
  // driving.js, also player-only scaled).
  speedSupportLimit:7.5,
  cornerSupportCut:.6,
  cornerSpeedCut:.3,
  extremeScrub:.3,
  // Lift (throttle<=.05, no brake) progressively shallows/restores rear grip.
  // Reapplying throttle within liftRecoverTime feathers back into the same
  // hold with no re-entry; only liftExitTime of continued lift exits.
  liftRecoverTime:.25,
  liftExitTime:.38,
  brakeShallowRate:1.2,
  // Continuous countersteer: the hold target moves toward this near-grip
  // angle in proportion to instantaneous countersteer amount, not only after
  // the dwell timer. The dwell exit now also requires a caught (low) angle.
  counterTargetAngle:.08,
  counterExitAngle:.35,
  // Deliberate no-Space weight-transfer link: the lift must begin BEFORE /
  // independent of opposite steering (for >=linkMinLift while not opposite),
  // then opposite steer >=linkSteer arrives while still lifted, then throttle
  // is reapplied at >=linkReapplyThrottle while opposite is held, all within
  // linkWindow and with the slide still established (>=linkMinBeta). Braking
  // never counts as the link lift and disarms it. A countersteer catch —
  // opposite steer first, then a brief lift/brake and reapply — never arms
  // the link (its pre-opposite lift is zero), so catches keep the original
  // side or exit to grip instead of flipping.
  linkSteer:.5,
  linkLiftThrottle:.2,
  linkReapplyThrottle:.6,
  linkSustain:.2,
  linkMinBeta:.2,
  linkMinLift:.12,
  linkWindow:.6,
  maxRetainedSpeed:31,
  boostSpeedOver:.06,
  boostApproachTau:.3,
  boostAccelLimit:9,
  entryGrip:.22,
  holdGrip:.36,
  holdDragScale:.15,
});

export function createDriftAssistState() {
  return {
    phase:'grip', side:0, blend:0, weight:0,
    entrySpeed:0, entryTimer:0, entryCurvature:0,
    entryBufferDrift:0, entryBufferBrake:0,
    targetMag:0, holdTime:0, counterDwell:0, lowAngleTimer:0,
    transitionTimer:0, transitionFrom:0, transitionTo:0, transitionNewSide:0,
    prevDriftHeld:false, prevBrake:0, requireFresh:false,
    exitBoostSuppressed:false,
    tapTime:0, tapCooldown:0, tapSide:0, targetSmoothed:null, retapHeld:false,
    liftTimer:0, brakeTimer:0, oppositeTimer:0, linkPreLiftTimer:0, linkWindowTimer:0, linkArmed:false, throttleSmooth:0, prevSteer:0,
    pendingTransitionTimer:0, pendingTransitionSide:0,
  };
}

export function resetDriftAssist(state) {
  Object.assign(state,createDriftAssistState());
}

export function releaseDriftAssist(state) {
  state.entryBufferDrift=0;
  state.entryBufferBrake=0;
  state.pendingTransitionTimer=0;
  state.pendingTransitionSide=0;
  if (state.phase==='grip' || state.phase==='exit') return;
  state.phase='exit';
}

// Throttle-mapped hold angle (rad). Combined with the friction-circle rear
// lateral reduction in driving.js, full power rotates deepest, light
// throttle shallows toward the fast band, and lift returns toward grip.
// 10%->~19deg fast, 30%->~28deg, 65%->~34deg sustainable, 100%->~53deg
// aggressive (before into-steer addition / protective caps).
export function throttleTargetAngle(throttle) {
  const t=clamp(throttle||0,0,1);
  const pts=[[0,.3],[.1,.34],[.3,.48],[.65,.6],[1,.92]];
  for(let i=1;i<pts.length;i++){
    if(t<=pts[i][0]){ const [t0,a0]=pts[i-1],[t1,a1]=pts[i]; return lerp(a0,a1,(t-t0)/(t1-t0)); }
  }
  return pts.at(-1)[1];
}

function beginExit(state) {
  if (state.phase==='grip' || state.phase==='exit') return;
  state.phase='exit';
}

function advanceDriftPhase(state,snapshot,input,dt,tuning) {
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
  const rawSteer=clamp(input.rawSteer ?? steer,-1,1);
  const throttle=clamp(input.throttle || 0,-1,1);
  // Smoothed throttle drives weight transfer / target angle so power changes
  // pendulum gradually (~120 ms tau) instead of snapping the target lock.
  state.throttleSmooth+=(throttle-state.throttleSmooth)*(1-Math.exp(-dt/.12));
  const brake=clamp(input.brake ?? Math.max(0,-throttle),0,1);
  const driftHeld=Boolean(input.driftHeld);
  const driftEdge=Boolean(input.driftPressed) && driftHeld && !state.prevDriftHeld && !contact && !invalid;
  const brakeEdge=brake>.2 && state.prevBrake<=.2 && !contact && !invalid;
  const entryConditions=!contact && !invalid && speed>=tuning.minEntrySpeed && roadFade>.4;
  const canEnter=entryConditions && Math.abs(steer)>=tuning.entrySteer;
  // Timers hold remaining physics time as of the previous tick; a tick accepts
  // only when at least one full dt of buffer remains (tolerant of float drift).
  const bufferedDrift=state.entryBufferDrift+1e-9>=dt && driftHeld;
  const bufferedBrake=state.entryBufferBrake+1e-9>=dt && brake>.2;
  const driftEntry=driftEdge || bufferedDrift;
  const brakeEntry=brakeEdge || bufferedBrake;
  let acceptedBrakeEntry=false;
  const atEntryPhase=state.phase==='grip' || state.phase==='exit';
  // Pending fresh-press buffer (lagged-steer profiles only, gated by the
  // caller via input.bufferFreshPress): a fresh opposite press exists for a
  // single step, but entry gates (speed/entry steer) may become true a few
  // physics steps later as lagged inputs catch up. Remembering the press for
  // one entryBuffer lets that transition fire then; holding Space afterwards
  // creates no new edge, so it can never flip a later countersteer catch.
  // Zero-lag profiles never set the gate, keeping Roadliner bit-identical.
  // Window is sized from the active steer lag: crossing from full opposite
  // pre-steer to entrySteer takes ~steerLag*ln(2/(1-entrySteer)) (~0.95*lag
  // for entrySteer .25, measured ~0.142s at Silverline's .15 lag), so a fixed
  // .1s window dropped it. 1.25*lag+.05 gives margin, clamped to [.1,.5].
  // The longer window is safe only while rawSteer stays on the pending side:
  // pendingTransition and the clear below both require it, so releasing or
  // reversing raw steer can never fire a stale flip.
  const steerLag=Math.max(0,Number(input.steerLag)||0);
  const freshBuffer=Boolean(input.bufferFreshPress)
    ? clamp(Math.max(tuning.entryBuffer,1.25*steerLag+.05),0,.5) : tuning.entryBuffer;
  if (state.pendingTransitionTimer>0) state.pendingTransitionTimer=Math.max(0,state.pendingTransitionTimer-dt);
  const pendingRawOk=!input.bufferFreshPress
    || (Math.sign(rawSteer)===state.pendingTransitionSide && Math.abs(rawSteer)>=tuning.entrySteer);
  const pendingTransition=Boolean(input.bufferFreshPress) && state.pendingTransitionTimer+1e-9>=dt
    && driftHeld && (state.phase==='hold' || state.phase==='entry')
    && state.pendingTransitionSide===-state.side
    && Math.sign(steer)===state.pendingTransitionSide && Math.abs(steer)>=tuning.entrySteer
    && pendingRawOk
    && !contact && !invalid;
  if (!pendingTransition && state.pendingTransitionTimer>0
    && (!driftHeld || !pendingRawOk || state.phase==='transition' || state.phase==='grip' || state.phase==='exit'
      || contact || invalid)) {
    state.pendingTransitionTimer=0; state.pendingTransitionSide=0;
  }

  // No-Space power link bookkeeping (see tuning comment): a lift that starts
  // only after opposite steer is already held is a countersteer catch, not
  // the deliberate gesture, and never arms the link. Braking disarms it.
  // This is evaluated before the fresh-press link so a Space tap still works.
  const measuredBeta=Math.abs(snapshot.beta||0);
  const linkInSlide=state.phase==='hold'||state.phase==='entry';
  const linkOpposite=linkInSlide && Math.sign(steer)===-state.side
    && Math.abs(steer)>=tuning.linkSteer && !invalid && !contact;
  const linkLifted=linkInSlide && !invalid && !contact && brake<=.05
    && throttle<tuning.linkLiftThrottle;
  const disarmLink=()=>{ state.linkArmed=false; state.linkPreLiftTimer=0; state.linkWindowTimer=0; };
  // Any countersteer past the deadzone opposes the hold: a partial analog
  // countersteer while lifting is a catch in progress, not a deliberate
  // lift-first link. It must never accumulate link pre-lift time, otherwise
  // strengthening it to full countersteer within the window could flip an
  // ordinary catch. (>.05 matches the hold countersteer threshold; deliberate
  // links lift with centered/into-slide steering until the opposite arrives.)
  const linkOpposeAny=linkInSlide && state.side && Math.sign(steer)===-state.side
    && Math.abs(steer)>.05 && !invalid && !contact;
  if (!linkInSlide || invalid || contact || brake>.05) {
    disarmLink(); state.oppositeTimer=0;
  } else if (linkOpposeAny && !linkOpposite) {
    disarmLink(); state.oppositeTimer=0;
  } else if (linkLifted && !linkOpposite) {
    // Lift initiated before/independent of opposite steer.
    state.linkPreLiftTimer+=dt; state.linkWindowTimer+=dt;
    if (state.linkPreLiftTimer>=tuning.linkMinLift) state.linkArmed=true;
    if (state.linkWindowTimer>tuning.linkWindow) disarmLink();
    state.oppositeTimer=0;
  } else if (linkLifted && linkOpposite) {
    state.linkWindowTimer+=dt;
    if (state.linkPreLiftTimer>=tuning.linkMinLift) state.linkArmed=true;
    if (state.linkWindowTimer>tuning.linkWindow) disarmLink();
    state.oppositeTimer+=dt;
  } else if (linkOpposite) {
    // At/returning to power while opposite is held: the window keeps
    // ticking so a stale arm cannot fire long after the lift.
    state.linkWindowTimer+=dt;
    if (state.linkWindowTimer>tuning.linkWindow) disarmLink();
    state.oppositeTimer+=dt;
  } else {
    // Power reapplied without opposite steer (e.g. a feathered lift resumed
    // on the original side): the gesture is spent, never queued.
    if (throttle>=tuning.linkLiftThrottle) disarmLink();
    state.oppositeTimer=0;
  }
  const powerLink=state.linkArmed && state.oppositeTimer>=tuning.linkSustain
    && throttle>=tuning.linkReapplyThrottle && brake<=.05
    && measuredBeta>=tuning.linkMinBeta
    && state.linkWindowTimer<=tuning.linkWindow
    && (state.phase==='hold'||state.phase==='entry');
  if (Boolean(input.bufferFreshPress) && driftEdge
    && (state.phase==='entry' || state.phase==='hold') && state.side
    && Math.sign(rawSteer)===-state.side && Math.abs(rawSteer)>=tuning.entrySteer
    && !contact && !invalid) {
    state.pendingTransitionTimer=freshBuffer;
    state.pendingTransitionSide=-state.side;
  }
  // A fresh opposite press during an established slide is the fast path to a
  // linked transition. Holding the button through countersteer cannot flip it.
  if (powerLink && !driftEdge && canEnter && Math.sign(steer)===-state.side) {
    state.phase='transition';
    state.transitionTimer=0;
    state.transitionFrom=state.side*state.targetMag;
    state.transitionTo=-state.side*throttleTargetAngle(state.throttleSmooth);
    state.transitionNewSide=-state.side;
    state.oppositeTimer=0; disarmLink();
  } else if ((driftEdge || pendingTransition) && canEnter && (state.phase==='entry' || state.phase==='hold') && Math.sign(steer)===-state.side) {
    state.phase='transition';
    state.transitionTimer=0;
    state.transitionFrom=state.side*state.targetMag;
    state.transitionTo=-state.side*tuning.nominalAngle;
    state.transitionNewSide=-state.side;
    state.pendingTransitionTimer=0; state.pendingTransitionSide=0;
  } else if (canEnter && atEntryPhase && (driftEntry || brakeEntry)) {
    acceptedBrakeEntry=brakeEntry && !driftEntry;
    state.phase='entry';
    state.side=Math.sign(steer) || 1;
    state.entrySpeed=speed;
    state.entryTimer=tuning.entryWindow;
    state.entryCurvature=Number(snapshot.travelCurvature) || 0;
    state.targetMag=driftEntry ? tuning.entryTarget : tuning.brakeEntryTarget;
    state.holdTime=0; state.counterDwell=0; state.lowAngleTimer=0;
    state.liftTimer=0; state.brakeTimer=0; state.oppositeTimer=0; disarmLink();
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
    // Lift/brake recovery timers (see liftRecoverTime): reapplying throttle
    // before liftExitTime feathers back into this same hold; a 50 ms lift is
    // no longer irrevocable. Braking shallows the target and (in compute)
    // cancels speed support immediately.
    if (throttle<=.05 && brake<=.05) state.liftTimer+=dt;
    else if (throttle>.05) state.liftTimer=0;
    if (brake>.05) state.brakeTimer+=dt; else state.brakeTimer=0;
    const measured=Math.abs(snapshot.beta || 0);
    const caughtExit=state.counterDwell>=tuning.counterDwell && measured<tuning.counterExitAngle;
    if (state.liftTimer>=tuning.liftExitTime || caughtExit) {
      beginExit(state);
    } else {
      // Throttle-mapped target (was: fixed nominalAngle lock at every power).
      let target=throttleTargetAngle(state.throttleSmooth)+into*.13;
      target=Math.min(target,tuning.maxHoldAngle);
      // Continuous countersteer stabilisation: target shallows in proportion
      // to instantaneous counter amount while never crossing to the opposite
      // side, so ordinary catches settle grip instead of flipping a slide.
      if (counter>.05) target=lerp(target,tuning.counterTargetAngle,clamp(counter*1.25,0,1));
      const liftFrac=clamp(state.liftTimer/tuning.liftRecoverTime,0,1);
      if (liftFrac>0) target*=1-.7*liftFrac;
      if (state.brakeTimer>0) target*=clamp(1-tuning.brakeShallowRate*state.brakeTimer,.35,1);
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
    const measured=snapshot.beta || 0;
    const newSide=state.transitionNewSide || -state.side;
    const established=Math.sign(measured)===newSide && Math.abs(measured)>=tuning.transitionEstablishedAngle;
    if (invalid || contact) beginExit(state);
    else if (state.transitionTimer>=tuning.transitionDuration && established) {
      state.side=newSide;
      state.phase='hold';
      state.targetMag=tuning.nominalAngle;
      state.counterDwell=0;
      state.lowAngleTimer=0;
    } else if (state.transitionTimer>=tuning.transitionMax) {
      // A blocked crossover recovers to grip instead of dropping into a hold
      // that would immediately fail the low-angle exit test.
      state.side=newSide;
      state.targetMag=tuning.nominalAngle;
      state.counterDwell=0;
      state.lowAngleTimer=0;
      beginExit(state);
    }
  }

  if (state.phase==='exit') {
    state.targetMag=Math.max(0,state.targetMag-tuning.exitRamp*dt);
    if (state.blend<=.01) {
      state.phase='grip'; state.blend=0; state.side=0; state.targetMag=0;
      state.counterDwell=0; state.lowAngleTimer=0; state.holdTime=0;
    }
  }

  // A drift or brake press just before steering crosses entrySteer waits in a
  // short physics-time buffer. It only bridges grip/exit entry while held,
  // cancels on release or invalid conditions, and never queues links/replays.
  const bufferEligible=atEntryPhase && (state.phase==='grip' || state.phase==='exit') && entryConditions;
  if (!bufferEligible) {
    state.entryBufferDrift=0;
    state.entryBufferBrake=0;
  } else {
    state.entryBufferDrift=Math.max(0,state.entryBufferDrift-dt);
    state.entryBufferBrake=Math.max(0,state.entryBufferBrake-dt);
    if (!driftHeld) state.entryBufferDrift=0;
    if (brake<=.2) state.entryBufferBrake=0;
    if (driftEdge) state.entryBufferDrift=freshBuffer;
    if (brakeEdge) state.entryBufferBrake=input.brakeEntryBuffer ?? freshBuffer;
  }

  state.prevDriftHeld=driftHeld;
  state.prevBrake=brake;
  state.prevSteer=steer;
  state.weight=smooth01(state.blend);

  const active=state.phase==='entry' || state.phase==='hold' || state.phase==='transition';
  return {
    phase:state.phase,
    acceptedBrakeEntry,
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
    liftRecovery:clamp(state.liftTimer/tuning.liftRecoverTime,0,1),
    protectiveActive:state.phase==='hold' && measuredBeta>tuning.protectiveAngle,
    extremeActive:state.phase==='hold' && measuredBeta>tuning.extremeAngle,
    brakeTimer:state.brakeTimer,
    throttleTargetAngle:throttleTargetAngle(state.throttleSmooth),
    throttleSmooth:state.throttleSmooth,
  };
}

// Space re-taps add a short turn pulse without restarting the rear-grip cut.
export function stepDriftIntent(state,snapshot,input,dt,tuning=DRIFT_TUNING) {
  const fresh=input.driftPressed&&!state.prevDriftHeld;
  const alreadySliding=Math.abs(snapshot.beta)>.3&&snapshot.speed>=tuning.minEntrySpeed;
  state.tapCooldown=Math.max(0,state.tapCooldown-dt);
  state.tapTime=Math.max(0,state.tapTime-dt);
  if(fresh&&alreadySliding&&state.tapCooldown===0&&snapshot.grounded&&!snapshot.contact) {
    state.tapTime=tuning.tapDuration;
    state.tapCooldown=tuning.tapCooldown;
    state.tapSide=Math.sign(input.steer)||Math.sign(snapshot.beta);
  }
  const intent=advanceDriftPhase(state,snapshot,input,dt,tuning);
  if(snapshot.contact||!snapshot.grounded||intent.phase==='grip') state.tapTime=0;
  let beta=intent.side*intent.targetMag;
  if(intent.phase==='transition') {
    const t=smooth01(intent.transitions.timer/tuning.transitionDuration);
    beta=lerp(intent.transitions.from,intent.transitions.to,t);
  }
  if(state.tapTime>0&&state.tapSide===intent.side) beta+=intent.side*tuning.tapAngle;
  const smoothing=intent.phase==='transition' ? tuning.transitionTargetSmoothing
    : intent.phase==='hold' ? tuning.holdTargetSmoothing : tuning.targetSmoothing;
  state.targetSmoothed=(state.targetSmoothed??snapshot.beta)
    +wrap(beta-(state.targetSmoothed??snapshot.beta))*(1-Math.exp(-smoothing*dt));
  return {...intent,targetBeta:state.targetSmoothed,tapTime:state.tapTime,tapSide:state.tapSide};
}

export function computeDriftAssist(intent,snapshot,baseline,tuning=DRIFT_TUNING) {
  const weight=intent.weight,speed=Math.max(1,snapshot.speed);
  if(!weight||snapshot.airborne||snapshot.contact||snapshot.forwardSpeed<=0
    ||snapshot.roadFade<=0||snapshot.speed<tuning.disengageSpeed) {
    return {normalAccel:0,yawAccel:0,tangentAccel:0,boostAccel:0};
  }
  // Turn force follows steering; no fixed-radius servo cancels tyre cornering.
  const steer=clamp(snapshot.steer,-1,1);
  const into=Math.max(0,steer*intent.side);
  const tap=intent.tapTime>0
    ? intent.tapSide*tuning.tapNormal*Math.sin(Math.PI*intent.tapTime/tuning.tapDuration):0;
  const normalAccel=(steer*tuning.normalGain+tap)*weight;
  const travelYaw=(baseline.normalAccel+normalAccel)/speed;
  // A fresh countersteer tap requests a faster crossover. Normal catches and
  // established slides keep their usual response; no velocity or heading snap.
  const transitioning=intent.phase==='transition';
  // Weaker angle servo at light throttle: the tyre/weight-transfer model,
  // not a target lock, decides how much slide light power can sustain.
  const angleGain=(transitioning ? tuning.transitionAngleGain : tuning.angleGain)
    *(transitioning?1:clamp(.45+.55*Math.max(0,snapshot.throttle||0),.45,1));
  const yawGain=transitioning ? tuning.transitionYawGain : tuning.yawGain;
  const yawLimit=transitioning ? tuning.transitionYawAccelLimit : tuning.yawAccelLimit;
  const desiredYaw=travelYaw+angleGain*wrap(intent.targetBeta-snapshot.beta);
  const yawAccel=clamp((desiredYaw-snapshot.yawRate)*yawGain
    -(baseline.yawAccel||0)+(snapshot.yawLoss||0),-yawLimit,yawLimit)*weight;
  const targetSpeed=Math.min(tuning.maxRetainedSpeed,intent.entrySpeed)*(1-tuning.cornerSpeedCut*into*into);
  let tangentAccel=0;
  if(intent.speedSupportAllowed&&snapshot.throttle>.05&&snapshot.brake<=.05&&speed<targetSpeed) {
    // Extreme sideways angles scrub speed: support fades as |beta| grows so
    // shallow efficient slides retain more speed than full-lock scrubbing.
    const angleFade=clamp(1.15-Math.max(0,Math.abs(snapshot.beta)-.55)*1.3,.3,1);
    tangentAccel=clamp((targetSpeed-speed)/tuning.speedApproachTau-baseline.travelAccel,0,tuning.speedSupportLimit)
      *weight*snapshot.throttle*(1-tuning.cornerSupportCut*into*into)*angleFade;
  }
  // Optional player boost pushes along the actual travel direction. It tops
  // the slide back up toward entry speed without rotating the velocity path.
  let boostAccel=0;
  const boostTarget=Math.min(tuning.maxRetainedSpeed,intent.entrySpeed*(1+tuning.boostSpeedOver));
  if(snapshot.boost&&intent.speedSupportAllowed&&snapshot.brake<=.05&&speed<boostTarget) {
    boostAccel=clamp((boostTarget-speed)/tuning.boostApproachTau,0,tuning.boostAccelLimit)*weight;
  }
  const assistScale=clamp(snapshot.assistScale??1,0,1);
  return {normalAccel:normalAccel*assistScale,yawAccel:yawAccel*assistScale,tangentAccel:tangentAccel*assistScale,boostAccel:boostAccel*assistScale,targetBeta:intent.targetBeta,assistScale,
    curvature:travelYaw/speed,targetSpeed,weight,baselineNormalAccel:baseline.normalAccel,
    baselineTravelAccel:baseline.travelAccel,totalNormalAccel:baseline.normalAccel+normalAccel*assistScale};
}

// --- Surface model (comfyRV-3ye): pure, shared with driving.js ---
const blendParams=(a,b,t)=>({
  grip:lerp(a.grip,b.grip,t), traction:lerp(a.traction,b.traction,t),
  rolling:lerp(a.rolling,b.rolling,t), steer:lerp(a.steer,b.steer,t),
  digPerM:lerp(a.digPerM,b.digPerM,t), digTime:lerp(a.digTime,b.digTime,t),
  digDrag:lerp(a.digDrag,b.digDrag,t),
});
export const SURFACE_PARAMS=Object.freeze({
  asphalt:Object.freeze({grip:1,traction:1,rolling:0,steer:1,digPerM:0,digTime:0,digDrag:0}),
  packed:Object.freeze({grip:.96,traction:.97,rolling:.02,steer:.99,digPerM:0,digTime:0,digDrag:.1}),
  loose:Object.freeze({grip:.78,traction:.85,rolling:.15,steer:.90,digPerM:.004,digTime:.03,digDrag:.3}),
  deep:Object.freeze({grip:.62,traction:.68,rolling:.35,steer:.80,digPerM:.010,digTime:.06,digDrag:.55}),
});

// Dakar lateral bands (metres from centreline, halfWidth = painted edge):
// packed -> loose blends smoothly over [halfWidth-2, halfWidth+2] so the
// painted edge itself is mid-blend (no cliff at halfWidth); loose -> deep
// blends over [halfWidth+10, halfWidth+18]; deep beyond that.
export function dakarSurfaceAt(lateralDistance,halfWidth) {
  const lat=Math.max(0,Number(lateralDistance)||0), hw=Math.max(1,Number(halfWidth)||12);
  const tPL=smooth01((lat-(hw-2))/4);
  const tLD=smooth01((lat-(hw+10))/8);
  let params=blendParams(SURFACE_PARAMS.packed,SURFACE_PARAMS.loose,tPL);
  params=blendParams(params,SURFACE_PARAMS.deep,tLD);
  // Weights for telemetry / dominant-surface naming.
  const packed=(1-tPL), loose=tPL*(1-tLD), deep=tPL*tLD;
  const assistFade=clamp(1-.12*tPL-.33*tLD,.55,1);
  const assistScale=clamp(assistFade*1.15,.62,1);
  const dominant=deep>=loose&&deep>=packed?'deep-sand':loose>=packed?'loose-sand':'packed-dirt';
  return {...params,assistFade,assistScale,tPL,tLD,weights:{packed,loose,deep},name:dominant,lat};
}
// Redstone's hard-packed canyon road has a mild, continuous loose-gravel
// shoulder instead of Dakar's deep-sand apron. Keep the playable road fast
// enough for rally slides while making excursions cost grip and momentum.
export function gravelSurfaceAt(lateralDistance,halfWidth) {
  const lat=Math.max(0,Number(lateralDistance)||0), hw=Math.max(1,Number(halfWidth)||11);
  const road={grip:.91,traction:.93,rolling:.055,steer:.96,digPerM:0,digTime:0,digDrag:.12};
  const shoulder={grip:.70,traction:.79,rolling:.24,steer:.84,digPerM:.006,digTime:.04,digDrag:.42};
  const deep={grip:.62,traction:.68,rolling:.35,steer:.80,digPerM:.010,digTime:.06,digDrag:.55};
  const edge=smooth01((lat-(hw-1.5))/3);
  const outer=smooth01((lat-(hw+8))/7);
  let params=blendParams(road,shoulder,edge);
  params=blendParams(params,deep,outer);
  const loose=edge*(1-outer), deepWeight=edge*outer, packed=1-edge;
  const assistFade=clamp(1-.14*edge-.28*outer,.58,1);
  const assistScale=clamp(assistFade*1.1,.64,1);
  const dominant=deepWeight>.55?'deep-sand':loose>.48?'loose-gravel':'gravel';
  return {...params,assistFade,assistScale,tPL:edge,tLD:outer,weights:{packed,loose,deep:deepWeight},name:dominant,lat};
}
export function asphaltSurface() {
  return {...SURFACE_PARAMS.asphalt,assistFade:1,assistScale:1,tPL:0,tLD:0,weights:{packed:0,loose:0,deep:0},name:'asphalt',lat:0};
}
export function surfaceForTrack(track,lateralDistance,progress=0) {
  if (track?.style==='snow') {
    const ice=track.iceZones?.some(([a,b])=>progress>=a && progress<=b);
    const edge=smooth01((lateralDistance-track.halfWidth+1)/4);
    return {...asphaltSurface(),name:ice?'ice':'snow',
      grip:(ice?.32:.58)*(1-.25*edge),traction:ice?.43:.72,
      rolling:.03+.25*edge,steer:ice?.66:.86,assistScale:ice?.53:.8,assistFade:1-.4*edge};
  }
  if (track?.style==='dakar') return dakarSurfaceAt(lateralDistance,track.halfWidth);
  if (track?.style==='gravel') return gravelSurfaceAt(lateralDistance,track.halfWidth);
  return asphaltSurface();
}
// Progressive digging state in [0,1]. Builds with throttle * distance
// travelled (plus low-speed wheelspin time), recovers when power is lifted
// (slowly in sand, faster back on firm ground). Pure; caller owns the state.
export function stepSandDig(dig,{throttle=0,speed=0,dt=0,surface=null,digScale=1}={}) {
  let d=clamp(Number(dig)||0,0,1);
  const s=surface||SURFACE_PARAMS.asphalt;
  const power=clamp(Number(throttle)||0,0,1);
  const v=Math.max(0,Number(speed)||0);
  if (dt<=0) return d;
  if (power>.05&&(s.digPerM>0||s.digTime>0)) {
    const distance=v*dt;
    const lowSpeedSpin=clamp(1-v/8,0,1);
    d+=power*(s.digPerM*distance+s.digTime*lowSpeedSpin*dt)*clamp(Number(digScale)||1,0,4);
  } else if (power<=.05) {
    const recover=s.digPerM>=.01?.30:s.digPerM>0?.35:.5;
    d-=recover*dt;
  } else {
    d-=.5*dt; // firm surface (asphalt): dig relaxes quickly
  }
  return clamp(d,0,1);
}
// ---- Presentation feedback (comfyRV-5g2) ----
// Pure helpers: measured slip + surface -> suspension/camera/effect targets.
// Never feeds physics. Bounds here are the contract the visuals test asserts.
export function presentationSurfaceKind(surface) {
  const name = surface?.name || '';
  if (name === 'asphalt' || !name) return 'asphalt';
  if (name.includes('deep')) return 'deep-sand';
  if (name.includes('loose')) return 'loose-sand';
  if (name.includes('packed')) return 'packed-dirt';
  const w = surface?.weights || {};
  if (w.deep >= .5) return 'deep-sand';
  if (w.loose >= .5) return 'loose-sand';
  if ((w.packed || 0) > 0) return 'packed-dirt';
  return (surface?.digPerM || 0) >= .01 ? 'deep-sand' : (surface?.digPerM || 0) > 0 ? 'loose-sand' : 'asphalt';
}
const FEEDBACK_BY_KIND = {
  asphalt: { kind:'smoke', color:0xd8d5cc, particleOpacity:.55, skidColor:0x30342f, skidOpacity:.42, tyreGain:.041, tyreFreq:[390,820], roost:0 },
  'packed-dirt': { kind:'dust', color:0xc9a468, particleOpacity:.42, skidColor:0x8a6b3f, skidOpacity:.24, tyreGain:.031, tyreFreq:[310,590], roost:.45 },
  'loose-sand': { kind:'dust', color:0xd9b978, particleOpacity:.55, skidColor:0xa9824f, skidOpacity:.16, tyreGain:.034, tyreFreq:[240,490], roost:.8 },
  'deep-sand': { kind:'roost', color:0xe3c688, particleOpacity:.62, skidColor:0xb28c55, skidOpacity:.09, tyreGain:.024, tyreFreq:[175,360], roost:1 },
};
// Measured-slip feedback: level from rear slip angle (not drift target/phase),
// suppressed airborne/stopped. Dig amplifies dust/roost in sand.
export function presentationFeedback({ alphaRear=0, alphaFront=0, speed=0, airborne=false, contact=true, surface=null, dig=0 } = {}) {
  const surfaceKind = presentationSurfaceKind(surface);
  const spec = FEEDBACK_BY_KIND[surfaceKind];
  const rearSlip = Math.abs(Number(alphaRear) || 0), frontSlip = Math.abs(Number(alphaFront) || 0);
  const suppressed = airborne || contact === false || speed < 2.5;
  const slipLevel = clamp((rearSlip - .03) / .32, 0, 1);
  const digBoost = (surfaceKind === 'deep-sand' ? .35 : surfaceKind === 'loose-sand' ? .18 : 0) * clamp(Number(dig) || 0, 0, 1);
  const level = suppressed ? 0 : clamp(slipLevel * (0.65 + 0.35 * clamp(speed / 18, 0, 1)) + digBoost * slipLevel, 0, 1);
  const active = level > .02;
  // Keep normal cornering quiet. Actual lateral slip speed controls the scrub.
  const lateralSpeed = speed * Math.sin(Math.min(rearSlip, Math.PI/2));
  const scrub = clamp((lateralSpeed-.85)/5,0,1);
  const tyreLevel = level * scrub*scrub*(3-2*scrub);
  return {
    surfaceKind, kind: active ? spec.kind : spec.kind, active,
    level, rearSlipAngle: rearSlip, frontSlipAngle: frontSlip,
    particleOpacity: active ? spec.particleOpacity * (0.35 + 0.65 * level) : 0,
    particleColor: spec.color,
    skidOpacity: active ? spec.skidOpacity * (0.3 + 0.7 * level) : 0,
    skidColor: spec.skidColor,
    tyreGainLevel: active ? spec.tyreGain * tyreLevel : 0,
    tyreFilterFreq: lerp(spec.tyreFreq[0], spec.tyreFreq[1], tyreLevel),
    roostLevel: active && !airborne ? spec.roost * level : 0,
  };
}
// Fixed emitted-skid appearance per surface kind (never level-scaled):
// a mark keeps the color/opacity of the surface it was laid on.
export function presentationSkidSpec(kind) {
  const s = FEEDBACK_BY_KIND[kind] || FEEDBACK_BY_KIND.asphalt;
  return { color: s.skidColor, opacity: s.skidOpacity };
}
// Suspension load targets from physical load transfer, bounded & restrained.
// heave: negative = compression (squat/dive/dig sink), positive = rebound/unload.
export function suspensionTargets({ latAccel=0, longAccel=0, airborne=false, dig=0, surfaceKind='asphalt', verticalVelocity=0, groundPitch=0 } = {}) {
  const latLoad = clamp(Number(latAccel) || 0, -14, 14);
  const longLoad = clamp(Number(longAccel) || 0, -14, 14);
  const digSink = (surfaceKind === 'deep-sand' ? .055 : surfaceKind === 'loose-sand' ? .032 : surfaceKind === 'packed-dirt' ? .012 : 0)
    * clamp(Number(dig) || 0, 0, 1);
  let heave = 0;
  if (airborne) heave = .035 + clamp((Number(verticalVelocity) || 0) * .004, -.015, .02);
  else heave = -clamp(Math.abs(longLoad) * .0035, 0, .045) - clamp(latLoad * latLoad * .00004, 0, .018) - digSink;
  return {
    latLoadTransfer: latLoad, longLoadTransfer: longLoad,
    loadLatNorm: clamp(latLoad / 14, -1, 1), loadLongNorm: clamp(longLoad / 14, -1, 1),
    heaveTarget: clamp(heave, -.075, .075),
    pitchLoad: airborne ? clamp((Number(verticalVelocity) || 0) * .045, -.28, .28) : (Number(groundPitch) || 0),
  };
}
// Restrained chase camera targets, hard-bounded (comfyRV-5g2).
export function cameraTargets({ speed=0, slideAngle=0, signedSlide=0, surfaceKind='asphalt' } = {}) {
  const slide = clamp(Math.abs(Number(slideAngle) || 0), 0, 1.6);
  const drift = smooth01((slide - .08) / .87);
  const sandCalm = (surfaceKind === 'deep-sand' || surfaceKind === 'loose-sand') ? .8 : 1;
  return {
    swayTarget: clamp((Number(signedSlide) || 0) * 1.7, -1.6, 1.6) * sandCalm,
    rollTarget: clamp((Number(signedSlide) || 0) * .02, -.025, .025),
    fovTarget: 52 + 13*smooth01(clamp(speed/62,0,1)) + clamp(slide * 1.6, 0, 1.2) + drift * .6,
    distanceExtra: clamp(drift * .6, 0, .6),
    heightExtra: clamp(drift * .2, 0, .2),
    driftStrength: drift,
  };
}
export function digEffects(dig,surface) {
  const d=clamp(Number(dig)||0,0,1), s=surface||SURFACE_PARAMS.asphalt;
  return {
    gripScale:(1-.35*d), tractionScale:(1-.40*d), steerScale:(1-.25*d),
    dragExtra:d*(s.digDrag||0),
  };
}
