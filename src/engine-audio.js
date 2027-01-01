import {
  isTurboEngine, stepEngineFx, clearEngineFxPending, resetEngineFx, createTurboEffects,
} from './engine-effects.js';
export { resetEngineFx };
import { createEngineVoice } from './engine-voice.js';
export { engineLabel } from './engine-voice.js';

// Shared audio and drive state. Gear ratios are expressed as road speed (m/s)
// at redline, including final drive and tyre size. The final ratio follows each vehicle’s target speed.
const families = {
  triple: [3, 1050, 7300, 245, 2800, .095],
  four:   [4, 950, 7900, 215, 3100, .085],
  turbo4: [4, 900, 7350, 175, 2100, .11],
  turbo6: [6, 800, 6700, 145, 1850, .15],
  turbo8: [8, 900, 7350, 205, 2550, .11],
  v8:     [8, 680, 5100, 115, 1450, .19],
  diesel: [6, 620, 3800, 95, 1050, .24],
};
// Family, first-gear redline speed, limit adjustment, exhaust tuning.
const tuning = {
  mbstock:['triple',10,0,1], mbattack:['turbo4',14,950,1.23],
  nsorchid:['turbo6',15,750,1.18],
  xtbase85:['turbo4',12,-700,.81],
  sunset:['four',13,300,1.07], exa88:['four',12,-700,.93],
  arctic88:['turbo4',13,150,1], lotus:['turbo8',16,-350,.9],
  toyota:['turbo6',12,0,1], sunliner:['diesel',10,0,1],
  p959stock:['turbo6',12,600,1.08], p959attack:['turbo6',14,1000,1.18],
  p959dakar:['turbo6',11,300,1.02], p959midnight:['turbo6',13,900,1.14],
  p959lemans:['turbo6',15,900,1.12],
  roadliner:['v8',12,0,1], daytripper:['v8',13,200,1.12],
  rambler:['v8',11,450,1.2], campout:['v8',11,-300,.91],
  longhaul:['diesel',9,-250,.88], silverline:['v8',10,-500,.82],
  bosozoku:['v8',14,900,1.28], mintbosozoku:['v8',13,650,1.16],
};
const ratios=[1,1.58,2.23,2.98,3.82,4.65];
const unit=x=>Math.max(0,Math.min(1,x));
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const MIN_GEAR_STEP=1.02;
const ORDERED_GEAR_STEP=1.025;
const DOWNSHIFT_ROAD_HYSTERESIS=.01;
const DOWNSHIFT_RPM_HYSTERESIS=.03;

export function engineState(id,topSpeedKmh) {
  const [family,first,adjust,tone]=tuning[id] || tuning.roadliner;
  const [cylinders,idle,limit,resonance,brightness,inertia]=families[family];
  const final=topSpeedKmh ? topSpeedKmh/3.6/.96 : first*ratios.at(-1);
  const gearing=ratios.map((r,i)=>r*first*(final/(first*ratios.at(-1)))**(i/5));
  return {id,family,first,gearing,torque:1,cylinders,idle,limit:limit+adjust,resonance:resonance*tone,
    brightness:brightness*tone,inertia,rpm:idle,gear:1,load:0,shift:0,
    limiter:0,pop:false,cooldown:0,spin:0};
}

