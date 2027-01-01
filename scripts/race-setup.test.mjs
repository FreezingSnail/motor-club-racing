import assert from 'node:assert/strict';
import test from 'node:test';
import { handlingProfile } from './race-fixture.mjs';
import { surfaceForTrack } from '../src/drift-assist.js';
import { courses as mountainCourses } from '../src/circuits-mountain.js';
import {
  TUNE_FIELDS, GEAR_BOUNDS, TUNE_COMPOUNDS, AID_KEYS,
  defaultTune, tunePreset, sanitizeTune, defaultAids, sanitizeAids,
  buildSetup, surfaceFactors, setupKey,
} from '../src/race-setup.js';

// Frozen representative handling profiles (same units/fields as handlingProfile).
const P={
  mbattack:Object.freeze({muFront:3.15,muRear:3.08,drag:.001432,brakeForce:12.2,engineForce:9.6,frontPower:1,wheelbase:2.15,rearAxle:1.3545,frontAxle:.7955,cgHeight:.28}),
  nsorchid:Object.freeze({muFront:2.65,muRear:2.25,drag:.0011,brakeForce:11.4,engineForce:10.2,frontPower:0,wheelbase:2.466,rearAxle:1.28232,frontAxle:1.18368,cgHeight:.36}),
  toyota:Object.freeze({muFront:2.15,muRear:2.32,drag:.0013,brakeForce:9.25,engineForce:8.15,frontPower:.48,wheelbase:2.236,rearAxle:1.20744,frontAxle:1.02856,cgHeight:.61}),
  lotus:Object.freeze({muFront:2.32,muRear:2.58,drag:.0009,brakeForce:11.2,engineForce:9.8,frontPower:0,wheelbase:2.46,rearAxle:1.0578,frontAxle:1.4022,cgHeight:.48}),
  arctic88:Object.freeze({muFront:2.36,muRear:2.5,drag:.001,brakeForce:10.7,engineForce:9.1,frontPower:.56,wheelbase:2.43,rearAxle:1.3608,frontAxle:1.0692,cgHeight:.48}),
};
const IDS=['mbattack','nsorchid','toyota','lotus','arctic88'];
const TUNE_SCALARS=['spring','bump','rebound','bars','balance','ride','camber','toe','frontAero','rearAero','diff','coast','finalDrive','turbo','brakeBias','pressure','psi'];
const TUNE_ALL=['spring','bump','rebound','bars','balance','ride','camber','toe',
  'frontAero','rearAero','diff','coast','finalDrive','turbo','gears','brakeBias','pressure','compound','psi'];
const near=(a,b,tol=1e-9,msg='')=>assert.ok(Math.abs(a-b)<=tol,`${msg} ${a} != ${b} (tol ${tol})`);
const setupFor=(id,preset='factory',aids=defaultAids())=>buildSetup(id,P[id],tunePreset(id,preset),aids);
const effective=(setup,surface)=>{
  const factors=surfaceFactors(setup,surface);
  return {grip:(setup.muFront+setup.muRear)/2*factors.grip,rolling:factors.rolling};
};

test('TUNE_FIELDS exposes every numeric scalar control with shared bounds',()=>{
  assert.equal(TUNE_FIELDS.length,17);
  assert.deepEqual(TUNE_FIELDS.map(f=>f.key).sort(),[...TUNE_SCALARS].sort());
  const tuneKeys=Object.keys(defaultTune('mbattack')).sort();
  const numericScalarKeys=tuneKeys.filter(k=>typeof defaultTune('mbattack')[k]==='number').sort();
  assert.deepEqual(TUNE_FIELDS.map(f=>f.key).sort(),numericScalarKeys);
  for (const field of TUNE_FIELDS) {
    assert.deepEqual(Object.keys(field).sort(),['group','hint','key','label','max','min','step','unit'].sort());
    assert.ok(field.min<field.max);
    assert.ok(field.step>0);
    for (const text of [field.label,field.group,field.unit,field.hint]) assert.equal(typeof text,'string');
    assert.ok(field.hint.length>0 && field.label.length>0);
    assert.ok(!/[;:]/.test(field.hint),field.key+' hint uses natural prose');
    assert.ok(!/[;:]/.test(field.label),field.key+' label uses natural prose');
  }
  assert.deepEqual({...GEAR_BOUNDS},{min:.9,max:1.1,step:.01});
  assert.deepEqual([...TUNE_COMPOUNDS],['slick','road','gravel','snow']);
});

test('defaultTune returns fresh, complete, in-bounds factory controls for every car',()=>{
  const fieldByKey=Object.fromEntries(TUNE_FIELDS.map(f=>[f.key,f]));
  for (const id of IDS) {
    const tune=defaultTune(id);
    assert.deepEqual(Object.keys(tune),TUNE_ALL,id+' keys');
    assert.equal(tune.gears.length,6);
    assert.ok(TUNE_COMPOUNDS.includes(tune.compound));
    for (const key of TUNE_SCALARS) {
      const f=fieldByKey[key];
      assert.ok(Number.isFinite(tune[key]),`${id}.${key} finite`);
      assert.ok(tune[key]>=f.min && tune[key]<=f.max,`${id}.${key} in bounds`);
    }
    for (const gear of tune.gears) assert.ok(gear>=GEAR_BOUNDS.min && gear<=GEAR_BOUNDS.max);
    const again=defaultTune(id);
    assert.deepEqual(tune,again);
    assert.notEqual(tune,again);
    tune.gears[0]=.95;
    assert.equal(defaultTune(id).gears[0],1,id+' gears copied');
  }
  const unknown=defaultTune('not-a-race-car');
  assert.deepEqual(Object.keys(unknown),TUNE_ALL);
  assert.ok(TUNE_COMPOUNDS.includes(unknown.compound));
});

