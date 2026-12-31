// Focused headless acceptance for the shared 120 Hz race dynamics wired
// through the real driving fixture. Run:
//   node --test poc/scripts/race-dynamics-driving.test.mjs
// The fixture opt-ins (?dynamics&assist) keep legacy viewer tests separate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { demo, dynamics, elements, frame, select, trackButtons, handlingProfile } from './race-fixture.mjs?dynamics&assist';
import * as setupApi from '../src/race-setup.js';

const FLEET=['mbattack','nsorchid','lotus','arctic88','toyota'];
const DEG=180/Math.PI;
const G=9.81;
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const sum=a=>a.reduce((t,v)=>t+v,0);
const near=(a,b,tol,msg='')=>assert.ok(Math.abs(a-b)<=tol,`${msg} expected ${b}, got ${a} (tol ${tol})`);

const DEFAULT_TUNE=Object.fromEntries(FLEET.map(id=>[id,setupApi.defaultTune(id)]));
const ALL_OFF=Object.freeze({abs:false,traction:false,stability:false,steering:false,counter:false,drift:false,momentum:false,automatic:false});

function restoreDefaults() {
  const aids=setupApi.defaultAids('auto');
  dynamics.setMode('auto');
  for (const id of FLEET) dynamics.save(id,{mode:'auto',tune:setupApi.defaultTune(id),aids});
}

const key=(name,down)=>elements.canvas.handlers[down?'keydown':'keyup']({key:name,preventDefault(){},stopPropagation(){}});
function run(input,count,fps=120) {
  let t;
  for (let i=0;i<count;i++) t=frame(input,fps);
  return t;
}
function approachAt(id,kmh,fps=120) {
  let t=select(id);
  for (let i=0;i<1800 && t.speed*3.6<kmh;i++) t=frame({throttle:1},fps);
  assert.ok(t.speed*3.6>=kmh-.5,`${id} reached ${kmh} km/h (was ${(t.speed*3.6).toFixed(1)})`);
  return t;
}
function checkTelemetry(t,label) {
  const scalar=[t.speed,t.vLong,t.heading,t.x,t.z,t.yawRate,t.slideAngle,t.rpm,t.rpmLimit,t.gear];
  assert.ok(scalar.every(Number.isFinite),label+' finite scalar telemetry');
  assert.ok(t.setup && t.chassis && t.tires,label+' telemetry exposes setup/chassis/tires');
  for (const arr of [t.chassis.loads,t.chassis.compression,t.tires.slips,t.tires.speeds,t.tires.usage]) {
    assert.ok(Array.isArray(arr) && arr.length===4 && arr.every(Number.isFinite),label+' finite 4-wheel array');
  }
  for (const v of [t.chassis.roll,t.chassis.pitch,t.chassis.heave,t.chassis.downforce,
    t.tires.forward,t.tires.right,t.tires.yaw,t.tires.alphaFront,t.tires.alphaRear,t.tires.rearCapacity]) {
    assert.ok(Number.isFinite(v),label+' finite chassis/tire channel');
  }
}

// ---------------------------------------------------------------------------
// 120 Hz physical fixture scenarios for all five race cars.
// ---------------------------------------------------------------------------
test('all five cars run straight, mirror 50/150 ms keyboard corrections and release cleanly',()=>{
  restoreDefaults();
  for (const id of FLEET) {
    let t=select(id);
    assert.equal(t.setup.id,id);
    assert.ok(Object.isFrozen(t.setup.P),'built profile immutable');
    assert.equal(t.setup.P.topSpeedKmh,handlingProfile(id).topSpeedKmh);
    assert.equal(t.setup.P.engineForce,handlingProfile(id).engineForce);
    const straight=approachAt(id,120);
    const heading0=straight.heading;
    let maxSlide=0, maxDev=0;
    for (let i=0;i<180;i++) {
      t=frame({throttle:1},120);
      maxSlide=Math.max(maxSlide,t.slideAngle*DEG);
      maxDev=Math.max(maxDev,Math.abs(wrap(t.heading-heading0)));
    }
    assert.ok(t.speed>straight.speed,'accelerates on the straight');
    assert.ok(maxDev<1.2*Math.PI/180,id+' straight heading deviation '+maxDev);
    assert.ok(maxSlide<2,id+' straight slip '+maxSlide);
    assert.equal(t.contactCount,0);

    const taps={};
    for (const duration of [50,150]) {
      for (const [dir,steerKey] of [[1,'a'],[-1,'d']]) {
        approachAt(id,100);
        // drive to 100 km/h, then coast into a timed keyboard correction
        t=frame({},120);
        const baseHeading=t.heading;
        key(steerKey,true);
        let peakSteer=0;
        for (let i=0;i<Math.round(duration/1000*120);i++) {
          t=frame({},120);
          peakSteer=Math.max(peakSteer,Math.abs(t.steerAngle));
        }
        key(steerKey,false);
        for (let i=0;i<30;i++) t=frame({},120);
        assert.equal(t.contactCount,0,id+' tap contact');
        assert.ok(!t.offCourse,id+' tap stays on pad');
        assert.ok(t.slideAngle*DEG<12,id+' tap slip');
        assert.ok(Math.abs(t.steerAngle)<.01,id+' rack centered on release');
        taps[dir+'/'+duration]={turn:wrap(t.heading-baseHeading),peakSteer,speed:t.speed};
        checkTelemetry(t,id+' tap');
      }
    }
    const l50=taps['1/50'].turn, r50=taps['-1/50'].turn;
    const l150=taps['1/150'].turn, r150=taps['-1/150'].turn;
    assert.ok(l50>0.001 && r50<-0.001,id+' 50 ms turns');
    assert.ok(l150>0.001 && r150<-0.001,id+' 150 ms turns');
    assert.ok(Math.abs(l150)>Math.abs(l50)*1.08,id+' longer tap turns more');
    assert.ok(Math.abs(r150)>Math.abs(r50)*1.08,id+' longer right tap turns more');
    assert.ok(Math.abs(l50+r50)<=Math.max(Math.abs(l50),Math.abs(r50))*.06+5e-4,id+' 50 ms mirrored');
    assert.ok(Math.abs(l150+r150)<=Math.max(Math.abs(l150),Math.abs(r150))*.06+5e-4,id+' 150 ms mirrored');
    assert.ok(Math.abs(taps['1/50'].peakSteer+taps['-1/50'].peakSteer)<1e-3 || Math.abs(taps['1/50'].peakSteer-taps['-1/50'].peakSteer)<1e-3,id+' mirrored rack');
    assert.ok(Math.abs(taps['1/50'].peakSteer-taps['-1/50'].peakSteer)<1e-3,id+' mirrored rack magnitude');
    assert.ok(Math.abs(taps['1/150'].peakSteer-taps['-1/150'].peakSteer)<1e-3,id+' mirrored long rack');
    assert.ok(Math.abs(l150)<16*Math.PI/180,id+' short corrections stay small');
  }
});

