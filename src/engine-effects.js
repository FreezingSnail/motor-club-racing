// Turbo response and exhaust effects for the arcade engine model. The
// simulation half is presentation-independent (it also drives visible
// afterfire through motor.fx.fireSeconds), while synthesis reuses the shared
// noise source and connects only to the supplied output node.

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smoothstep=(a,b,x)=>{
  const t=clamp((x-a)/(b-a),0,1);
  return t*t*(3-2*t);
};

export function isTurboEngine(e) {
  return !!e && (e.family==='turbo4'||e.family==='turbo6'||e.family==='turbo8');
}

// Peak manifold pressure for a turbo family and tune-selected turbo size.
export function maxBoostPsiFor(family,turboSize=1){
  const base=family==='turbo8' ? 20 : family==='turbo6' ? 18 : 16;
  return Math.round(base*(.72+.28*clamp(Number(turboSize)||1,.6,1.4))*10)/10;
}

function makeFx(e) {
  return {
    boost:0,
    boostPsi:-8.5,
    maxBoostPsi:18,
    fireSeconds:0,
    // Pending events consumed by the audio layer.
    lift:0,
    upshift:0,
    vent:0,
    snap:0,
    variant:0,
    // Anti-lag state (presentation-only, also sustains boost on overrun).
    antiLag:0,
    alsTimer:0,
    // Detection/rebase state.
    initialized:false,
    prevGear:Number.isFinite(e?.gear) ? e.gear : 1,
    prevRev:0,
    loadRef:0,
    armed:false,
    liftCooldown:0,
    fireCooldown:0,
    ventCooldown:0,
    seed:0x2545f491,
  };
}

function nextRandom(fx) {
  let x=fx.seed|0;
  x^=x<<13; x^=x>>>17; x^=x<<5;
  fx.seed=(x|0)||0x2545f491;
  return ((fx.seed>>>0)%1000)/1000;
}

export function clearEngineFxPending(motor) {
  const fx=motor?.fx;
  if (!fx) return;
  fx.lift=0;
  fx.upshift=0;
  fx.vent=0;
  fx.snap=0;
  fx.variant=0;
}

// Called on pause/mute/reset. Clears pending transients and rebases pressure,
// gear and lift detection so resumed frames cannot replay or invent an event.
export function resetEngineFx(motor) {
  if (!motor || !motor.fx) return;
  const fx=motor.fx;
  fx.boost=0;
  fx.boostPsi=-8.5;
  fx.fireSeconds=0;
  fx.lift=0;
  fx.upshift=0;
  fx.vent=0;
  fx.snap=0;
  fx.variant=0;
  fx.antiLag=0;
  fx.alsTimer=0;
  fx.initialized=true;
  fx.prevGear=motor.gear;
  fx.prevRev=clamp((Number(motor.rpm)||0)/(motor.limit||1),0,1);
  fx.loadRef=0;
  fx.armed=false;
  fx.liftCooldown=0;
  fx.fireCooldown=0;
  fx.ventCooldown=0;
}