test('sanitizeTune strips junk, clamps bounds, bounds arrays and keeps defaults',()=>{
  const fallback=defaultTune('mbattack');
  assert.deepEqual(sanitizeTune('mbattack',null),fallback);
  assert.deepEqual(sanitizeTune('mbattack',undefined),fallback);
  assert.deepEqual(sanitizeTune('mbattack',[]),fallback);
  assert.deepEqual(sanitizeTune('mbattack','oops'),fallback);
  const dirty={
    spring:Infinity,bump:null,rebound:'not-a-number',bars:99,balance:-10,ride:NaN,
    camber:-99,toe:99,frontAero:-1,rearAero:99,diff:'0.4',coast:'',finalDrive:{},
    gears:[.5,2,'1.05',null,NaN,1.1,1.2,1.3],brakeBias:true,pressure:'1.2',compound:'SNOW',psi:999,
    extra:'ignored',
  };
  const out=sanitizeTune('mbattack',dirty);
  assert.deepEqual(Object.keys(out),TUNE_ALL);
  assert.equal(out.extra,undefined);
  const fieldByKey=Object.fromEntries(TUNE_FIELDS.map(f=>[f.key,f]));
  assert.equal(out.spring,fallback.spring);
  assert.equal(out.bump,fallback.bump);
  assert.equal(out.rebound,fallback.rebound);
  assert.equal(out.bars,fieldByKey.bars.max);
  assert.equal(out.balance,fieldByKey.balance.min);
  assert.equal(out.ride,fallback.ride);
  assert.equal(out.camber,fieldByKey.camber.min);
  assert.equal(out.toe,fieldByKey.toe.max);
  assert.equal(out.frontAero,fieldByKey.frontAero.min);
  assert.equal(out.rearAero,fieldByKey.rearAero.max);
  assert.equal(out.diff,.4);
  assert.equal(out.coast,fallback.coast);
  assert.equal(out.finalDrive,fallback.finalDrive);
  assert.equal(out.brakeBias,fallback.brakeBias);
  assert.equal(out.pressure,1.2);
  assert.equal(out.compound,'snow');
  assert.equal(out.psi,fieldByKey.psi.max);
  assert.equal(out.gears.length,6);
  assert.deepEqual(out.gears,[.9,1.1,1.05,fallback.gears[3],fallback.gears[4],1.1]);
  for (const g of out.gears) assert.ok(g>=.9 && g<=1.1);
  // Every scalar accepts its own min/max through clamping.
  const minRaw=Object.fromEntries(TUNE_SCALARS.map(k=>[k,-1e6]));
  const maxRaw=Object.fromEntries(TUNE_SCALARS.map(k=>[k,1e6]));
  const minOut=sanitizeTune('mbattack',minRaw), maxOut=sanitizeTune('mbattack',maxRaw);
  for (const key of TUNE_SCALARS) {
    assert.equal(minOut[key],fieldByKey[key].min,key+' min');
    assert.equal(maxOut[key],fieldByKey[key].max,key+' max');
  }
  for (const malformed of [null,{},'123',true,Infinity,NaN]) {
    assert.deepEqual(sanitizeTune('mbattack',{gears:malformed}).gears,fallback.gears);
  }
  assert.deepEqual(sanitizeTune('mbattack',{gears:[1,2]}).gears,[1,1.1,1,1,1,1]);
  assert.deepEqual(sanitizeTune('mbattack',{gears:[1.02]}).gears,[1.02,1,1,1,1,1]);
  assert.equal(sanitizeTune('mbattack',{compound:'tarmac'}).compound,fallback.compound);
  // Input object is not mutated.
  const raw=Object.freeze({spring:1.3,gears:Object.freeze([1.05,1,1,1,1,1]),compound:'road'});
  const copy=structuredClone(raw);
  sanitizeTune('mbattack',raw);
  assert.deepEqual(raw,copy);
  // Idempotent and default is a fixed point.
  assert.deepEqual(sanitizeTune('mbattack',out),out);
  assert.deepEqual(sanitizeTune('mbattack',fallback),fallback);
});

test('assist modes map automatically and sanitize independently',()=>{
  const sport=defaultAids();
  assert.deepEqual(sport,{abs:true,traction:true,stability:true,steering:true,counter:true,drift:true,momentum:true,automatic:true});
  assert.deepEqual(defaultAids('auto'),sport);
  assert.deepEqual(defaultAids('drift'),Object.fromEntries(AID_KEYS.map(k=>[k,true])));
  assert.deepEqual(defaultAids('minimal'),Object.fromEntries(AID_KEYS.map(k=>[k,false])));
  // Sport and Arcade carry the same booleans. Driver event gating separates them.
  assert.deepEqual(defaultAids('auto'),defaultAids('drift'));
  assert.notEqual(defaultAids('auto'),defaultAids('drift'),'distinct objects');
  assert.deepEqual(defaultAids('unknown-mode'),sport);
  assert.notEqual(defaultAids(),defaultAids(),'fresh objects');
  assert.deepEqual([...AID_KEYS].sort(),['abs','automatic','counter','drift','momentum','stability','steering','traction']);
  assert.deepEqual(sanitizeAids(null),sport);
  assert.deepEqual(sanitizeAids({abs:false,drift:'yes',momentum:!sport.momentum,extra:true}),
    {...sport,abs:false,momentum:!sport.momentum});
  const isolated=sanitizeAids({abs:false,drift:false,steering:false});
  assert.equal(isolated.drift,false);
  assert.equal(isolated.counter,true);
  assert.equal(Object.keys(isolated).includes('extra'),false);
  assert.deepEqual(defaultAids(),sport);
});