test('Voltage holds ~80 km/h through a competitive turn with 1-1.5 degree peak roll',()=>{
  restoreDefaults();
  const results=[];
  for (const steer of [1,-1]) {
    let t=approachAt('mbattack',80);
    let peakRoll=0, peakLatG=0, sumSpeed=0, samples=0, maxLoadError=0;
    for (let i=0;i<240;i++) {
      const throttle=clamp(.51+.7*(80/3.6-t.speed),0,1);
      t=frame({throttle,steer},120);
      const rollDeg=t.chassis.roll*DEG;
      if (i>=60) {
        peakRoll=Math.max(peakRoll,Math.abs(rollDeg));
        peakLatG=Math.max(peakLatG,Math.abs(t.tires.right)/G);
        sumSpeed+=t.speed*3.6; samples++;
      }
      maxLoadError=Math.max(maxLoadError,Math.abs(sum(t.chassis.loads)-(G+t.chassis.downforce)));
    }
    const meanKmh=sumSpeed/Math.max(1,samples);
    checkTelemetry(t,'Voltage turn');
    assert.ok(t.contactCount===0 && !t.offCourse,'Voltage turn stays on the pad');
    near(meanKmh,80,3,'Voltage sustained speed');
    assert.ok(peakLatG>1.1 && peakLatG<2.3,'plausible competitive grip '+peakLatG.toFixed(2)+'g');
    assert.ok(maxLoadError<.02,'wheel load sum tracks support and downforce');
    if (steer>0) {
      assert.ok(peakRoll>=0 && t.chassis.roll>=0,'left turn rolls right side down');
    } else {
      assert.ok(t.chassis.roll<=0,'right turn rolls left side down');
    }
    results.push({steer,peakRoll,peakLatG,meanKmh});
  }
  assert.ok(Math.abs(results[0].peakRoll-results[1].peakRoll)<.25*Math.max(results[0].peakRoll,results[1].peakRoll)+.05,'mirrored roll');
  for (const r of results) {
    assert.ok(r.peakRoll>=1 && r.peakRoll<=1.5,`Voltage peak roll ${r.peakRoll.toFixed(2)} deg outside 1-1.5`);
    assert.ok(r.peakRoll<1.65,'Voltage peak roll below 1.65 deg');
  }
});

test('FWD Voltage drive/coast radius difference and front drive delivery',()=>{
  restoreDefaults();
  function arc(throttle) {
    const start=approachAt('mbattack',80);
    let t=start, distance=0, angle=0;
    for (let i=0;i<120;i++) {
      const prev=t;
      t=frame({throttle,steer:1},120);
      distance+=(prev.speed+t.speed)/2/120;
      angle+=wrap((t.heading-t.driftBeta)-(prev.heading-prev.driftBeta));
    }
    return {radius:distance/Math.max(1e-9,angle),angle,speed:t.speed,t};
  }
  const coast=arc(0), power=arc(1);
  assert.ok(coast.angle>0 && power.angle>0,'Voltage turns left with positive steer');
  assert.ok(coast.radius>8 && coast.radius<80,'plausible coasting radius');
  assert.ok(power.radius>coast.radius*1.03,`FWD power widens line ${power.radius.toFixed(1)} vs coast ${coast.radius.toFixed(1)}`);
  assert.ok(power.t.tires.frontDrive>0,'front axle delivers drive');
  assert.ok(Math.abs(power.t.tires.rearDrive)<Math.abs(power.t.tires.frontDrive)*.1,'FWD rear axle near unpowered');
  checkTelemetry(power.t,'Voltage power arc');
});

