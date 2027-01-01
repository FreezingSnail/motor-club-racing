// Pure setup, tune and assist definitions for Motor Club's shared race model.
// No presentation imports: every helper here is deterministic ES only, and
// force/timing modules consume the returned numeric values in SI units.
// Sign conventions: positive steer/yaw points LEFT, positive lateral points
// RIGHT, camber is negative-camber degrees, toe is positive toe-in degrees.

// Tunable scalar controls. Bounds are shared by sanitizeTune and TUNE_FIELDS
// so the UI and stored setups cannot drift apart.
const FIELD_DEFS = [
  ['spring','Spring rate','Suspension',.6,1.8,.05,'×','Higher rates reduce body roll and raise roll frequency.'],
  ['bump','Bump damping','Suspension',.4,2,.05,'×','Compression damping over bumps and kerbs.'],
  ['rebound','Rebound damping','Suspension',.4,2.2,.05,'×','Extension damping after bumps and landings.'],
  ['bars','Anti-roll bars','Suspension',.5,2,.05,'×','Higher roll stiffness reduces body roll.'],
  ['balance','Roll balance','Suspension',.35,.75,.02,'front fraction','Front share of roll stiffness. Higher values steady the front.'],
  ['ride','Ride height','Suspension',-.04,.06,.005,'m','Height offset in metres. Positive values raise the centre of gravity.'],
  ['camber','Camber','Alignment',-4,0,.1,'°','Negative camber in degrees. More negative camber adds front bite.'],
  ['toe','Toe','Alignment',-.2,.4,.05,'°','Positive toe-in in degrees. Negative values sharpen turn-in.'],
  ['frontAero','Front downforce','Aero',0,.36,.005,'weight @200','Front downforce as a fraction of vehicle weight at 200 km/h.'],
  ['rearAero','Rear downforce','Aero',0,.44,.005,'weight @200','Rear downforce as a fraction of vehicle weight at 200 km/h.'],
  ['diff','Power diff lock','Drivetrain',0,1,.05,'lock','Power-on locking from open to locked.'],
  ['coast','Coast diff lock','Drivetrain',0,1,.05,'lock','Off-throttle locking from open to locked.'],
  ['finalDrive','Final drive','Drivetrain',.8,1.25,.01,'×','Higher values shorten every gear.'],
  ['turbo','Turbo size','Drivetrain',.6,1.4,.1,'×','Smaller turbos spool faster with less top-end, larger turbos spool slower with more peak torque and boost.'],
  ['brakeBias','Brake bias','Brakes',.5,.78,.01,'front fraction','Front share of service brake demand.'],
  ['pressure','Brake pressure','Brakes',.75,1.25,.01,'×','Brake force multiplier. Scales peak service deceleration.'],
  ['psi','Tire pressure','Tires',20,42,.5,'psi','Cold tire pressure. Dry grip peaks near 36 psi and loose grip works best around 30 psi.'],
];

export const TUNE_FIELDS = Object.freeze(FIELD_DEFS.map(([key,label,group,min,max,step,unit,hint])=>
  Object.freeze({key,label,group,min,max,step,unit,hint})));

const FIELD_BY_KEY = Object.fromEntries(TUNE_FIELDS.map(f=>[f.key,f]));

export const GEAR_BOUNDS = Object.freeze({min:.9,max:1.1,step:.01});
export const TUNE_COMPOUNDS = Object.freeze(['slick','road','gravel','snow']);
export const AID_KEYS = Object.freeze(['abs','traction','stability','steering','counter','drift','momentum','automatic']);

const TUNE_KEYS = Object.freeze([
  'spring','bump','rebound','bars','balance','ride','camber','toe',
  'frontAero','rearAero','diff','coast','finalDrive','turbo','gears',
  'brakeBias','pressure','compound','psi',
]);

const clamp = (value,min,max)=>Math.min(max,Math.max(min,value));
const isObject = value=>value!==null && typeof value==='object' && !Array.isArray(value);

// Five Motor Club cars share wheel/axle references from the handling
// profiles. Chassis natural values sit at spring = bars = 1; presets scale
// them through the shared suspension model.
const sixOnes = ()=>[1,1,1,1,1,1];