test('presets produce distinct real setup changes and vehicle identities',()=>{
  const names=['factory','attack','drift','rally'];
  const keys=new Set();
  for (const id of IDS) {
    const factory=setupFor(id,'factory');
    assert.deepEqual(defaultTune(id),tunePreset(id,'factory'));
    assert.deepEqual(tunePreset(id,'unknown'),tunePreset(id,'factory'));
    for (const name of names) {
      const setup=setupFor(id,name);
      const key=setupKey(setup);
      assert.ok(/^[0-9a-f]{8}$/.test(key));
      keys.add(key);
      assert.equal(key,setupKey({id,tune:setup.tune,aids:setup.aids}));
      if (name==='factory') continue;
      assert.notEqual(JSON.stringify(setup.tune),JSON.stringify(factory.tune),`${id} ${name} differs`);
    }
    const attack=setupFor(id,'attack'), drift=setupFor(id,'drift'), rally=setupFor(id,'rally');
    assert.ok(attack.frequency>factory.frequency,id+' attack stiffer');
    assert.ok(attack.rollGradient<factory.rollGradient,id+' attack less roll');
    assert.ok(attack.tune.ride<factory.tune.ride,id+' attack lower');
    assert.ok(attack.tune.psi>factory.tune.psi,id+' attack higher pressure');
    assert.ok(attack.braking>factory.braking,id+' attack more brake demand');
    assert.ok(drift.tune.balance<factory.tune.balance,id+' drift rear-biased balance');
    assert.ok(drift.tune.diff>=factory.tune.diff && drift.tune.coast>=factory.tune.coast,id+' drift locked diff');
    assert.ok(rally.frequency<factory.frequency,id+' rally softer');
    assert.ok(rally.rollGradient>factory.rollGradient,id+' rally more roll');
    assert.ok(rally.tune.ride>factory.tune.ride,id+' rally higher ride');
    assert.ok(rally.tune.frontAero<factory.tune.frontAero,id+' rally less aero');
    if (id==='arctic88') {
      for (const p of [factory,attack,drift,rally]) assert.equal(p.tune.compound,'snow');
    } else {
      assert.notEqual(attack.tune.compound,rally.tune.compound,id+' compound split');
    }
  }
  assert.equal(keys.size,IDS.length*names.length,'all setup keys unique');
  assert.equal(tunePreset('arctic88','factory').compound,'snow');
  assert.equal(tunePreset('arctic88','rally').compound,'snow');
  const lotusRally=setupFor('lotus','rally'), toyotaRally=setupFor('toyota','rally');
  assert.ok(lotusRally.frequency>toyotaRally.frequency,'rally Lotus more agile frequency');
  assert.ok(lotusRally.rollGradient<toyotaRally.rollGradient,'rally Lotus flatter roll');
  assert.ok(toyotaRally.travel>lotusRally.travel*2,'Toyota long travel');
  assert.ok(toyotaRally.tune.bump<1 && toyotaRally.tune.rebound<1,'Toyota long-travel damping');
  const allTravel=Object.fromEntries(IDS.map(id=>[id,setupFor(id,'factory').travel]));
  assert.equal(Math.max(...Object.values(allTravel)),allTravel.toyota);
});

test('buildSetup matches the mbattack factory reference and preserves P',()=>{
  const tune=defaultTune('mbattack');
  assert.equal(tune.compound,'slick');
  assert.equal(tune.gears.length,6);
  const setup=buildSetup('mbattack',P.mbattack,tune,defaultAids());
  assert.equal(setup.id,'mbattack');
  assert.equal(setup.P,P.mbattack);
  assert.deepEqual(Object.keys(setup).sort(),
    ['P','aids','braking','drag','frequency','halfTrack','id','muFront','muRear','rollGradient','travel','tune'].sort());
  near(setup.frequency,2.7,.02,'frequency');
  near(setup.rollGradient,.55,.01,'rollGradient');
  near(setup.halfTrack,.805,1e-12,'halfTrack');
  near(setup.tune.frontAero+setup.tune.rearAero,.32,1e-9,'aero total');
  near(setup.tune.frontAero/(setup.tune.frontAero+setup.tune.rearAero),.6,1e-9,'aero front share');
  near(setup.muFront,2.04,.02,'muFront');
  near(setup.muRear,2.0,.02,'muRear');
  near(setup.drag-P.mbattack.drag,.0002,.00003,'drag delta');
  near(setup.braking,P.mbattack.brakeForce*setup.tune.pressure,1e-9,'braking');
  assert.ok(setup.tune.diff>0 && setup.tune.diff<1,'moderate FWD diff');
  assert.ok(setup.tune.brakeBias>.5 && setup.tune.brakeBias<.75,'front brake bias');
  assert.equal(P.mbattack.muFront,3.15,'P unchanged');
});