// Apply tune ratios (six multipliers) and final drive to a fresh engineState.
// The baseline gearing is the road speed at redline per gear. A multiplier
// above 1 shortens that gear: wheel torque rises by the same factor and the
// road speed/rpm pair moves down. Idempotent across repeated calls.
export function applyDrivetrain(motor,setup) {
  if (!motor || !Array.isArray(motor.gearing)) return motor;
  const tune=setup?.tune || {};
  const gears=Array.isArray(tune.gears) ? tune.gears : null;
  const finalRaw=Number(tune.finalDrive);
  const final=Number.isFinite(finalRaw) && finalRaw>0 ? clamp(finalRaw,.2,5) : 1;
  const base=motor.baseGearing || (motor.baseGearing=motor.gearing.slice());
  const desired=base.map((_,i)=>{
    const raw=gears ? Number(gears[i]) : 1;
    const g=Number.isFinite(raw) && raw>0 ? clamp(raw,.2,5) : 1;
    return base[i]/clamp(g*final,.12,8);
  });
  // Preserve the final gear (pace-envelope cap) and back-propagate shorter
  // redline speeds into any lower gear that would otherwise be inverted or
  // too close to the next gear at extreme valid tunes.
  for (let i=desired.length-2;i>=0;i--) {
    const limit=desired[i+1]/ORDERED_GEAR_STEP;
    if (!(desired[i]<limit)) desired[i]=limit;
  }
  // Turbo size scales peak torque, rev ceiling and spool inertia. Small units
  // (0.6x) spool quickly with less top-end; big units (1.4x) lag then pull
  // harder and rev higher. Factory tune is 1x, so calibrations stay unchanged.
  const turboRaw=Number(tune.turbo);
  const turbo=Number.isFinite(turboRaw) ? clamp(turboRaw,.6,1.4) : 1;
  const torqueScale=1+(turbo-1)*.8;
  const torque=[];
  for (let i=0;i<base.length;i++) {
    motor.gearing[i]=desired[i];
    torque.push(base[i]/desired[i]*torqueScale);
  }
  motor.gearTorque=torque;
  motor.finalDrive=final;
  motor.turboSize=turbo;
  motor.baseInertia??=motor.inertia;
  motor.baseLimit??=motor.limit;
  motor.inertia=motor.baseInertia*(1+.4*(turbo-1));
  motor.limit=clamp(motor.baseLimit+Math.round((turbo-1)*500),1500,12000);
  return motor;
}

// Signed +/-1 manual shift. Sticky manual mode suppresses automatic shifting
// until the engine is configured fresh; blocked shifts leave the gear alone.
// Returns the resulting forward/reverse gear, or 0 when no shift was made.
export function shiftGear(motor,direction) {
  if (!motor || !Number.isFinite(Number(direction))) return 0;
  const dir=Math.sign(Number(direction));
  if (!dir) return 0;
  const count=Array.isArray(motor.gearing) && motor.gearing.length ? motor.gearing.length : ratios.length;
  const gear=Number.isFinite(motor.gear) ? Math.trunc(motor.gear) : 1;
  const speed=Math.abs(Number.isFinite(motor.speed) ? motor.speed
    : Number.isFinite(motor.forward) ? motor.forward : 0);
  if (gear<1) {
    if (dir>0 && speed<3) {
      motor.gear=1; motor.shift=.26; motor.manual=true; return 1;
    }
    return 0;
  }
  const currentGearing=motor.gearing[gear-1];
  if (dir>0) {
    if (gear>=count) return 0;
    const next=motor.gearing[gear];
    // Refuse an inverted or equal adjacent ratio (bad extreme tune).
    if (!(next>currentGearing*1.001)) return 0;
    motor.gear=gear+1; motor.shift=.26; motor.manual=true;
    return motor.gear;
  }
  if (gear<=1) return 0;
  const target=gear-1;
  const gs=motor.gearing[target-1];
  if (!(gs>0) || !(gs<currentGearing*.999)) return 0;
  // Refuse a downshift that would spin the engine past its safe limit.
  if (speed>gs*.97) return 0;
  motor.gear=target; motor.shift=.22; motor.manual=true;
  return target;
}

// Positive full-throttle acceleration demand before the pedal is applied.
// Includes carrier ratio torque multiplication and the limiter/shift cuts in
// motor.torque. Callers multiply by throttle.
export function enginePropulsion(motor,setup) {
  const P=setup?.P;
  if (!P) return 0;
  const force=Number.isFinite(P.engineForce) ? P.engineForce : 0;
  const gear=motor?.gear<0 ? 1 : Math.max(1,Math.trunc(motor?.gear || 1));
  const torque=motor?.gearTorque;
  const mul=Array.isArray(torque) && torque.length ? (torque[Math.min(torque.length-1,gear-1)] ?? 1) : 1;
  return force * (Number.isFinite(motor?.torque) ? motor.torque : 0) * mul;
}