test('all five cars brake straight and stable, including a small correction under full braking',()=>{
  restoreDefaults();
  for (const id of FLEET) {
    let start=approachAt(id,100);
    const heading0=start.heading;
    let t=start, maxDev=0, maxSlide=0, sawAbs=false;
    for (let i=0;i<120;i++) {
      t=frame({brake:1},120);
      maxDev=Math.max(maxDev,Math.abs(wrap(t.heading-heading0)));
      maxSlide=Math.max(maxSlide,t.slideAngle*DEG);
      if (t.tires.absActive) sawAbs=true;
      checkTelemetry(t,id+' braking');
    }
    assert.ok(t.speed<start.speed-6,id+' full braking sheds speed');
    assert.ok(t.vLong>0,id+' does not reverse under braking');
    assert.ok(maxDev<1.2*Math.PI/180,id+' braking heading straight '+maxDev);
    assert.ok(maxSlide<6,id+' braking slip stable '+maxSlide);
    assert.equal(t.contactCount,0,id+' brake contact');
    assert.ok(!t.offCourse,id+' braking stays on pad');

    // Brake hard then add a short steering correction: must stay controllable.
    for (const steerKey of ['a','d']) {
      start=approachAt(id,100);
      const base=start.heading;
      for (let i=0;i<30;i++) t=frame({brake:1},120);
      key(steerKey,true);
      let slidePeak=0;
      for (let i=0;i<6;i++) {
        t=frame({brake:1},120);
        slidePeak=Math.max(slidePeak,t.slideAngle*DEG);
      }
      key(steerKey,false);
      for (let i=0;i<24;i++) {
        t=frame({brake:1},120);
        slidePeak=Math.max(slidePeak,t.slideAngle*DEG);
      }
      assert.equal(t.contactCount,0,id+' brake correction contact');
      assert.ok(slidePeak<12,id+' brake correction does not spin '+slidePeak);
      const turn=wrap(t.heading-base);
      if (steerKey==='a') assert.ok(turn>-0.002,id+' left correction not reversed');
      else assert.ok(turn<0.002,id+' right correction not reversed');
    }
  }
});

test('no rest creep after braking or from rest, and straight reverse drives out',()=>{
  restoreDefaults();
  for (const id of FLEET) {
    // Rest with no pedals.
    let t=select(id);
    const x0=t.x, z0=t.z;
    t=run({},240,120);
    assert.ok(t.speed<.02,id+' rest speed '+t.speed);
    assert.ok(Math.abs(t.vLong)<.02,id+' rest vLong '+t.vLong);
    assert.ok(Math.hypot(t.x-x0,t.z-z0)<.05,id+' rest creep distance');

    // Brake from 100 km/h, then stay on the brake: settled stop, no creep.
    t=approachAt(id,100);
    let stopped=false;
    for (let i=0;i<1440;i++) {
      t=frame({brake:1},120);
      if (t.speed<.2) { stopped=true; break; }
    }
    assert.ok(stopped,id+' reaches walking speed under brake');
    let held=0, prev=null;
    for (let i=0;i<240;i++) {
      t=frame({brake:1},120);
      if (i>=120) {
        held+=t.speed;
        if (prev!==null) assert.ok(Math.abs(t.speed-prev)<.01,id+' settled stop does not creep');
        prev=t.speed;
      }
    }
    assert.ok(held/120<.05,id+' held brake speed '+held/120);
    assert.equal(t.contactCount,0,id+' stop contact');

    // Reverse straight from rest, rotate tail-first with opposite lock, drive out.
    t=select(id);
    const heading0=t.heading;
    key('s',true);
    let reverseHeading=0;
    for (let i=0;i<480;i++) {
      t=frame({},120);
      reverseHeading=Math.max(reverseHeading,Math.abs(wrap(t.heading-heading0)));
    }
    assert.ok(t.vLong<-1.5,id+' reverses '+t.vLong);
    assert.ok(reverseHeading<4*Math.PI/180,id+' straight reverse heading '+reverseHeading);
    assert.ok(t.slideAngle*DEG<4,id+' straight reverse slip');
    for (let i=0;i<60;i++) t=frame({steer:.5},120);
    assert.ok(t.vLong<-.5 && t.yawRate<-.05,id+' reversing tail-first turn');
    key('s',false);
    for (let i=0;i<240;i++) t=frame({throttle:1},120);
    assert.ok(t.vLong>1.5,id+' drives out of reverse');
    assert.ok(Math.abs(t.yawRate)<.4,id+' drives out settled');
    checkTelemetry(t,id+' reverse');
  }
});