test('all five cars keep distinct reference geometry and grip identities',()=>{
  const tracks={mbattack:.805,nsorchid:.845,toyota:.99,lotus:.933,arctic88:.795};
  for (const id of IDS) {
    const setup=setupFor(id,'factory');
    near(setup.halfTrack,tracks[id],1e-12,id+' halfTrack');
    for (const key of ['frequency','rollGradient','travel','muFront','muRear','drag','braking']) {
      assert.ok(Number.isFinite(setup[key]) && setup[key]>0,`${id}.${key}`);
    }
    assert.ok(setup.muFront>0 && setup.muRear>0);
  }
  const xt=setupFor('nsorchid','factory');
  near(xt.muFront,1.85,.12,'XT road front grip');
  near(xt.muRear,1.65,.10,'XT road rear grip');
  assert.ok(xt.muFront>xt.muRear,'XT broad RWD drift balance');
  assert.ok(xt.muFront>1.75 && xt.muRear>1.52,'XT competitive road pace');
  assert.equal(xt.tune.diff,.6);
  const xtDrift=setupFor('nsorchid','drift');
  assert.ok(xtDrift.tune.balance<xt.tune.balance);
  assert.ok(xtDrift.tune.diff>xt.tune.diff);
});

test('buildSetup follows tune parameters and sanitizes inputs',()=>{
  const base=setupFor('mbattack','factory');
  assert.deepEqual(buildSetup('mbattack',P.mbattack,undefined,undefined),base);
  const stiff=sanitizeTune('mbattack',{...base.tune,spring:1.44,bars:1.44});
  const stiffSetup=buildSetup('mbattack',P.mbattack,stiff,base.aids);
  near(stiffSetup.frequency,base.frequency*1.44,1e-9,'frequency spring*bars');
  near(stiffSetup.rollGradient,base.rollGradient/(1.44*1.44),1e-9,'roll gradient inverse');
  const softBrake=buildSetup('mbattack',P.mbattack,{...base.tune,pressure:.75},base.aids);
  near(softBrake.braking,P.mbattack.brakeForce*.75,1e-9);
  near(base.braking/softBrake.braking,1/.75,1e-9);
  const moreCamber=buildSetup('mbattack',P.mbattack,{...base.tune,camber:-2.5},base.aids);
  assert.ok(moreCamber.muFront>base.muFront && moreCamber.muRear>base.muRear,'camber adds dry grip');
  const lowPsi=buildSetup('mbattack',P.mbattack,{...base.tune,psi:24},base.aids);
  assert.ok(lowPsi.muFront<base.muFront,'underinflation loses peak dry grip');
  const aero=buildSetup('mbattack',P.mbattack,{...base.tune,frontAero:.36,rearAero:.44},base.aids);
  assert.ok(aero.drag>base.drag,'aero adds drag');
  near(aero.drag-P.mbattack.drag,(.36+.44)*.000625,1e-9);
  const gravel=buildSetup('mbattack',P.mbattack,{...base.tune,compound:'gravel'},base.aids);
  assert.ok(gravel.drag>base.drag,'gravel tire adds drag');
  assert.ok(gravel.muFront<base.muFront,'gravel compound lower dry grip');
  // Sanitized tune and aids are copied, and aids.drift passes through.
  const rawTune={...base.tune,gears:[1.5]};
  const rawAids={...defaultAids(),drift:false,momentum:!defaultAids().momentum};
  const setup=buildSetup('mbattack',P.mbattack,rawTune,rawAids);
  assert.equal(setup.tune.gears.length,6);
  assert.equal(setup.tune.gears[0],1.1);
  assert.equal(setup.aids.drift,false);
  assert.equal(setup.aids.momentum,rawAids.momentum);
  assert.notEqual(setup.tune,rawTune);
  assert.notEqual(rawTune.gears,setup.tune.gears);
  // Unknown id and missing P degrade safely to finite generic values.
  const fallback=buildSetup('unknown-id',undefined,{spring:2},{});
  assert.equal(fallback.id,'unknown-id');
  assert.ok(fallback.halfTrack>.68 && fallback.halfTrack<.98);
  for (const key of ['frequency','rollGradient','travel','muFront','muRear','drag','braking']) {
    assert.ok(Number.isFinite(fallback[key]) && fallback[key]>0,key);
  }
});