// Small frame-independent turbo/load model, called after stepEngineModel has
// updated load, gear and rpm. It does not alter rpm or shifting; the caller
// applies fx.boost as a spool torque multiplier on the dynamics path. Legacy
// eight-argument engines never call this path.
export function stepEngineFx(e,dt,reverse,airborne,backing,cutLevel=0) {
  const fx=e.fx || (e.fx=makeFx(e));
  if (!(Number.isFinite(dt) && dt>0)) return fx;
  const rev=clamp((Number(e.rpm)||0)/(e.limit||1),0,1);
  const speed=Math.abs(Number.isFinite(e.speed) ? e.speed : 0);
  const gas=clamp(Number.isFinite(e.load) ? e.load : 0,0,1);
  const turbo=isTurboEngine(e);
  const driveOk=turbo && !backing && !reverse && !airborne && e.gear>0;

  fx.fireSeconds=Math.max(0,fx.fireSeconds-dt);
  fx.liftCooldown=Math.max(0,fx.liftCooldown-dt);
  fx.fireCooldown=Math.max(0,fx.fireCooldown-dt);
  fx.ventCooldown=Math.max(0,fx.ventCooldown-dt);

  const wasInit=fx.initialized;
  if (!wasInit) {
    fx.initialized=true;
    fx.prevGear=e.gear;
    fx.prevRev=rev;
    fx.loadRef=gas;
    fx.armed=driveOk && gas>.55 && rev>.25;
  }

  const stored=fx.boost;
  // Anti-lag: closed-throttle overrun at speed keeps the turbine spinning.
  // Presentation/boost only; never alters drive torque, RPM or shifting.
  const speedGate=smoothstep(5,14,speed);
  const alsEligible=driveOk && rev>.45 && stored>.32 && gas<.26 && fx.loadRef>.50 && speedGate>.05;
  fx.alsTimer=alsEligible ? Math.min(1.2,fx.alsTimer+dt) : Math.max(0,fx.alsTimer-dt*1.8);
  const alsTarget=alsEligible
    ? speedGate*clamp((stored-.28)/.45,0,1)*(.55+.45*clamp((rev-.45)/.45,0,1))*smoothstep(0,.10,fx.alsTimer)
    : 0;
  fx.antiLag+=(alsTarget-fx.antiLag)*(1-Math.exp(-dt/(alsTarget>fx.antiLag ? .035 : .12)));

  const rpmFactor=clamp((rev-.18)/.5,0,1);
  const speedFactor=clamp((speed-.4)/6,0,1);
  const shiftCut=cutLevel===2;
  const limitCut=cutLevel===1;
  const cutFactor=shiftCut ? .12 : limitCut ? .55 : 1;
  const target=driveOk ? gas*rpmFactor*speedFactor*cutFactor*(e.family==='turbo6' ? .94 : e.family==='turbo8' ? 1.04 : 1) : 0;
  const boostTarget=fx.antiLag>.04 ? Math.max(target,stored*(.80+.12*fx.antiLag)) : target;
  // Tune-selected turbo size: bigger units spool slower and reach higher peak
  // pressure; smaller units respond quickly with less top-end pressure.
  const turboSize=clamp(Number(e.turboSize)||1,.6,1.4);
  const spoolScale=.55+.45*turboSize;
  const tau=boostTarget>stored
    ? (e.family==='turbo6' ? .66 : e.family==='turbo8' ? .48 : .56)*spoolScale
    : (shiftCut ? .14 : fx.antiLag>.04 ? .42 : .24)*(1.15-.15*turboSize);
  fx.boost=clamp(stored+(boostTarget-stored)*(1-Math.exp(-dt/tau)),0,1);
  // Manifold pressure: vacuum at closed throttle, boost scaled by turbo size.
  fx.maxBoostPsi=maxBoostPsiFor(e.family,turboSize);
  fx.boostPsi=-8.5+(8.5+fx.maxBoostPsi)*fx.boost;

  if (wasInit && turbo) {
    const revGate=clamp((rev-.35)/.45,0,1);
    const gearUp=fx.prevGear>0 && e.gear>fx.prevGear;
    if (driveOk && gas>.55 && rev>.22) fx.armed=true;
    const liftArmed=fx.armed || (gearUp && gas<.34 && fx.loadRef>.52);
    let fired=false;
    let ventFired=false;
    // Exhaust bark/crack lifts keep a longer genuine lift-to-lift guard.
    const lift=driveOk && liftArmed && gas<.34 && fx.loadRef>.52 && rev>.42 && speedGate>.05
      && stored>.27 && fx.liftCooldown<=0 && fx.fireCooldown<=0;
    if (lift) {
      fx.armed=false;
      const v=nextRandom(fx);
      const strength=clamp(stored*(.62+.38*revGate)*(.9+.2*v),.2,1);
      fx.lift=Math.max(fx.lift,strength);
      fx.vent=Math.max(fx.vent,strength*.92);
      fx.variant=v;
      fx.snap=nextRandom(fx)>.5 ? 1 : 0;
      fx.fireSeconds=Math.max(fx.fireSeconds,.24);
      fx.liftCooldown=.7;
      fx.fireCooldown=.42;
      fx.ventCooldown=.11;
      fired=true;
      ventFired=true;
    }
    // A lifted-pedal upshift counts as a lift when eligible; applied-pedal
    // shifts get a quieter quick cue with a shorter shared exhaust cooldown.
    const up=!fired && driveOk && gearUp && fx.prevRev>.46 && gas>=.34 && speedGate>.05
      && stored>.25 && fx.fireCooldown<=0;
    if (up) {
      const v=nextRandom(fx);
      const strength=clamp(stored*(.55+.3*revGate)*(.88+.24*v),.16,.85);
      fx.upshift=Math.max(fx.upshift,strength);
      fx.vent=Math.max(fx.vent,strength*.55);
      fx.variant=v;
      fx.snap=nextRandom(fx)>.58 ? 1 : 0;
      fx.fireSeconds=Math.max(fx.fireSeconds,.17);
      fx.fireCooldown=.4;
      fx.ventCooldown=.11;
      fired=true;
      ventFired=true;
    }
    // Pressure release is independent of the exhaust cooldown so a lift just
    // after an upshift still vents/blows down, guarded only against stacking.
    const vent=!ventFired && driveOk && liftArmed && gas<.34 && fx.loadRef>.52
      && rev>.42 && speedGate>.05 && stored>.22 && fx.ventCooldown<=0;
    if (vent) {
      const v=nextRandom(fx);
      const strength=clamp(stored*(.62+.38*revGate)*(.9+.2*v),.2,1);
      fx.vent=Math.max(fx.vent,strength*.92);
      fx.variant=v;
      fx.ventCooldown=.11;
    }
    if (gas<.34 || !driveOk) fx.armed=false;
  }

  // Rising load reference catches smoothed throttle releases that a one-tick
  // jump check misses, while decaying slowly enough to remember the lift.
  if (gas>fx.loadRef) fx.loadRef+=(gas-fx.loadRef)*(1-Math.exp(-dt/.035));
  else fx.loadRef+=(gas-fx.loadRef)*(1-Math.exp(-dt/.42));
  fx.prevGear=e.gear;
  fx.prevRev=rev;
  return fx;
}