test('traction assist caps driven-wheel slip when a slippery tire makes slip attainable',()=>{
  restoreDefaults();
  try {
    for (const id of FLEET) {
      // A low-grip snow tire on the dry pad makes wheelspin attainable for every
      // car without depending on straight-line dry launch behaviour.
      const tune=setupApi.sanitizeTune(id,{...DEFAULT_TUNE[id],compound:'snow',psi:20});
      const launches={};
      for (const traction of [true,false]) {
        dynamics.save(id,{mode:'custom',tune,aids:{...ALL_OFF,traction}});
        let t=select(id);
        assert.equal(t.setup.tune.compound,'snow');
        assert.equal(t.setup.tune.psi,20);
        assert.equal(t.setup.aids.traction,traction);
        let maxSlip=0, sawTC=false;
        for (let i=0;i<144;i++) {
          t=frame({throttle:1},120);
          for (const slip of t.tires.slips) maxSlip=Math.max(maxSlip,Math.abs(slip));
          if (t.tires.tcActive) sawTC=true;
          assert.equal(t.contactCount,0,id+' traction run contact');
          assert.ok(t.slideAngle*DEG<2,id+' traction run stays straight');
        }
        checkTelemetry(t,id+' traction launch');
        launches[traction]={speed:t.speed,maxSlip,sawTC};
      }
      const on=launches[true], off=launches[false];
      assert.ok(on.sawTC,id+' traction control engages');
      assert.ok(!off.sawTC,id+' traction flag off when disabled');
      assert.ok(on.maxSlip>=.04 && on.maxSlip<=.25,id+' TC bounds driven slip '+on.maxSlip);
      assert.ok(off.maxSlip>=.5 && off.maxSlip<=50,id+' unassisted slip is large but bounded '+off.maxSlip);
      assert.ok(off.maxSlip>on.maxSlip*4,id+' TC materially cuts slip '+JSON.stringify({on,off}));
      assert.ok(on.speed>0 && off.speed>0,id+' launch moves');
    }
  } finally {
    restoreDefaults();
  }
});

test('all assists off is unassisted and a standalone traction toggle changes setup identity',()=>{
  restoreDefaults();
  try {
    for (const id of FLEET) {
      dynamics.save(id,{mode:'custom',tune:DEFAULT_TUNE[id],aids:{...ALL_OFF}});
      let t=select(id);
      assert.deepEqual(t.setup.aids,{...ALL_OFF});
      assert.equal(t.setup.mode,'custom');
      const offKey=t.setup.key;
      let absSeen=false, tcSeen=false;
      for (let i=0;i<180;i++) {
        t=frame({throttle:1},120);
        if (t.tires.absActive) absSeen=true;
        if (t.tires.tcActive) tcSeen=true;
      }
      const heading0=t.heading;
      for (let i=0;i<120;i++) {
        t=frame({throttle:.7,steer:.9},120);
        if (t.tires.absActive) absSeen=true;
        if (t.tires.tcActive) tcSeen=true;
      }
      assert.ok(t.speed>4,id+' all assists off still accelerates');
      assert.ok(wrap(t.heading-heading0)>.02,id+' all assists off still steers left');
      assert.ok(!absSeen && !tcSeen,id+' all assists off suppresses ABS/TC flags');
      checkTelemetry(t,id+' all off');

      // Enable only traction: identity changes and no other aid flips on.
      dynamics.save(id,{mode:'custom',tune:DEFAULT_TUNE[id],aids:{...ALL_OFF,traction:true}});
      t=select(id);
      assert.notEqual(t.setup.key,offKey,id+' standalone toggle changes setup key');
      assert.ok(Object.entries(t.setup.aids).every(([name,value])=>name==='traction' ? value===true : value===false),id+' only traction enabled');

      // Minimal preset globally disables all aids while leaving the tune intact.
      dynamics.setMode('minimal');
      t=select(id);
      assert.equal(t.setup.mode,'minimal');
      assert.deepEqual(t.setup.tune,DEFAULT_TUNE[id],id+' minimal keeps tune');
      assert.deepEqual(t.setup.aids,setupApi.defaultAids('minimal'));
      assert.ok(Object.values(t.setup.aids).every(value=>!value),id+' minimal has all assists off');
    }
  } finally {
    restoreDefaults();
  }
});