test('surfaceFactors keeps loose worse than asphalt, includes surface.grip once, and specializes tires',()=>{
  const setupForCompound=(id,compound,preset='factory')=>{
    const s=setupFor(id,preset);
    return buildSetup(id,P[id],{...s.tune,compound},s.aids);
  };
  const dry={name:'asphalt',grip:1,rolling:0};
  const road=setupForCompound('mbattack','road');
  assert.deepEqual(surfaceFactors(road,dry),{grip:1,rolling:1});
  assert.deepEqual(surfaceFactors(road,null),{grip:1,rolling:1});
  assert.deepEqual(surfaceFactors(road,{name:'asphalt',grip:NaN}),{grip:1,rolling:1});
  near(surfaceFactors(road,{name:'asphalt',grip:.8}).grip,.8,1e-12,'surface.grip once');
  // surface.rolling is handled elsewhere as base drag; it must not leak in.
  const surfaceRollingA=surfaceFactors(road,{name:'loose-sand',grip:.78,rolling:0});
  const surfaceRollingB=surfaceFactors(road,{name:'loose-sand',grip:.78,rolling:.35});
  assert.deepEqual(surfaceRollingA,surfaceRollingB);
  assert.ok(surfaceRollingA.rolling>1,'loose adds tire rolling');
  const names=[
    ['packed-dirt',.96],['loose-sand',.78],['deep-sand',.62],
    ['gravel',.91],['loose-gravel',.82],['snow',.58],['ice',.32],
  ];
  const untouchedRolling={
    slick:{packed:1.12,loose:1.45,deep:1.85},
    road:{packed:1.08,loose:1.32,deep:1.65},
    gravel:{packed:1.02,loose:1.08,deep:1.28},
    snow:{packed:1.05,loose:1.18,deep:1.42},
  };
  for (const compound of TUNE_COMPOUNDS) {
    const setup=setupForCompound('mbattack',compound);
    const dryGrip=surfaceFactors(setup,dry).grip;
    for (const [name,grip] of names) {
      const f=surfaceFactors(setup,{name,grip});
      assert.ok(f.grip>0 && f.grip<dryGrip,`${compound} ${name} worse than asphalt`);
      if (name==='snow' || name==='ice') {
        assert.ok(f.rolling>=.42 && f.rolling<=.48,`${compound} ${name} smooth winter rolling`);
      } else {
        assert.ok(f.rolling>=1,`${compound} ${name} rolling multiplier`);
      }
    }
    for (const [name,grip] of [['packed-dirt',.96],['loose-sand',.78],['deep-sand',.62],['gravel',.91],['loose-gravel',.82]]) {
      const category=name.includes('loose')?'loose':name.includes('deep')?'deep':'packed';
      near(surfaceFactors(setup,{name,grip}).rolling,untouchedRolling[compound][category],1e-12,`${compound} ${name} untouched rolling`);
    }
  }
  assert.equal(surfaceFactors(road,{name:'snow',grip:0}).grip,0,'zero surface grip stays zero');
  assert.equal(surfaceFactors(road,{name:'ice',grip:0}).grip,0,'zero ice grip stays zero');
  assert.equal(effective(setupForCompound('mbattack','slick'),{name:'ice',grip:0}).grip,0);
  for (const [name,grip] of [['packed-dirt',.96],['loose-sand',.78],['deep-sand',.62],['gravel',.91],['loose-gravel',.82]]) {
    const slickSetup=setupForCompound('nsorchid','slick'), gravelSetup=setupForCompound('mbattack','gravel');
    const snowSetup=setupForCompound('arctic88','snow'), roadSetup=setupForCompound('lotus','road');
    const surface={name,grip};
    const slick=effective(slickSetup,surface), gravel=effective(gravelSetup,surface);
    const snow=effective(snowSetup,surface), roadTire=effective(roadSetup,surface);
    assert.ok(gravel.grip>roadTire.grip && roadTire.grip>slick.grip,`${name} effective compound order`);
    assert.ok(gravel.rolling<roadTire.rolling && roadTire.rolling<slick.rolling,`${name} rolling order`);
    assert.ok(gravel.grip>=snow.grip,`${name} gravel beats snow tire`);
  }
  const SURF=(surface)=>({
    snow:effective(setupForCompound('arctic88','snow'),surface),
    slick:effective(setupForCompound('nsorchid','slick'),surface),
    gravel:effective(setupForCompound('toyota','gravel'),surface),
  });
  const snowF=SURF({name:'snow',grip:.58});
  const iceI=SURF({name:'ice',grip:.32});
  assert.ok(snowF.snow.grip>snowF.gravel.grip && snowF.gravel.grip>snowF.slick.grip,'snow compound best on snow');
  assert.ok(iceI.snow.grip>iceI.gravel.grip && iceI.gravel.grip>iceI.slick.grip,'snow compound best on ice');
  // AWD rally car on snow tires beats a RWD tarmac car on slicks in snow.
  const arcticRally=setupFor('arctic88','rally');
  const xtFactory=setupFor('nsorchid','factory');
  assert.ok(effective(arcticRally,{name:'snow',grip:.58}).grip >
    effective(xtFactory,{name:'snow',grip:.58}).grip,'AWD/snow specialist beats slicks');
  // Legacy sand multipliers in P are ignored; only surface.grip and tune matter.
  const legacy=buildSetup('mbattack',{...P.mbattack,sandGrip:99,sandTraction:99,sandRolling:99},road.tune,road.aids);
  assert.deepEqual(surfaceFactors(legacy,{name:'gravel',grip:.91}),surfaceFactors(road,{name:'gravel',grip:.91}));
  // kind is accepted when name is absent; malformed surfaces fall back to asphalt.
  assert.deepEqual(surfaceFactors(road,{kind:'snow',grip:.58}),surfaceFactors(road,{name:'snow',grip:.58}));
  assert.deepEqual(surfaceFactors(road,{name:42,grip:-5}),{grip:1,rolling:1});
});