// Positive coast deceleration demand from the driveline, separate from drag.
// Lower gears brake harder; throttle fades it out and flight removes it.
export function engineBrakeDemand(motor,setup,{vLong=0,throttle=0,airborne=false,reverse=false}={}) {
  const P=setup?.P;
  if (!P || airborne) return 0;
  const gas=unit(reverse ? 1 : throttle);
  const coast=1-gas;
  if (coast<=0) return 0;
  const speed=Math.abs(Number.isFinite(vLong) ? vLong : 0);
  if (speed<.15) return 0;
  const gear=motor?.gear<0 ? 1 : Math.max(1,Math.trunc(motor?.gear || 1));
  const torque=motor?.gearTorque;
  const mul=Array.isArray(torque) && torque.length ? (torque[Math.min(torque.length-1,gear-1)] ?? 1) : 1;
  const rev=clamp((motor?.rpm || 0)/(motor?.limit || 1),0,1);
  const force=Number.isFinite(P.engineForce) ? P.engineForce : 0;
  return force*.075*mul*(.25+.75*rev)*coast*Math.min(1,speed/1.8);
}

// Legacy eight-argument call used by the non-dynamics viewer and old tests.
// Kept verbatim so its results stay bit-identical.
function stepEngineLegacy(e,dt,forward,throttle,angle,loose,airborne,reverse) {
  const speed=Math.abs(forward);
  const gas=unit(reverse ? 1 : throttle);
  const backing=forward<-.6 || (reverse && forward<.5);
  if (backing !== (e.gear<0)) { e.gear=backing ? -1 : 1; e.shift=0; }
  e.shift=Math.max(0,e.shift-dt);
  e.cooldown=Math.max(0,e.cooldown-dt);
  const slip=unit((Math.abs(angle)-.12)/.7)*unit(speed/5);
  const spin=gas*(airborne ? .94 : Math.min(.85,slip*.68+(loose?.14:0)));
  e.spin+=(spin-e.spin)*(1-Math.exp(-dt/.12));
  const road=speed;
  if (!backing && !e.shift && !airborne && e.spin<.26) {
    const before=e.gear;
    if (e.gear<ratios.length && road/e.gearing[e.gear-1]>.76+.17*gas) e.gear++;
    else if (e.gear>1 && road/e.gearing[e.gear-2]<.59+.09*gas) e.gear--;
    if (before!==e.gear) e.shift=.31;
  }
  const coupled=road/(backing ? .91*e.first : e.gearing[e.gear-1]);
  const launch=e.idle+gas*e.limit*.19;
  const target=Math.max(launch,e.limit*(coupled+e.spin));
  const demand=Math.min(e.limit*1.02,target);
  e.rpm+=(demand-e.rpm)*(1-Math.exp(-dt/(e.shift>.16?.066:e.inertia)));
  if (e.rpm>=e.limit*.995 && gas>.65) e.limiter=(e.limiter+dt)%.115;
  else e.limiter=0;
  if (e.load>.62 && gas<.12 && e.rpm>e.limit*.64 && !e.cooldown && e.family!=='diesel') {
    e.pop=true;
    e.cooldown=1.3;
  }
  const rev=e.rpm/e.limit;
  const torque=1-.16*unit((.55-rev)/.45)-.15*unit((rev-.76)/.20);
  e.torque=torque*(1-.03*Math.max(0,e.gear-1))*(e.shift>.19?.72:1)*(e.limiter>.052?.74:1);
  e.load=gas;
}

// New dynamics path: driven-wheel speeds, ratio-referenced drive cut and
// slip-aware automatic shifting. A smooth cut tied to the selected gear's
// road-speed ratio removes positive drive torque near redline at any throttle
// without clamping velocity, so downhill runs and coasting stay natural.
const REV_CUT_START=.975;
const MAX_UPSHIFT_SLIP=.12;
const MAX_SLIP_DRIVEN_RATIO=1.15;
const DRIVEN_UPSHIFT_REV=.985;
const DOWNSHIFT_MAX_RATIO=.90;
const LOW_GEAR_TORQUE=.24;