test('setup changes and aero survive reset, affect chassis/aero, and persist',()=>{
  restoreDefaults();
  try {
    for (const id of FLEET) {
      const base=DEFAULT_TUNE[id], P=handlingProfile(id);
      const recipe={...base,spring:1.35,bars:1.25,
        balance:Math.min(.75,base.balance+.08),ride:.04,
        camber:Math.max(-4,base.camber-.5),psi:38,finalDrive:1.08,
        frontAero:Math.min(.36,base.frontAero+.06),rearAero:Math.min(.44,base.rearAero+.06)};
      const expected=setupApi.sanitizeTune(id,recipe);
      const defaultKey=dynamics.build(id,P).key;
      dynamics.save(id,{mode:'auto',tune:recipe,aids:setupApi.defaultAids('auto')});
      const saved=dynamics.settings(id);
      assert.deepEqual(saved.tune,expected,id+' saved tune sanitized');
      let t=select(id);
      assert.deepEqual(t.setup.tune,expected,id+' built setup carries tune');
      const defaultSetup=setupApi.buildSetup(id,P,base,setupApi.defaultAids('auto'));
      assert.equal(t.setup.key,dynamics.build(id,P).key);
      assert.notEqual(t.setup.key,defaultKey,id+' changed setup key');
      assert.ok(t.setup.frequency>defaultSetup.frequency*1.05,id+' stiffer spring raises frequency');
      assert.ok(t.setup.rollGradient<defaultSetup.rollGradient*.9,id+' stiffer bars lower roll gradient');
      assert.ok(t.setup.braking===defaultSetup.braking,id+' unchanged brake pressure');
      near(t.setup.muFront,setupApi.buildSetup(id,P,expected,setupApi.defaultAids('auto')).muFront,1e-9);

      // Rest settles at the new ride-height offset.
      for (let i=0;i<120;i++) t=frame({},120);
      near(t.chassis.heave,expected.ride,.012,id+' heave includes ride offset');
      checkTelemetry(t,id+' tuned rest');

      // Reset through the vehicle change keeps the saved setup and its key.
      const key=t.setup.key;
      t=select(id);
      assert.deepEqual(t.setup.tune,expected,id+' tune survives reset');
      assert.equal(t.setup.key,key,id+' key survives reset');
      for (let i=0;i<120;i++) t=frame({},120);
      near(t.chassis.heave,expected.ride,.012,id+' ride offset after reset');
      assert.deepEqual(dynamics.settings(id).tune,expected,id+' persisted tune after reset');
    }

    // Aero: downforce grows with speed and with the aero tune.
    for (const id of FLEET) {
      const base=DEFAULT_TUNE[id];
      function aeroSample(tune) {
        dynamics.save(id,{mode:'auto',tune,aids:setupApi.defaultAids('auto')});
        let t=select(id), low=null, high=null;
        for (let i=0;i<2400;i++) {
          t=frame({throttle:1},120);
          const kmh=t.speed*3.6;
          if (!low && kmh>=40) low={kmh,downforce:t.chassis.downforce,loadSum:sum(t.chassis.loads),speed:t.speed};
          if (kmh>=130) { high={kmh,downforce:t.chassis.downforce,loadSum:sum(t.chassis.loads),speed:t.speed}; break; }
        }
        assert.ok(high,id+' reached 130 km/h for aero sample');
        checkTelemetry(t,id+' aero run');
        return {low,high,t};
      }
      const stock=aeroSample(base);
      assert.ok(stock.high.downforce>.05,id+' produces downforce at speed');
      assert.ok(stock.high.downforce>stock.low.downforce*3,id+' downforce grows with speed squared');
      near(stock.high.loadSum,G+stock.high.downforce,.03,id+' aero adds to total load');
      const boosted=aeroSample({...base,
        frontAero:Math.min(.36,base.frontAero+.06),
        rearAero:Math.min(.44,base.rearAero+.06)});
      const stockNorm=stock.high.downforce/(stock.high.speed**2);
      const boostNorm=boosted.high.downforce/(boosted.high.speed**2);
      assert.ok(boostNorm>stockNorm*1.12,id+' aero tune adds downforce at comparable speed');
      assert.ok(boosted.high.downforce>stock.high.downforce+.15,id+' aero tune measurable at 130 km/h');
      near(boosted.high.loadSum,G+boosted.high.downforce,.03,id+' tuned aero load sum');
    }
  } finally {
    restoreDefaults();
  }
});

test('deterministic restart reproduces the same 120 Hz state and clears history',()=>{
  restoreDefaults();
  const fields=['speed','vLong','heading','x','z','yawRate','slideAngle','rpm','gear'];
  const snap=t=>({
    scalars:Object.fromEntries(fields.map(k=>[k,t[k]])),
    chassis:{roll:t.chassis.roll,pitch:t.chassis.pitch,heave:t.chassis.heave,downforce:t.chassis.downforce,
      loads:[...t.chassis.loads],compression:[...t.chassis.compression]},
    tires:{forward:t.tires.forward,right:t.tires.right,yaw:t.tires.yaw,alphaFront:t.tires.alphaFront,alphaRear:t.tires.alphaRear,
      slips:[...t.tires.slips],speeds:[...t.tires.speeds],usage:[...t.tires.usage]},
  });
  function scripted(id) {
    let t=select(id);
    for (let i=0;i<150;i++) t=frame({throttle:1},120);
    for (let i=0;i<96;i++) t=frame({throttle:.7,steer:.8},120);
    for (let i=0;i<48;i++) t=frame({brake:.6,steer:.2},120);
    return {snap:snap(t),resetCount:t.resetCount,key:t.setup.key,telemetry:t};
  }
  for (const id of FLEET) {
    const a=scripted(id), b=scripted(id);
    assert.ok(b.resetCount>a.resetCount,id+' restart increments reset');
    assert.equal(b.key,a.key);
    assert.equal(b.snap.scalars.gear,a.snap.scalars.gear);
    for (const k of fields) near(b.snap.scalars[k],a.snap.scalars[k],1e-6,id+' restart '+k);
    for (const group of ['chassis','tires']) for (const [k,v] of Object.entries(a.snap[group])) {
      if (Array.isArray(v)) for (let i=0;i<v.length;i++) near(b.snap[group][k][i],v[i],1e-6,id+' restart '+group+'.'+k+'['+i+']');
      else near(b.snap[group][k],v,1e-6,id+' restart '+group+'.'+k);
    }
    checkTelemetry(b.telemetry,id+' restart');
  }
});