test('actual profiles and tracks meet effective loose and snow grip targets',()=>{
  const actual={};
  for (const id of IDS) actual[id]=handlingProfile(id);
  const build=(id,tune=defaultTune(id))=>buildSetup(id,actual[id],tune,defaultAids());
  const mb=build('mbattack'), toyota=build('toyota'), arctic=build('arctic88');
  near(mb.muFront,2.04,.02,'actual mbattack dry front');
  near(mb.muRear,2.0,.02,'actual mbattack dry rear');

  const dakar={style:'dakar',halfWidth:14}, gravelTrack={style:'gravel',halfWidth:12};
  const packedSurface=surfaceForTrack(dakar,0,0), gravelSurface=surfaceForTrack(gravelTrack,0,0);
  assert.equal(packedSurface.name,'packed-dirt');
  assert.equal(gravelSurface.name,'gravel');
  const mbPacked=effective(mb,packedSurface).grip, mbGravel=effective(mb,gravelSurface).grip;
  const toyPacked=effective(toyota,packedSurface).grip, toyGravel=effective(toyota,gravelSurface).grip;
  assert.ok(mbPacked>=.8 && mbPacked<=.95,`slick packed ${mbPacked}`);
  assert.ok(mbGravel>=.75 && mbGravel<=.85,`slick gravel ${mbGravel}`);
  assert.ok(toyPacked>=1.05 && toyPacked<=1.15,`Toyota packed ${toyPacked}`);
  assert.ok(toyGravel>=1.05 && toyGravel<=1.15,`Toyota gravel ${toyGravel}`);
  assert.ok(mbPacked<toyPacked*.85,'slick Voltage is not better than Toyota on packed dirt');
  assert.ok(mbGravel<toyGravel*.85,'slick Voltage is not better than Toyota on gravel');

  const snowTrack={style:'snow',halfWidth:12,iceZones:[[.6,.8]]};
  const snowSurface=surfaceForTrack(snowTrack,0,.1), iceSurface=surfaceForTrack(snowTrack,0,.7);
  assert.equal(snowSurface.name,'snow');
  assert.equal(iceSurface.name,'ice');
  const arcticSnow=effective(arctic,snowSurface).grip, arcticIce=effective(arctic,iceSurface).grip;
  const mbSnow=effective(mb,snowSurface).grip, mbIce=effective(mb,iceSurface).grip;
  assert.ok(arcticSnow>=.63 && arcticSnow<=.67,`Arctic snow ${arcticSnow}`);
  assert.ok(arcticIce>=.32 && arcticIce<=.36,`Arctic ice ${arcticIce}`);
  assert.ok(mbSnow>=.39 && mbSnow<=.42,`slick snow ${mbSnow}`);
  assert.ok(mbIce>=.21 && mbIce<=.23,`slick ice ${mbIce}`);
  assert.ok(arcticSnow>mbSnow*1.5,'Arctic stands out on snow');
  assert.ok(arcticIce>mbIce*1.4,'Arctic stands out on ice');
  // Compact snow and ice targets after surface.grip and both axle mu.
  const winterTargets=[['slick',.405,.22],['road',.45,.24],['gravel',.49,.27],['snow',.65,.34]];
  for (const [compound,snowTarget,iceTarget] of winterTargets) {
    const winter=buildSetup('mbattack',actual.mbattack,{...mb.tune,compound},defaultAids());
    near(effective(winter,snowSurface).grip,snowTarget,.006,`${compound} compact snow target`);
    near(effective(winter,iceSurface).grip,iceTarget,.006,`${compound} ice target`);
    const snowRolling=surfaceFactors(winter,snowSurface).rolling;
    const iceRolling=surfaceFactors(winter,iceSurface).rolling;
    assert.ok(snowRolling>=.42 && snowRolling<=.48,`${compound} snow rolling ${snowRolling}`);
    assert.ok(iceRolling>=.42 && iceRolling<=.48,`${compound} ice rolling ${iceRolling}`);
  }
  // Targeted icy Alpine check at routeIndex 600 in the RWD XT.
  const alpineIce=surfaceForTrack({...mountainCourses.alpine,style:'snow'},0,600/mountainCourses.alpine.segments);
  assert.equal(alpineIce.name,'ice');
  const xtSetup=buildSetup('nsorchid',handlingProfile('nsorchid'),defaultTune('nsorchid'),defaultAids());
  const xtAlpineIce=effective(xtSetup,alpineIce).grip;
  assert.ok(xtAlpineIce>=.21,`XT icy Alpine effective grip ${xtAlpineIce}`);

  // Same car, same surfaces: gravel objectively beats dirt on packed dirt.
  const mbAsphalt=mb;
  const onboard=(tune)=>buildSetup('mbattack',actual.mbattack,{...mbAsphalt.tune,...tune},defaultAids());
  const slick=onboard({compound:'slick'}), road=onboard({compound:'road'});
  const gravelTire=onboard({compound:'gravel'}), snowTire=onboard({compound:'snow'});
  assert.ok(effective(gravelTire,packedSurface).grip>effective(road,packedSurface).grip);
  assert.ok(effective(road,packedSurface).grip>effective(slick,packedSurface).grip);
  assert.ok(effective(snowTire,iceSurface).grip>effective(gravelTire,iceSurface).grip);
  assert.ok(effective(gravelTire,iceSurface).grip>effective(road,iceSurface).grip);
  assert.ok(effective(road,iceSurface).grip>effective(slick,iceSurface).grip);
  // Snow tires help ice objectively on the same car.
  assert.ok(surfaceFactors(snowTire,iceSurface).grip>surfaceFactors(gravelTire,iceSurface).grip);
  assert.ok(surfaceFactors(gravelTire,iceSurface).grip>surfaceFactors(slick,iceSurface).grip);
});

test('loose effective grip removes inherited dry-mu differences for the same tire',()=>{
  const actual={mbattack:handlingProfile('mbattack'),toyota:handlingProfile('toyota')};
  const mb=buildSetup('mbattack',actual.mbattack,defaultTune('mbattack'),defaultAids());
  const toyota=buildSetup('toyota',actual.toyota,defaultTune('toyota'),defaultAids());
  const mbGravelTire=buildSetup('mbattack',actual.mbattack,{...mb.tune,compound:'gravel'},defaultAids());
  const toyotaSamePsi=buildSetup('toyota',actual.toyota,{...toyota.tune,psi:mbGravelTire.tune.psi},defaultAids());
  const dakar={style:'dakar',halfWidth:14}, gravelTrack={style:'gravel',halfWidth:12};
  const packedSurface=surfaceForTrack(dakar,0,0), gravelSurface=surfaceForTrack(gravelTrack,0,0);
  const mbAvgMu=(mbGravelTire.muFront+mbGravelTire.muRear)/2;
  const toyAvgMu=(toyotaSamePsi.muFront+toyotaSamePsi.muRear)/2;
  assert.ok(mbAvgMu>toyAvgMu*1.25,'dry mu still carries inherited difference');
  for (const surface of [packedSurface,gravelSurface]) {
    near(effective(mbGravelTire,surface).grip,effective(toyotaSamePsi,surface).grip,1e-9,'same gravel tire and pressure on different chassis');
    near(surfaceFactors(mbGravelTire,surface).grip*mbAvgMu,
      surfaceFactors(toyotaSamePsi,surface).grip*toyAvgMu,1e-9,'effective force normalized');
  }
  // The slick Mighty Boy cannot carry its tarmac mu onto packed dirt or ice.
  const snowTrack={style:'snow',halfWidth:12,iceZones:[[.6,.8]]};
  const iceSurface=surfaceForTrack(snowTrack,0,.7);
  const toyIce=effective(toyota,iceSurface).grip;
  assert.ok(effective(mb,packedSurface).grip<effective(toyota,packedSurface).grip);
  assert.ok(effective(mb,iceSurface).grip<toyIce*2.2);
});