const BASE_SPECS = Object.freeze({
  mbattack: Object.freeze({
    halfTrack:.805, frequency:2.7, rollGradient:.55, travel:.07,
    factory: Object.freeze({
      spring:1, bump:1, rebound:1, bars:1, balance:.60, ride:0,
      camber:-.5, toe:.06, frontAero:.192, rearAero:.128, diff:.45, coast:.25,
      finalDrive:1, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.68, pressure:1,
      compound:'slick', psi:27,
    }),
  }),
  nsorchid: Object.freeze({
    halfTrack:.845, frequency:2.25, rollGradient:.78, travel:.10,
    factory: Object.freeze({
      spring:1, bump:1.05, rebound:1.05, bars:1, balance:.50, ride:0,
      camber:-2.4, toe:.04, frontAero:.09, rearAero:.05, diff:.60, coast:.60,
      finalDrive:1, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.62, pressure:1,
      compound:'slick', psi:36,
    }),
  }),
  toyota: Object.freeze({
    halfTrack:.99, frequency:1.65, rollGradient:1.35, travel:.22,
    factory: Object.freeze({
      spring:1, bump:.85, rebound:.85, bars:1, balance:.56, ride:.03,
      camber:-.8, toe:.10, frontAero:.05, rearAero:.05, diff:.65, coast:.40,
      finalDrive:1.05, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.60, pressure:1,
      compound:'gravel', psi:30,
    }),
  }),
  lotus: Object.freeze({
    halfTrack:.933, frequency:2.35, rollGradient:.68, travel:.085,
    factory: Object.freeze({
      spring:1, bump:1, rebound:1, bars:1, balance:.47, ride:0,
      camber:-1.8, toe:.04, frontAero:.20, rearAero:.14, diff:.55, coast:.55,
      finalDrive:1.02, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.57, pressure:1.02,
      compound:'road', psi:32,
    }),
  }),
  arctic88: Object.freeze({
    halfTrack:.795, frequency:2.1, rollGradient:.82, travel:.13,
    factory: Object.freeze({
      spring:1, bump:.95, rebound:.95, bars:1, balance:.55, ride:.01,
      camber:-1.2, toe:.08, frontAero:.06, rearAero:.05, diff:.70, coast:.45,
      finalDrive:1.02, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.60, pressure:1,
      compound:'snow', psi:30,
    }),
  }),
  p959stock: Object.freeze({
    halfTrack:.774, frequency:2.3, rollGradient:.70, travel:.11,
    factory: Object.freeze({
      spring:1, bump:1, rebound:1, bars:1, balance:.55, ride:0,
      camber:-1.6, toe:.06, frontAero:.08, rearAero:.08, diff:.45, coast:.35,
      finalDrive:1, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.62, pressure:1,
      compound:'road', psi:34,
    }),
  }),
  p959attack: Object.freeze({
    halfTrack:.888, frequency:2.9, rollGradient:.48, travel:.06,
    factory: Object.freeze({
      spring:1, bump:1.05, rebound:1.05, bars:1, balance:.56, ride:-.01,
      camber:-2.8, toe:.04, frontAero:.28, rearAero:.30, diff:.55, coast:.40,
      finalDrive:1.04, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.58, pressure:1.08,
      compound:'slick', psi:28,
    }),
  }),
  p959dakar: Object.freeze({
    halfTrack:.791, frequency:1.45, rollGradient:1.55, travel:.25,
    factory: Object.freeze({
      spring:1, bump:.85, rebound:.85, bars:1, balance:.56, ride:.03,
      camber:-.8, toe:.10, frontAero:.04, rearAero:.04, diff:.65, coast:.45,
      finalDrive:1.04, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.60, pressure:1,
      compound:'gravel', psi:28,
    }),
  }),
  p959midnight: Object.freeze({
    halfTrack:.889, frequency:2.15, rollGradient:.82, travel:.10,
    factory: Object.freeze({
      spring:1, bump:.95, rebound:1, bars:1, balance:.48, ride:-.01,
      camber:-2.2, toe:.04, frontAero:.06, rearAero:.06, diff:.70, coast:.65,
      finalDrive:1, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.60, pressure:1,
      compound:'road', psi:32,
    }),
  }),
  p959lemans: Object.freeze({
    halfTrack:.837, frequency:2.6, rollGradient:.58, travel:.075,
    factory: Object.freeze({
      spring:1, bump:1, rebound:1, bars:1, balance:.54, ride:-.01,
      camber:-1.6, toe:.05, frontAero:.04, rearAero:.05, diff:.60, coast:.50,
      finalDrive:.96, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.62, pressure:1.02,
      compound:'slick', psi:29,
    }),
  }),
});