test('manual gears shift safely and automatic mode upshifts under power',()=>{
  restoreDefaults();
  try {
    for (const id of FLEET) {
      dynamics.save(id,{mode:'custom',tune:setupApi.defaultTune(id),aids:{...setupApi.defaultAids('auto'),automatic:false}});
      let t=select(id);
      assert.equal(t.setup.aids.automatic,false);
      checkTelemetry(t,id+' manual start');
      const limit=t.rpmLimit;
      assert.ok(Number.isFinite(limit) && limit>1000,'finite rpm limit');
      assert.ok(t.setup.tune.gears.length===6,'six manual ratios present');
      for (let i=0;i<150;i++) t=frame({throttle:1},120);
      assert.equal(t.gear,1,id+' manual launch stays in first without a shift');
      const beforeRpm=t.rpm, speed=t.speed;
      demo.shiftGear(1);
      t=frame({throttle:1},120);
      assert.equal(t.gear,2,id+' shiftGear(+1) upshifts');
      assert.ok(t.rpm<beforeRpm*.99,id+' upshift lowers rpm at the same speed '+t.rpm+' vs '+beforeRpm);
      demo.shiftGear(-1);
      t=frame({throttle:1},120);
      assert.equal(t.gear,1,id+' shiftGear(-1) downshifts');
      demo.shiftGear(-1);
      assert.equal(demo.telemetry().gear,1,id+' safe at first gear');
      for (let i=0;i<8;i++) demo.shiftGear(1);
      t=frame({throttle:1},120);
      assert.equal(t.gear,6,id+' tops out at sixth');
      for (let i=0;i<8;i++) demo.shiftGear(-1);
      t=frame({throttle:1},120);
      assert.equal(t.gear,1,id+' returns to first');
      checkTelemetry(t,id+' manual end');

      // Automatic mode upshifts while accelerating without manual input.
      dynamics.save(id,{mode:'custom',tune:setupApi.defaultTune(id),aids:{...setupApi.defaultAids('auto'),automatic:true}});
      t=select(id);
      let topGear=1;
      for (let i=0;i<600;i++) {
        t=frame({throttle:1},120);
        topGear=Math.max(topGear,t.gear);
        if (topGear>1) break;
      }
      assert.ok(topGear>1,id+' automatic mode upshifts');
      assert.ok(t.speed>.5,id+' automatic launch moves');
    }
  } finally {
    restoreDefaults();
  }
});

test('Simulation keeps automatic gears off the seven assists and toggles manual cleanly',()=>{
  restoreDefaults();
  try {
    const id='mbattack';
    const seven=['abs','traction','stability','steering','counter','drift','momentum'];
    const assertSevenOff=t=>{
      for (const key of seven) assert.equal(t.setup.aids[key],false,id+' Simulation '+key+' off');
    };
    dynamics.setMode('minimal');
    let t=select(id);
    assert.equal(t.setup.mode,'minimal');
    assert.equal(t.setup.aids.automatic,true,'Simulation keeps automatic gears');
    assertSevenOff(t);
    const autoKey=t.setup.key;
    let shifted=false;
    for (let i=0;i<900;i++) {
      t=frame({throttle:1},120);
      if (t.gear>1) { shifted=true; break; }
    }
    assert.ok(shifted,id+' Simulation automatic upshifts under throttle');
    assert.ok(t.speed>.5,id+' Simulation automatic launch moves');
    checkTelemetry(t,id+' Simulation automatic');

    // Reset through vehicle change preserves Simulation + automatic.
    t=select(id);
    assert.equal(t.setup.mode,'minimal');
    assert.equal(t.setup.aids.automatic,true);
    assertSevenOff(t);
    assert.equal(t.setup.key,autoKey);

    // Sparse Simulation gearbox patch switches to manual without enabling any assist.
    const saved=dynamics.save(id,{mode:'minimal',aids:{automatic:false}});
    assert.equal(saved.mode,'minimal');
    assert.equal(saved.aids.automatic,false);
    t=select(id);
    assert.equal(t.setup.mode,'minimal');
    assert.equal(t.setup.aids.automatic,false);
    assertSevenOff(t);
    assert.notEqual(t.setup.key,autoKey);
    for (let i=0;i<240;i++) t=frame({throttle:1},120);
    assert.equal(t.gear,1,id+' Simulation manual stays in first without a shift');
    demo.shiftGear(1);
    t=frame({throttle:1},120);
    assert.equal(t.gear,2,id+' Simulation manual shifts on request');
    checkTelemetry(t,id+' Simulation manual');
  } finally {
    restoreDefaults();
  }
});