test('tire pressure keeps a bounded loose and winter grip window',()=>{
  const actual={toyota:handlingProfile('toyota'),arctic88:handlingProfile('arctic88'),mbattack:handlingProfile('mbattack'),nsorchid:handlingProfile('nsorchid')};
  const withPsi=(id,base,psi)=>buildSetup(id,actual[id],{...base.tune,psi},defaultAids());
  const toyota=buildSetup('toyota',actual.toyota,defaultTune('toyota'),defaultAids());
  const dakar={style:'dakar',halfWidth:14}, gravelTrack={style:'gravel',halfWidth:12};
  const snowTrack={style:'snow',halfWidth:12,iceZones:[[.6,.8]]};
  const packedSurface=surfaceForTrack(dakar,0,0), gravelSurface=surfaceForTrack(gravelTrack,0,0);
  const snowSurface=surfaceForTrack(snowTrack,0,.1), iceSurface=surfaceForTrack(snowTrack,0,.7);
  const toy={
    20:withPsi('toyota',toyota,20),
    30:withPsi('toyota',toyota,30),
    42:withPsi('toyota',toyota,42),
  };
  const frontEff=(setup,surface)=>setup.muFront*surfaceFactors(setup,surface).grip;
  for (const surface of [packedSurface,gravelSurface]) {
    const e20=effective(toy[20],surface).grip, e30=effective(toy[30],surface).grip, e42=effective(toy[42],surface).grip;
    assert.ok(e30>e20+.03,`Toyota psi30 beats psi20 on ${surface.name}`);
    assert.ok(e30>e42+.03,`Toyota psi30 beats psi42 on ${surface.name}`);
    assert.ok(e20>=e30*.88 && e42>=e30*.88,'loose pressure window stays bounded');
    assert.ok(e42<e20,'over-isolated pressure loses more than soft pressure');
    assert.ok(frontEff(toy[30],surface)-frontEff(toy[20],surface)>.02,'front effective mu responds to psi');
    assert.ok(frontEff(toy[30],surface)-frontEff(toy[42],surface)>.02,'front effective mu responds to high psi');
  }
  // Ice responds meaningfully to psi as well, on slick and snow tires.
  const mb=buildSetup('mbattack',actual.mbattack,defaultTune('mbattack'),defaultAids());
  const mb20=withPsi('mbattack',mb,20), mb30=withPsi('mbattack',mb,30), mb42=withPsi('mbattack',mb,42);
  const mbIce20=effective(mb20,iceSurface).grip, mbIce30=effective(mb30,iceSurface).grip, mbIce42=effective(mb42,iceSurface).grip;
  assert.ok(mbIce30-mbIce20>.008,'ice effective grip changes with psi');
  assert.ok(mbIce30-mbIce42>.008,'ice effective grip responds to high psi');
  assert.ok(frontEff(mb30,iceSurface)>frontEff(mb20,iceSurface)+.008,'front icy mu responds to psi');

  const arctic=buildSetup('arctic88',actual.arctic88,defaultTune('arctic88'),defaultAids());
  const arc20=withPsi('arctic88',arctic,20), arc30=withPsi('arctic88',arctic,30), arc42=withPsi('arctic88',arctic,42);
  for (const surface of [snowSurface,iceSurface]) {
    const e20=effective(arc20,surface).grip, e30=effective(arc30,surface).grip, e42=effective(arc42,surface).grip;
    assert.ok(e30>e20+.01,`Arctic psi30 beats psi20 on ${surface.name}`);
    assert.ok(e30>e42+.01,`Arctic psi30 beats psi42 on ${surface.name}`);
    assert.ok(e20>=e30*.88 && e42>=e30*.88,'snow pressure window stays bounded');
  }
  // Dry asphalt behavior stays untouched. Only loose/winter surfaces get the window.
  for (const setup of [mb20,mb30,mb42]) {
    assert.deepEqual(surfaceFactors(setup,{name:'asphalt',grip:1}),{grip:1,rolling:1});
  }
  const mb36=withPsi('mbattack',mb,36);
  assert.ok(mb30.muFront>mb20.muFront && mb36.muFront>mb30.muFront && mb36.muFront>mb42.muFront,'dry pressure curve preserved');
  // Icy Alpine effective grip for the factory XT stays above .21g nominal.
  const alpineIce=surfaceForTrack({...mountainCourses.alpine,style:'snow'},0,600/mountainCourses.alpine.segments);
  const xt=buildSetup('nsorchid',actual.nsorchid,defaultTune('nsorchid'),defaultAids());
  assert.ok(effective(xt,alpineIce).grip>.21,'icy Alpine XT nominal grip');
});