// Per-vehicle acoustic character derived from the existing four-cylinder /
// six-cylinder tags, limit and exhaust brightness tune. No new vehicle data.
const BASE_PROFILES={
  sharp:{
    spoolLo:1500, spoolHi:3300, spoolAmp:.023, spoolQ:1.15,
    toneLo:620, toneHi:1380, toneAmp:.0052, toneType:'triangle',
    hissFreq:3700, hissSpan:850, hissAmp:.020, hissRate:50,
    ventFreq:1750, ventAmp:.064, ventPeriod:.042,
    barkFreq:225, barkAmp:.105, barkDur:.15,
    crackFreq:1350, crackAmp:.075, snapFreq:600, snapAmp:.032,
  },
  full:{
    spoolLo:860, spoolHi:2050, spoolAmp:.022, spoolQ:.95,
    toneLo:420, toneHi:920, toneAmp:.0046, toneType:'sine',
    hissFreq:2600, hissSpan:680, hissAmp:.017, hissRate:38,
    ventFreq:1200, ventAmp:.058, ventPeriod:.053,
    barkFreq:150, barkAmp:.112, barkDur:.18,
    crackFreq:880, crackAmp:.068, snapFreq:430, snapAmp:.035,
  },
  balanced:{
    spoolLo:1080, spoolHi:2450, spoolAmp:.020, spoolQ:1.05,
    toneLo:510, toneHi:1080, toneAmp:.0044, toneType:'triangle',
    hissFreq:2700, hissSpan:700, hissAmp:.017, hissRate:43,
    ventFreq:1420, ventAmp:.055, ventPeriod:.048,
    barkFreq:182, barkAmp:.100, barkDur:.165,
    crackFreq:1050, crackAmp:.066, snapFreq:500, snapAmp:.031,
  },
  soft:{
    spoolLo:680, spoolHi:1550, spoolAmp:.017, spoolQ:.85,
    toneLo:330, toneHi:700, toneAmp:.0038, toneType:'sine',
    hissFreq:2050, hissSpan:520, hissAmp:.013, hissRate:32,
    ventFreq:930, ventAmp:.046, ventPeriod:.061,
    barkFreq:118, barkAmp:.092, barkDur:.20,
    crackFreq:670, crackAmp:.055, snapFreq:360, snapAmp:.027,
  },
};