// Keep this last: it switches the shared flat fixture to a rally course.
test('rally course landing keeps finite chassis loads and continues driving',()=>{
  restoreDefaults();
  trackButtons.find(b=>b.dataset.track==='dakar').handlers.click();
  select('toyota');
  elements['.drive-ai'].handlers.click();
  let t=demo.telemetry(), sawAir=false, landed=false, airFrames=0;
  for (let i=0;i<4000;i++) {
    t=frame({},10);
    if (t.airborne) { sawAir=true; airFrames++; }
    else if (sawAir) { landed=true; break; }
    if (i%10===0) checkTelemetry(t,'Dakar airborne');
  }
  assert.ok(sawAir && landed,'Dakar AI lands from an authored ramp');
  assert.ok(airFrames>0);
  checkTelemetry(t,'Dakar landing');
  assert.ok(t.chassis.loads.every(v=>v>=0 && v<=40),'landing loads bounded non-negative');
  assert.ok(sum(t.chassis.loads)<60,'landing load sum bounded');
  assert.ok(t.chassis.compression.every(v=>Number.isFinite(v)&&v>=0),'landing compression physical');
  let post=t;
  for (let i=0;i<120;i++) {
    post=frame({},10);
    if (i%10===0) checkTelemetry(post,'Dakar post-landing');
  }
  assert.ok(post.speed>1,`Dakar continues after landing (${post.speed})`);
  assert.equal(post.contactCount,0,'Dakar landing run stays out of contact');
  assert.ok(Number.isFinite(post.x+post.z+post.heading));
});

test('independently switchable assists gate boost and manual gear input',async()=>{
  const race=await import('./race-fixture.mjs?events&circuits&akinaPass&soloLine');
  const {demo:eventDemo,dynamics:eventDynamics,select:eventSelect,frame:eventFrame,elements:eventElements}=race;
  eventDynamics.setMode('auto'); // Sport
  eventSelect('nsorchid');
  eventDemo.setEventMode('race',true);
  assert.equal(eventDemo.canBoost,false,'Sport Race has no boost');
  eventDemo.setEventMode('race',false);
  assert.equal(eventDemo.canBoost,false,'Sport Solo has no boost');
  eventDemo.setEventMode('drift');
  assert.equal(eventDemo.canBoost,true,'Sport Drift enables boost');

  eventDynamics.setMode('drift'); // Arcade
  eventSelect('nsorchid');
  eventDemo.setEventMode('race',false);
  assert.equal(eventDemo.canBoost,true,'Arcade Race enables boost');

  eventDynamics.setMode('minimal'); // Simulation
  eventSelect('nsorchid');
  eventDemo.setEventMode('race',false);
  assert.equal(eventDemo.canBoost,false,'Simulation Race has no boost');
  eventDemo.setEventMode('drift');
  assert.equal(eventDemo.canBoost,false,'Simulation Drift has no boost');

  eventDynamics.save('nsorchid',{mode:'custom',tune:setupApi.defaultTune('nsorchid'),
    aids:{...setupApi.defaultAids('auto'),drift:true,momentum:false,automatic:true}});
  eventSelect('nsorchid');
  eventDemo.setEventMode('drift');
  assert.equal(eventDemo.canBoost,false,'Custom drift without momentum hides boost');

  const eventKey=name=>eventElements.canvas.handlers.keydown({key:name,repeat:false,timeStamp:0,preventDefault(){},stopPropagation(){}});
  const pad=globalThis.navigator.getGamepads()[0];
  const pressPad=index=>{
    pad.buttons[index].pressed=true;
    eventFrame({throttle:1},120);
    pad.buttons[index].pressed=false;
    return eventFrame({throttle:1},120);
  };
  // Automatic enabled: Q/E and pad shift edges must not shift or latch manual.
  eventDynamics.save('nsorchid',{mode:'custom',tune:setupApi.defaultTune('nsorchid'),
    aids:{...setupApi.defaultAids('auto'),automatic:true}});
  eventSelect('nsorchid');
  eventDemo.setEventMode('race',false);
  let t;
  for(let i=0;i<60;i++) t=eventFrame({throttle:1},120);
  assert.equal(t.gear,1);
  eventKey('e'); eventKey('q');
  t=eventFrame({throttle:1},120);
  assert.equal(t.gear,1,'Q/E ignored with Automatic enabled');
  pressPad(3); pressPad(4);
  assert.equal(eventDemo.telemetry().gear,1,'pad shifts ignored with Automatic enabled');
  let autoShifted=false;
  for(let i=0;i<600;i++){ t=eventFrame({throttle:1},120); if(t.gear>1){autoShifted=true;break;} }
  assert.ok(autoShifted,'automatic box still upshifts after ignored Q/E and pad edges');

  // Manual selected: Q/E work (and the pad buttons follow the same gate).
  eventDynamics.save('nsorchid',{mode:'custom',tune:setupApi.defaultTune('nsorchid'),
    aids:{...setupApi.defaultAids('auto'),automatic:false}});
  eventSelect('nsorchid');
  eventDemo.setEventMode('race',false);
  for(let i=0;i<120;i++) t=eventFrame({throttle:1},120);
  assert.equal(t.gear,1);
  eventKey('e'); t=eventFrame({throttle:1},120);
  assert.equal(t.gear,2,'manual Q/E upshift works');
  eventKey('q'); t=eventFrame({throttle:1},120);
  assert.equal(t.gear,1,'manual Q/E downshift works');
  pressPad(3); assert.equal(eventDemo.telemetry().gear,2,'manual pad upshift works');
  pressPad(4); assert.equal(eventDemo.telemetry().gear,1,'manual pad downshift works');
});

