// Experimental controllers only. Production driving.js is loaded and adapted
// in memory by compare-drift.mjs; none of these profiles ships in the viewer.
import * as current from './fixtures/drift-assist-before-balanced.js';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
export function profile(name,overrides={}) {
  if(name==='current') return {...current,entryKickScale:.35};
  if(name==='legacy') return {
    ...current, entryKickScale:1,
    stepDriftIntent:()=>({weight:0,phase:'grip'}),
    computeDriftAssist:()=>null,
  };
  const tuning={...current.DRIFT_TUNING,minEntrySpeed:9,disengageSpeed:6,
    nominalAngle:.8,maxHoldAngle:1.02,establishedAngle:.2,entryWindow:1,
    protectiveAngle:1.18,extremeAngle:1.3};
  const p={normalGain:6,tapNormal:10,tapDuration:.28,tapCooldown:.45,
    angleGain:2.5,yawGain:6,yawLimit:10,speedLimit:10,cornerSupportCut:.7,cornerSpeedCut:.25,
    entryKickScale:.35,taps:name!=='steering',
    ...(name==='balanced-tap'?{normalGain:8,engineTravelBlend:.65,tyreScaleNeutral:.4}:{}),...overrides};
  return {
    ...current,entryKickScale:p.entryKickScale,tapMode:p.taps,
    engineTravelBlend:p.engineTravelBlend||0,tyreScaleNeutral:p.tyreScaleNeutral??1,
    resetDriftAssist(state) {
      current.resetDriftAssist(state);
      for(const key of ['tapTime','tapCooldown','tapSide','targetSmoothed','experimentalRetapHeld']) delete state[key];
    },
    stepDriftIntent(state,snapshot,input,dt) {
      const fresh=input.driftPressed&&!state.prevDriftHeld;
      const alreadySliding=Math.abs(snapshot.beta)>.3 && snapshot.speed>=9;
      state.tapCooldown=Math.max(0,(state.tapCooldown||0)-dt);
      state.tapTime=Math.max(0,(state.tapTime||0)-dt);
      if(p.taps&&fresh&&alreadySliding&&state.tapCooldown===0&&snapshot.grounded&&!snapshot.contact) {
        state.tapTime=p.tapDuration;state.tapCooldown=p.tapCooldown;
        state.tapSide=Math.sign(input.steer)||Math.sign(snapshot.beta);
      }
      const intent=current.stepDriftIntent(state,snapshot,input,dt,tuning);
      if(snapshot.contact||!snapshot.grounded||intent.phase==='grip') state.tapTime=0;
      let beta=intent.side*intent.targetMag;
      if(intent.phase==='transition') {
        const t=clamp(intent.transitions.timer/tuning.transitionDuration,0,1);
        beta=intent.transitions.from+(intent.transitions.to-intent.transitions.from)*t*t*(3-2*t);
      }
      if(state.tapTime>0&&state.tapSide===intent.side) beta+=intent.side*.08;
      state.targetSmoothed=(state.targetSmoothed??snapshot.beta)+wrap(beta-(state.targetSmoothed??snapshot.beta))*(1-Math.exp(-6*dt));
      return {...intent,targetBeta:state.targetSmoothed,tapTime:state.tapTime,tapSide:state.tapSide};
    },
    computeDriftAssist(intent,snapshot,base) {
      const w=intent.weight,speed=Math.max(1,snapshot.speed);
      if(!w||snapshot.airborne||snapshot.forwardSpeed<=0||snapshot.roadFade<=0) return {normalAccel:0,yawAccel:0,tangentAccel:0};
      // Steering adds turn force. Never subtract tyre cornering to enforce an arc.
      const steer=clamp(snapshot.steer,-1,1);
      const into=Math.max(0,steer*intent.side);
      const tap=intent.tapTime>0?intent.tapSide*p.tapNormal*Math.sin(Math.PI*intent.tapTime/p.tapDuration):0;
      const normalAccel=(steer*p.normalGain+tap)*w;
      const travelYaw=(base.normalAccel+normalAccel)/speed;
      const desiredYaw=travelYaw+p.angleGain*wrap(intent.targetBeta-snapshot.beta);
      const yawAccel=clamp((desiredYaw-snapshot.yawRate)*p.yawGain-base.yawAccel+(snapshot.yawLoss||0),-p.yawLimit,p.yawLimit)*w;
      // Retain less entry speed as steering demand rises; never auto-brake.
      const targetSpeed=Math.min(31,intent.entrySpeed)*(1-p.cornerSpeedCut*into*into);
      let tangentAccel=0;
      if(intent.speedSupportAllowed&&snapshot.throttle>.05&&snapshot.brake<=.05&&snapshot.forwardSpeed>0&&!snapshot.airborne&&snapshot.roadFade>0&&speed<targetSpeed) {
        tangentAccel=clamp((targetSpeed-speed)/.4-base.travelAccel,0,p.speedLimit)*w*snapshot.throttle*(1-p.cornerSupportCut*into*into);
      }
      return {normalAccel,yawAccel,tangentAccel,targetBeta:intent.targetBeta,
        curvature:travelYaw/speed,targetSpeed,weight:w,baselineNormalAccel:base.normalAccel,
        baselineTravelAccel:base.travelAccel,totalNormalAccel:base.normalAccel+normalAccel};
    },
  };
}