function makeProfile(e) {
  const brightRaw=Number.isFinite(e?.brightness) ? e.brightness : 2050;
  const sharp=(e?.family==='turbo4' && brightRaw>=2350)||(e?.family==='turbo8'&&brightRaw>=2400);
  const soft=e?.family==='turbo6' && brightRaw<1950;
  const full=(e?.family==='turbo6' && !soft)||(e?.family==='turbo8'&&!sharp);
  const kind=sharp ? 'sharp' : full ? 'full' : soft ? 'soft' : 'balanced';
  const base=BASE_PROFILES[kind];
  const bright=clamp(brightRaw/2100,.72,1.3);
  return {
    kind,
    spoolLo:base.spoolLo*(.84+.16*bright),
    spoolHi:base.spoolHi*bright,
    spoolAmp:base.spoolAmp*(.9+.1*bright),
    spoolQ:base.spoolQ,
    toneLo:base.toneLo*(.9+.1*bright),
    toneHi:base.toneHi*bright,
    toneAmp:base.toneAmp,
    toneType:base.toneType,
    hissFreq:base.hissFreq*bright,
    hissSpan:base.hissSpan*bright,
    hissAmp:base.hissAmp,
    hissRate:base.hissRate*(.86+.14*bright),
    ventFreq:base.ventFreq*bright,
    ventAmp:base.ventAmp,
    ventPeriod:base.ventPeriod,
    barkFreq:base.barkFreq*(.92+.08*bright),
    barkAmp:base.barkAmp,
    barkDur:base.barkDur,
    crackFreq:base.crackFreq*bright,
    crackAmp:base.crackAmp,
    snapFreq:base.snapFreq*bright,
    snapAmp:base.snapAmp,
  };
}