test('Alpine ice entry sends a brief finite front-rear wheel grip split to stepTires',async()=>{
  const race=await import('./race-fixture.mjs?events&circuits&akinaPass&soloLine');
  const {demo:eventDemo,dynamics:eventDynamics,select:eventSelect,frame:eventFrame,trackButtons:eventTracks,elements:eventElements}=race;
  eventDynamics.setMode('auto');
  eventDynamics.save('arctic88',{mode:'auto',tune:setupApi.defaultTune('arctic88'),aids:setupApi.defaultAids('auto')});
  eventSelect('arctic88');
  eventTracks.find(button=>button.dataset.track==='alpine').handlers.click();
  eventDemo.setEventMode('race',false);
  let splitTicks=0, maxSplit=0, bad=false, started=false, ended=false;
  const originalStepTires=eventDynamics.stepTires;
  eventDynamics.stepTires=function(state,setup,frameData){
    if (frameData && Array.isArray(frameData.wheelGrip)) {
      const grip=frameData.wheelGrip;
      if (grip.length!==4 || !grip.every(value=>Number.isFinite(value)&&value>=0)) bad=true;
      else {
        const split=Math.abs((grip[0]+grip[1])/2-(grip[2]+grip[3])/2);
        maxSplit=Math.max(maxSplit,split);
        if (split>0.05) { splitTicks++; started=true; }
        else if (started) ended=true;
      }
    }
    return originalStepTires.call(eventDynamics,state,setup,frameData);
  };
  try {
    eventElements['.drive-ai'].handlers.click();
    let t=eventDemo.telemetry();
    for (let i=0;i<3000 && !ended && eventDemo.eventSnapshot()?.phase!=='finished';i++) {
      t=eventFrame({},10);
      if (!Number.isFinite(t.speed+t.yawRate+t.tires.forward+t.tires.right) ||
          !t.chassis.loads.every(Number.isFinite) ||
          !t.tires.usage.every(Number.isFinite)) bad=true;
    }
    assert.ok(started,'reached the Alpine ice boundary and supplied per-wheel grip');
    assert.ok(ended,'front/rear wheel grip split ends after the ice boundary');
    assert.ok(maxSplit>0.05,`front/rear wheel grip split is measurable (${maxSplit})`);
    assert.ok(splitTicks>0 && splitTicks<120,`grip split is brief (${splitTicks} ticks)`);
    assert.ok(!bad,'per-wheel grip and tire state remain finite through the split');
  } finally {
    eventDynamics.stepTires=originalStepTires;
  }
});

test('Redstone Toyota downhill landing reports a ground-relative impact near 7.46 m/s',async()=>{
  const race=await import('./race-fixture.mjs?events&circuits&akinaPass&soloLine');
  const {demo:eventDemo,dynamics:eventDynamics,select:eventSelect,frame:eventFrame,trackButtons:eventTracks,elements:eventElements}=race;
  eventDynamics.setMode('auto');
  eventDynamics.save('toyota',{mode:'auto',tune:setupApi.defaultTune('toyota'),aids:setupApi.defaultAids('auto')});
  eventSelect('toyota');
  eventTracks.find(button=>button.dataset.track==='redstone').handlers.click();
  eventDemo.setEventMode('race',false);
  let landingImpact=0, sawAir=false, landed=false;
  const originalStepChassis=eventDynamics.stepChassis;
  eventDynamics.stepChassis=function(state,setup,frameData){
    if (frameData && Number.isFinite(frameData.impact) && frameData.impact>0) landingImpact=frameData.impact;
    return originalStepChassis.call(eventDynamics,state,setup,frameData);
  };
  try {
    eventElements['.drive-ai'].handlers.click();
    let t=eventDemo.telemetry();
    for (let i=0;i<2500 && eventDemo.eventSnapshot()?.phase!=='finished';i++) {
      t=eventFrame({},10);
      if (t.airborne) sawAir=true;
      else if (sawAir) { landed=true; break; }
    }
    assert.ok(sawAir && landed,'Redstone Toyota jump leaves the ground and lands');
    assert.ok(landingImpact>5 && landingImpact<10,
      `downhill landing impact is ground-relative (${landingImpact.toFixed(2)} m/s)`);
    assert.ok(Number.isFinite(t.speed+t.chassis.heave),'landing state remains finite');
  } finally {
    eventDynamics.stepChassis=originalStepChassis;
  }
});

test('fresh track spawn is grounded with no landing slam on startup',()=>{
  for (const id of ['figure','akina','irohazaka']) {
    trackButtons.find(b=>b.dataset.track===id).handlers.click();
    let t=frame({},60);
    assert.equal(t.airborne,false,`${id} should not spawn airborne`);
    let worstHeave=0;
    for (let i=0;i<60;i++) {
      t=frame({},60);
      worstHeave=Math.min(worstHeave,t.heaveVelocity);
      assert.equal(t.airborne,false,`${id} should stay grounded at rest`);
    }
    assert.ok(worstHeave>-2,`${id} startup heave should not slam: ${worstHeave}`);
  }
});