function stepEngineModel(e,dt,forward,throttle,angle,loose,airborne,reverse,opts) {
  const speed=Math.abs(forward);
  const gas=unit(reverse ? 1 : throttle);
  const backing=forward<-.6 || (reverse && forward<.5);
  if (backing !== (e.gear<0)) { e.gear=backing ? -1 : 1; e.shift=0; }
  e.shift=Math.max(0,e.shift-dt);
  e.cooldown=Math.max(0,e.cooldown-dt);
  e.speed=speed;
  const speeds=opts.speeds;
  const useSpeeds=Boolean(speeds && speeds.length===4 && !airborne && speeds.every(Number.isFinite));
  const automatic=opts.automatic!==false;
  const gearCount=Array.isArray(e.gearing) && e.gearing.length ? e.gearing.length : ratios.length;
  let driveWheel=null;
  if (useSpeeds) {
    const split=clamp(Number.isFinite(opts.frontPower) ? opts.frontPower : 0,0,1);
    const front=(speeds[0]+speeds[1])*.5, rear=(speeds[2]+speeds[3])*.5;
    driveWheel=Math.abs(split*front+(1-split)*rear);
  }
  const currentGear=backing ? -1 : clamp(Math.trunc(e.gear || 1),1,gearCount);
  const currentGearing=backing ? .91*e.first : (e.gearing[currentGear-1] || 1);
  const roadRatio=speed/currentGearing;
  const drivenRatio=driveWheel===null ? roadRatio : driveWheel/currentGearing;

  // Automatic shifting uses road speed plus a bounded slice of driven-wheel
  // slip (6-10% slip should not sit on the limiter in the wrong gear), while
  // large burnout slip is ignored. Adjacent gears must be genuinely taller
  // and downshifts must not over-rev or bounce straight back.
  if (automatic && !backing && !e.shift && !airborne) {
    const slipRaw=drivenRatio-roadRatio;
    const upThreshold=.76+.17*gas;
    const drivenUpshift=slipRaw>0 && slipRaw<=MAX_UPSHIFT_SLIP
      && drivenRatio<=MAX_SLIP_DRIVEN_RATIO
      && drivenRatio>=DRIVEN_UPSHIFT_REV
      && roadRatio>upThreshold-MAX_UPSHIFT_SLIP;
    const downThreshold=.59+.09*gas;
    let changed=false;
    if (currentGear<gearCount) {
      const nextGearing=e.gearing[currentGear];
      if (nextGearing>currentGearing*MIN_GEAR_STEP
        && (roadRatio>upThreshold || drivenUpshift)) {
        e.gear=currentGear+1;
        e.shift=.31;
        changed=true;
      }
    }
    if (!changed && currentGear>1) {
      const prevGearing=e.gearing[currentGear-2];
      const step=currentGearing/prevGearing;
      const targetRoad=roadRatio*step;
      const targetDriven=drivenRatio*step;
      if (prevGearing>0 && prevGearing<currentGearing/MIN_GEAR_STEP
        && roadRatio<downThreshold
        && targetRoad<Math.min(DOWNSHIFT_MAX_RATIO,upThreshold-DOWNSHIFT_ROAD_HYSTERESIS)
        && targetDriven<DRIVEN_UPSHIFT_REV-DOWNSHIFT_RPM_HYSTERESIS) {
        e.gear=currentGear-1;
        e.shift=.31;
      }
    }
  }

  const gear=backing ? -1 : clamp(Math.trunc(e.gear || 1),1,gearCount);
  const gearSpeed=backing ? .91*e.first : (e.gearing[gear-1] || 1);
  const coupled=speed/gearSpeed;
  const launch=e.idle+gas*e.limit*.19;
  let revTarget;
  if (driveWheel!==null) {
    const excess=clamp((driveWheel-speed)/Math.max(1,gearSpeed),-.5,.85);
    e.spin+=(excess-e.spin)*(1-Math.exp(-dt/.12));
    revTarget=driveWheel/gearSpeed;
  } else {
    const slip=unit((Math.abs(angle)-.12)/.7)*unit(speed/5);
    const spin=gas*(airborne ? .94 : Math.min(.85,slip*.68+(loose?.14:0)));
    e.spin+=(spin-e.spin)*(1-Math.exp(-dt/.12));
    revTarget=coupled+e.spin;
  }
  const target=Math.max(launch,e.limit*revTarget);
  const demand=Math.min(e.limit*1.02,target);
  e.rpm+=(demand-e.rpm)*(1-Math.exp(-dt/(e.shift>.16?.066:e.inertia)));
  if (e.rpm>=e.limit*.995 && gas>.65) e.limiter=(e.limiter+dt)%.115;
  else e.limiter=0;
  // Turbo dynamics motors use the pressurized lift/upshift exhaust path below;
  // leave the legacy unpressurized pop for non-turbo dynamics and 8-arg calls.
  if (!isTurboEngine(e) && e.load>.62 && gas<.12 && e.rpm>e.limit*.64 && !e.cooldown && e.family!=='diesel') {
    e.pop=true;
    e.cooldown=1.3;
  }
  const rev=e.rpm/e.limit;
  const torque=1-.16*unit((.55-rev)/.45)-.15*unit((rev-.76)/.20);
  // Smooth road-speed ratio cut for the selected gear; zero at/above redline.
  const over=(coupled-REV_CUT_START)/(1-REV_CUT_START);
  let roadCut;
  if (over<=0) roadCut=1;
  else if (over>=1) roadCut=0;
  else { const t=1-over; roadCut=t*t*(3-2*t); }
  const gearShape=(1-.03*Math.max(0,gear-1))
    *(1+LOW_GEAR_TORQUE*Math.max(0,Math.min(1,(6-gear)/5)));
  e.torque=torque*gearShape*(e.shift>.19?.72:1)*roadCut;
  e.load=gas;
  const cutLevel=e.shift>.16 ? 2 : e.limiter>.052 ? 1 : 0;
  stepEngineFx(e,dt,reverse,airborne,backing,cutLevel);
  // Physical turbo spool: off-boost torque falls to 72%, reaching the
  // calibrated full-boost torque once pressure is built. Bigger turbos lag
  // longer; anti-lag keeps pressure up on overrun.
  if (isTurboEngine(e)) {
    const boost=clamp(Number(e.fx?.boost)||0,0,1);
    e.boostTorque=.72+.28*boost;
    e.torque*=e.boostTorque;
  }
}