test('shoulder tire factors blend continuously with surface.weights instead of dominant names',()=>{
  const actual=handlingProfile('mbattack');
  const setup=buildSetup('mbattack',actual,defaultTune('mbattack'),defaultAids());
  const tracks=[
    {style:'dakar',halfWidth:14,maxLat:34},
    {style:'gravel',halfWidth:12,maxLat:28},
  ];
  const pure={
    packed:surfaceFactors(setup,{name:'packed-dirt',grip:1,weights:{packed:1,loose:0,deep:0}}).grip,
    loose:surfaceFactors(setup,{name:'loose-sand',grip:1,weights:{packed:0,loose:1,deep:0}}).grip,
    deep:surfaceFactors(setup,{name:'deep-sand',grip:1,weights:{packed:0,loose:0,deep:1}}).grip,
  };
  const expected=(surface)=>{
    const w=surface.weights;
    return surface.grip*(w.packed*pure.packed+w.loose*pure.loose+w.deep*pure.deep);
  };
  for (const {style,halfWidth,maxLat} of tracks) {
    const track={style,halfWidth};
    let prev=null, maxStep=0;
    const names=new Set();
    for (let lat=0; lat<=maxLat; lat+=.25) {
      const surface=surfaceForTrack(track,lat,0);
      names.add(surface.name);
      const factors=surfaceFactors(setup,surface);
      assert.ok(Number.isFinite(factors.grip) && factors.grip>0);
      assert.ok(Number.isFinite(factors.rolling) && factors.rolling>=1);
      near(factors.grip,expected(surface),1e-9,`${style} ${lat} weight blend`);
      if (prev!==null) maxStep=Math.max(maxStep,Math.abs(factors.grip-prev));
      prev=factors.grip;
    }
    if (style==='dakar') {
      assert.ok(names.has('packed-dirt'));
      assert.ok(names.has('loose-sand'));
    } else {
      assert.ok(names.has('gravel'));
      assert.ok(names.has('loose-gravel'));
    }
    assert.ok(names.has('deep-sand'));
    assert.ok(maxStep<.05,`${style} shoulder step ${maxStep}`);
  }
  // Deep-sand name dominates in two families with different remaining weights.
  const dakarDeep=surfaceForTrack({style:'dakar',halfWidth:14},28,0);
  const gravelDeep=surfaceForTrack({style:'gravel',halfWidth:12},25,0);
  assert.equal(dakarDeep.name,'deep-sand');
  assert.equal(gravelDeep.name,'deep-sand');
  assert.ok(dakarDeep.weights.deep<1 && gravelDeep.weights.deep<1);
  assert.ok(gravelDeep.weights.deep>dakarDeep.weights.deep);
  near(surfaceFactors(setup,gravelDeep).grip,expected(gravelDeep),1e-9,'gravel deep shoulder blend');
  near(surfaceFactors(setup,dakarDeep).grip,expected(dakarDeep),1e-9,'dakar deep shoulder blend');
  const pureDeep=surfaceFactors(setup,{name:'deep-sand',grip:dakarDeep.grip}).grip;
  assert.ok(Math.abs(surfaceFactors(setup,dakarDeep).grip-pureDeep)>1e-3,'deep-dominant weights are not collapsed to name');
  assert.ok(surfaceFactors(setup,dakarDeep).grip>pureDeep,'loose fraction keeps more grip than pure deep sand');
});

test('setupKey is deterministic, short, order-independent and identity-sensitive',()=>{
  const base=setupFor('mbattack','factory');
  const key=setupKey(base);
  assert.match(key,/^[0-9a-f]{8}$/);
  assert.equal(setupKey(base),key);
  const reordered={aids:Object.fromEntries(Object.entries(base.aids).reverse()),tune:Object.fromEntries(Object.entries(base.tune).reverse()),id:base.id,P:base.P};
  assert.equal(setupKey(reordered),key,'key order irrelevant');
  const changedTune=setupKey({...base,tune:{...base.tune,spring:1.01}});
  assert.notEqual(changedTune,key);
  const changedGear=setupKey({...base,tune:{...base.tune,gears:[1.01,1,1,1,1,1]}});
  assert.notEqual(changedGear,key);
  const changedAid=setupKey({...base,aids:{...base.aids,momentum:!base.aids.momentum}});
  assert.notEqual(changedAid,key);
  for (const aidKey of AID_KEYS) {
    const toggled={...base.aids,[aidKey]:!base.aids[aidKey]};
    assert.notEqual(setupKey({...base,aids:toggled}),key,`toggling ${aidKey} changes key`);
  }
  assert.notEqual(setupKey({...base,id:'nsorchid'}),key);
  assert.equal(new Set(IDS.map(id=>setupKey(setupFor(id)))).size,IDS.length,'per-car keys preserved');
  for (const mode of ['auto','drift','minimal']) {
    const k=setupKey({...base,aids:defaultAids(mode)});
    assert.match(k,/^[0-9a-f]{8}$/);
  }
  assert.equal(setupKey({...base,aids:defaultAids('auto')}),setupKey({...base,aids:defaultAids('drift')}),
    'Sport and Arcade share booleans, gating lives in the driver');
  // Equivalent offending raw values sanitize to the same key as clean setup.
  assert.equal(setupKey({...base,tune:{...base.tune,spring:99,gears:[1.5]}}),
    setupKey({...base,tune:{...base.tune,spring:1.8,gears:[1.1,1,1,1,1,1]}}));
});