const GENERIC_SPEC = Object.freeze({
  halfTrack:.82, frequency:2.0, rollGradient:1.0, travel:.12,
  factory: Object.freeze({
    spring:1, bump:1, rebound:1, bars:1, balance:.55, ride:0,
    camber:-1, toe:.08, frontAero:.10, rearAero:.08, diff:.35, coast:.30,
    finalDrive:1, gears:Object.freeze(sixOnes()), turbo:1, brakeBias:.64, pressure:1,
    compound:'road', psi:32,
  }),
});

function copyTune(source) {
  const out={};
  for (const key of TUNE_KEYS) out[key]=key==='gears' ? [...source.gears] : source[key];
  return out;
}

function baseSpec(id) {
  return typeof id==='string' && Object.prototype.hasOwnProperty.call(BASE_SPECS,id) ? BASE_SPECS[id] : GENERIC_SPEC;
}

function baseFactoryTune(id) {
  return copyTune(baseSpec(id).factory);
}

function finiteControl(value,fallback) {
  let n;
  if (typeof value==='number') n=value;
  else if (typeof value==='string' && value.trim()!=='') n=Number(value);
  else return fallback;
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeField(key,value,fallback) {
  const bounds=FIELD_BY_KEY[key];
  const n=finiteControl(value,fallback);
  return n===fallback ? fallback : clamp(n,bounds.min,bounds.max);
}

function sanitizeGears(value,fallback) {
  const source=Array.isArray(value) ? value : null;
  return Array.from({length:6},(_,i)=>{
    const fb=Number.isFinite(fallback?.[i]) ? fallback[i] : 1;
    if (!source) return fb;
    const n=finiteControl(source[i],fb);
    return n===fb ? fb : clamp(n,GEAR_BOUNDS.min,GEAR_BOUNDS.max);
  });
}

export function sanitizeTune(id,raw) {
  const fallback=baseFactoryTune(id);
  const source=isObject(raw) ? raw : {};
  const out={};
  for (const key of TUNE_KEYS) {
    if (key==='gears') out.gears=sanitizeGears(source.gears,fallback.gears);
    else if (key==='compound') {
      const candidate=typeof source.compound==='string' ? source.compound.trim().toLowerCase() : '';
      out.compound=TUNE_COMPOUNDS.includes(candidate) ? candidate : fallback.compound;
    } else out[key]=sanitizeField(key,source[key],fallback[key]);
  }
  return out;
}

export function defaultTune(id) {
  return sanitizeTune(id,baseFactoryTune(id));
}

// Sport and Arcade intentionally share the same booleans. The driver gates
// drift and momentum to Drift events for Sport, allows them everywhere for
// Arcade, and honors each switch for Custom.
const SPORT_AIDS=Object.freeze({abs:true,traction:true,stability:true,steering:true,counter:true,drift:true,momentum:true,automatic:true});
const ARCADE_AIDS=Object.freeze({abs:true,traction:true,stability:true,steering:true,counter:true,drift:true,momentum:true,automatic:true});
const SIMULATION_AIDS=Object.freeze({abs:false,traction:false,stability:false,steering:false,counter:false,drift:false,momentum:false,automatic:false});

function aidsFrom(template) {
  const out={};
  for (const key of AID_KEYS) out[key]=template[key];
  return out;
}

export function defaultAids(mode='auto') {
  const name=typeof mode==='string' ? mode.trim().toLowerCase() : 'auto';
  if (name==='drift' || name==='arcade') return aidsFrom(ARCADE_AIDS);
  if (name==='minimal' || name==='simulation' || name==='expert') return aidsFrom(SIMULATION_AIDS);
  return aidsFrom(SPORT_AIDS);
}

export function sanitizeAids(raw) {
  const fallback=defaultAids('auto');
  const source=isObject(raw) ? raw : {};
  const out={};
  for (const key of AID_KEYS) out[key]=typeof source[key]==='boolean' ? source[key] : fallback[key];
  return out;
}

// Preset tuning starts from each car's factory identity, then applies shared
// package changes plus a few chassis-specific rally/drift tweaks.
export function tunePreset(id,name) {
  const mode=typeof name==='string' ? name.trim().toLowerCase() : 'factory';
  const base=baseFactoryTune(id);
  if (mode==='factory' || !['attack','drift','rally'].includes(mode)) return sanitizeTune(id,base);
  const t=copyTune(base);
  const grow=(key,factor)=>t[key]*=factor;
  const shift=(key,delta)=>t[key]+=delta;
  const remapGears=(factor,indices)=>t.gears=t.gears.map((g,i)=>indices.includes(i)?g*factor:g);

  if (mode==='attack') {
    grow('spring',1.18); grow('bump',1.12); grow('rebound',1.12); grow('bars',1.15);
    shift('ride',-.01); shift('balance',.03);
    shift('camber',-.8); shift('toe',-.02);
    grow('frontAero',1.15); grow('rearAero',1.15);
    t.diff=clamp(t.diff+.15,0,1); t.coast=clamp(t.coast+.10,0,1);
    grow('finalDrive',1.04); remapGears(1.03,[0,1,2]);
    shift('brakeBias',.02); grow('pressure',1.08);
    if (id!=='arctic88') t.compound='slick';
    t.psi+=2;
  } else if (mode==='drift') {
    grow('spring',.92); grow('bump',.95); grow('rebound',1.05); grow('bars',.90);
    shift('balance',-.06); shift('ride',-.02);
    shift('camber',-.7); shift('toe',-.12);
    grow('rearAero',.85);
    t.diff=clamp(t.diff+.25,0,1); t.coast=clamp(t.coast+.20,0,1);
    grow('finalDrive',1.06); remapGears(1.02,[0,1]);
    shift('brakeBias',-.02); grow('pressure',.98);
    if (id==='nsorchid') shift('balance',-.02);
    if (id!=='arctic88') t.compound='slick';
  } else {
    grow('spring',.85); grow('bump',.85); grow('rebound',.90); grow('bars',.88);
    shift('ride',.03); shift('balance',.01);
    shift('camber',.4); shift('toe',.05);
    grow('frontAero',.70); grow('rearAero',.75);
    t.diff=clamp(t.diff+.10,0,1); t.coast=clamp(t.coast+.10,0,1);
    grow('finalDrive',1.06); remapGears(1.04,[0,1,2]);
    shift('brakeBias',.02); grow('pressure',.96);
    t.compound=id==='arctic88' ? 'snow' : 'gravel';
    t.psi=clamp(t.psi-2,20,42);
    if (id==='lotus') { grow('spring',1.06); grow('bars',1.08); grow('bump',1.05); grow('rebound',1.05); shift('ride',-.012); }
    if (id==='toyota') { grow('spring',.92); grow('bars',.92); grow('bump',.92); grow('rebound',.88); shift('ride',.02); }
    if (id==='arctic88') { grow('spring',1.02); grow('bars',1.02); t.psi=clamp(t.psi-2,20,42); }
  }
  return sanitizeTune(id,t);
}

// Dry-asphalt tire grip scales the original profile's mu. The baseline slick
// factor is calibrated so mbattack remains ~2.04/2.00 effective dry friction.
const COMPOUND_DRY_GRIP=Object.freeze({slick:.685,road:.62,gravel:.52,snow:.46});
const COMPOUND_DRAG=Object.freeze({slick:0,road:.00002,gravel:.00012,snow:.00018});
const AERO_DRAG_PER_DOWNFORCE=.000625; // .32 downforce -> .0002 extra P-units

const camberGrip=value=>{
  const excess=-value-.5;
  if (excess>=0) return 1+.02*Math.min(3,excess);
  return 1+.012*Math.max(-2.5,excess);
};
const pressureGrip=value=>clamp(1-Math.abs(value-36)*.006,.86,1);

export function buildSetup(id,P,tune,aids) {
  const profile=P!==null && typeof P==='object' ? P : {};
  const cleanTune=sanitizeTune(id,tune);
  const cleanAids=sanitizeAids(aids);
  const known=typeof id==='string' && Object.prototype.hasOwnProperty.call(BASE_SPECS,id);
  const spec=baseSpec(id);
  const pNum=(key,fallback)=>{
    const value=profile[key];
    return typeof value==='number' && Number.isFinite(value) ? value : fallback;
  };
  const halfTrack=known ? spec.halfTrack : clamp(.70+pNum('wheelbase',2.4)*.05,.68,.98);
  const rollStiffness=Math.max(1e-4,cleanTune.spring*cleanTune.bars);
  const frequency=spec.frequency*Math.sqrt(rollStiffness);
  const rollGradient=spec.rollGradient/rollStiffness;
  const travel=spec.travel;
  const dryGrip=COMPOUND_DRY_GRIP[cleanTune.compound]*pressureGrip(cleanTune.psi)*camberGrip(cleanTune.camber);
  const muFront=pNum('muFront',2.5)*dryGrip;
  const muRear=pNum('muRear',2.2)*dryGrip;
  const drag=pNum('drag',.009)+(cleanTune.frontAero+cleanTune.rearAero)*AERO_DRAG_PER_DOWNFORCE+
    COMPOUND_DRAG[cleanTune.compound];
  const braking=pNum('brakeForce',12)*cleanTune.pressure;
  return {
    id,P,tune:cleanTune,aids:cleanAids,
    halfTrack,rollGradient,frequency,travel,muFront,muRear,drag,braking,
  };
}

// Surface multipliers are relative to dry asphalt for the fitted tire.
// On asphalt the dry mu is left untouched. On loose, snow and ice the tire,
// not the car's inherited dry mu, sets the effective grip, so a slick car
// cannot carry tarmac grip onto dirt and a rally tire behaves the same on
// different chassis. surface.grip is included once and surface.weights blend
// packed, loose and deep shoulders continuously instead of stepping on the
// dominant surface name. Legacy sand* fields and surface.rolling stay out
// (currentSurface.rolling remains base drag).
const LOOSE_CATEGORIES=Object.freeze(['packed','loose','deep']);

// Effective = surface.grip * TARGET[compound][category], calibrated against
// the reference cars: slick Voltage ~.88g packed dirt / ~.83g gravel,
// Toyota gravel ~1.13g packed / ~1.07g gravel. Compact snow and ice targets
// are slick .405/.22, road .45/.24, gravel .49/.27 and snow tire .65/.34.
const SNOW_SURFACE_GRIP=.58, ICE_SURFACE_GRIP=.32;
// Loose and winter surfaces keep a modest, bounded tire-pressure window.
// Stock pressures around 27-30 psi sit near the peak; 20 or 42 psi give up
// a few percent of effective grip.
const PRESSURE_WINDOW_CENTER=30;
const PRESSURE_WINDOW_CURVATURE=.0006;
const PRESSURE_WINDOW_MIN=.88;
const loosePressureWindow=psi=>clamp(1-PRESSURE_WINDOW_CURVATURE*(psi-PRESSURE_WINDOW_CENTER)**2,PRESSURE_WINDOW_MIN,1);
const TIRE_SURFACE_GRIP=Object.freeze({
  slick:Object.freeze({asphalt:1,packed:.91,loose:.62,deep:.38,snow:.405/SNOW_SURFACE_GRIP,ice:.22/ICE_SURFACE_GRIP}),
  road:Object.freeze({asphalt:1,packed:.99,loose:.71,deep:.47,snow:.45/SNOW_SURFACE_GRIP,ice:.24/ICE_SURFACE_GRIP}),
  gravel:Object.freeze({asphalt:1,packed:1.18,loose:.95,deep:.70,snow:.49/SNOW_SURFACE_GRIP,ice:.27/ICE_SURFACE_GRIP}),
  snow:Object.freeze({asphalt:1,packed:.93,loose:.79,deep:.55,snow:.65/SNOW_SURFACE_GRIP,ice:.34/ICE_SURFACE_GRIP}),
});
// Smooth winter roads roll lightly (.42-.48) for every tire. Existing
// currentSurface.rolling keeps adding the off-road shoulder drag.
const TIRE_SURFACE_ROLLING=Object.freeze({
  slick:Object.freeze({asphalt:1,packed:1.12,loose:1.45,deep:1.85,snow:.46,ice:.44}),
  road:Object.freeze({asphalt:1,packed:1.08,loose:1.32,deep:1.65,snow:.44,ice:.43}),
  gravel:Object.freeze({asphalt:1,packed:1.02,loose:1.08,deep:1.28,snow:.45,ice:.45}),
  snow:Object.freeze({asphalt:1,packed:1.05,loose:1.18,deep:1.42,snow:.48,ice:.47}),
});

function surfaceKind(surface) {
  const name=typeof surface?.name==='string' ? surface.name.toLowerCase() : '';
  const kind=typeof surface?.kind==='string' ? surface.kind.toLowerCase() : '';
  const raw=`${name} ${kind}`.trim();
  if (!raw || raw.includes('asphalt')) return 'asphalt';
  if (raw.includes('ice')) return 'ice';
  if (raw.includes('snow')) return 'snow';
  if (raw.includes('deep')) return 'deep';
  if (raw.includes('loose') || raw.includes('sand')) return 'loose';
  if (raw.includes('packed') || raw.includes('dirt') || raw.includes('gravel')) return 'packed';
  return 'asphalt';
}

function surfaceWeights(surface,kind) {
  if (kind==='asphalt' || kind==='snow' || kind==='ice') return {[kind]:1};
  const raw=surface?.weights;
  if (isObject(raw)) {
    let packed=Number.isFinite(raw.packed) && raw.packed>0 ? raw.packed : 0;
    let loose=Number.isFinite(raw.loose) && raw.loose>0 ? raw.loose : 0;
    let deep=Number.isFinite(raw.deep) && raw.deep>0 ? raw.deep : 0;
    const sum=packed+loose+deep;
    if (sum>0) return {packed:packed/sum,loose:loose/sum,deep:deep/sum};
  }
  return kind==='packed' ? {packed:1,loose:0,deep:0} :
    kind==='loose' ? {packed:0,loose:1,deep:0} :
    kind==='deep' ? {packed:0,loose:0,deep:1} :
    {packed:0,loose:0,deep:0};
}

export function surfaceFactors(setup,surface) {
  const rawCompound=setup?.tune?.compound;
  const compound=TUNE_COMPOUNDS.includes(rawCompound) ? rawCompound : 'road';
  const kind=surfaceKind(surface);
  const rawGrip=surface?.grip;
  const surfaceGrip=typeof rawGrip==='number' && Number.isFinite(rawGrip) && rawGrip>=0 ? rawGrip : 1;
  const rollingTable=TIRE_SURFACE_ROLLING[compound];
  if (kind==='asphalt') return {grip:surfaceGrip,rolling:rollingTable.asphalt};

  const weights=surfaceWeights(surface,kind);
  let gripFactor=0, rolling=0;
  for (const category of LOOSE_CATEGORIES) {
    const weight=weights[category]||0;
    gripFactor+=weight*TIRE_SURFACE_GRIP[compound][category];
    rolling+=weight*rollingTable[category];
  }
  if (kind==='snow' || kind==='ice') {
    gripFactor=TIRE_SURFACE_GRIP[compound][kind];
    rolling=rollingTable[kind];
  }
  const muFront=typeof setup?.muFront==='number' && Number.isFinite(setup.muFront) && setup.muFront>0 ? setup.muFront : 0;
  const muRear=typeof setup?.muRear==='number' && Number.isFinite(setup.muRear) && setup.muRear>0 ? setup.muRear : 0;
  const muAverage=muFront && muRear ? (muFront+muRear)/2 : (muFront || muRear || 1);
  const rawPsi=setup?.tune?.psi;
  const psi=typeof rawPsi==='number' && Number.isFinite(rawPsi) ? rawPsi : PRESSURE_WINDOW_CENTER;
  const pressureWindow=loosePressureWindow(psi);
  return {
    grip:clamp(surfaceGrip*gripFactor*pressureWindow/muAverage,0,6),
    rolling,
  };
}

// Deterministic short key for timing-record identity: vehicle, tune and
// assist flags only (P is fixed by the vehicle id). Key-order independent.
export function setupKey(setup) {
  const id=typeof setup?.id==='string' ? setup.id : String(setup?.id ?? 'generic');
  const tune=sanitizeTune(id,setup?.tune);
  const aids=sanitizeAids(setup?.aids);
  const parts=[id];
  for (const key of TUNE_KEYS) {
    const value=tune[key];
    parts.push(key+'='+(Array.isArray(value) ? value.map(v=>v.toFixed(4)).join(',') : typeof value==='number' ? value.toFixed(4) : value));
  }
  for (const key of AID_KEYS) parts.push(key+'='+(aids[key]?'1':'0'));
  const text=parts.join('|');
  let hash=0x811c9dc5;
  for (let i=0;i<text.length;i++) {
    hash^=text.charCodeAt(i);
    hash=Math.imul(hash,0x01000193)>>>0;
  }
  return hash.toString(16).padStart(8,'0');
}