export function stepEngine(e,dt,forward,throttle,angle,loose,airborne,reverse,opts) {
  if (!opts) return stepEngineLegacy(e,dt,forward,throttle,angle,loose,airborne,reverse);
  return stepEngineModel(e,dt,forward,throttle,angle,loose,airborne,reverse,opts);
}

export function createEngineAudio(context,noise,output=context.destination,options={}) {
  if (!context?.createGain || !context?.createBiquadFilter || !context?.createOscillator || !noise?.connect) {
    const silent=()=>{}; silent.reset=()=>{}; return silent;
  }
  const crackle=context.createGain(); crackle.gain.value=0;
  const popFilter=context.createBiquadFilter();
  popFilter.type='bandpass'; popFilter.frequency.value=390; popFilter.Q.value=.8;
  noise.connect(popFilter).connect(crackle).connect(output);
  // Fixed, bounded turbo/exhaust graph sharing the same noise source/output.
  const effects=createTurboEffects(context,noise,output);
  const voice=createEngineVoice(context,noise,output);
  let current;
  let workletNode=null;
  let workletMotor=null;
  let workletActive=false;

  // P1+P2 engine-sim-style path: crank-angle cylinder pressure synthesis in an
  // AudioWorklet. Loaded lazily once; mock contexts without audioWorklet keep
  // the fixed Web Audio voice above verbatim.
  const workletReady=(async()=>{
    const WorkletNode=context.AudioWorkletNode || globalThis.AudioWorkletNode;
    if (!context.audioWorklet?.addModule || typeof WorkletNode!=='function') return false;
    if (typeof Blob!=='function' || typeof URL?.createObjectURL!=='function') return false;
    try {
      const code=typeof options.workletCode==='string'
        ? options.workletCode
        : (await import('./engine-worklet.js?raw'))?.default;
      if (typeof code!=='string' || !code) return false;
      const url=URL.createObjectURL(new Blob([code],{type:'application/javascript'}));
      try { await context.audioWorklet.addModule(url); }
      finally { URL.revokeObjectURL(url); }
      workletNode=new WorkletNode(context,'motor-club-engine-synth',{
        numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[1],
      });
      workletNode.connect(output);
      workletActive=true;
      workletMotor=null;
      if (current) {
        clearEngineFxPending(current);
        workletNode.port.postMessage({type:'motor',id:current.id,motor:current});
        workletMotor=current;
      }
      return true;
    } catch { return false; }
  })();

  function postMotorState(e,{interior=false}={}) {
    if (!workletNode) return;
    if (workletMotor!==e) {
      workletNode.port.postMessage({type:'motor',id:e.id,motor:e});
      workletMotor=e;
    }
    const turbo=isTurboEngine(e);
    const fx=e.fx;
    // Garage preview / legacy motors have no fx boost state: approximate shaft
    // pressure from rpm and throttle so turbo cars still spool on rev.
    const boost=fx?.boost || (turbo && e.load>.45
      ? Math.max(0,Math.min(1,(e.rpm/(e.limit||8000)-.22)/.5))*e.load*.8 : 0);
    workletNode.port.postMessage({
      type:'state',
      state:{rpm:e.rpm,load:e.load,boost,turbo,
        antiLag:fx?.antiLag||0,
        vent:fx?.vent||0,lift:fx?.lift||0,upshift:fx?.upshift||0,
        snap:fx?.snap||0,variant:fx?.variant??.5,
        cut:(e.shift||0)>.16||(e.limiter||0)>.052?1:0,interior,silence:false},
    });
  }

  function update(e,{interior=false}={}) {
    const t=context.currentTime;
    if (e!==current) {
      if (current) clearEngineFxPending(current);
      crackle.gain.cancelScheduledValues(t);
      crackle.gain.setTargetAtTime(0,t,.006);
      // Prepare fixed effects for this motor and drop any stale pre-unlock cues.
      effects.setMotor(e,t);
      clearEngineFxPending(e);
      e.pop=false;
      current=e;
      workletMotor=null;
    }
    if (workletActive) {
      voice.silence?.(t);
      postMotorState(e,{interior});
      if (isTurboEngine(e)) e.pop=false;
      clearEngineFxPending(e);
    } else {
      voice.update(e,t,{interior});
    }
    const fired=workletActive ? false : effects.update(e,t);
    if(fired || (e.fx && isTurboEngine(e))) {
      // New turbo FX motors own their exhaust cues and never fall back to the
      // old unpressurized crackle, including after reset or a stale pop flag.
      e.pop=false;
    } else if(e.pop) {
      crackle.gain.setValueAtTime(0,t);
      crackle.gain.linearRampToValueAtTime(.18,t+.004);
      crackle.gain.exponentialRampToValueAtTime(.0001,t+.095);
      e.pop=false;
    }
  }
  // Clear pending transients and rebase pressure/gear/lift tracking on
  // pause, mute or reset so the next rendered frame cannot replay an event.
  update.reset=function reset(motor) {
    const t=context.currentTime;
    effects.reset(t);
    voice.reset(t,motor || current);
    crackle.gain.cancelScheduledValues(t);
    crackle.gain.setTargetAtTime(0,t,.008);
    const target=motor || current;
    if (target) {
      clearEngineFxPending(target);
      resetEngineFx(target);
      if ('pop' in target) target.pop=false;
    }
    if (current && current!==target) clearEngineFxPending(current);
    if (workletNode) workletNode.port.postMessage({type:'reset'});
  };
  update.workletReady=workletReady;
  return update;
}