export function createTurboEffects(context,noise,output) {
  const makeGain=()=>{ const g=context.createGain(); g.gain.value=0; return g; };
  const makeFilter=(type,freq,q)=>{
    const f=context.createBiquadFilter();
    f.type=type; f.frequency.value=freq; f.Q.value=q;
    return f;
  };
  const makeOsc=(type,freq)=>{
    const o=context.createOscillator();
    o.type=type; o.frequency.value=freq;
    return o;
  };

  // Gentle rising spool breath and subdued pitched presence.
  const spoolBand=makeFilter('bandpass',1100,1.1);
  const spoolGain=makeGain();
  noise.connect(spoolBand).connect(spoolGain).connect(output);
  const spoolTone=makeOsc('triangle',680);
  const spoolToneGain=makeGain();
  spoolTone.connect(spoolToneGain).connect(output);
  spoolTone.start(context.currentTime);

  // Rough high-boost wastegate hiss.
  const hissHigh=makeFilter('highpass',1900,.7);
  const hissBand=makeFilter('bandpass',2800,.8);
  const hissRough=makeGain(); hissRough.gain.value=.55;
  const hissGain=makeGain();
  noise.connect(hissHigh).connect(hissBand).connect(hissRough).connect(hissGain).connect(output);
  const hissLfo=makeOsc('sawtooth',38);
  const hissLfoGain=makeGain(); hissLfoGain.gain.value=.45;
  hissLfo.connect(hissLfoGain).connect(hissRough.gain);
  hissLfo.start(context.currentTime);

  // Falling vent/flutter on high-load lift or quick upshift.
  const ventBand=makeFilter('bandpass',1400,1.35);
  const ventGain=makeGain();
  noise.connect(ventBand).connect(ventGain).connect(output);

  // Low exhaust bark, dry crack and occasional softer trailing snap.
  const barkBand=makeFilter('bandpass',180,.95);
  const barkGain=makeGain();
  noise.connect(barkBand).connect(barkGain).connect(output);
  const crackBand=makeFilter('bandpass',1000,1.35);
  const crackGain=makeGain();
  noise.connect(crackBand).connect(crackGain).connect(output);
  const snapBand=makeFilter('bandpass',500,1.05);
  const snapGain=makeGain();
  noise.connect(snapBand).connect(snapGain).connect(output);

  const continuousGains=[spoolGain,spoolToneGain,hissGain];
  const transientGains=[ventGain,barkGain,crackGain,snapGain];
  const effectFilters=[spoolBand,hissHigh,hissBand,ventBand,barkBand,crackBand,snapBand];
  let profile=null;

  function smoothGain(param,value,t,tau) {
    param.cancelScheduledValues(t);
    param.setTargetAtTime(value,t,tau);
    // Automatic release if rendering stops before the next update.
    param.setTargetAtTime(0,t+.22,.08);
  }

  function silence(t) {
    for (let i=0;i<continuousGains.length;i++) {
      const p=continuousGains[i].gain;
      p.cancelScheduledValues(t);
      p.setTargetAtTime(0,t,.012);
    }
    for (let i=0;i<transientGains.length;i++) {
      const p=transientGains[i].gain;
      p.cancelScheduledValues(t);
      p.setTargetAtTime(0,t,.008);
    }
    for (let i=0;i<effectFilters.length;i++) effectFilters[i].frequency.cancelScheduledValues(t);
  }

  function setMotor(e,t) {
    profile=isTurboEngine(e) ? makeProfile(e) : null;
    if (profile) {
      spoolBand.frequency.value=profile.spoolLo;
      spoolBand.Q.value=profile.spoolQ;
      spoolTone.type=profile.toneType;
      spoolTone.frequency.value=profile.toneLo;
      hissHigh.frequency.value=profile.hissFreq*.66;
      hissBand.frequency.value=profile.hissFreq;
      hissBand.Q.value=.8;
      hissLfo.frequency.value=profile.hissRate;
      ventBand.frequency.value=profile.ventFreq;
      ventBand.Q.value=1.35;
      barkBand.frequency.value=profile.barkFreq;
      barkBand.Q.value=.95;
      crackBand.frequency.value=profile.crackFreq;
      crackBand.Q.value=1.35;
      snapBand.frequency.value=profile.snapFreq;
      snapBand.Q.value=1.05;
    }
    silence(t);
  }

  function scheduleVent(strength,variant,t) {
    const p=ventGain.gain;
    const f=ventBand.frequency;
    const base=profile.ventFreq*(1+(variant-.5)*.16);
    const period=profile.ventPeriod*(.92+variant*.2);
    const pulses=strength<.45 ? 3 : 4;
    let amp=profile.ventAmp*clamp(strength,0,1)*(.85+.3*variant);
    const tail=.072;
    f.cancelScheduledValues(t);
    f.setValueAtTime(base*1.25,t);
    f.exponentialRampToValueAtTime(base*.42,t+period*(pulses-1)+tail);
    p.cancelScheduledValues(t);
    p.setValueAtTime(0,t);
    let at=t+.006;
    for (let i=0;i<pulses;i++) {
      p.linearRampToValueAtTime(amp,at);
      p.exponentialRampToValueAtTime(amp*.16,at+period*.38);
      at+=period;
      amp*=.58;
    }
    p.exponentialRampToValueAtTime(0.0001,at+tail);
    p.setValueAtTime(0,at+tail+.001);
  }

  function scheduleBark(strength,variant,t,isLift) {
    const p=barkGain.gain;
    const f=barkBand.frequency;
    const amp=profile.barkAmp*clamp(strength,0,.85)*(isLift ? 1 : .78)*(.9+.2*variant);
    const dur=profile.barkDur*(isLift ? 1 : .72);
    f.cancelScheduledValues(t);
    f.setValueAtTime(profile.barkFreq*(1+(variant-.5)*.12)*(isLift ? 1.08 : 1.12),t);
    f.exponentialRampToValueAtTime(profile.barkFreq*(1+(variant-.5)*.12)*(isLift ? .82 : .88),t+dur);
    p.cancelScheduledValues(t);
    p.setValueAtTime(0,t);
    p.linearRampToValueAtTime(amp,t+.006);
    p.exponentialRampToValueAtTime(amp*.42,t+dur*.35);
    p.exponentialRampToValueAtTime(amp*.08,t+dur*.75);
    p.exponentialRampToValueAtTime(0.0001,t+dur);
    p.setValueAtTime(0,t+dur+.002);
  }

  function scheduleCrack(strength,variant,t,isLift) {
    const p=crackGain.gain;
    const start=t+.004;
    const amp=profile.crackAmp*Math.pow(clamp(strength,0,1),1.15)*(.85+.3*variant)*(isLift ? 1 : .62);
    const dur=.028+.014*variant;
    crackBand.frequency.cancelScheduledValues(t);
    crackBand.frequency.setValueAtTime(profile.crackFreq*(1+(variant-.5)*.2),t);
    p.cancelScheduledValues(t);
    p.setValueAtTime(0,t);
    p.setValueAtTime(0,start);
    p.linearRampToValueAtTime(amp,start+.003);
    p.exponentialRampToValueAtTime(amp*.25,start+dur*.55);
    p.exponentialRampToValueAtTime(0.0001,start+dur);
    p.setValueAtTime(0,start+dur+.001);
  }

  function scheduleSnap(strength,variant,t,isLift) {
    const start=t+(isLift ? .11 : .085)+variant*(isLift ? .055 : .04);
    const p=snapGain.gain;
    const amp=profile.snapAmp*clamp(strength,0,1)*(.55+.45*strength);
    const dur=.03+variant*.02;
    snapBand.frequency.cancelScheduledValues(t);
    snapBand.frequency.setValueAtTime(profile.snapFreq*(1+(variant-.5)*.18),t);
    p.cancelScheduledValues(t);
    p.setValueAtTime(0,t);
    p.setValueAtTime(0,start);
    p.linearRampToValueAtTime(amp,start+.004);
    p.exponentialRampToValueAtTime(amp*.18,start+dur*.45);
    p.exponentialRampToValueAtTime(0.0001,start+dur);
    p.setValueAtTime(0,start+dur+.002);
  }

  function update(e,t) {
    const fx=e?.fx;
    const turbo=!!profile && !!fx && isTurboEngine(e);
    if (!turbo) {
      for (let i=0;i<continuousGains.length;i++) smoothGain(continuousGains[i].gain,0,t,.04);
      return false;
    }
    const rev=clamp((Number(e.rpm)||0)/(e.limit||1),0,1);
    const boost=clamp(fx.boost,0,1);
    const load=clamp(Number(e.load)||0,0,1);
    const cut=e.shift>.16 || e.limiter>.052;

    const spool=profile.spoolAmp*Math.pow(boost,1.5)*(.35+.65*rev)*(cut ? .45 : 1);
    smoothGain(spoolGain.gain,spool,t,.055);
    spoolBand.frequency.setTargetAtTime(
      profile.spoolLo+(profile.spoolHi-profile.spoolLo)*(.25*rev+.75*boost),t,.09);

    const tone=profile.toneAmp*boost*boost*(.4+.6*load)*(cut ? .4 : 1);
    smoothGain(spoolToneGain.gain,tone,t,.07);
    spoolTone.frequency.setTargetAtTime(
      profile.toneLo+(profile.toneHi-profile.toneLo)*(.55*rev+.45*boost),t,.08);

    const hiss=profile.hissAmp*smoothstep(.56,.9,boost)*smoothstep(.35,.8,load)*(cut ? .12 : 1);
    smoothGain(hissGain.gain,hiss,t,.03);
    hissBand.frequency.setTargetAtTime(profile.hissFreq+profile.hissSpan*(.5*rev+.5*boost),t,.06);
    hissLfo.frequency.setTargetAtTime(profile.hissRate*(.75+.5*boost),t,.12);

    const lift=fx.lift;
    const up=fx.upshift;
    const ventReq=fx.vent;
    const snapReq=fx.snap;
    const variant=clamp(fx.variant,0,1);
    fx.lift=0; fx.upshift=0; fx.vent=0; fx.snap=0;
    let fired=false;
    if (ventReq>.02) scheduleVent(ventReq,variant,t);
    if (lift>.02 || up>.02) {
      const isLift=lift>.02;
      const strength=isLift ? lift : up;
      scheduleBark(strength,variant,t,isLift);
      scheduleCrack(strength,variant,t,isLift);
      if (snapReq) scheduleSnap(strength,variant,t,isLift);
      fired=true;
    }
    return fired;
  }

  return {
    setMotor,
    update,
    reset:silence,
  };
}
