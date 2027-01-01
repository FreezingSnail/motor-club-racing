import { engineState, stepEngine, createEngineAudio, resetEngineFx } from './engine-audio.js';
import { createRaceSession, planRaceLine } from './race-session.js';
import { applyWeatherToTrack, createWeatherEffects, normalizeWeather, resolveWeather, weatherPreset, weatherSceneLook } from './race-weather.js';
import * as THREE from 'three';
import gmVan from './models/gmVan.js';
import towCamper from './models/towCamper.js';
import longTowCamper from './models/longTowCamper.js';
import { groundTrailer } from './models/trailerGrounding.js';
import popUpVan from './models/popUpVan.js';
import truckCamper from './models/truckCamper.js';
import silverMotorhome from './models/silverMotorhome.js';
import bosozokuCamper from './models/bosozokuCamper.js';
import mintBosozokuVan from './models/mintBosozokuVan.js';
import sunlinerDakar from './models/sunlinerDakar.js';
import { applyRetroMaterials } from './sol/retro.js';
import defaultPolicy from './driving-policy.json';
import akinaPolicy from './driving-policy-akina.json';
import playgroundPolicy from './driving-policy-playground.json';
import { createDriftAssistState, resetDriftAssist, releaseDriftAssist, stepDriftIntent, computeDriftAssist, DRIFT_TUNING, surfaceForTrack, stepSandDig, digEffects, asphaltSurface, presentationFeedback, presentationSkidSpec, suspensionTargets, cameraTargets, presentationSurfaceKind } from './drift-assist.js';

// Arcade vehicle model. Units are metres, seconds and mass-normalised forces.
// The numbers are deliberately tunable: grip, slip peaks and assists are the
// handling spec, not a claim of tyre-accurate simulation.
const V = Object.freeze({
  mass: 1,
  g: 9.81,
  wheelbase: 2.6,
  frontAxle: 1.2,
  rearAxle: 1.4,
  cgHeight: 0.56,
  yawInertia: 2.2,
  engineForce: 11.0,
  brakeForce: 12,
  reverseForce: 3.2,
  maxReverse: 5.5,
  drag: 0.009,
  rolling: 0.07,
  offCourseDrag: 0.55,
  offCourseGrip: 0.62,
  muFront: 2.8,
  muRear: 2.2,
  peakFront: 0.14,
  peakRear: 0.17,
  slideRatio: 0.68,
  handbrakeGrip: 0.22,
  handbrakeDrag: 0.9,
  maxSteerLow: 0.62,
  maxSteerHigh: 0.3,
  steerRate: 7,
  steerReturn: 10,
  entryKick: 9.0,
  counterAssist: 0.3,
  highSlideDamping: 5.5,
  slideDamping: 1.0,
  spinDamping: 3.2,
  handbrakeOffRate: 1.5,
  scrub: 0.06,
  driftGrip: 2.4,
  driftTarget: 0.88,
  driftBuild: 5.5,
  exitBoost: 0.9,
  exitBoostCooldown: 1.4,
  yawDamping: 0.12,
  hardMaxSpeed: 50,
  lotX: 58,
  lotZ: 43,
  fixedStep: 1 / 120,
});

// Front power fraction, axle geometry and tyre response are independent of
// assist selection. Ratings are game parameters in SI units.
function sport(label, discipline, frontPower, wheelbase, frontWeight, engineForce, brakeForce, muFront, muRear, extra={}) {
  const rally=discipline==='Rally', drift=discipline==='Drift';
  return Object.freeze({
    label, discipline, frontPower, wheelbase, rearAxle:wheelbase*frontWeight,
    frontAxle:wheelbase*(1-frontWeight), engineForce, brakeForce, muFront, muRear,
    yawInertia:wheelbase**2*.26, cgHeight:rally?.48:.36,
    drag:.006, rolling:.055, peakFront:.145, peakRear:drift?.16:.19,
    slideRatio:drift?.72:.85, steerRate:4.6, steerReturn:6.5, maxSteerHigh:drift?.36:.24,
    sandGrip:rally?1.22:1, sandTraction:rally?1.28:1, sandRolling:rally?.68:1,
    digRate:rally?.52:1, digDrag:rally?.65:1, yawDamping:drift?.24:.45,
    exitBoost:0, entryKick:drift?8:3, driftBuild:drift?5:1, driftGrip:drift?2:.25,
    ...extra,
  });
}
const sportProfiles=Object.freeze({
  nsorchid:sport('Subaru XT Orchid','Drift',0,2.466,.52,10.2,11.4,2.65,2.25,{maxSteerLow:.74,yawDamping:.34,gripLock:.225,stickResponse:.28,sandGrip:.87,sandTraction:.66}),
  xtbase85:sport('Subaru XT Turbo ’85','Grip',.58,2.466,.58,7.1,9.9,2.34,2.44,{cgHeight:.39,yawDamping:.35}),
  toyota:sport('Toyota Desert Express','Rally',.48,2.236,.54,13,14,2.15,2.32,{cgHeight:.61,yawInertia:2.5,sandGrip:1.34,sandTraction:1.56,sandRolling:.55,digRate:.35,wheelForces:true,gripLock:.19,stickResponse:.52}),
  lotus:sport('Esprit Gulf Raid','Rally',0,2.46,.43,12,15,2.32,2.58,{drag:.005,sandTraction:1.12,wheelForces:true,gripLock:.18,stickResponse:.65}),
  exa88:sport('EXA Stock Sportbak','Grip',1,2.43,.62,8.7,13,2.28,2.44),
  arctic88:sport('EXA Arctic Works','Rally',.56,2.43,.56,12,15,2.36,2.5,{sandTraction:1.36,wheelForces:true,gripLock:.19,stickResponse:.52}),
  mbstock:sport('Mighty Boy Factory','Grip',1,2.15,.64,6.3,11,2.05,2.27,{drag:.008}),
  // Voltage runs tarmac tires. The sand multipliers cover gravel and snow too.
  mbattack:sport('Mighty Boy Voltage','Grip',1,2.15,.63,11.5,17,3.15,3.08,{
    cgHeight:.28,drag:.005,wheelForces:true,gripLock:.16,stickResponse:.52,
    sandGrip:.54,sandTraction:.75,sandRolling:1.15,
  }),
  sunset:sport('Sunset 86','Drift',0,2.84,.51,12,14,2.62,2.09,{maxSteerLow:.72}),
  // Porsche 959 family. Shared 2.28 m wheelbase and rear-biased AWD/RWD chassis;
  // each factory build has its own power, tyre compound, aero and suspension.
  p959stock:sport('Porsche 959 Stock','Grip',.25,2.28,.56,8,10.4,2.95,3,{
    cgHeight:.35,drag:.0065,rolling:.055,wheelForces:true,gripLock:.18,stickResponse:.55,
    maxSteerLow:.66,maxSteerHigh:.23,
  }),
  // Track-focused big-downforce build: tight turn-in, heavy braking, short-gear
  // aero drag trades ultimate straight-line speed for technical hairpins.
  p959attack:sport('Porsche 959 Time Attack','Grip',.32,2.28,.56,10.9,14,3.6,3.6,{
    cgHeight:.25,yawInertia:1.6,drag:.0055,rolling:.05,wheelForces:true,
    gripLock:.24,stickResponse:.65,steerRate:6.2,steerReturn:8.5,
    maxSteerLow:.76,maxSteerHigh:.30,yawDamping:.46,
  }),
  p959dakar:sport('Porsche 959 Dakar','Rally',.4,2.28,.55,8.4,8.8,3.5,3.5,{
    cgHeight:.52,yawInertia:2.15,drag:.008,rolling:.075,wheelForces:true,
    gripLock:.2,stickResponse:.55,sandGrip:1.35,sandTraction:1.56,sandRolling:.55,
    digRate:.34,digDrag:.4,maxSteerLow:.64,
  }),
  // RWD drift build: loose dry grip, big slip angles, road tyres that sink on dirt.
  p959midnight:sport('Porsche 959 Midnight','Drift',0,2.28,.57,24,10,2.8,3.25,{
    cgHeight:.34,yawInertia:1.9,drag:.0035,rolling:.045,wheelForces:true,
    gripLock:.32,stickResponse:.5,steerRate:5.2,
    maxSteerLow:.76,maxSteerHigh:.3,slideRatio:.68,entryKick:9,driftBuild:5.5,
    driftGrip:2.3,yawDamping:.20,sandGrip:.7,sandTraction:.6,sandRolling:1.25,
    digRate:1.4,digDrag:1.5,
  }),
  // Endurance longtail: low-drag aero, long gearing and high-speed stability
  // for top speed rather than tight hairpin rotation.
  p959lemans:sport('Porsche 959 Le Mans','Grip',0,2.28,.56,14.8,12.4,3.45,3.4,{
    cgHeight:.27,yawInertia:2.6,drag:.002,rolling:.04,wheelForces:true,
    gripLock:.24,stickResponse:.58,steerRate:4.0,steerReturn:6,
    maxSteerLow:.60,maxSteerHigh:.20,yawDamping:.58,entryKick:2,
  }),
});

export function steeringLimit(profile,speed) {
  return THREE.MathUtils.lerp(profile.maxSteerLow,profile.maxSteerHigh,THREE.MathUtils.clamp(speed/20,0,1));
}

// Keep pedal and steering telemetry raw. Only the rack target is shaped.
// Short corrections need less lock at motorway speeds, even after the
// vehicle's maximum rack angle stops falling. A hold still reaches full lock.
const MAX_KEYBOARD_RAMP=.27;
function keyboardDemand(held,vLong) {
  const road=THREE.MathUtils.smoothstep(vLong,8,22);
  const fast=THREE.MathUtils.smoothstep(vLong,22,45);
  const start=.30-.16*road-.04*fast;
  const duration=.11+.10*road+.06*fast;
  return THREE.MathUtils.lerp(start,1,Math.min(1,held/duration));
}

export function gripSteeringTarget(input,analog,held,vLong,limit,highLock,response=0,sports=true) {
  const demand=analog
    ? Math.sign(input)*THREE.MathUtils.clamp((Math.abs(input)-.08)/.92,0,1)
    : input*(sports ? keyboardDemand(held,vLong) : .3+.7*Math.min(1,held/.11));
  // Preserve useful mid-stick bite while leaving the last third for
  // tightening the line. The slope stays positive all the way to lock.
  const speedBlend=THREE.MathUtils.smoothstep(vLong,8,20);
  const shaped=analog ? demand*(1+response*speedBlend*(1-Math.abs(demand))) : demand;
  return shaped*THREE.MathUtils.lerp(limit,highLock,speedBlend);
}

// Body axes point forward and right. Positive rack angle turns left.
// Compute slip in the wheel frame, then rotate both forces back together.
export function frontWheelResponse(u,w,angle,drive,capacity,peak,slideRatio) {
  const c=Math.cos(angle), s=Math.sin(angle);
  const alpha=Math.atan2(s*u+c*w,Math.max(1,Math.abs(c*u-s*w)));
  const lateral=-tyreCurve(alpha,capacity,peak,slideRatio);
  return {alpha,forward:c*drive+s*lateral,right:c*lateral-s*drive};
}

// A loaded outside tyre gains less than its unloaded partner loses.
// Reserve lateral authority progressively as longitudinal demand saturates.
export function axleBudget(capacity, demand, lateralLoad) {
  const limit=capacity*(1-.14*lateralLoad*lateralLoad);
  const longitudinal=THREE.MathUtils.clamp(demand,-limit*.95,limit*.95);
  return {longitudinal,lateral:Math.sqrt(Math.max(0,limit*limit-longitudinal*longitudinal))};
}

// Per-vehicle physical handling profiles (comfyRV-dj9). Each profile is a
// sparse override merged over the Roadliner baseline V above and used by the
// shared simulate() loop for both player and AI. Roadliner is deliberately
// the neutral chassis, with acceleration and braking set in drivetrain.
// Units follow V: forces are mass-normalised (m/s^2 at unit mass), mu is a
// dimensionless tyre coefficient, axle distances / cgHeight are metres,
// yawInertia is the normalised inertia used by the yaw equation, steer
// rates are rad/s, lags are first-order time constants in seconds, and the
// sand* fields scale only the Dakar surface terms (1 = baseline).
export const HANDLING_PROFILES = Object.freeze({
  ...sportProfiles,
  roadliner: Object.freeze({}), // balanced baseline chassis
  daytripper: Object.freeze({ // nimble/light: quick yaw & steering, pays in rear grip and top speed
    engineForce:12.5, brakeForce:13, reverseForce:3.4, yawInertia:1.55,
    steerRate:12, steerReturn:15, maxSteerLow:.66, maxSteerHigh:.33,
    muFront:2.75, muRear:2.05, peakRear:.18, drag:.011, rolling:.065,
    yawDamping:.10, spinDamping:2.9, hardMaxSpeed:46, exitBoost:.95, entryKick:11,
  }),
  rambler: Object.freeze({ // tail-heavy: CG rearward of midpoint (frontAxle is CG->front axle,
    // so 1.55/1.05 puts most static load on the rear axle: loadRear=g*frontAxle/wheelbase).
    // Rear load rises vs baseline, so muRear/peakRear are cut to keep rear capacity
    // (muRear*loadRear ~1.12*5.85=6.6 vs Roadliner 2.2*4.53=10.0) loose: tail-happy rotation.
    engineForce:11.6, brakeForce:12.5, reverseForce:3.1,
    frontAxle:1.55, rearAxle:1.05, yawInertia:2.0,
    steerRate:8, steerReturn:11, muFront:3.0, muRear:1.12, peakRear:.20, slideRatio:.60,
    drag:.0095, yawDamping:.09, spinDamping:2.55, highSlideDamping:4.6, entryKick:10.5,
  }),
  campout: Object.freeze({ // practical tow rig: moderate, stable, strong brakes
    engineForce:10.4, brakeForce:13.5, reverseForce:2.9, yawInertia:2.35,
    steerRate:6.4, steerReturn:9, maxSteerLow:.59, maxSteerHigh:.29,
    muFront:2.82, muRear:2.24, drag:.010, rolling:.08, scrub:.07,
  }),
  longhaul: Object.freeze({ // delayed towing: heavy lagged throttle/brake/steer plus slow yaw
    engineForce:9.0, brakeForce:11, reverseForce:2.5, yawInertia:2.5,
    steerRate:5, steerReturn:8, maxSteerLow:.56, maxSteerHigh:.26,
    muFront:2.85, muRear:2.3, drag:.012, rolling:.09, hardMaxSpeed:44,
    throttleLag:.25, brakeLag:.18, steerLag:.05,
  }),
  silverline: Object.freeze({ // heavy slow-sweeping motorhome: little lock, high grip, gentle response
    engineForce:9.6, brakeForce:12.8, reverseForce:2.7, yawInertia:3.0,
    steerRate:4.2, steerReturn:6, maxSteerLow:.52, maxSteerHigh:.24,
    muFront:2.9, muRear:2.45, peakRear:.16, drag:.010, rolling:.075, hardMaxSpeed:45,
    throttleLag:.18, brakeLag:.15, steerLag:.15,
  }),
  bosozoku: Object.freeze({ // modified camper: strongest engine, sporty grip, quick yaw
    engineForce:13.5, brakeForce:14.5, reverseForce:3.6, yawInertia:1.9,
    steerRate:9, steerReturn:12, maxSteerLow:.64, maxSteerHigh:.32,
    muFront:3.1, muRear:2.5, peakRear:.16, drag:.008, rolling:.06, hardMaxSpeed:54,
  }),
  mintbosozoku: Object.freeze({ // tuned van: strong brakes and rear grip, calmer than the Bosozoku Camper
    engineForce:12.2, brakeForce:15, reverseForce:3.3, yawInertia:2.05,
    steerRate:8.5, steerReturn:11, maxSteerLow:.62, maxSteerHigh:.33,
    muFront:3.0, muRear:2.65, drag:.0095, rolling:.06, hardMaxSpeed:52, scrub:.05,
  }),
  sunliner: Object.freeze({ // Dakar: strong engine, sensible asphalt grip, much less sand dig/penalty
    engineForce:14.0, brakeForce:13, reverseForce:3.5, yawInertia:2.3,
    steerRate:7.5, steerReturn:10, muFront:2.8, muRear:2.3, drag:.010,
    gripLock:.18, stickResponse:.36, sandGrip:1.12, sandTraction:1.35, sandRolling:.55, digRate:.35, digDrag:.4,
  }),
});
// Asphalt target km/h, peak drive and braking in m/s². Gear and torque
// factors reach .72 at cruise redline. Balance drag there, keeping a
// separate overspeed guard for descents, drift boost and collision impulses.
const drivetrain = {
  roadliner:[135,7.6,8], daytripper:[145,8.3,9], rambler:[150,8.1,8.6],
  campout:[120,6.4,8.3], longhaul:[105,5.6,6.6], silverline:[120,6,7.3],
  bosozoku:[180,9.5,10], mintbosozoku:[165,8.6,9.7], sunliner:[155,8.4,8.4],
  mbstock:[125,4.7,8.6], exa88:[175,6.9,9.8], sunset:[190,8.8,10.6],
  nsorchid:[220,10.2,11.4], xtbase85:[190,7.1,9.9], toyota:[175,8.15,9.25], arctic88:[205,9.1,10.7],
  lotus:[230,9.8,11.2], mbattack:[215,9.6,12.2],
  p959stock:[352,8,10.4], p959attack:[375,10.9,14],
  p959dakar:[265,8.4,8.8], p959midnight:[460,24,10], p959lemans:[520,14.8,12.4],
};
const handlingCache=new Map();
export function handlingProfile(id) {
  const cached=handlingCache.get(id);
  if (cached) return cached;
  const [topSpeedKmh,engineForce,brakeForce]=drivetrain[id] || drivetrain.roadliner;
  const vmax=topSpeedKmh/3.6;
  const profile={ ...V, throttleLag:0, brakeLag:0, steerLag:0,
    sandGrip:1, sandTraction:1, sandRolling:1, digRate:1, digDrag:1,
    ...(HANDLING_PROFILES[id] || HANDLING_PROFILES.roadliner) };
  const rolling=profile.rolling*.55;
  const result=Object.freeze({...profile,topSpeedKmh,engineForce,brakeForce,rolling,
    drag:(engineForce*.72-rolling*vmax)/(vmax*vmax),hardMaxSpeed:vmax*1.12});
  handlingCache.set(id,result);
  return result;
}
const MAX_FRAME_SECONDS = .1;
// The frame clamp accepts at most .1 s, so the step budget must cover all of
// it (12 steps at 120 Hz). A smaller cap banks unspent time and slows physics.
const MAX_FIXED_STEPS = Math.ceil(MAX_FRAME_SECONDS / V.fixedStep);
// Digital keyboard steering eases in when tapped during an established hold;
// keys already held through entry, countersteer and links stay at full input.
const KEYBOARD_STEER_RAMP_TIME = .18;
const KEYBOARD_STEER_RAMP_START = .3;

function wrapAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

// Normalised lateral tyre curve: linear to a peak, then a smooth fall to the
// sliding plateau. Sign follows the slip angle.
function tyreCurve(alpha, capacity, peak, slideRatio) {
  const magnitude = Math.abs(alpha);
  const sign = alpha < 0 ? -1 : 1;
  if (magnitude <= peak) return sign * capacity * (magnitude / peak);
  const fallStart = peak;
  const fallEnd = peak * 3;
  if (magnitude >= fallEnd) return sign * capacity * slideRatio;
  const t = (magnitude - fallStart) / (fallEnd - fallStart);
  const smooth = t * t * (3 - 2 * t);
  return sign * capacity * (1 - (1 - slideRatio) * smooth);
}

function smooth01(value) {
  const t = THREE.MathUtils.clamp(value,0,1);
  return t*t*(3-2*t);
}

// A rise, a plateau, then a fall. Used to shape the ridge track without
// creating a seam where the closed loop joins itself.
function ridgeBump(t,start,riseEnd,fallStart,end) {
  return smooth01((t-start)/(riseEnd-start))*(1-smooth01((t-fallStart)/(end-fallStart)));
}

const TRACK_DEFS = {
  figure: {
    id: 'figure',
    label: 'FIGURE EIGHT',
    elevated: false,
    closed: true,
    style: 'lot',
    halfWidth: 10,
    segments: 240,
    bounds: {x:58,z:43},
    point: t => new THREE.Vector2(30*Math.sin(t),17*Math.sin(2*t)),
    height: () => 0,
  },
  ridge: {
    id: 'ridge',
    label: 'RIDGELINE RUN',
    elevated: true,
    closed: true,
    style: 'ridge',
    halfWidth: 10.5,
    shoulder: 3.2,
    segments: 240,
    bounds: {x:58,z:43},
    point: t => new THREE.Vector2(34*Math.cos(t),24*Math.sin(t)),
    height: t => 4.2*ridgeBump(t,.03,.15,.24,.36)
      +1.8*ridgeBump(t,.60,.675,.69,.76)
      +1.1*ridgeBump(t,.83,.88,.91,.97),
    jump: { t:.69, launch:3.8, minSpeed:8.5 },
  },
  playground: {
    id: 'playground',
    label: 'DRIFT PLAYGROUND',
    elevated: true,
    closed: true,
    style: 'park',
    halfWidth: 15,
    shoulder: 8,
    segments: 720,
    bounds: {x:170,z:110},
    // A wide, closed drift park with a right-angle entry, a carousel and
    // an offset S-bend that gives drivers room to transition between slides.
    spline: [
      [0,-95,0],[55,-95,.4],[95,-95,.9],[108,-91,1.2],[115,-80,1.5],
      [115,-60,2],[115,-40,2.8],[112,-20,3.5],[100,0,4.5],
      [85,15,6],[72,27,7],[60,38,7.3],[45,59,7.5],
      [30,72,7.6],[15,73,7.6],[0,64,7.5],[-15,50,7.3],
      [-30,45,7.2],[-45,51,7.1],[-60,59,7],[-78,60,6],
      [-105,48,5],[-128,38,4.5],[-145,16,4],
      [-146,-10,3.5],[-130,-32,3],[-105,-46,2.5],[-82,-62,2],
      [-58,-78,1.5],[-30,-90,1],[-8,-93,.5],
    ],
    curbs: [
      {start:.135,end:.17,side:1},
      {start:.35,end:.38,side:-1},
      {start:.42,end:.47,side:1},
      {start:.50,end:.55,side:-1},
      {start:.57,end:.60,side:1},
      {start:.67,end:.815,side:1},
      {start:.95,end:.97,side:1}
    ]
  },
  akina: {
    id: 'akina',
    label: 'MT. AKINA',
    subtitle: 'HARUNA TOUGE · DOWNHILL',
    elevated: true,
    closed: false,
    style: 'akina',
    map: true,
    mapTitle:'MT. AKINA',
    japanese:'秋名',
    mapStart:'LAKE HARUNA',
    mapFinish:'IKAHO FINISH',
    mapFeature:'SWITCHBACKS',
    halfWidth: 7.5,
    shoulder: 3.2,
    segments:3600,
    bounds:{x:1105,z:2570},
    toriiIndex:1254,
    splineScale: 1.4,
    // A stylised Akina/Haruna descent extended to roughly five times the original
    // sampled length. The new upper approach runs from a lake overlook through a
    // long sweep and two tightening forest bends; the original four switchbacks
    // and winding exit stay as the continuous middle; the new lower section adds
    // a ridge traverse, alternating medium bends and a final broad hairpin before
    // the Ikaho-side turnout finish.
    spline: [
      [716.31,324.65,540.42],[721.56,326.63,540.03],[726.61,329.07,539.63],
      [731.44,331.94,539.24],[735.99,335.21,538.85],[740.24,338.87,538.46],[744.16,342.89,538.06],
      [747.71,347.23,537.67],[750.87,351.86,537.28],[753.62,356.76,536.89],[755.92,361.87,536.49],
      [757.78,367.17,536.1],[759.16,372.6,535.71],[760.06,378.14,535.31],[760.48,383.73,534.92],
      [760.41,389.34,534.53],[759.85,394.93,534.14],[758.81,400.44,533.74],[757.29,405.84,533.35],
      [754.61,413.98,532.75],[751.93,422.12,532.15],[749.25,430.26,531.55],[746.57,438.4,530.95],
      [743.89,446.55,530.35],[741.21,454.69,529.75],[738.53,462.83,529.15],[735.85,470.97,528.55],
      [733.17,479.11,527.95],[730.49,487.26,527.35],[727.81,495.4,526.75],[725.13,503.54,526.15],
      [722.45,511.68,525.55],[719.77,519.82,524.95],[717.09,527.96,524.35],[714.41,536.11,523.75],
      [711.73,544.25,523.15],[709.05,552.39,522.55],[706.37,560.53,521.95],[703.69,568.67,521.35],
      [701.01,576.81,520.75],[698.33,584.96,520.15],[695.65,593.1,519.55],[692.97,601.24,518.95],
      [690.29,609.38,518.35],[687.61,617.52,517.75],[684.93,625.66,517.15],[682.25,633.81,516.55],
      [679.57,641.95,515.95],[676.89,650.09,515.35],[674.21,658.23,514.75],[671.53,666.37,514.15],
      [668.85,674.51,513.55],[666.17,682.66,512.95],[663.49,690.8,512.35],[661.36,695.99,511.96],
      [658.52,700.82,511.57],[655.01,705.2,511.17],[650.92,709.04,510.78],[646.32,712.25,510.39],
      [641.31,714.78,509.99],[635.99,716.57,509.6],[630.48,717.58,509.21],[624.87,717.8,508.82],
      [619.29,717.22,508.42],[613.85,715.85,508.03],[608.66,713.72,507.64],[603.83,710.88,507.25],
      [599.45,707.37,506.85],[595.61,703.28,506.46],[592.4,698.68,506.07],[589.87,693.67,505.67],
      [588.08,688.35,505.28],[587.06,682.84,504.89],[586.85,677.23,504.5],[587.43,671.65,504.1],
      [588.8,666.21,503.71],[591.48,658.07,503.11],[594.16,649.93,502.51],[596.84,641.79,501.91],
      [599.52,633.64,501.31],[602.2,625.5,500.71],[604.88,617.36,500.11],[607.56,609.22,499.51],
      [610.24,601.08,498.91],[612.92,592.94,498.31],[615.6,584.79,497.71],[618.28,576.65,497.11],
      [620.96,568.51,496.51],[623.64,560.37,495.91],[626.32,552.23,495.31],[629,544.09,494.71],
      [631.68,535.94,494.11],[634.36,527.8,493.51],[637.04,519.66,492.91],[639.72,511.52,492.31],
      [642.39,503.38,491.71],[645.07,495.23,491.11],[647.75,487.09,490.51],[650.43,478.95,489.91],
      [653.11,470.81,489.31],[655.79,462.67,488.71],[658.47,454.53,488.11],[661.15,446.38,487.51],
      [663.83,438.24,486.91],[666.51,430.1,486.31],[669.19,421.96,485.71],[670.65,416.54,485.32],
      [671.48,410.99,484.93],[671.69,405.39,484.53],[671.27,399.79,484.14],[670.23,394.28,483.75],
      [668.58,388.92,483.36],[666.34,383.78,482.96],[663.53,378.92,482.57],[660.2,374.41,482.18],
      [656.39,370.29,481.78],[652.13,366.63,481.39],[647.5,363.47,481],[642.54,360.85,480.61],
      [637.32,358.8,480.21],[631.9,357.35,479.82],[626.35,356.51,479.43],[620.75,356.3,479.04],
      [615.15,356.72,478.64],[609.64,357.76,478.25],[604.28,359.42,477.86],[599.14,361.66,477.46],
      [594.28,364.46,477.07],[589.76,367.79,476.68],[585.65,371.61,476.29],[581.99,375.86,475.89],
      [578.83,380.5,475.5],[576.21,385.46,475.11],[574.16,390.68,474.72],[571.45,398.92,474.11],
      [568.73,407.15,473.5],[566.02,415.39,472.89],[563.31,423.63,472.29],[560.6,431.87,471.68],
      [557.89,440.11,471.07],[555.17,448.35,470.47],[552.46,456.59,469.86],[549.75,464.83,469.25],
      [547.04,473.06,468.64],[544.33,481.3,468.04],[541.62,489.54,467.43],[538.9,497.78,466.82],
      [536.19,506.02,466.22],[533.48,514.26,465.61],[530.77,522.5,465],[528.06,530.73,464.39],
      [525.34,538.97,463.79],[522.63,547.21,463.18],[519.92,555.45,462.57],[517.21,563.69,461.97],
      [514.5,571.93,461.36],[511.79,580.17,460.75],[509.07,588.4,460.14],[506.36,596.64,459.54],
      [503.65,604.88,458.93],[500.94,613.12,458.32],[498.23,621.36,457.72],[496.28,626.58,457.33],
      [493.93,631.64,456.94],[491.19,636.5,456.54],[488.08,641.13,456.15],[484.62,645.5,455.76],
      [480.83,649.6,455.37],[476.73,653.38,454.98],[472.35,656.83,454.59],[467.71,659.93,454.2],
      [462.85,662.66,453.81],[457.78,665,453.42],[452.55,666.93,453.03],[447.19,668.46,452.64],
      [441.72,669.56,452.25],[436.19,670.23,451.86],[430.61,670.47,451.47],[425.04,670.27,451.08],
      [419.5,669.64,450.69],[414.02,668.57,450.3],[408.65,667.09,449.91],[403.4,665.19,449.52],
      [398.33,662.88,449.13],[393.44,660.19,448.74],[388.78,657.12,448.35],[384.38,653.7,447.96],
      [380.25,649.95,447.57],[376.43,645.89,447.17],[372.94,641.54,446.78],[369.8,636.93,446.39],
      [367.03,632.09,446],[364.64,627.05,445.61],[362.66,621.84,445.22],[361.08,616.49,444.83],
      [359.93,611.03,444.44],[359.21,605.5,444.05],[358.92,599.93,443.66],[359.07,594.35,443.27],
      [359.65,588.81,442.88],[360.86,580.45,442.29],[362.06,572.1,441.7],[363.27,563.74,441.11],
      [364.48,555.39,440.52],[365.68,547.03,439.93],[366.89,538.68,439.34],[368.1,530.32,438.74],
      [369.3,521.97,438.15],[370.51,513.61,437.56],[371.72,505.26,436.97],[372.92,496.9,436.38],
      [374.13,488.55,435.79],[375.34,480.19,435.2],[376.54,471.84,434.61],[377.75,463.48,434.02],
      [378.96,455.13,433.43],[380.17,446.77,432.84],[381.37,438.42,432.24],[382.58,430.06,431.65],
      [383.79,421.71,431.06],[384.99,413.35,430.47],[386.2,405,429.88],[386.87,399.34,429.48],
      [387.26,393.65,429.08],[387.37,387.96,428.68],[387.19,382.26,428.28],[386.73,376.58,427.89],
      [385.99,370.93,427.49],[384.97,365.32,427.09],[383.66,359.78,426.69],[382.09,354.3,426.29],
      [380.24,348.91,425.89],[378.12,343.62,425.49],[375.75,338.44,425.09],[373.12,333.38,424.69],
      [370.24,328.46,424.3],[367.12,323.69,423.9],[363.76,319.09,423.5],[360.18,314.65,423.1],
      [356.38,310.4,422.7],[352.38,306.35,422.3],[348.18,302.5,421.9],[343.79,298.86,421.5],
      [339.23,295.45,421.1],[334.5,292.27,420.71],[329.62,289.33,420.31],[324.59,286.63,419.91],
      [319.44,284.19,419.51],[314.18,282.01,419.11],[308.81,280.09,418.71],[303.36,278.45,418.31],
      [297.82,277.07,417.91],[292.23,275.98,417.51],[286.59,275.16,417.11],[280.92,274.63,416.72],
      [275.22,274.38,416.32],[269.53,274.42,415.92],[263.83,274.74,415.52],[258.17,275.34,415.12],
      [252.54,276.22,414.72],[246.96,277.39,414.32],[241.44,278.83,413.92],[236.01,280.54,413.52],
      [230.67,282.52,413.13],[225.43,284.77,412.73],[220.31,287.27,412.33],[215.32,290.03,411.93],
      [210.48,293.03,411.53],[205.79,296.27,411.13],[201.27,299.74,410.73],[196.92,303.43,410.33],
      [190.53,309.14,409.73],[184.14,314.85,409.13],[177.75,320.56,408.53],[171.36,326.27,407.93],
      [164.96,331.98,407.33],[158.57,337.69,406.73],[152.18,343.4,406.13],[145.79,349.11,405.53],
      [139.4,354.83,404.93],[133,360.54,404.33],[126.61,366.25,403.73],[120.22,371.96,403.13],
      [113.83,377.67,402.53],[107.44,383.38,401.93],[101.05,389.09,401.33],[94.65,394.8,400.73],
      [88.26,400.51,400.13],[81.87,406.22,399.53],[75.48,411.94,398.93],[69.09,417.65,398.33],
      [62.7,423.36,397.73],[56.3,429.07,397.13],[49.91,434.78,396.53],[43.52,440.49,395.93],
      [37.13,446.2,395.33],[32.85,449.88,394.94],[28.42,453.38,394.54],[23.86,456.71,394.15],
      [19.17,459.86,393.75],[14.36,462.81,393.36],[9.44,465.58,392.96],[4.41,468.15,392.57],
      [-0.71,470.52,392.17],[-5.92,472.68,391.78],[-11.22,474.63,391.38],[-16.59,476.38,390.99],
      [-22.02,477.91,390.59],[-27.51,479.23,390.2],[-33.05,480.33,389.8],[-38.63,481.2,389.41],
      [-44.23,481.86,389.01],[-49.86,482.3,388.61],[-55.5,482.51,388.22],[-61.15,482.5,387.82],
      [-66.79,482.26,387.43],[-72.41,481.81,387.03],[-78.02,481.13,386.64],[-83.59,480.23,386.24],
      [-89.13,479.11,385.85],[-94.61,477.78,385.45],[-100.04,476.22,385.06],[-105.4,474.46,384.66],
      [-110.69,472.48,384.27],[-115.9,470.3,383.87],[-121.01,467.91,383.48],[-126.03,465.33,383.08],
      [-130.94,462.54,382.69],[-135.74,459.57,382.29],[-140.41,456.41,381.9],[-144.96,453.06,381.5],
      [-149.37,449.54,381.11],[-153.64,445.85,380.71],[-157.76,441.99,380.32],[-161.73,437.97,379.92],
      [-165.53,433.8,379.53],[-169.17,429.48,379.13],[-172.63,425.02,378.74],[-175.91,420.43,378.34],
      [-179.01,415.71,377.95],[-181.92,410.87,377.55],[-184.63,405.92,377.16],[-187.15,400.87,376.76],
      [-189.47,395.72,376.36],[-191.58,390.48,375.97],[-193.49,385.17,375.57],[-195.18,379.78,375.18],
      [-196.66,374.34,374.78],[-197.92,368.83,374.39],[-199.7,360.29,373.78],[-201.48,351.74,373.17],
      [-203.26,343.19,372.56],[-205.05,334.65,371.94],[-206.83,326.1,371.33],[-208.61,317.56,370.72],
      [-210.39,309.01,370.11],[-212.18,300.46,369.5],[-213.96,291.92,368.89],[-215.74,283.37,368.28],
      [-217.52,274.82,367.67],[-219.31,266.28,367.06],[-221.09,257.73,366.44],[-222.87,249.19,365.83],
      [-224.65,240.64,365.22],[-226.44,232.09,364.61],[-228.22,223.55,364],[-230,215,364],
      [-238,175,362],[-232,130,359],[-215,95,356],[-185,72,352],
      [-150,62,348],[-110,55,345],[-60,50,342],[-20,40,339],
      [-2,22,336],[-8,2,333],[-32,-8,330],[-70,-12,327],
      [-110,-18,324],[-150,-22,321],[-176,-34,318],[-182,-56,315],
      [-158,-66,312],[-112,-70,309],[-60,-75,306],[-18,-82,303],
      [2,-96,300],[-4,-118,297],[-30,-128,294],[-70,-133,291],
      [-110,-138,288],[-150,-142,285],[-176,-154,282],[-182,-176,279],
      [-158,-186,276],[-112,-190,273],[-60,-195,270],[-20,-198,267],
      [20,-210,264],[60,-220,261],[100,-218,258],[130,-205,256],
      [150,-188,254],[160,-168,252],[175,-150,251],[200,-148,250],
      [220,-162,249],[225,-185,248.5],[218,-205,248],[228,-225,247.5],
      [245,-235,246.7],[252.5,-239.15,246.7],[260,-243.3,246.12],[267.5,-247.44,245.55],
      [275,-251.59,244.97],[282.51,-255.74,244.4],[290.01,-259.89,243.82],[297.51,-264.03,243.24],
      [305.01,-268.18,242.67],[312.51,-272.33,242.09],[320.01,-276.48,241.52],[327.51,-280.62,240.94],
      [335.01,-284.77,240.36],[342.51,-288.92,239.79],[350.02,-293.07,239.21],[357.52,-297.21,238.64],
      [365.02,-301.36,238.06],[372.52,-305.51,237.48],[380.02,-309.66,236.91],[387.52,-313.8,236.33],
      [395.02,-317.95,235.76],[402.52,-322.1,235.18],[410.02,-326.25,234.6],[417.53,-330.39,234.03],
      [425.03,-334.54,233.45],[432.53,-338.69,232.88],[437.46,-341.53,232.49],[442.28,-344.55,232.11],
      [447,-347.75,231.73],[451.59,-351.11,231.35],[456.06,-354.64,230.96],[460.4,-358.32,230.58],
      [464.6,-362.16,230.2],[468.66,-366.15,229.82],[472.57,-370.29,229.43],[476.33,-374.56,229.05],
      [479.93,-378.97,228.67],[483.37,-383.5,228.29],[486.65,-388.16,227.9],[489.75,-392.93,227.52],
      [492.68,-397.81,227.14],[495.43,-402.8,226.76],[498,-407.88,226.37],[500.38,-413.05,225.99],
      [502.57,-418.3,225.61],[504.58,-423.63,225.23],[506.38,-429.03,224.84],[507.99,-434.49,224.46],
      [509.41,-440,224.08],[510.62,-445.56,223.7],[511.63,-451.16,223.31],[512.43,-456.8,222.93],
      [513.03,-462.46,222.55],[513.43,-468.14,222.17],[513.62,-473.83,221.78],[513.6,-479.52,221.4],
      [513.38,-485.21,221.02],[512.95,-490.88,220.64],[512.32,-496.54,220.25],[511.48,-502.17,219.87],
      [510.44,-507.77,219.49],[509.19,-513.32,219.11],[507.75,-518.83,218.72],[506.11,-524.28,218.34],
      [504.27,-529.67,217.96],[502.24,-534.98,217.58],[500.01,-540.22,217.19],[497.6,-545.38,216.81],
      [495,-550.44,216.43],[492.22,-555.41,216.04],[489.27,-560.28,215.66],[486.14,-565.03,215.28],
      [482.83,-569.67,214.9],[479.37,-574.18,214.51],[475.74,-578.57,214.13],[471.95,-582.82,213.75],
      [468.02,-586.93,213.37],[463.93,-590.9,212.98],[459.71,-594.71,212.6],[453.33,-600.27,212.03],
      [446.94,-605.83,211.46],[440.56,-611.39,210.9],[434.18,-616.96,210.33],[427.79,-622.52,209.76],
      [421.41,-628.08,209.19],[415.03,-633.64,208.62],[408.64,-639.2,208.05],[402.26,-644.76,207.48],
      [395.88,-650.32,206.91],[389.5,-655.88,206.34],[383.11,-661.44,205.78],[376.73,-667,205.21],
      [370.35,-672.56,204.64],[363.96,-678.12,204.07],[357.58,-683.68,203.5],[351.2,-689.24,202.93],
      [344.81,-694.81,202.36],[338.43,-700.37,201.79],[332.05,-705.93,201.22],[325.66,-711.49,200.66],
      [319.28,-717.05,200.09],[312.9,-722.61,199.52],[306.51,-728.17,198.95],[300.13,-733.73,198.38],
      [293.75,-739.29,197.81],[287.36,-744.85,197.24],[283.18,-748.71,196.86],[279.22,-752.8,196.48],
      [275.51,-757.11,196.09],[272.04,-761.62,195.71],[268.83,-766.33,195.33],[265.9,-771.21,194.95],
      [263.25,-776.24,194.57],[260.9,-781.42,194.18],[258.83,-786.73,193.8],[257.08,-792.14,193.42],
      [255.64,-797.65,193.04],[254.51,-803.22,192.65],[253.7,-808.86,192.27],[253.21,-814.53,191.89],
      [253.04,-820.22,191.51],[253.2,-825.91,191.12],[253.69,-831.58,190.74],[254.49,-837.21,190.36],
      [255.61,-842.79,189.98],[257.05,-848.3,189.59],[258.8,-853.71,189.21],[260.86,-859.02,188.83],
      [263.21,-864.2,188.45],[265.86,-869.24,188.06],[268.78,-874.12,187.68],[271.98,-878.83,187.3],
      [275.45,-883.34,186.92],[279.16,-887.66,186.53],[283.11,-891.75,186.15],[287.29,-895.61,185.77],
      [291.69,-899.23,185.39],[296.28,-902.6,185],[301.05,-905.69,184.62],[306,-908.51,184.24],
      [311.09,-911.05,183.86],[316.32,-913.29,183.47],[321.68,-915.23,183.09],[327.13,-916.86,182.71],
      [332.66,-918.18,182.33],[338.27,-919.18,181.94],[343.92,-919.86,181.56],[349.6,-920.22,181.18],
      [355.29,-920.25,180.8],[360.97,-919.96,180.41],[366.63,-919.35,180.03],[372.25,-918.42,179.65],
      [380.66,-916.77,179.07],[389.07,-915.13,178.5],[397.48,-913.49,177.92],[405.89,-911.84,177.35],
      [414.31,-910.2,176.77],[422.72,-908.55,176.19],[431.13,-906.91,175.62],[439.54,-905.26,175.04],
      [447.96,-903.62,174.47],[456.37,-901.97,173.89],[464.78,-900.33,173.31],[473.19,-898.69,172.74],
      [481.6,-897.04,172.16],[490.02,-895.4,171.59],[498.43,-893.75,171.01],[506.84,-892.11,170.43],
      [515.25,-890.46,169.86],[523.67,-888.82,169.28],[532.08,-887.18,168.71],[540.49,-885.53,168.13],
      [548.9,-883.89,167.55],[557.31,-882.24,166.98],[565.73,-880.6,166.4],[574.14,-878.95,165.83],
      [582.55,-877.31,165.25],[588.18,-876.44,164.87],[593.87,-876.02,164.48],[599.57,-876.06,164.1],
      [605.24,-876.55,163.72],[610.86,-877.49,163.33],[616.39,-878.88,162.95],[621.79,-880.7,162.57],
      [627.03,-882.95,162.19],[632.07,-885.61,161.8],[636.88,-888.66,161.42],[641.44,-892.08,161.04],
      [645.71,-895.86,160.65],[649.66,-899.96,160.27],[653.27,-904.37,159.89],[656.52,-909.05,159.5],
      [659.39,-913.98,159.12],[661.86,-919.12,158.74],[663.9,-924.43,158.36],[665.52,-929.9,157.97],
      [666.7,-935.48,157.59],[667.43,-941.13,157.21],[667.7,-946.82,156.82],[667.52,-952.52,156.44],
      [666.89,-958.18,156.06],[665.81,-963.78,155.67],[664.29,-969.27,155.29],[662.33,-974.62,154.91],
      [659.95,-979.8,154.53],[657.17,-984.77,154.14],[654,-989.51,153.76],[650.46,-993.98,153.38],
      [646.58,-998.15,152.99],[642.38,-1002,152.61],[637.88,-1005.5,152.23],[633.12,-1008.63,151.85],
      [625.78,-1013.06,151.27],[618.44,-1017.48,150.69],[611.09,-1021.9,150.12],[603.75,-1026.32,149.54],
      [596.41,-1030.74,148.97],[589.07,-1035.17,148.39],[581.72,-1039.59,147.81],[574.38,-1044.01,147.24],
      [567.04,-1048.43,146.66],[559.7,-1052.86,146.09],[552.35,-1057.28,145.51],[545.01,-1061.7,144.93],
      [537.67,-1066.12,144.36],[530.33,-1070.55,143.78],[522.98,-1074.97,143.21],[515.64,-1079.39,142.63],
      [508.3,-1083.81,142.05],[500.96,-1088.24,141.48],[493.61,-1092.66,140.9],[486.27,-1097.08,140.33],
      [478.93,-1101.5,139.75],[471.59,-1105.93,139.17],[464.24,-1110.35,138.6],[456.9,-1114.77,138.02],
      [449.56,-1119.19,137.45],[442.22,-1123.61,136.87],[434.87,-1128.04,136.29],[427.53,-1132.46,135.72],
      [420.19,-1136.88,135.14],[412.85,-1141.3,134.57],[408.3,-1144.42,134.19],[404.16,-1148.06,133.82],
      [400.48,-1152.15,133.45],[397.31,-1156.66,133.08],[394.69,-1161.51,132.71],[392.67,-1166.64,132.34],
      [391.27,-1171.96,131.97],[390.5,-1177.42,131.6],[390.39,-1182.93,131.23],[390.94,-1188.41,130.86],
      [392.13,-1193.8,130.49],[393.94,-1199,130.12],[396.37,-1203.95,129.75],[399.36,-1208.58,129.38],
      [402.87,-1212.82,129.01],[406.87,-1216.61,128.64],[411.28,-1219.91,128.27],[416.06,-1222.66,127.9],
      [421.12,-1224.83,127.53],[426.41,-1226.38,127.16],[431.85,-1227.29,126.79],[437.35,-1227.55,126.42],
      [442.85,-1227.16,126.05],[448.26,-1226.12,125.68],[453.51,-1224.45,125.31],[461.42,-1221.4,124.74],
      [469.34,-1218.36,124.17],[477.26,-1215.31,123.6],[485.17,-1212.26,123.03],[493.09,-1209.21,122.46],
      [501,-1206.16,121.89],[508.92,-1203.12,121.32],[516.83,-1200.07,120.75],[524.75,-1197.02,120.18],
      [532.66,-1193.97,119.61],[540.58,-1190.92,119.04],[548.5,-1187.87,118.47],[556.41,-1184.83,117.9],
      [564.33,-1181.78,117.33],[572.24,-1178.73,116.76],[580.16,-1175.68,116.19],[588.07,-1172.63,115.62],
      [595.99,-1169.59,115.05],[603.9,-1166.54,114.48],[611.82,-1163.49,113.91],[619.74,-1160.44,113.34],
      [627.65,-1157.39,112.77],[635.57,-1154.35,112.2],[643.48,-1151.3,111.63],[651.4,-1148.25,111.06],
      [659.31,-1145.2,110.49],[667.23,-1142.15,109.92],[675.14,-1139.11,109.35],[683.06,-1136.06,108.78],
      [690.97,-1133.01,108.21],[698.89,-1129.96,107.64],[706.81,-1126.91,107.07],[712.18,-1125.31,106.69],
      [717.74,-1124.58,106.31],[723.35,-1124.72,105.94],[728.87,-1125.73,105.56],[734.16,-1127.6,105.18],
      [739.09,-1130.27,104.81],[743.55,-1133.68,104.43],[747.41,-1137.75,104.05],[750.6,-1142.37,103.68],
      [753.02,-1147.43,103.3],[754.62,-1152.81,102.92],[755.35,-1158.37,102.54],[755.21,-1163.98,102.17],
      [754.2,-1169.49,101.79],[752.33,-1174.78,101.41],[749.66,-1179.72,101.04],[746.25,-1184.17,100.66],
      [742.18,-1188.04,100.28],[737.56,-1191.22,99.91],[732.5,-1193.64,99.53],[724.5,-1196.72,98.95],
      [716.5,-1199.8,98.38],[708.5,-1202.88,97.8],[700.51,-1205.96,97.22],[692.51,-1209.04,96.65],
      [684.51,-1212.12,96.07],[676.51,-1215.2,95.5],[668.51,-1218.28,94.92],[660.51,-1221.36,94.34],
      [652.51,-1224.44,93.77],[644.51,-1227.52,93.19],[636.51,-1230.6,92.62],[628.52,-1233.68,92.04],
      [620.52,-1236.76,91.46],[612.52,-1239.84,90.89],[604.52,-1242.92,90.31],[596.52,-1246,89.74],
      [588.52,-1249.08,89.16],[580.52,-1252.16,88.58],[572.52,-1255.24,88.01],[564.52,-1258.32,87.43],
      [556.53,-1261.4,86.86],[548.53,-1264.48,86.28],[540.53,-1267.56,85.7],[532.53,-1270.64,85.13],
      [524.53,-1273.72,84.55],[516.53,-1276.8,83.98],[508.53,-1279.88,83.4],[500.53,-1282.96,82.82],
      [492.53,-1286.04,82.25],[484.54,-1289.12,81.67],[476.54,-1292.2,81.1],[468.54,-1295.28,80.52],
      [460.54,-1298.36,79.94],[452.54,-1301.44,79.37],[447.29,-1303.67,78.99],[442.2,-1306.24,78.6],
      [437.3,-1309.14,78.22],[432.6,-1312.35,77.84],[428.12,-1315.88,77.45],[423.88,-1319.69,77.07],
      [419.91,-1323.78,76.69],[416.22,-1328.12,76.3],[412.83,-1332.7,75.92],[409.74,-1337.49,75.54],
      [406.99,-1342.48,75.16],[404.56,-1347.64,74.77],[402.49,-1352.95,74.39],[400.78,-1358.38,74.01],
      [399.43,-1363.92,73.62],[398.45,-1369.54,73.24],[397.85,-1375.2,72.86],[397.62,-1380.9,72.47],
      [397.77,-1386.59,72.09],[398.3,-1392.27,71.71],[399.21,-1397.9,71.33],[400.85,-1406.31,70.75],
      [402.5,-1414.72,70.17],[404.14,-1423.13,69.6],[405.79,-1431.54,69.02],[407.43,-1439.96,68.45],
      [409.08,-1448.37,67.87],[410.72,-1456.78,67.29],[412.36,-1465.19,66.72],[414.01,-1473.61,66.14],
      [415.65,-1482.02,65.57],[417.3,-1490.43,64.99],[418.94,-1498.84,64.41],[420.59,-1507.25,63.84],
      [422.23,-1515.67,63.26],[423.88,-1524.08,62.69],[425.52,-1532.49,62.11],[427.16,-1540.9,61.53],
      [428.81,-1549.32,60.96],[430.45,-1557.73,60.38],[432.1,-1566.14,59.81],[433.74,-1574.55,59.23],
      [435.39,-1582.96,58.65],[437.03,-1591.38,58.08],[438.68,-1599.79,57.5],[440.32,-1608.2,56.93],
      [441.96,-1616.61,56.35],[443.61,-1625.03,55.77],[445.25,-1633.44,55.2],[446.9,-1641.85,54.62],
      [448.54,-1650.26,54.05],[450.19,-1658.67,53.47],[451.83,-1667.09,52.89],[453.47,-1675.5,52.32],
      [455.12,-1683.91,51.74],[456.76,-1692.32,51.17],[458.41,-1700.74,50.59],[460.05,-1709.15,50.01],
      [461.7,-1717.56,49.44],[463.34,-1725.97,48.86],[464.99,-1734.38,48.29],[465.79,-1739.91,47.91],
      [466.05,-1745.49,47.54],[465.76,-1751.07,47.16],[464.93,-1756.59,46.78],[463.57,-1762.01,46.41],
      [461.68,-1767.26,46.03],[459.29,-1772.31,45.66],[456.42,-1777.1,45.28],[453.09,-1781.59,44.91],
      [449.35,-1785.73,44.53],[445.21,-1789.49,44.16],[440.73,-1792.82,43.78],[435.95,-1795.7,43.41],
      [430.91,-1798.1,43.03],[425.65,-1800,42.66],[420.24,-1801.38,42.28],[414.72,-1802.22,41.91],
      [409.14,-1802.52,41.53],[403.56,-1802.27,41.15],[398.03,-1801.48,40.78],[392.61,-1800.15,40.4],
      [387.34,-1798.3,40.03],[382.27,-1795.95,39.65],[377.46,-1793.11,39.28],[372.95,-1789.81,38.9],
      [366.31,-1784.44,38.33],[359.66,-1779.07,37.75],[353.01,-1773.7,37.18],[346.37,-1768.33,36.61],
      [339.72,-1762.96,36.03],[333.07,-1757.59,35.46],[326.43,-1752.22,34.88],[319.78,-1746.85,34.31],
      [313.14,-1741.48,33.73],[306.49,-1736.11,33.16],[299.84,-1730.74,32.59],[293.2,-1725.37,32.01],
      [286.55,-1720,31.44],[279.9,-1714.63,30.86],[273.26,-1709.26,30.29],[266.61,-1703.89,29.72],
      [259.96,-1698.52,29.14],[253.32,-1693.15,28.57],[246.67,-1687.78,27.99],[240.03,-1682.4,27.42],
      [233.38,-1677.03,26.84],[226.73,-1671.66,26.27],[220.09,-1666.29,25.7],[213.44,-1660.92,25.12],
      [206.79,-1655.55,24.55],[200.15,-1650.18,23.97],[193.5,-1644.81,23.4],[186.86,-1639.44,22.82],
      [180.21,-1634.07,22.25],[173.56,-1628.7,21.68],[166.92,-1623.33,21.1],[160.27,-1617.96,20.53],
      [153.62,-1612.59,19.95],[146.98,-1607.22,19.38],[140.33,-1601.85,18.81],[133.68,-1596.48,18.23],
      [127.04,-1591.11,17.66],[120.39,-1585.74,17.08],[113.75,-1580.37,16.51],[107.1,-1574.99,15.93],
      [100.45,-1569.62,15.36],[93.81,-1564.25,14.79],[87.16,-1558.88,14.21],[80.51,-1553.51,13.64],
      [73.87,-1548.14,13.06],[67.22,-1542.77,12.49],[60.57,-1537.4,11.91],[53.93,-1532.03,11.34],
      [47.28,-1526.66,10.77],[40.64,-1521.29,10.19],[33.99,-1515.92,9.62],[27.34,-1510.55,9.04],
      [20.7,-1505.18,8.47],[14.05,-1499.81,7.89],[7.4,-1494.44,7.32],[0.76,-1489.07,6.75],
      [-5.89,-1483.7,6.17],
    ],
  },
  // Extended Irohazaka: a summit-gate approach with two wide descending bends
  // and a valley sightline, the preserved compact alternating switchbacks as the
  // middle, then a less regular three-hairpin lower section and a flowing forest
  // exit to the Nikko finish. Heights stay distance-based so the tight original
  // switchbacks keep a readable grade.
  irohazaka: {
    id:'irohazaka', label:'IROHAZAKA', subtitle:'IROHAZAKA · DOWNHILL', mapTitle:'IROHAZAKA', japanese:'いろは坂', mapStart:'SUMMIT', mapFinish:'NIKKO FINISH', mapFeature:'HAIRPINS',
    elevated:true, closed:false, style:'akina', map:true, halfWidth:8, shoulder:3.2, segments:2400, bounds:{x:1330,z:1530},
    spline:[
      [1209.42,899.01,493.93],[1215.65,894.23,493.54],[1222.63,890.62,493.15],
      [1230.12,888.27,492.75],[1237.91,887.25,492.36],[1245.75,887.61,491.97],[1253.42,889.32,491.57],
      [1260.67,892.33,491.18],[1267.29,896.56,490.79],[1273.07,901.87,490.4],[1277.84,908.11,490],
      [1281.46,915.08,489.61],[1283.81,922.58,489.22],[1284.83,930.37,488.83],[1284.47,938.21,488.43],
      [1282.76,945.88,488.04],[1279.75,953.13,487.65],[1275.52,959.75,487.25],[1270.2,965.53,486.86],
      [1261.45,973.53,486.27],[1252.7,981.52,485.68],[1243.96,989.52,485.08],[1235.21,997.51,484.49],
      [1226.46,1005.5,483.9],[1217.71,1013.5,483.31],[1208.96,1021.49,482.71],[1200.21,1029.49,482.12],
      [1191.46,1037.48,481.53],[1182.71,1045.48,480.94],[1173.96,1053.47,480.34],[1165.21,1061.47,479.75],
      [1156.46,1069.46,479.16],[1147.71,1077.46,478.57],[1138.96,1085.45,477.97],[1130.22,1093.45,477.38],
      [1121.47,1101.44,476.79],[1112.72,1109.44,476.2],[1103.97,1117.43,475.6],[1095.22,1125.43,475.01],
      [1086.47,1133.42,474.42],[1077.72,1141.42,473.82],[1068.97,1149.41,473.23],[1060.22,1157.41,472.64],
      [1051.47,1165.4,472.05],[1042.72,1173.4,471.45],[1033.97,1181.39,470.86],[1027.84,1186.3,470.47],
      [1021.12,1190.36,470.08],[1013.93,1193.52,469.68],[1006.38,1195.7,469.29],[998.62,1196.89,468.9],
      [990.77,1197.05,468.51],[982.96,1196.18,468.11],[975.34,1194.3,467.72],[968.02,1191.45,467.33],
      [961.14,1187.66,466.93],[954.81,1183.01,466.54],[949.15,1177.57,466.15],[944.24,1171.44,465.76],
      [940.17,1164.72,465.36],[937.02,1157.52,464.97],[934.83,1149.98,464.58],[933.65,1142.21,464.19],
      [933.49,1134.36,463.79],[934.35,1126.56,463.4],[936.23,1118.93,463.01],[939.09,1111.61,462.62],
      [942.88,1104.73,462.22],[947.53,1098.41,461.83],[952.97,1092.74,461.44],[961.77,1084.7,460.84],
      [970.57,1076.65,460.24],[979.37,1068.61,459.65],[988.18,1060.57,459.05],[996.98,1052.53,458.46],
      [1005.78,1044.48,457.86],[1014.58,1036.44,457.26],[1023.38,1028.4,456.67],[1032.18,1020.35,456.07],
      [1040.99,1012.31,455.48],[1049.79,1004.27,454.88],[1058.59,996.23,454.28],[1067.39,988.18,453.69],
      [1076.19,980.14,453.09],[1085,972.1,452.49],[1093.8,964.05,451.9],[1102.6,956.01,451.3],
      [1111.4,947.97,450.71],[1120.2,939.93,450.11],[1129.01,931.88,449.51],[1137.81,923.84,448.92],
      [1146.61,915.8,448.32],[1155.41,907.76,447.73],[1164.21,899.71,447.13],[1173.01,891.67,446.53],
      [1181.82,883.63,445.94],[1187.38,878.08,445.54],[1192.43,872.07,445.15],[1196.95,865.64,444.76],
      [1200.88,858.85,444.37],[1204.21,851.73,443.97],[1206.91,844.36,443.58],[1208.95,836.77,443.19],
      [1210.33,829.04,442.8],[1211.02,821.22,442.4],[1211.03,813.36,442.01],[1210.36,805.54,441.62],
      [1209.01,797.8,441.22],[1206.99,790.21,440.83],[1204.31,782.83,440.44],[1201,775.71,440.05],
      [1197.08,768.9,439.65],[1192.59,762.46,439.26],[1187.55,756.44,438.87],[1182,750.87,438.48],
      [1175.99,745.82,438.08],[1169.56,741.3,437.69],[1162.77,737.37,437.3],[1155.66,734.04,436.91],
      [1148.28,731.34,436.51],[1140.69,729.3,436.12],[1132.96,727.92,435.73],[1125.14,727.23,435.33],
      [1117.29,727.22,434.94],[1109.46,727.89,434.55],[1101.72,729.24,434.16],[1094.13,731.27,433.76],
      [1086.75,733.94,433.37],[1075.9,738.42,432.78],[1065.05,742.9,432.2],[1054.19,747.37,431.61],
      [1043.34,751.85,431.02],[1032.49,756.33,430.44],[1021.64,760.81,429.85],[1010.79,765.28,429.26],
      [999.94,769.76,428.68],[989.08,774.24,428.09],[978.23,778.71,427.5],[967.38,783.19,426.91],
      [956.53,787.67,426.33],[945.68,792.15,425.74],[934.83,796.62,425.15],[923.97,801.1,424.57],
      [913.12,805.58,423.98],[902.27,810.06,423.39],[891.42,814.53,422.81],[880.57,819.01,422.22],
      [869.71,823.49,421.63],[858.86,827.96,421.04],[848.01,832.44,420.46],[837.16,836.92,419.87],
      [829.72,839.7,419.47],[822.11,841.99,419.08],[814.37,843.77,418.68],[806.52,845.03,418.28],
      [798.62,845.77,417.88],[790.67,845.99,417.49],[782.74,845.68,417.09],[774.84,844.84,416.69],
      [767.01,843.49,416.3],[759.29,841.62,415.9],[751.71,839.24,415.5],[744.3,836.37,415.1],
      [737.1,833.01,414.71],[730.14,829.19,414.31],[723.44,824.91,413.91],[717.05,820.2,413.52],
      [710.98,815.07,413.12],[705.26,809.56,412.72],[699.92,803.68,412.32],[694.98,797.46,411.93],
      [690.46,790.92,411.53],[686.38,784.1,411.13],[682.77,777.03,410.73],[679.63,769.73,410.34],
      [676.97,762.24,409.94],[674.83,754.6,409.54],[673.19,746.82,409.15],[672.07,738.96,408.75],
      [671.47,731.04,408.35],[670.97,719.14,407.76],[670.46,707.25,407.16],[669.96,695.35,406.57],
      [669.46,683.46,405.97],[668.95,671.57,405.38],[668.45,659.67,404.78],[667.95,647.78,404.18],
      [667.45,635.88,403.59],[666.94,623.99,402.99],[666.44,612.1,402.4],[665.94,600.2,401.8],
      [665.44,588.31,401.21],[664.93,576.41,400.61],[664.43,564.52,400.02],[663.93,552.62,399.42],
      [663.43,540.73,398.83],[662.92,528.84,398.23],[662.42,516.94,397.64],[661.92,505.05,397.04],
      [661.41,493.15,396.45],[660.91,481.26,395.85],[660.41,473.42,395.46],[659.57,465.61,395.07],
      [658.38,457.85,394.67],[656.86,450.14,394.28],[655,442.51,393.89],[652.82,434.97,393.5],
      [650.3,427.53,393.1],[647.47,420.2,392.71],[644.31,413.01,392.32],[640.85,405.96,391.92],
      [637.08,399.07,391.53],[633.02,392.35,391.14],[628.66,385.81,390.75],[624.03,379.47,390.35],
      [619.12,373.34,389.96],[613.95,367.43,389.57],[608.53,361.75,389.18],[602.86,356.31,388.78],
      [596.96,351.12,388.39],[590.84,346.2,388],[584.52,341.55,387.6],[577.99,337.17,387.21],
      [571.28,333.09,386.82],[564.4,329.3,386.43],[557.36,325.82,386.03],[550.18,322.65,385.64],
      [542.86,319.79,385.25],[535.43,317.25,384.86],[527.89,315.05,384.46],[520.27,313.17,384.07],
      [512.57,311.62,383.68],[504.8,310.42,383.29],[497,309.55,382.89],[489.16,309.03,382.5],
      [481.31,308.85,382.11],[473.46,309.01,381.71],[465.62,309.51,381.32],[457.81,310.35,380.93],
      [450.05,311.54,380.54],[442.34,313.06,380.14],[434.71,314.92,379.75],[427.17,317.1,379.36],
      [419.73,319.62,378.97],[412.4,322.45,378.57],[405.21,325.61,378.18],[398.16,329.07,377.79],
      [391.27,332.84,377.39],[384.55,336.9,377],[378.01,341.26,376.61],[371.67,345.89,376.22],
      [365.54,350.8,375.82],[359.63,355.97,375.43],[350.69,364.14,374.83],[341.76,372.3,374.22],
      [332.82,380.47,373.62],[323.88,388.63,373.01],[314.95,396.8,372.4],[306.01,404.96,371.8],
      [297.07,413.13,371.19],[288.14,421.3,370.59],[279.2,429.46,369.98],[270.26,437.63,369.38],
      [261.33,445.79,368.77],[252.39,453.96,368.17],[243.46,462.12,367.56],[234.52,470.29,366.96],
      [225.58,478.46,366.35],[216.65,486.62,365.75],[207.71,494.79,365.14],[198.77,502.95,364.54],
      [189.84,511.12,363.93],[183.88,516.37,363.53],[177.73,521.4,363.14],[171.41,526.21,362.74],
      [164.91,530.79,362.34],[158.26,535.13,361.95],[151.45,539.23,361.55],[144.5,543.07,361.15],
      [137.42,546.67,360.75],[130.21,550.01,360.36],[122.88,553.08,359.96],[115.45,555.89,359.56],
      [107.92,558.42,359.16],[100.31,560.69,358.77],[92.62,562.68,358.37],[84.86,564.38,357.97],
      [77.04,565.81,357.58],[69.18,566.96,357.18],[61.28,567.82,356.78],[53.36,568.39,356.38],
      [45.42,568.68,355.99],[37.48,568.68,355.59],[29.54,568.39,355.19],[21.62,567.82,354.8],
      [13.72,566.96,354.4],[5.86,565.82,354],[-1.96,564.39,353.6],[-9.72,562.69,353.21],
      [-17.41,560.7,352.81],[-25.03,558.44,352.41],[-32.55,555.9,352.01],[-39.99,553.1,351.62],
      [-47.31,550.02,351.22],[-54.52,546.69,350.82],[-61.61,543.1,350.43],[-68.56,539.25,350.03],
      [-75.37,535.16,349.63],[-82.02,530.82,349.23],[-88.52,526.24,348.84],[-94.84,521.43,348.44],
      [-100.99,516.4,348.04],[-106.95,511.15,347.65],[-112.72,505.69,347.25],[-118.29,500.02,346.85],
      [-123.64,494.16,346.45],[-128.79,488.1,346.06],[-133.71,481.87,345.66],[-138.4,475.46,345.26],
      [-142.86,468.88,344.86],[-147.08,462.15,344.47],[-151.05,455.27,344.07],[-154.78,448.25,343.67],
      [-158.24,441.1,343.28],[-161.45,433.84,342.88],[-164.39,426.46,342.48],[-167.06,418.97,342.08],
      [-169.46,411.4,341.69],[-171.59,403.75,341.29],[-173.44,396.02,340.89],[-176.05,384.16,340.29],
      [-178.66,372.3,339.68],[-181.27,360.45,339.07],[-183.88,348.59,338.46],[-186.5,336.73,337.86],
      [-189.11,324.87,337.25],[-191.72,313.01,336.64],[-194.33,301.15,336.04],[-196.94,289.29,335.43],
      [-199.55,277.43,334.82],[-202.17,265.58,334.21],[-204.78,253.72,333.61],[-207.39,241.86,333],
      [-210,230,333],[-220,180,329.39],[-200,140,326.22],[-150,125,322.53],
      [-65,125,316.51],[30,125,309.78],[100,115,304.77],[110,95,303.19],
      [95,76,301.47],[20,75,296.16],[-80,75,289.08],[-150,65,284.07],
      [-160,45,282.49],[-145,26,280.77],[-70,25,275.46],[30,25,268.38],
      [100,15,263.37],[110,-5,261.79],[95,-24,260.08],[20,-25,254.76],
      [-80,-25,247.68],[-150,-35,242.68],[-160,-55,241.09],[-145,-74,239.38],
      [-70,-75,234.07],[30,-75,226.98],[100,-90,221.91],[150,-120,217.79],
      [195,-165,213.28],[220,-220,209],[224.72,-230.67,209],[229.44,-241.34,208.42],
      [234.16,-252.01,207.83],[238.88,-262.68,207.25],[243.6,-273.35,206.67],[248.32,-284.02,206.08],
      [253.04,-294.69,205.5],[257.76,-305.36,204.92],[262.48,-316.03,204.33],[267.2,-326.69,203.75],
      [271.91,-337.36,203.17],[276.63,-348.03,202.58],[281.35,-358.7,202],[286.07,-369.37,201.42],
      [290.79,-380.04,200.83],[295.51,-390.71,200.25],[300.23,-401.38,199.67],[304.95,-412.05,199.08],
      [308,-419.43,198.68],[310.67,-426.94,198.29],[312.96,-434.58,197.89],[314.88,-442.33,197.49],
      [316.4,-450.16,197.09],[317.53,-458.06,196.69],[318.27,-466,196.29],[318.6,-473.98,195.89],
      [318.55,-481.95,195.49],[318.09,-489.92,195.09],[317.24,-497.85,194.7],[315.99,-505.73,194.3],
      [314.35,-513.54,193.9],[312.32,-521.26,193.5],[309.92,-528.87,193.1],[307.13,-536.34,192.7],
      [303.98,-543.67,192.3],[300.46,-550.83,191.9],[296.59,-557.81,191.5],[292.38,-564.59,191.1],
      [287.84,-571.15,190.71],[282.98,-577.47,190.31],[277.8,-583.55,189.91],[272.33,-589.36,189.51],
      [266.58,-594.88,189.11],[260.56,-600.12,188.71],[254.28,-605.05,188.31],[247.77,-609.66,187.91],
      [241.04,-613.94,187.51],[234.1,-617.87,187.12],[226.97,-621.46,186.72],[219.68,-624.69,186.32],
      [212.23,-627.55,185.92],[204.65,-630.03,185.52],[196.95,-632.14,185.12],[185.36,-635,184.52],
      [173.77,-637.86,183.93],[162.19,-640.72,183.33],[150.6,-643.58,182.73],[139.01,-646.44,182.14],
      [127.42,-649.3,181.54],[115.83,-652.15,180.94],[104.25,-655.01,180.35],[92.66,-657.87,179.75],
      [81.07,-660.73,179.15],[69.48,-663.59,178.56],[57.89,-666.45,177.96],[46.31,-669.31,177.36],
      [34.72,-672.17,176.77],[23.13,-675.03,176.17],[11.54,-677.89,175.57],[-0.05,-680.75,174.98],
      [-11.63,-683.61,174.38],[-23.22,-686.47,173.78],[-34.81,-689.33,173.19],[-46.4,-692.19,172.59],
      [-57.98,-695.05,171.99],[-69.57,-697.91,171.39],[-81.16,-700.77,170.8],[-92.75,-703.63,170.2],
      [-104.34,-706.48,169.6],[-115.92,-709.34,169.01],[-127.51,-712.2,168.41],[-139.1,-715.06,167.81],
      [-150.69,-717.92,167.22],[-162.28,-720.78,166.62],[-169.78,-723.09,166.23],[-176.99,-726.22,165.84],
      [-183.79,-730.14,165.44],[-190.12,-734.8,165.05],[-195.88,-740.13,164.66],[-201.01,-746.08,164.26],
      [-205.44,-752.56,163.87],[-209.12,-759.5,163.48],[-212,-766.81,163.09],[-214.04,-774.39,162.69],
      [-215.22,-782.16,162.3],[-215.52,-790.01,161.91],[-214.94,-797.84,161.52],[-213.49,-805.56,161.12],
      [-211.19,-813.07,160.73],[-208.05,-820.27,160.34],[-204.14,-827.08,159.94],[-199.48,-833.4,159.55],
      [-194.14,-839.16,159.16],[-188.2,-844.29,158.77],[-181.71,-848.73,158.37],[-174.77,-852.4,157.98],
      [-167.47,-855.28,157.59],[-159.88,-857.32,157.2],[-152.12,-858.5,156.8],[-144.27,-858.81,156.41],
      [-136.44,-858.23,156.02],[-128.72,-856.78,155.63],[-117.22,-853.94,155.03],[-105.72,-851.1,154.44],
      [-94.23,-848.27,153.85],[-82.73,-845.43,153.26],[-71.23,-842.59,152.66],[-59.73,-839.75,152.07],
      [-48.24,-836.92,151.48],[-36.74,-834.08,150.89],[-25.24,-831.24,150.3],[-13.74,-828.41,149.7],
      [-2.25,-825.57,149.11],[9.25,-822.73,148.52],[20.75,-819.89,147.93],[32.24,-817.06,147.34],
      [43.74,-814.22,146.74],[55.24,-811.38,146.15],[66.74,-808.55,145.56],[78.23,-805.71,144.97],
      [89.73,-802.87,144.38],[101.23,-800.03,143.78],[112.72,-797.2,143.19],[124.22,-794.36,142.6],
      [135.72,-791.52,142.01],[147.22,-788.69,141.41],[158.71,-785.85,140.82],[170.21,-783.01,140.23],
      [181.71,-780.17,139.64],[193.21,-777.34,139.05],[204.7,-774.5,138.45],[216.2,-771.66,137.86],
      [227.7,-768.83,137.27],[239.19,-765.99,136.68],[250.69,-763.15,136.09],[262.19,-760.31,135.49],
      [273.69,-757.48,134.9],[285.18,-754.64,134.31],[296.68,-751.8,133.72],[308.18,-748.97,133.13],
      [316.06,-747.62,132.73],[324.06,-747.43,132.33],[332,-748.4,131.93],[339.72,-750.51,131.53],
      [347.04,-753.72,131.13],[353.83,-757.95,130.73],[359.93,-763.13,130.33],[365.22,-769.13,129.93],
      [369.58,-775.84,129.53],[372.92,-783.11,129.13],[375.17,-790.78,128.73],[376.29,-798.7,128.33],
      [376.25,-806.7,127.93],[375.05,-814.61,127.53],[372.71,-822.26,127.13],[369.29,-829.49,126.73],
      [364.86,-836.15,126.33],[359.51,-842.1,125.93],[353.36,-847.21,125.53],[346.52,-851.37,125.13],
      [339.16,-854.5,124.73],[327.85,-858.37,124.13],[316.54,-862.23,123.53],[305.23,-866.09,122.93],
      [293.92,-869.96,122.34],[282.62,-873.82,121.74],[271.31,-877.69,121.14],[260,-881.55,120.54],
      [248.69,-885.41,119.95],[237.38,-889.28,119.35],[226.07,-893.14,118.75],[214.76,-897,118.15],
      [203.45,-900.87,117.55],[192.14,-904.73,116.96],[180.83,-908.59,116.36],[169.52,-912.46,115.76],
      [158.21,-916.32,115.16],[146.9,-920.19,114.57],[135.59,-924.05,113.97],[124.28,-927.91,113.37],
      [112.97,-931.78,112.77],[101.66,-935.64,112.18],[90.35,-939.5,111.58],[79.05,-943.37,110.98],
      [67.74,-947.23,110.38],[56.43,-951.09,109.79],[45.12,-954.96,109.19],[33.81,-958.82,108.59],
      [22.5,-962.69,107.99],[11.19,-966.55,107.4],[-0.12,-970.41,106.8],[-11.43,-974.28,106.2],
      [-22.74,-978.14,105.6],[-34.05,-982,105.01],[-45.36,-985.87,104.41],[-56.67,-989.73,103.81],
      [-67.98,-993.6,103.21],[-79.29,-997.46,102.62],[-90.6,-1001.32,102.02],[-101.91,-1005.19,101.42],
      [-113.22,-1009.05,100.82],[-124.53,-1012.91,100.23],[-131.86,-1015.8,99.83],[-138.89,-1019.36,99.44],
      [-145.56,-1023.55,99.04],[-151.82,-1028.35,98.65],[-157.61,-1033.7,98.26],[-162.87,-1039.56,97.86],
      [-167.57,-1045.89,97.47],[-171.66,-1052.62,97.07],[-175.12,-1059.71,96.68],[-177.9,-1067.08,96.29],
      [-179.99,-1074.68,95.89],[-181.36,-1082.44,95.5],[-182.01,-1090.3,95.1],[-181.93,-1098.18,94.71],
      [-181.12,-1106.02,94.31],[-179.59,-1113.75,93.92],[-177.35,-1121.31,93.53],[-174.42,-1128.62,93.13],
      [-170.82,-1135.63,92.74],[-166.59,-1142.28,92.34],[-161.77,-1148.52,91.95],[-156.38,-1154.27,91.56],
      [-150.49,-1159.5,91.16],[-144.14,-1164.17,90.77],[-137.38,-1168.23,90.37],[-130.28,-1171.64,89.98],
      [-122.89,-1174.38,89.59],[-115.28,-1176.43,89.19],[-107.51,-1177.76,88.8],[-99.65,-1178.37,88.4],
      [-91.77,-1178.25,88.01],[-83.94,-1177.39,87.62],[-71.98,-1175.53,87.01],[-60.02,-1173.66,86.41],
      [-48.05,-1171.8,85.8],[-36.09,-1169.93,85.19],[-24.13,-1168.07,84.59],[-12.17,-1166.2,83.98],
      [-0.21,-1164.34,83.38],[11.75,-1162.47,82.77],[23.71,-1160.61,82.17],[35.67,-1158.75,81.56],
      [47.63,-1156.88,80.96],[59.59,-1155.02,80.35],[71.55,-1153.15,79.75],[83.51,-1151.29,79.14],
      [95.47,-1149.42,78.54],[107.43,-1147.56,77.93],[119.4,-1145.69,77.33],[131.36,-1143.83,76.72],
      [143.32,-1141.96,76.12],[155.28,-1140.1,75.51],[167.24,-1138.23,74.91],[179.2,-1136.37,74.3],
      [191.16,-1134.5,73.69],[203.12,-1132.64,73.09],[215.08,-1130.77,72.48],[227.04,-1128.91,71.88],
      [239,-1127.04,71.27],[250.96,-1125.18,70.67],[262.92,-1123.31,70.06],[274.89,-1121.45,69.46],
      [286.85,-1119.58,68.85],[298.81,-1117.72,68.25],[310.77,-1115.85,67.64],[322.73,-1113.99,67.04],
      [334.69,-1112.12,66.43],[346.65,-1110.26,65.83],[358.61,-1108.4,65.22],[370.57,-1106.53,64.62],
      [378.4,-1105.93,64.22],[386.23,-1106.57,63.83],[393.86,-1108.42,63.44],[401.11,-1111.44,63.04],
      [407.8,-1115.56,62.65],[413.76,-1120.68,62.26],[418.85,-1126.66,61.87],[422.93,-1133.37,61.47],
      [425.92,-1140.63,61.08],[427.74,-1148.27,60.69],[428.33,-1156.11,60.3],[427.7,-1163.93,59.9],
      [425.85,-1171.57,59.51],[422.82,-1178.81,59.12],[418.7,-1185.5,58.73],[413.59,-1191.46,58.33],
      [407.6,-1196.55,57.94],[400.9,-1200.64,57.55],[393.63,-1203.62,57.15],[385.99,-1205.44,56.76],
      [374.14,-1207.29,56.16],[362.28,-1209.14,55.56],[350.42,-1210.98,54.96],[338.57,-1212.83,54.36],
      [326.71,-1214.68,53.76],[314.85,-1216.53,53.16],[303,-1218.38,52.56],[291.14,-1220.23,51.96],
      [279.28,-1222.08,51.36],[267.43,-1223.92,50.76],[255.57,-1225.77,50.16],[243.71,-1227.62,49.56],
      [231.85,-1229.47,48.96],[220,-1231.32,48.36],[208.14,-1233.17,47.76],[196.28,-1235.02,47.16],
      [184.43,-1236.86,46.56],[172.57,-1238.71,45.96],[160.71,-1240.56,45.36],[148.86,-1242.41,44.76],
      [137,-1244.26,44.16],[125.14,-1246.11,43.56],[113.29,-1247.96,42.96],[101.43,-1249.8,42.36],
      [89.57,-1251.65,41.76],[77.72,-1253.5,41.16],[65.86,-1255.35,40.56],[54,-1257.2,39.96],
      [42.15,-1259.05,39.36],[30.29,-1260.9,38.76],[18.43,-1262.74,38.16],[6.58,-1264.59,37.56],
      [-5.28,-1266.44,36.96],[-17.14,-1268.29,36.36],[-28.99,-1270.14,35.76],[-40.85,-1271.99,35.16],
      [-52.71,-1273.84,34.56],[-64.56,-1275.68,33.96],[-76.42,-1277.53,33.36],[-88.28,-1279.38,32.76],
      [-100.13,-1281.23,32.16],[-111.99,-1283.08,31.56],[-123.85,-1284.93,30.96],[-135.7,-1286.78,30.36],
      [-147.56,-1288.63,29.76],[-155.18,-1290.07,29.37],[-162.7,-1292,28.99],[-170.07,-1294.41,28.6],
      [-177.27,-1297.29,28.21],[-184.27,-1300.64,27.82],[-191.04,-1304.43,27.43],[-197.55,-1308.64,27.05],
      [-203.77,-1313.27,26.66],[-209.69,-1318.29,26.27],[-215.26,-1323.69,25.88],[-220.48,-1329.43,25.5],
      [-225.31,-1335.5,25.11],[-229.74,-1341.86,24.72],[-233.75,-1348.5,24.33],[-237.33,-1355.39,23.94],
      [-240.45,-1362.49,23.56],[-243.1,-1369.78,23.17],[-245.29,-1377.22,22.78],[-246.98,-1384.79,22.39],
      [-248.18,-1392.45,22],[-248.89,-1400.18,21.62],[-249.09,-1407.93,21.23],[-248.79,-1415.68,20.84],
      [-248,-1423.4,20.45],[-246.7,-1431.05,20.07],[-244.92,-1438.6,19.68],[-242.65,-1446.01,19.29],
      [-238.34,-1458.63,18.62],[-234.03,-1471.25,17.96],[-229.72,-1483.87,17.29],
    ],
  },
  // Extended Usui Pass: a pass-side lay-by and gentle S approach with a bridge
  // approach through trees, the original forest bends and all three event corners
  // as one continuous middle, then a wooded ravine, a wider valley sweep and a
  // Yokokawa-side turnout with room for the mountain-campground handoff.
  usui: {
    id:'usui', label:'USUI PASS', subtitle:'USUI PASS · FOREST ROAD', mapTitle:'USUI', japanese:'碓氷峠', mapStart:'PASS', mapFinish:'YOKOKAWA FINISH', mapFeature:'FOREST BENDS',
    elevated:true, closed:false, style:'akina', map:true, halfWidth:8.5, shoulder:3.2, segments:2000, bounds:{x:800,z:1240}, landmarkIndex:861,
    spline:[
      [-182.62,908.51,325.75],[-177.45,914.3,325.21],[-173.43,920.94,324.66],
      [-170.69,928.2,324.12],[-169.34,935.85,323.58],[-169.42,943.61,323.03],[-170.92,951.22,322.49],
      [-173.8,958.43,321.95],[-177.95,964.99,321.4],[-183.23,970.67,320.86],[-189.47,975.29,320.32],
      [-196.45,978.68,319.77],[-203.94,980.73,319.23],[-211.67,981.37,318.69],[-219.39,980.58,318.14],
      [-226.84,978.38,317.6],[-233.75,974.85,317.06],[-239.9,970.12,316.51],[-248.85,961.79,315.66],
      [-257.8,953.47,314.8],[-266.75,945.15,313.95],[-275.7,936.82,313.09],[-284.65,928.5,312.24],
      [-293.6,920.18,311.38],[-302.56,911.86,310.52],[-311.51,903.53,309.67],[-320.46,895.21,308.81],
      [-325.96,889.48,308.26],[-330.77,883.17,307.7],[-334.84,876.35,307.15],[-338.11,869.11,306.59],
      [-340.55,861.55,306.03],[-342.11,853.77,305.48],[-342.78,845.86,304.92],[-342.55,837.92,304.37],
      [-341.42,830.06,303.81],[-339.41,822.37,303.25],[-336.54,814.97,302.7],[-332.85,807.94,302.14],
      [-328.39,801.36,301.59],[-323.22,795.34,301.03],[-317.39,789.94,300.48],[-311,785.24,299.92],
      [-304.11,781.29,299.36],[-296.81,778.14,298.81],[-289.21,775.84,298.25],[-281.4,774.42,297.7],
      [-269.67,772.96,296.87],[-257.95,771.5,296.04],[-246.22,770.05,295.21],[-234.49,768.59,294.39],
      [-222.76,767.13,293.56],[-211.03,765.67,292.73],[-199.31,764.22,291.9],[-187.58,762.76,291.08],
      [-175.85,761.3,290.25],[-164.12,759.85,289.42],[-152.39,758.39,288.6],[-144.5,757.18,288.04],
      [-136.68,755.52,287.48],[-128.98,753.42,286.92],[-121.4,750.88,286.36],[-113.98,747.91,285.8],
      [-106.75,744.53,285.24],[-99.72,740.74,284.68],[-92.91,736.55,284.12],[-86.36,731.98,283.56],
      [-80.08,727.05,283],[-74.09,721.77,282.44],[-68.41,716.15,281.89],[-63.06,710.22,281.33],
      [-58.05,703.99,280.77],[-53.41,697.49,280.21],[-49.15,690.73,279.65],[-45.28,683.74,279.09],
      [-41.81,676.55,278.53],[-38.77,669.16,277.97],[-36.14,661.62,277.41],[-33.96,653.94,276.85],
      [-32.21,646.14,276.29],[-30.91,638.26,275.73],[-30.06,630.32,275.18],[-29.67,622.34,274.62],
      [-29.73,614.35,274.06],[-30.25,606.38,273.5],[-31.22,598.45,272.94],[-32.64,590.59,272.38],
      [-34.51,582.82,271.82],[-36.82,575.17,271.26],[-39.56,567.67,270.7],[-42.72,560.34,270.14],
      [-46.3,553.19,269.58],[-50.28,546.27,269.02],[-54.65,539.58,268.47],[-59.39,533.15,267.91],
      [-64.49,527,267.35],[-69.93,521.15,266.79],[-75.7,515.63,266.23],[-81.77,510.44,265.67],
      [-88.13,505.6,265.11],[-94.75,501.14,264.55],[-101.62,497.06,263.99],[-108.71,493.38,263.43],
      [-116,490.11,262.87],[-123.46,487.26,262.31],[-131.08,484.84,261.76],[-138.82,482.86,261.2],
      [-146.65,481.32,260.64],[-154.57,480.23,260.08],[-162.53,479.6,259.52],[-174.18,479.01,258.7],
      [-185.83,478.41,257.89],[-197.49,477.82,257.07],[-209.14,477.23,256.25],[-220.79,476.63,255.44],
      [-232.44,476.04,254.62],[-244.09,475.44,253.8],[-255.74,474.85,252.99],[-267.4,474.26,252.17],
      [-279.05,473.66,251.35],[-290.7,473.07,250.54],[-302.35,472.47,249.72],[-310.32,471.78,249.16],
      [-318.22,470.5,248.6],[-326,468.66,248.04],[-333.63,466.25,247.48],[-341.06,463.3,246.92],
      [-348.26,459.81,246.36],[-355.19,455.81,245.8],[-361.81,451.32,245.24],[-368.08,446.36,244.68],
      [-373.98,440.96,244.12],[-379.47,435.14,243.56],[-384.52,428.93,243],[-389.11,422.38,242.44],
      [-393.21,415.51,241.88],[-396.8,408.36,241.32],[-399.86,400.97,240.76],[-402.38,393.38,240.2],
      [-404.34,385.62,239.64],[-405.73,377.75,239.08],[-406.54,369.79,238.52],[-406.77,361.79,237.96],
      [-406.42,353.8,237.4],[-405.49,345.85,236.84],[-403.99,338,236.28],[-401.92,330.27,235.72],
      [-399.29,322.72,235.16],[-396.13,315.37,234.6],[-392.43,308.27,234.04],[-388.23,301.47,233.48],
      [-383.55,294.98,232.92],[-378.41,288.85,232.36],[-372.83,283.11,231.8],[-366.86,277.8,231.24],
      [-360.51,272.93,230.68],[-353.83,268.53,230.12],[-346.84,264.63,229.56],[-336.16,259.17,228.72],
      [-325.47,253.71,227.88],[-314.79,248.24,227.04],[-304.11,242.78,226.2],[-293.42,237.32,225.36],
      [-282.74,231.85,224.52],[-272.05,226.39,223.68],[-261.37,220.93,222.84],[-250.68,215.46,222],
      [-240,210,222],[-200,190,218],[-150,185,214],[-105,160,210],
      [-85,125,206],[-55,100,202],[-5,95,198],[45,110,194],
      [100,105,190],[135,75,186],[130,40,182],[95,20,178],
      [55,10,174],[30,-20,170],[45,-50,166],[90,-65,162],
      [145,-65,158],[190,-95,154],[195,-130,150],[195,-165,146],
      [210,-195,142],[235,-225,138],[242.64,-234.06,138],[250.29,-243.12,137.29],
      [257.93,-252.17,136.58],[265.57,-261.23,135.87],[273.21,-270.29,135.16],[280.86,-279.35,134.44],
      [288.5,-288.41,133.73],[296.14,-297.47,133.02],[303.79,-306.52,132.31],[311.43,-315.58,131.6],
      [319.07,-324.64,130.89],[326.71,-333.7,130.18],[334.36,-342.76,129.47],[342,-351.82,128.76],
      [349.64,-360.87,128.04],[357.29,-369.93,127.33],[364.93,-378.99,126.62],[372.57,-388.05,125.91],
      [380.21,-397.11,125.2],[387.86,-406.17,124.49],[395.5,-415.22,123.78],[403.14,-424.28,123.07],
      [410.79,-433.34,122.36],[418.43,-442.4,121.64],[426.07,-451.46,120.93],[433.72,-460.52,120.22],
      [441.36,-469.57,119.51],[446.17,-475.66,119.05],[450.57,-482.05,118.58],[454.55,-488.7,118.11],
      [458.1,-495.6,117.65],[461.19,-502.72,117.18],[463.82,-510.02,116.72],[465.97,-517.47,116.25],
      [467.63,-525.05,115.79],[468.8,-532.71,115.32],[469.47,-540.44,114.86],[469.64,-548.2,114.39],
      [469.31,-555.95,113.93],[468.48,-563.66,113.46],[467.16,-571.3,113],[465.34,-578.84,112.53],
      [463.04,-586.25,112.06],[460.26,-593.5,111.6],[457.03,-600.54,111.13],[453.34,-607.37,110.67],
      [449.22,-613.94,110.2],[444.69,-620.24,109.74],[439.76,-626.23,109.27],[434.45,-631.88,108.81],
      [428.79,-637.18,108.34],[422.8,-642.11,107.88],[416.5,-646.64,107.41],[409.92,-650.75,106.94],
      [399.35,-656.89,106.21],[388.78,-663.03,105.48],[378.22,-669.17,104.74],[367.65,-675.31,104.01],
      [357.08,-681.45,103.28],[346.51,-687.59,102.54],[335.94,-693.73,101.81],[325.38,-699.87,101.08],
      [314.81,-706.01,100.34],[304.24,-712.15,99.61],[293.67,-718.29,98.88],[283.1,-724.43,98.14],
      [272.53,-730.57,97.41],[261.97,-736.71,96.68],[251.4,-742.85,95.94],[240.83,-748.99,95.21],
      [230.26,-755.13,94.48],[219.69,-761.27,93.74],[212.99,-765.46,93.27],[206.59,-770.09,92.8],
      [200.5,-775.12,92.32],[194.75,-780.55,91.85],[189.37,-786.34,91.37],[184.39,-792.48,90.9],
      [179.82,-798.92,90.43],[175.69,-805.66,89.95],[172,-812.65,89.48],[168.79,-819.87,89],
      [166.06,-827.29,88.53],[163.82,-834.87,88.05],[162.09,-842.58,87.58],[160.86,-850.39,87.11],
      [160.16,-858.26,86.63],[159.97,-866.16,86.16],[160.3,-874.06,85.68],[161.16,-881.92,85.21],
      [162.53,-889.7,84.73],[164.4,-897.38,84.26],[166.78,-904.91,83.79],[169.65,-912.28,83.31],
      [173,-919.44,82.84],[176.81,-926.36,82.36],[181.07,-933.02,81.89],[185.76,-939.38,81.42],
      [190.85,-945.42,80.94],[196.34,-951.11,80.47],[202.18,-956.43,79.99],[208.37,-961.35,79.52],
      [214.86,-965.86,79.04],[221.64,-969.93,78.57],[228.67,-973.54,78.1],[235.92,-976.68,77.62],
      [243.36,-979.34,77.15],[250.96,-981.5,76.67],[258.69,-983.16,76.2],[266.51,-984.31,75.73],
      [274.39,-984.94,75.25],[282.29,-985.04,74.78],[290.18,-984.63,74.3],[298.03,-983.7,73.83],
      [305.8,-982.26,73.35],[313.46,-980.3,72.88],[320.97,-977.85,72.41],[328.31,-974.91,71.93],
      [335.43,-971.49,71.46],[342.32,-967.61,70.98],[348.93,-963.29,70.51],[355.25,-958.54,70.03],
      [361.24,-953.38,69.56],[366.88,-947.84,69.09],[372.14,-941.94,68.61],[379.89,-932.65,67.89],
      [387.65,-923.35,67.16],[395.41,-914.06,66.43],[403.16,-904.77,65.71],[410.92,-895.47,64.98],
      [418.67,-886.18,64.25],[426.43,-876.88,63.53],[434.19,-867.59,62.8],[441.94,-858.29,62.08],
      [449.7,-849,61.35],[457.45,-839.71,60.62],[465.21,-830.41,59.9],[472.97,-821.12,59.17],
      [480.72,-811.82,58.44],[488.48,-802.53,57.72],[496.23,-793.23,56.99],[503.99,-783.94,56.26],
      [511.74,-774.65,55.54],[519.5,-765.35,54.81],[524.91,-759.49,54.33],[530.88,-754.19,53.85],
      [537.34,-749.52,53.38],[544.24,-745.51,52.9],[551.51,-742.21,52.42],[559.06,-739.65,51.94],
      [566.84,-737.85,51.46],[574.75,-736.84,50.98],[582.73,-736.62,50.5],[590.68,-737.19,50.02],
      [598.55,-738.55,49.55],[606.23,-740.69,49.07],[613.67,-743.59,48.59],[620.78,-747.21,48.11],
      [627.49,-751.52,47.63],[633.74,-756.48,47.15],[639.47,-762.03,46.67],[644.61,-768.13,46.2],
      [649.13,-774.71,45.72],[652.96,-781.71,45.24],[656.08,-789.05,44.76],[658.45,-796.67,44.28],
      [660.06,-804.49,43.8],[660.87,-812.42,43.32],[660.89,-820.4,42.84],[660.12,-828.34,42.37],
      [658.56,-836.17,41.89],[656.23,-843.8,41.41],[652.1,-855.25,40.68],[647.96,-866.7,39.95],
      [643.83,-878.15,39.22],[639.7,-889.6,38.49],[635.57,-901.05,37.76],[631.43,-912.5,37.03],
      [627.3,-923.95,36.29],[623.17,-935.41,35.56],[619.04,-946.86,34.83],[614.9,-958.31,34.1],
      [610.77,-969.76,33.37],[606.64,-981.21,32.64],[602.51,-992.66,31.91],[598.37,-1004.11,31.18],
      [594.24,-1015.56,30.45],[590.11,-1027.01,29.72],[585.98,-1038.46,28.99],[581.84,-1049.92,28.26],
      [577.71,-1061.37,27.53],[573.58,-1072.82,26.8],[569.45,-1084.27,26.07],[565.31,-1095.72,25.34],
      [561.18,-1107.17,24.61],[559.06,-1114.65,24.14],[558.02,-1122.35,23.68],[558.08,-1130.12,23.21],
      [559.22,-1137.81,22.74],[561.44,-1145.25,22.28],[564.69,-1152.31,21.81],[568.89,-1158.85,21.34],
      [573.98,-1164.72,20.88],[579.84,-1169.83,20.41],[586.36,-1174.05,19.95],[593.41,-1177.32,19.48],
      [600.85,-1179.56,19.01],[608.54,-1180.72,18.55],[616.31,-1180.8,18.08],[624.01,-1179.78,17.61],
      [631.49,-1177.69,17.15],[638.61,-1174.56,16.68],[645.21,-1170.46,16.22],[651.17,-1165.48,15.75],
      [656.37,-1159.7,15.28],[660.7,-1153.25,14.82],[666.9,-1142.45,14.07],[673.09,-1131.65,13.32],
      [679.29,-1120.85,12.58],[685.49,-1110.05,11.83],[691.68,-1099.25,11.08],[697.88,-1088.45,10.33],
      [704.07,-1077.66,9.59],[710.27,-1066.86,8.84],[716.47,-1056.06,8.09],[722.66,-1045.26,7.35],
      [728.86,-1034.46,6.6],[735.05,-1023.66,5.85],[741.25,-1012.86,5.11],
    ],
  },
  // Extended Hakone Turnpike: a ridge parking area and broad opening curve lead
  // into an overlook traverse, the original wide fast ridge sweeps remain as the
  // middle, and the new lower section adds two long descending curves, a tighter
  // braking corner and a final open sweep to the Odawara-side turnout.
  hakone: {
    id:'hakone', label:'HAKONE TURNPIKE', subtitle:'HAKONE · RIDGE ROAD', mapTitle:'HAKONE', japanese:'箱根ターンパイク', mapStart:'RIDGE', mapFinish:'ODAWARA FINISH', mapFeature:'OVERLOOK',
    elevated:true, closed:false, style:'akina', map:true, halfWidth:10, shoulder:4, segments:1800, bounds:{x:1100,z:1390}, landmarkIndex:731,
    spline:[
      [-629.25,1062.77,299.33],[-635.68,1058.13,298.86],[-641.72,1052.98,298.38],
      [-647.33,1047.38,297.9],[-652.49,1041.34,297.43],[-657.14,1034.92,296.95],[-661.28,1028.15,296.48],
      [-664.86,1021.07,296],[-667.87,1013.73,295.52],[-670.29,1006.18,295.05],[-672.11,998.45,294.57],
      [-673.3,990.61,294.1],[-673.88,982.7,293.62],[-673.82,974.77,293.14],[-673.13,966.86,292.67],
      [-671.82,959.04,292.19],[-669.89,951.34,291.72],[-667.36,943.82,291.24],[-664.25,936.53,290.76],
      [-660.56,929.5,290.29],[-656.33,922.79,289.81],[-651.58,916.44,289.34],[-646.34,910.48,288.86],
      [-640.65,904.96,288.38],[-634.53,899.9,287.91],[-628.04,895.35,287.43],[-621.2,891.32,286.96],
      [-614.07,887.85,286.48],[-606.68,884.96,286],[-599.09,882.65,285.53],[-591.34,880.96,285.05],
      [-583.48,879.89,284.58],[-575.55,879.45,284.1],[-567.62,879.63,283.62],[-555.98,880.36,282.92],
      [-544.34,881.09,282.22],[-532.69,881.83,281.52],[-521.05,882.56,280.82],[-509.41,883.29,280.12],
      [-497.76,884.02,279.42],[-486.12,884.76,278.72],[-474.47,885.49,278.02],[-462.83,886.22,277.32],
      [-451.19,886.95,276.62],[-439.54,887.68,275.92],[-427.9,888.42,275.22],[-419.95,888.69,274.75],
      [-412,888.51,274.27],[-404.06,887.88,273.79],[-396.18,886.8,273.32],[-388.37,885.28,272.84],
      [-380.67,883.31,272.36],[-373.08,880.91,271.88],[-365.65,878.08,271.41],[-358.38,874.84,270.93],
      [-351.31,871.18,270.45],[-344.47,867.14,269.97],[-337.86,862.71,269.5],[-331.51,857.91,269.02],
      [-325.45,852.76,268.54],[-319.69,847.27,268.06],[-314.25,841.46,267.59],[-309.15,835.36,267.11],
      [-304.41,828.97,266.63],[-300.03,822.33,266.16],[-296.04,815.45,265.68],[-292.45,808.35,265.2],
      [-289.26,801.06,264.72],[-286.5,793.6,264.25],[-284.16,786,263.77],[-282.26,778.27,263.29],
      [-280.8,770.45,262.81],[-279.78,762.56,262.34],[-279.22,754.62,261.86],[-279.11,746.67,261.38],
      [-279.45,738.72,260.9],[-280.24,730.81,260.43],[-281.48,722.95,259.95],[-283.16,715.17,259.47],
      [-285.28,707.5,259],[-287.84,699.97,258.52],[-290.81,692.59,258.04],[-294.21,685.4,257.56],
      [-298,678.41,257.09],[-302.19,671.64,256.61],[-306.75,665.12,256.13],[-311.68,658.88,255.65],
      [-316.95,652.92,255.18],[-322.55,647.27,254.7],[-331.47,638.79,253.96],[-340.38,630.3,253.22],
      [-349.29,621.81,252.48],[-358.21,613.32,251.75],[-367.12,604.84,251.01],[-376.03,596.35,250.27],
      [-384.95,587.86,249.53],[-393.86,579.37,248.79],[-402.77,570.89,248.05],[-411.69,562.4,247.31],
      [-420.6,553.91,246.58],[-429.51,545.42,245.84],[-438.42,536.94,245.1],[-443.99,531.4,244.63],
      [-449.31,525.62,244.16],[-454.38,519.62,243.69],[-459.18,513.4,243.21],[-463.7,506.98,242.74],
      [-467.94,500.37,242.27],[-471.88,493.57,241.8],[-475.53,486.62,241.33],[-478.86,479.51,240.86],
      [-481.89,472.26,240.39],[-484.59,464.89,239.92],[-486.98,457.4,239.44],[-489.03,449.82,238.97],
      [-490.75,442.16,238.5],[-492.13,434.43,238.03],[-493.18,426.64,237.56],[-493.88,418.82,237.09],
      [-494.25,410.98,236.62],[-494.27,403.12,236.15],[-493.95,395.27,235.67],[-493.28,387.45,235.2],
      [-492.28,379.66,234.73],[-490.93,371.92,234.26],[-489.25,364.25,233.79],[-487.24,356.66,233.32],
      [-484.9,349.16,232.85],[-482.23,341.77,232.38],[-479.25,334.51,231.9],[-475.95,327.38,231.43],
      [-472.34,320.41,230.96],[-468.43,313.59,230.49],[-464.23,306.96,230.02],[-459.74,300.51,229.55],
      [-454.97,294.27,229.08],[-449.94,288.24,228.61],[-444.65,282.43,228.13],[-439.11,276.87,227.66],
      [-433.34,271.55,227.19],[-427.33,266.48,226.72],[-421.11,261.68,226.25],[-414.69,257.16,225.78],
      [-408.08,252.92,225.31],[-401.29,248.98,224.84],[-394.33,245.33,224.36],[-387.22,242,223.89],
      [-379.97,238.97,223.42],[-372.6,236.27,222.95],[-365.12,233.88,222.48],[-353.61,230.5,221.76],
      [-342.09,227.11,221.04],[-330.58,223.72,220.32],[-319.07,220.33,219.6],[-307.56,216.94,218.88],
      [-296.05,213.55,218.16],[-284.54,210.17,217.44],[-273.02,206.78,216.72],[-261.51,203.39,216],
      [-250,200,216],[-200,185,213],[-145,155,209],[-100,110,205],
      [-55,85,201],[0,85,197],[60,100,193],[120,90,189],
      [170,55,184],[190,10,179],[180,-35,174],[145,-75,169],
      [100,-105,164],[75,-145,159],[95,-185,154],[150,-210,149],
      [215,-220,144],[260,-240,139],[270.63,-244.81,139],[281.25,-249.63,138.36],
      [291.88,-254.44,137.72],[302.51,-259.26,137.07],[313.13,-264.07,136.43],[323.76,-268.89,135.79],
      [334.39,-273.7,135.15],[345.02,-278.52,134.51],[355.64,-283.33,133.87],[366.27,-288.15,133.22],
      [376.9,-292.96,132.58],[387.52,-297.77,131.94],[398.15,-302.59,131.3],[408.78,-307.4,130.66],
      [419.4,-312.22,130.02],[430.03,-317.03,129.38],[440.66,-321.85,128.73],[451.28,-326.66,128.09],
      [458.5,-330.11,127.65],[465.58,-333.84,127.21],[472.5,-337.85,126.77],[479.25,-342.14,126.33],
      [485.83,-346.69,125.89],[492.22,-351.5,125.45],[498.42,-356.57,125.01],[504.4,-361.87,124.57],
      [510.17,-367.41,124.13],[515.71,-373.18,123.69],[521.02,-379.17,123.25],[526.08,-385.36,122.81],
      [530.89,-391.75,122.37],[535.45,-398.33,121.93],[539.73,-405.08,121.49],[543.75,-412,121.05],
      [547.48,-419.08,120.61],[550.93,-426.3,120.17],[554.08,-433.65,119.73],[556.94,-441.12,119.29],
      [559.5,-448.7,118.85],[561.75,-456.37,118.41],[563.69,-464.13,117.97],[565.33,-471.97,117.53],
      [566.64,-479.86,117.09],[567.64,-487.79,116.65],[568.33,-495.76,116.21],[568.69,-503.75,115.77],
      [568.74,-511.75,115.33],[568.46,-519.75,114.89],[567.86,-527.72,114.45],[566.95,-535.67,114.01],
      [565.72,-543.58,113.57],[564.17,-551.42,113.13],[562.31,-559.2,112.69],[560.15,-566.9,112.25],
      [557.67,-574.51,111.81],[554.89,-582.01,111.37],[551.82,-589.4,110.93],[548.45,-596.66,110.49],
      [544.8,-603.77,110.05],[540.86,-610.73,109.61],[536.65,-617.54,109.17],[532.17,-624.16,108.73],
      [527.43,-630.61,108.29],[522.43,-636.85,107.85],[517.19,-642.9,107.41],[511.71,-648.73,106.97],
      [503.41,-657.21,106.32],[495.1,-665.7,105.67],[486.8,-674.19,105.01],[478.49,-682.68,104.36],
      [470.19,-691.17,103.71],[461.89,-699.65,103.05],[453.58,-708.14,102.4],[445.28,-716.63,101.75],
      [436.97,-725.12,101.1],[428.67,-733.61,100.44],[420.36,-742.1,99.79],[412.06,-750.58,99.14],
      [403.75,-759.07,98.48],[395.45,-767.56,97.83],[387.14,-776.05,97.18],[378.84,-784.54,96.52],
      [373.43,-790.4,96.08],[368.35,-796.56,95.65],[363.64,-802.99,95.21],[359.3,-809.69,94.77],
      [355.35,-816.62,94.33],[351.8,-823.77,93.89],[348.66,-831.1,93.45],[345.95,-838.61,93.01],
      [343.67,-846.25,92.57],[341.83,-854.01,92.13],[340.43,-861.87,91.7],[339.48,-869.79,91.26],
      [338.99,-877.75,90.82],[338.94,-885.73,90.38],[339.36,-893.7,89.94],[340.23,-901.63,89.5],
      [341.54,-909.5,89.06],[343.31,-917.28,88.62],[345.51,-924.95,88.19],[348.15,-932.48,87.75],
      [351.21,-939.85,87.31],[354.69,-947.03,86.87],[358.57,-954,86.43],[362.84,-960.74,85.99],
      [367.48,-967.23,85.55],[372.49,-973.44,85.11],[377.85,-979.35,84.67],[383.53,-984.95,84.24],
      [389.52,-990.22,83.8],[395.81,-995.14,83.36],[402.36,-999.69,82.92],[409.16,-1003.86,82.48],
      [416.19,-1007.64,82.04],[423.42,-1011.01,81.6],[430.84,-1013.96,81.16],[438.4,-1016.48,80.73],
      [446.1,-1018.57,80.29],[453.91,-1020.22,79.85],[461.8,-1021.42,79.41],[469.74,-1022.17,78.97],
      [477.71,-1022.47,78.53],[485.69,-1022.31,78.09],[493.65,-1021.7,77.65],[501.55,-1020.63,77.21],
      [509.39,-1019.12,76.78],[517.12,-1017.16,76.34],[524.73,-1014.77,75.9],[532.2,-1011.95,75.46],
      [539.48,-1008.7,75.02],[550.43,-1003.45,74.35],[561.38,-998.2,73.69],[572.33,-992.95,73.02],
      [583.28,-987.69,72.35],[594.23,-982.44,71.68],[605.17,-977.19,71.01],[616.12,-971.94,70.35],
      [627.07,-966.69,69.68],[638.02,-961.43,69.01],[648.97,-956.18,68.34],[659.92,-950.93,67.67],
      [670.87,-945.68,67.01],[681.81,-940.43,66.34],[692.76,-935.18,65.67],[699.98,-932.09,65.24],
      [707.45,-929.65,64.81],[715.1,-927.86,64.37],[722.87,-926.75,63.94],[730.72,-926.32,63.51],
      [738.56,-926.58,63.08],[746.36,-927.52,62.65],[754.05,-929.14,62.21],[761.56,-931.42,61.78],
      [768.85,-934.34,61.35],[775.86,-937.89,60.92],[782.53,-942.04,60.49],[788.81,-946.75,60.06],
      [794.66,-952,59.62],[800.03,-957.73,59.19],[804.88,-963.91,58.76],[809.17,-970.48,58.33],
      [812.87,-977.41,57.9],[815.96,-984.63,57.46],[818.4,-992.1,57.03],[820.18,-999.75,56.6],
      [821.29,-1007.52,56.17],[821.72,-1015.36,55.74],[821.47,-1023.21,55.3],[820.53,-1031.01,54.87],
      [818.91,-1038.7,54.44],[816.63,-1046.21,54.01],[813.7,-1053.5,53.58],[810.15,-1060.51,53.14],
      [806.01,-1067.18,52.71],[801.29,-1073.46,52.28],[796.05,-1079.31,51.85],[787.89,-1087.65,51.21],
      [779.73,-1095.99,50.56],[771.58,-1104.33,49.92],[763.42,-1112.66,49.28],[755.26,-1121,48.64],
      [747.1,-1129.34,48],[738.94,-1137.68,47.36],[730.78,-1146.02,46.71],[722.62,-1154.36,46.07],
      [714.46,-1162.7,45.43],[706.31,-1171.04,44.79],[698.15,-1179.38,44.15],[689.99,-1187.72,43.51],
      [681.83,-1196.06,42.86],[673.67,-1204.4,42.22],[665.51,-1212.74,41.58],[657.35,-1221.08,40.94],
      [649.19,-1229.42,40.3],[644.15,-1235.29,39.87],[639.9,-1241.76,39.45],[636.52,-1248.72,39.02],
      [634.06,-1256.06,38.59],[632.57,-1263.65,38.17],[632.07,-1271.38,37.74],[632.56,-1279.1,37.32],
      [634.05,-1286.7,36.89],[636.5,-1294.04,36.47],[639.87,-1301.01,36.04],[644.12,-1307.48,35.61],
      [649.16,-1313.36,35.19],[654.91,-1318.53,34.76],[661.28,-1322.93,34.34],[668.17,-1326.46,33.91],
      [675.45,-1329.09,33.49],[683.01,-1330.75,33.06],[690.72,-1331.43,32.63],[698.45,-1331.11,32.21],
      [706.08,-1329.8,31.78],[713.48,-1327.52,31.36],[720.52,-1324.3,30.93],[727.09,-1320.21,30.51],
      [736.7,-1313.32,29.86],[746.32,-1306.43,29.21],[755.93,-1299.54,28.55],[765.54,-1292.65,27.9],
      [775.16,-1285.76,27.25],[784.77,-1278.87,26.6],[794.39,-1271.98,25.95],[804,-1265.09,25.3],
      [813.62,-1258.19,24.65],[823.23,-1251.3,24],[832.85,-1244.41,23.35],[842.46,-1237.52,22.7],
      [852.08,-1230.63,22.05],[861.69,-1223.74,21.4],[871.31,-1216.85,20.75],[880.92,-1209.96,20.1],
      [890.54,-1203.07,19.45],[900.15,-1196.18,18.8],[909.77,-1189.29,18.15],[919.38,-1182.4,17.49],
      [929,-1175.51,16.84],[938.61,-1168.62,16.19],[948.23,-1161.73,15.54],[957.84,-1154.84,14.89],
      [967.46,-1147.95,14.24],[977.07,-1141.06,13.59],[986.68,-1134.17,12.94],[996.3,-1127.28,12.29],
      [1005.91,-1120.39,11.64],[1015.53,-1113.5,10.99],[1025.14,-1106.61,10.34],[1034.76,-1099.72,9.69],
      [1044.37,-1092.83,9.04],[1053.99,-1085.94,8.39],
    ],
  },
  // Closed Suzuka-inspired blockout: a descend-into-S-curves opener, a
  // western hairpin under the bridge, a compound climb, an upper return over
  // the crossing, and a southern hairpin back onto the start straight. The
  // route crosses itself near (0.25, -0.20); the upper deck is the bridge.
  suzuka: {
    id:'suzuka', label:'SUZUKA-INSPIRED CIRCUIT', subtitle:'SUZUKA-INSPIRED · CLOSED CIRCUIT', map:false,
    elevated:true, closed:true, style:'akina', halfWidth:13, shoulder:4, segments:1600, bounds:{x:455,z:275},
    spline:[
      [260,-190,6],[345,-180,4],[405,-140,2],[420,-90,1],
      [405,-55,2],[383.24,-31.41,4],[377.03,-0.69,7],
      [351.25,25.61,10],[343.52,53.37,13],[315,78,16],
      [285,100,18],[250,120,19],[210,115,17],[170,100,15],
      [130,100,12],[95,80,10],[65,55,8],[30,25,6],
      [-30,-25,6],[-90,-70,6],[-145,-110,7],[-210,-140,8],
      [-255,-140,9],[-270.56,-133.56,9.5],[-277,-118,10],
      [-270.56,-102.44,10.5],[-255,-96,11],[-215,-96,12],
      [-185,-90,13],[-175,-65,14],[-180,-30,15],[-210,0,16],
      [-240,25,17],[-275,45,18],[-295,75,19],[-335,95,21],
      [-345,130,22],[-325,165,23],[-290,180,24],[-255,175,25],
      [-210,150,26],[-160,125,25],[-100,80,23],[-40,32,21.1],
      [40,-32,17.1],[110,-88,13],[150,-115,11],[166.7,-142.64,10],
      [160.08,-164.44,9],[140,-180,9],[100,-190,8],[30,-190,8],
      [-20,-190,8],[-37.68,-197.32,8],[-45,-215,8],
      [-37.68,-232.68,8],[-20,-240,8],[30,-240,8],
      [100,-240,8],[145,-235,8],[180,-215,7],[230,-195,6],
    ],
  },
  // A moving window of procedurally generated switchbacks. The route is
  // sampled ahead of the car and old segments are dropped behind it, so the
  // descent never reaches a finish. Heights only ever fall.
  endless: {
    id:'endless', label:'ENDLESS DOWNHILL', subtitle:'ENDLESS DOWNHILL · PROCEDURAL',
    elevated:true, closed:false, style:'akina', map:false, endless:true,
    halfWidth:9.5, shoulder:3.6, segments:1080, bounds:{x:1e6,z:1e6},
  },
  // Open desert rally raid loop: a long start straight, broad left sweepers,
  // a tight northern S-bend complex and a west-side return, all on flat sand
  // with generous open runoff inside the drivable bounds for free roaming.
  dakar: {
    id:'dakar', label:'DAKAR DESERT', subtitle:'DAKAR DESERT · OPEN RALLY LOOP',
    elevated:true, closed:true, style:'dakar', map:false,
    halfWidth:12, shoulder:14, segments:900, bounds:{x:340,z:255},
    spline:[
      [-160,172,0],[-105,173,0],[-50,174,0],[5,174,0],[60,174,0],[115,173,0],[160,170,0],
      [206,160,0],[242,136,0],[264,100,0],[272,58,0],
      [268,16,0],[250,-20,0],[220,-46,0],
      [186,-58,0],[152,-62,0],[124,-74,0],[104,-98,0],[84,-118,0],
      [55,-124,0],[24,-110,0],[-6,-98,0],[-38,-98,0],
      [-70,-106,0],[-92,-126,0],[-104,-152,0],[-128,-166,0],[-152,-160,0],[-166,-140,0],
      [-184,-130,0],[-206,-124,0],[-224,-106,0],
      [-232,-78,0],[-234,-44,0],[-238,-8,0],[-238,28,0],[-236,62,0],
      [-230,96,0],[-214,128,0],[-190,152,0],[-172,168,0],
    ],
  },
  portside: {
    id:'portside', label:'PORTSIDE CIRCUIT', subtitle:'PORTSIDE · WATERFRONT GP',
    elevated:false, closed:true, style:'portside', map:true, mapTitle:'PORTSIDE', mapTag:'WATERFRONT', mapStart:'HARBOR GATE', mapFinish:'QUAY HAIRPIN', mapFeature:'DOCKSIDE ESSES',
    halfWidth:12, shoulder:8, segments:900, bounds:{x:360,z:245},
    // Waterfront grand prix loop: long harbour straight, open quay sweepers,
    // a tight warehouse hairpin, fast esses, and a compact service-yard chicane.
    spline:[
      [-300,75,0],[-295,112,0],[-240,126,0],[-160,128,0],[-70,125,0],
      [25,116,0],[115,102,0],[205,75,0],[265,35,0],[290,-20,0],
      [286,-74,0],[258,-120,0],[215,-148,0],[160,-160,0],[129,-134,0],[128,-74,0],[94,-52,0],[66,-72,0],
      [62,-132,0],[20,-143,0],[-24,-160,0],[-72,-151,0],[-112,-126,0],
      [-155,-130,0],[-205,-150,0],[-252,-140,0],[-283,-110,0],[-298,-65,0],[-300,-12,0]
    ],
  },
  redstone: {
    id:'redstone', label:'REDSTONE RALLY', subtitle:'REDSTONE · CANYON RALLY LOOP',
    elevated:true, closed:true, style:'gravel', map:true, mapTitle:'REDSTONE', mapTag:'CANYON RALLY', mapStart:'RIDGE CREST', mapFinish:'CANYON RETURN', mapFeature:'REDSTONE BENDS',
    halfWidth:11, shoulder:12, segments:1200, splineScale:1.28, bounds:{x:560,z:360}, jump:{t:.48,launch:3.2,minSpeed:10},
    // Broad high-desert rally lap with a ridge crest, canyon bends and a
    // flowing return. Heights roll gently across the loop without a seam.
    spline:[
      [-390,78,0],[-385,130,2],[-330,157,7],[-250,164,12],[-160,160,18],
      [-65,145,22],[35,130,20],[135,122,14],[235,108,8],[315,75,3],
      [365,22,0],[378,-45,2],[359,-108,7],[315,-155,12],[250,-183,17],
      [195,-195,19],[150,-154,18],[148,-88,16],[101,-56,14],[57,-93,10],[25,-171,8],[-34,-185,7],[-90,-119,6],[-146,-107,4],[-182,-148,2],
      [-235,-130,0],[-300,-87,1],[-345,-31,3],[-374,24,2]
    ],
  },
  switchyard: {
    id:'switchyard', label:'SWITCHYARD TIME ATTACK', style:'switchyard', map:true,
    mapTitle:'SWITCHYARD', mapTag:'TIME ATTACK', mapStart:'DEPOT', mapFeature:'THE WEAVE',
    elevated:false, closed:true, halfWidth:6.4, shoulder:2.4, segments:1260, bounds:{x:300,z:210},
    // Load up down the depot straight, brake for the reversing loop, then
    // link the weaving infield and two opposing pins before the west sweeper.
    spline:[
      [-145,130,0],[-60,130,0],[60,130,0],[144,130,0],[183,129,0],
      [201,121,0],[208,104,0],[201,87,0],[183,80,0],[142,81,0],
      [110,90,0],[90,83,0],[65,57,0],[42,52,0],[15,69,0],[-9,90,0],
      [-31,91,0],[-58,71,0],[-85,61,0],[-132,68,0],[-157,64,0],
      [-171,50,0],[-170,33,0],[-156,19,0],[-127,18,0],[-90,23,0],
      [-62,13,0],[-41,-12,0],[-15,-19,0],[27,0,0],[57,-3,0],
      [95,-30,0],[124,-32,0],[155,-14,0],[179,-15,0],[199,-35,0],
      [196,-59,0],[174,-74,0],[138,-77,0],[104,-88,0],[77,-115,0],
      [53,-121,0],[21,-108,0],[-11,-77,0],[-33,-70,0],[-64,-78,0],
      [-97,-112,0],[-130,-123,0],[-173,-113,0],[-211,-79,0],[-229,-25,0],
      [-231,52,0],[-218,97,0],[-187,124,0],
    ],
  },
  coastal: {
    id:'coastal', label:'COASTAL EXPRESSWAY', style:'coastal', map:true, mapTitle:'COASTAL', mapTag:'SUNSET RUN', mapStart:'PIER', mapFeature:'TUNNEL',
    elevated:true, closed:true, halfWidth:12, shoulder:8, segments:2000, bounds:{x:1360,z:650},
    spline:[[-850,430,2],[-500,430,2],[0,430,2],[500,430,2],[800,430,2],[1010,387,3],[1140,255,6],
      [1160,70,12],[1080,-94,20],[984,-276,26],[805,-424,26],[590,-429,20],[385,-345,16],
      [155,-324,10],[-58,-419,5],[-300,-465,4],[-530,-392,8],[-765,-366,14],[-980,-330,17],
      [-1130,-215,14],[-1190,-20,8],[-1175,186,5],[-1107,332,3],[-990,410,2]],
  },
  alpine: {
    id:'alpine', label:'ALPINE SNOW RALLY', style:'snow', map:true, mapTitle:'ALPINE', mapTag:'ICE STAGE', mapStart:'LODGE', mapFeature:'ICE LAKE',
    elevated:true, closed:true, halfWidth:10, shoulder:9, segments:1520, bounds:{x:675,z:445},
    iceZones:[[.25,.37],[.65,.74]],
    spline:[[-420,290,3],[-250,290,3],[-95,259,5],[30,155,9],[117,150,8],[193,218,3],[317,249,2],
      [465,220,2],[544,138,2],[550,15,2],[465,-53,2],[330,-55,2],[288,-119,3],[330,-185,10],
      [453,-222,19],[482,-290,21],[416,-349,24],[274,-332,22],[140,-242,11],[34,-236,5],
      [-120,-317,2],[-284,-320,2],[-405,-260,2],[-460,-180,2],[-407,-126,2],[-294,-120,5],
      [-220,-59,11],[-259,19,15],[-383,28,14],[-526,1,9],[-581,81,4],[-551,220,3]],
  },
  industrial: {
    id:'industrial', label:'INDUSTRIAL DRIFT PARK', style:'industrial', map:true, mapTitle:'FOUNDRY', mapTag:'DRIFT', mapStart:'PIT', mapFeature:'CAROUSEL',
    elevated:false, closed:true, halfWidth:13, shoulder:6, segments:800, bounds:{x:310,z:225},
    driftZones:[[.12,.33],[.55,.83]],
    spline:[[-147,129,0],[-63,129,0],[59,129,0],[153,106,0],[207,49,0],[213,-16,0],[175,-62,0],
      [116,-62,0],[72,-10,0],[34,21,0],[-10,4,0],[-11,-47,0],[27,-98,0],[4,-142,0],
      [-68,-146,0],[-108,-99,0],[-133,-41,0],[-187,-22,0],[-218,29,0],[-205,101,0]],
  },
  outback: {
    id:'outback', label:'OUTBACK RAID', style:'dakar', map:true, mapTitle:'OUTBACK', mapTag:'RAID', mapStart:'CAMP', mapFeature:'WASH',
    elevated:true, closed:true, halfWidth:18, shoulder:28, segments:1600, bounds:{x:830,z:570}, jump:{t:.46,launch:5,minSpeed:13},
    spline:[[-420,335,1],[-210,334,1],[-58,275,6],[104,182,10],[251,204,6],[429,331,2],
      [589,298,3],[666,177,8],[610,34,16],[475,-20,14],[402,-120,16],[478,-214,21],
      [572,-283,24],[532,-388,15],[360,-391,7],[190,-300,2],[75,-224,2],[-55,-245,3],
      [-180,-349,9],[-322,-381,13],[-526,-318,16],[-635,-197,9],[-599,-92,4],[-470,-41,2],
      [-360,9,1],[-379,86,2],[-531,119,4],[-615,205,3],[-567,309,1]],
  },
  // Headless-only flat sweep for player-assist measurement. Not exposed in
  // TRACK_ORDER or the product track selector.
  test: {
    id: 'test',
    label: 'DRIFT TEST',
    elevated: false,
    closed: true,
    style: 'lot',
    halfWidth: 300,
    segments: 360,
    bounds: {x:600,z:600},
    point: t => new THREE.Vector2(100*Math.cos(t),100*Math.sin(t)),
    height: () => 0,
  },
  'test-bounds': {
    id: 'test-bounds',
    label: 'DRIFT BOUNDS TEST',
    elevated: false,
    closed: true,
    style: 'lot',
    halfWidth: 300,
    segments: 360,
    bounds: {x:112,z:600},
    point: t => new THREE.Vector2(100*Math.cos(t),100*Math.sin(t)),
    height: () => 0,
  },
};

// Short stages reuse the same road, terrain and markers as the full passes.
for (const [base,first,count] of [['akina',.16,620],['usui',.32,650]]) {
  const id=base+'-sprint', parent=TRACK_DEFS[base];
  TRACK_DEFS[id]={...parent,id,label:parent.label+' SPRINT',mapTag:'SPRINT',mapStart:'START',
    mapFinish:'FINISH',mapFeature:'ESSES',cut:{base,first,count}};
}
const TRACK_ORDER = ['figure','ridge','playground','akina','irohazaka','usui','hakone','suzuka','endless','dakar','portside','redstone','coastal','alpine','industrial','outback','akina-sprint','usui-sprint','switchyard'];

const ENDLESS = Object.freeze({
  window:1080,
  spacing:3.6,
  trimAt:600,
  trimCount:350,
  startHeight:900,
  gradeMin:.055,
  gradeRange:.035,
  routePenalty:.6,
});

const TUNNEL = Object.freeze({
  height:8,
  wallMargin:2.2,
  carveMargin:4,
  floorDrop:3,
  thickness:1.0,
});

function endlessSmooth01(value) {
  const t=THREE.MathUtils.clamp(value,0,1);
  return t*t*(3-2*t);
}

function createEndlessGenerator(seed) {
  let state=seed>>>0;
  const generator={
    x:0,z:0,heading:0,height:ENDLESS.startHeight,feature:null,
    random() { state=(Math.imul(state,1664525)+1013904223)>>>0; return state/4294967296; },
    next() {
      if (!generator.feature || generator.feature.traveled>=generator.feature.length) {
        generator.feature=makeEndlessFeature(generator);
      }
      const feature=generator.feature;
      const curvature=endlessCurvature(feature);
      const mid=generator.heading+curvature*ENDLESS.spacing*.5;
      generator.heading+=curvature*ENDLESS.spacing;
      generator.x+=Math.cos(mid)*ENDLESS.spacing;
      generator.z-=Math.sin(mid)*ENDLESS.spacing;
      generator.height-=feature.grade*ENDLESS.spacing;
      feature.traveled+=ENDLESS.spacing;
      return {x:generator.x,z:generator.z,y:generator.height};
    },
  };
  return generator;
}

function makeEndlessFeature(generator) {
  const random=generator.random;
  const roll=random();
  const sign=random()<.5 ? -1 : 1;
  const grade=ENDLESS.gradeMin+random()*ENDLESS.gradeRange+(random()<.14 ? .025 : 0);
  if (roll<.2) return {angle:0,length:28+random()*58,ramp:0,grade,traveled:0};
  let radius, angle;
  if (roll<.58) {
    radius=55+random()*70;
    angle=sign*(12+random()*50)*Math.PI/180;
  } else if (roll<.85) {
    radius=32+random()*26;
    angle=sign*(50+random()*45)*Math.PI/180;
  } else {
    radius=20+random()*12;
    angle=sign*(105+random()*45)*Math.PI/180;
  }
  const ramp=Math.min(18,Math.abs(angle)*radius*.45);
  return {angle,length:Math.abs(angle)*radius+ramp,ramp,grade,traveled:0};
}

function endlessCurvature(feature) {
  if (!feature.angle) return 0;
  const ramp=Math.min(feature.ramp,feature.length*.45);
  const curvature=feature.angle/Math.max(1,feature.length-ramp);
  if (feature.traveled<ramp) return curvature*endlessSmooth01(feature.traveled/ramp);
  if (feature.traveled>feature.length-ramp) return curvature*endlessSmooth01((feature.length-feature.traveled)/ramp);
  return curvature;
}

function regenerateEndless(track) {
  const generator=createEndlessGenerator(track.seed);
  const points=track.points, heights=track.heights;
  points.length=0; heights.length=0;
  points.push(new THREE.Vector2(0,0));
  heights.push(ENDLESS.startHeight);
  for (let i=1;i<ENDLESS.window;i++) {
    const sample=generator.next();
    points.push(new THREE.Vector2(sample.x,sample.z));
    heights.push(sample.y);
  }
  track.generator=generator;
  track.segments=points.length;
  track.spawn=points[0].clone();
  track.spawnHeading=Math.atan2(-(points[1].y-points[0].y),points[1].x-points[0].x);
  track.finishIndex=null;
  track.startHeight=heights[0];
  track.trims=0;
  track.fresh=true;
}

function appendEndlessPoint(track) {
  const sample=track.generator.next();
  track.points.push(new THREE.Vector2(sample.x,sample.z));
  track.heights.push(sample.y);
}

function trimEndlessWindow(track,count) {
  for (let i=0;i<count;i++) appendEndlessPoint(track);
  track.points.splice(0,count);
  track.heights.splice(0,count);
  track.trims=(track.trims || 0)+1;
}

function makeTrack(id, options = {}) {
  if (id==='akina-sprint' && options.makeAkinaPass) return options.makeAkinaPass(THREE,makeTrack('akina'));
  const def = TRACK_DEFS[id] || TRACK_DEFS.figure;
  if (options.circuitPack?.courses[id]) return options.circuitPack.makeCircuit(THREE,def,options.circuitPack.courses[id]);
  if (def.cut) {
    const {base,first,count}=def.cut, full=makeTrack(base), i=Math.floor(full.segments*first);
    const points=full.points.slice(i,i+count), heights=full.heights.slice(i,i+count);
    const spawn=points[0].clone(), next=points[1];
    return {...def,points,heights,segments:count,spawn,spawnHeading:Math.atan2(-(next.y-spawn.y),next.x-spawn.x),
      finishIndex:count-1,jumpIndex:null};
  }
  if (def.endless) {
    const seed=(Number.isFinite(options.endlessSeed) ? options.endlessSeed : Math.floor(Math.random()*0xffffffff))>>>0;
    const track={...def,seed,points:[],heights:[],segments:ENDLESS.window,finishIndex:null};
    regenerateEndless(track);
    return track;
  }
  const points = [], heights = [];
  if (def.spline) {
    const scale=def.splineScale ?? 1;
    const curve=new THREE.CatmullRomCurve3(
      def.spline.map(([x,z,y])=>new THREE.Vector3(x*scale,y,z*scale)),
      Boolean(def.closed), 'centripetal'
    );
    const samples=curve.getSpacedPoints(def.closed ? def.segments : def.segments-1);
    if (def.closed) samples.pop();
    for (const sample of samples) {
      points.push(new THREE.Vector2(sample.x,sample.z));
      heights.push(sample.y);
    }
  } else {
    for (let i=0;i<def.segments;i++) {
      const t=i/def.segments*Math.PI*2, u=i/def.segments;
      points.push(def.point(t));
      heights.push(def.height(u));
    }
  }
  // The extended Irohazaka spline carries its own distance-based heights, so
  // the older whole-route redistribution is no longer applied here.
  const spawn=points[0].clone();
  const next=points[1];
  const spawnHeading=Math.atan2(-(next.y-spawn.y),next.x-spawn.x);
  const jumpIndex=def.jump ? Math.round(def.jump.t*def.segments) : null;
  // Build dirt lips into the same height samples used by wheels and road.
  const ramps=({dakar:[.12,.22,.51,.82],outback:[.038,.196,.49,.636,.86]})[id]?.map((t,n)=>{
    const index=Math.round(t*def.segments), rise=n%2 ? 1.8 : 2.35;
    for (const dir of [-1,1]) {
      let distance=0;
      const span=dir<0 ? 30 : 32;
      for (let i=index+dir;distance<span;i+=dir) {
        distance+=points[i].distanceTo(points[i-dir]);
        const u=Math.max(0,1-distance/span);
        heights[i]+=rise*u*u;
      }
    }
    heights[index]+=rise;
    return index;
  });
  const runoff=({portside:2.5,switchyard:1.55,industrial:0,coastal:0,alpine:3,redstone:5,outback:24})[id];
  const wall=runoff===undefined ? null : def.halfWidth+runoff;
  return {...def,points,heights,spawn,spawnHeading,jumpIndex,ramps,wall,finishIndex:def.closed ? null : points.length-1};
}

export function createDrivingDemo(section, options = {}) {
  section.innerHTML = `<p class="eyebrow">DRIVING PROTOTYPE</p><h2>A little practice run.</h2><p class="player-intro">Click the course to drive. W accelerate, S brake/reverse, A/D steer (arrows/gamepad too). Space pulls the handbrake. Grip and rally cars default to unassisted trail braking. With drift assist, use Space or brake while steering to start a drift; release Space and feather the throttle to hold it, lift off to regain grip, and countersteer (steer opposite the slide) continuously to catch it. Tap Space in a slide for a push, or tap fresh Space with opposite steering to link; a no-Space link also works: lift the throttle, steer opposite while lifted, then reapply throttle. With drift assist, hold Shift (gamepad X/RB) during a slide to boost. T cycles tracks (lot, Ridgeline, Playground, Akina, Irohazaka, Usui, Hakone, Suzuka, Endless, Dakar, Portside, Redstone, Coastal, Alpine, Industrial, Outback and two sprints), V toggles heading/travel vectors, R resets. Body lean, tyre smoke/skids on pavement and dust/roost on Dakar sand and Redstone gravel mirror the measured slip and surface.</p><div class="driving-stage"><canvas tabindex="0" aria-label="Driving practice: click to focus. W accelerate, S brake/reverse, A/D steer. Hold Space or brake plus steering to drift, feather throttle to hold, lift to regain grip, countersteer opposite the slide to catch, fresh Space plus opposite steering or lift-then-opposite-then-throttle to link. Shift boosts a drift. T track, V vectors, R reset"></canvas><div class="driving-hint">CLICK TO DRIVE · SPACE HANDBRAKE · COUNTERSTEER TO CATCH · SHIFT BOOST WITH DRIFT ASSIST · T TRACK · R RESET</div><div class="drive-map-wrap" hidden><div class="drive-map-title">AKINA <span>秋名</span></div><canvas class="drive-map" width="220" height="170" aria-label="Mt. Akina downhill map with car position"></canvas><div class="drive-map-meta"><span class="drive-map-time">0:00.0</span><span class="drive-map-progress">0%</span></div></div><div class="drive-speedo" role="img" aria-label="Speedometer"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="drive-speedo-track" cx="60" cy="60" r="48" transform="rotate(135 60 60)"/><circle class="drive-speedo-fill" cx="60" cy="60" r="48" transform="rotate(135 60 60)" stroke-dasharray="0 302"/><text x="22" y="100">0</text><text x="60" y="20" text-anchor="middle">130</text><text x="98" y="100" text-anchor="end">260</text></svg><div class="drive-speedo-readout"><span class="drive-speedo-number">0</span><span class="drive-speedo-unit">KM/H</span></div><div class="drive-speedo-caption">ROADLINER</div></div><div class="drive-drift" aria-label="Drift angle"><div class="drive-drift-head"><span>DRIFT ANGLE</span><span class="drive-drift-side"></span></div><div class="drive-drift-row"><span class="drive-drift-number">0</span><span class="drive-drift-degree">°</span><span class="drive-drift-state">GRIP</span></div><div class="drive-drift-track"><i class="drive-drift-fill"></i></div><div class="drive-drift-scale"><span>0</span><span>20</span><span>40</span><span>70</span></div><div class="drive-drift-legend">GOLD HEADING · CYAN TRAVEL</div></div><div class="drive-inputs" aria-label="Current driving inputs"><div class="drive-key-row"><span class="drive-key" data-key="w">W</span></div><div class="drive-key-row"><span class="drive-key" data-key="a">A</span><span class="drive-key" data-key="s">S</span><span class="drive-key" data-key="d">D</span></div><div class="drive-key-row"><span class="drive-key drive-space" data-key="space">SPACE / DRIFT</span></div><div class="drive-key-row"><span class="drive-key drive-space" data-key="shift">SHIFT / BOOST</span></div></div></div><p class="driving-status" role="status">Click the course to start driving.</p><div class="drive-actions"><button class="drive-reset" type="button">RESET VEHICLE</button><label class="drive-vehicle-label">VEHICLE <select class="drive-vehicle" aria-label="Driving vehicle"><option value="roadliner">The Roadliner</option><option value="daytripper">The Daytripper</option><option value="rambler">The Rambler</option><option value="campout">The Campout</option><option value="longhaul">The Longhaul</option><option value="silverline">The Silverline</option><option value="bosozoku">The Bosozoku Camper</option><option value="mintbosozoku">The Mint Bosozoku</option><option value="sunliner">The Dakar Sunliner</option></select></label><button class="drive-reset drive-track" type="button" data-track="figure" aria-pressed="true">FIGURE EIGHT</button><button class="drive-reset drive-track" type="button" data-track="ridge" aria-pressed="false">RIDGELINE RUN</button><button class="drive-reset drive-track" type="button" data-track="playground" aria-pressed="false">PLAYGROUND</button><button class="drive-reset drive-track" type="button" data-track="akina" aria-pressed="false">MT. AKINA</button><button class="drive-reset drive-track" type="button" data-track="irohazaka" aria-pressed="false">IROHAZAKA</button><button class="drive-reset drive-track" type="button" data-track="usui" aria-pressed="false">USUI PASS</button><button class="drive-reset drive-track" type="button" data-track="hakone" aria-pressed="false">HAKONE TURNPIKE</button><button class="drive-reset drive-track" type="button" data-track="suzuka" aria-pressed="false">SUZUKA-INSPIRED CIRCUIT</button><button class="drive-reset drive-track" type="button" data-track="endless" aria-pressed="false">ENDLESS DOWNHILL</button><button class="drive-reset drive-track" type="button" data-track="dakar" aria-pressed="false">DAKAR DESERT</button><button class="drive-reset drive-track" type="button" data-track="portside" aria-pressed="false">PORTSIDE CIRCUIT</button><button class="drive-reset drive-track" type="button" data-track="redstone" aria-pressed="false">REDSTONE RALLY</button><button class="drive-reset drive-track" type="button" data-track="coastal" aria-pressed="false">COASTAL EXPRESSWAY</button><button class="drive-reset drive-track" type="button" data-track="alpine" aria-pressed="false">ALPINE SNOW RALLY</button><button class="drive-reset drive-track" type="button" data-track="industrial" aria-pressed="false">INDUSTRIAL DRIFT PARK</button><button class="drive-reset drive-track" type="button" data-track="outback" aria-pressed="false">OUTBACK RAID</button><button class="drive-reset drive-track" type="button" data-track="akina-sprint" aria-pressed="false">MT. AKINA SPRINT</button><button class="drive-reset drive-track" type="button" data-track="usui-sprint" aria-pressed="false">USUI SPRINT</button><button class="drive-reset drive-track" type="button" data-track="switchyard" aria-pressed="false">SWITCHYARD TIME ATTACK</button><button class="drive-reset drive-ai" type="button" aria-pressed="false">WATCH AI DRIVE</button><button class="drive-reset drive-vectors" type="button" aria-pressed="true">VECTORS ON</button></div>`;
  const canvas = section.querySelector('canvas');
  const status = section.querySelector('.driving-status');
  const mapWrap = section.querySelector('.drive-map-wrap');
  const mapCanvas = section.querySelector('.drive-map');
  const mapContext = mapCanvas?.getContext ? mapCanvas.getContext('2d') : null;
  const mapTime = section.querySelector('.drive-map-time');
  const mapProgress = section.querySelector('.drive-map-progress');
  const speedoNumber = section.querySelector('.drive-speedo-number');
  const speedoFill = section.querySelector('.drive-speedo-fill');
  const driftGauge = section.querySelector('.drive-drift');
  const driftNumber = section.querySelector('.drive-drift-number');
  const driftFill = section.querySelector('.drive-drift-fill');
  const driftSide = section.querySelector('.drive-drift-side');
  const driftState = section.querySelector('.drive-drift-state');
  // The host page owns the WebGL renderer; it is created on the first visible
  // frame so offscreen demos do not hold a context or raster in software GL.
  const resolution = new THREE.Vector2(1,1), scene = new THREE.Scene();
  scene.background = new THREE.Color(0x838b80);
  const camera = new THREE.PerspectiveCamera(52,1,.1,1300);
  const hemi = new THREE.HemisphereLight(0xfff6df,0x889a82,2.2); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff6dd,2.5); sun.position.set(-3,15,8); scene.add(sun);
  const mat = color => new THREE.MeshLambertMaterial({color,flatShading:true});
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900,850),mat(0x656c64)); ground.rotation.x=-Math.PI/2; scene.add(ground);
  const fixtureId=typeof options.testFixture==='string' ? options.testFixture : options.testFixture ? 'test' : null;
  let condition = normalizeWeather(options.condition ?? 'clear');
  let activeCondition = 'clear', activeWeather = weatherPreset('clear', 'figure');
  function makeTrackForCondition(id) {
    const next = makeTrack(id, options);
    activeCondition = resolveWeather(condition, next.id);
    activeWeather = weatherPreset(condition, next.id);
    return applyWeatherToTrack(next, condition);
  }
  let track = makeTrackForCondition(fixtureId || options.track);
  let points = track.points, segments = track.segments, heights = track.heights;
  const trackGroup = new THREE.Group(); scene.add(trackGroup);
  const weatherEffects = createWeatherEffects({THREE, scene});
  let disposeCourseScenery;
  let endlessTunnels=[], endlessTunnelGroups=[], endlessBuildMs=0;
  // Suzuka's closed route crosses itself once in plan view. These are derived
  // from the sampled route, never hand-keyed, and are only used by its own
  // terrain cut and bridge geometry.
  let suzukaCrossing=null, suzukaBridgeSpan=null;
  const trackOrder=options.trackOrder ?? TRACK_ORDER;
  const trackButtons = [...section.querySelectorAll('.drive-track')];
  if (options.trackOrder) {
    for (const button of trackButtons) if (!trackOrder.includes(button.dataset.track)) button.remove();
  }
  const segmentTotal = () => track.closed ? segments : segments-1;
  function pathNext(index) {
    return track.closed ? (index+1)%segments : Math.min(segments-1,index+1);
  }
  function pathPrevious(index) {
    return track.closed ? (index-1+segments)%segments : Math.max(0,index-1);
  }
  function trackFrame(i) {
    const previousPoint=points[pathPrevious(i)], nextPoint=points[pathNext(i)];
    const dx=nextPoint.x-previousPoint.x, dz=nextPoint.y-previousPoint.y;
    const length=Math.hypot(dx,dz)||1;
    return {dx,dz,nx:-dz/length,nz:dx/length};
  }
  // The Suzuka-inspired closed route crosses itself once in plan view. Find
  // the sampled segment pair so the terrain cut and the bridge structure follow
  // the shared route instead of hand-keyed indices.
  function findSuzukaCrossing() {
    let best=null;
    for (let i=0;i<segments;i++) {
      const a=points[i], b=points[pathNext(i)];
      const rx=b.x-a.x, rz=b.y-a.y;
      for (let j=i+1;j<segments;j++) {
        const circular=Math.min(j-i,segments-(j-i));
        if (circular<40) continue;
        const c=points[j], d=points[pathNext(j)];
        const sx=d.x-c.x, sz=d.y-c.y;
        const denominator=rx*sz-rz*sx;
        if (Math.abs(denominator)<1e-9) continue;
        const t=((c.x-a.x)*sz-(c.y-a.y)*sx)/denominator;
        const u=((c.x-a.x)*rz-(c.y-a.y)*rx)/denominator;
        if (t<0 || t>1 || u<0 || u>1) continue;
        const ya=heights[i]+(heights[pathNext(i)]-heights[i])*t;
        const yb=heights[j]+(heights[pathNext(j)]-heights[j])*u;
        const gap=Math.abs(ya-yb);
        if (gap<6) continue;
        if (!best || gap>best.gap) {
          best={
            x:a.x+rx*t, z:a.y+rz*t, gap,
            upperIndex:ya>yb ? i : j, lowerIndex:ya>yb ? j : i,
            upperHeight:Math.max(ya,yb), lowerHeight:Math.min(ya,yb),
          };
        }
      }
    }
    return best;
  }
  // The upper deck stays a bridge only while it is close to the crossing;
  // beyond that it merges back into the approach embankment.
  function suzukaBridgeBounds(crossing) {
    let start=crossing.upperIndex, end=crossing.upperIndex;
    const limit=40;
    for (let guard=0;guard<segments;guard++) {
      let changed=false;
      const previous=(start-1+segments)%segments;
      if (Math.hypot(points[previous].x-crossing.x,points[previous].y-crossing.z)<limit) {
        start=previous; changed=true;
      }
      const next=(end+1)%segments;
      if (Math.hypot(points[next].x-crossing.x,points[next].y-crossing.z)<limit) {
        end=next; changed=true;
      }
      if (!changed) break;
    }
    return {start,end};
  }
  // Width of the Suzuka bridge slab: the upper pavement plus both shoulders,
  // so the flat deck-relative shoulder edges have structure underneath.
  function suzukaDeckHalf() {
    return track.halfWidth+(track.shoulder || 4)+.6;
  }
  function suzukaOnBridge(index) {
    if (!suzukaBridgeSpan) return false;
    const span=(suzukaBridgeSpan.end-suzukaBridgeSpan.start+segments)%segments;
    const offset=(index-suzukaBridgeSpan.start+segments)%segments;
    return offset<=span;
  }
  // The 26 m pavement is wider than some Suzuka corner radii allow for a full
  // four-metre shoulder. Narrow only the shoulder (never the paved edge) where
  // the outer offset would pass through the curvature centre and fold.
  function suzukaShoulderWidthAt(index) {
    const base=track.shoulder || 3;
    let radius=Infinity;
    for (let offset=-3;offset<=3;offset++) {
      const i=(index+offset+segments)%segments;
      const a=points[pathPrevious(i)], b=points[i], c=points[pathNext(i)];
      const ab=Math.hypot(b.x-a.x,b.y-a.y);
      const bc=Math.hypot(c.x-b.x,c.y-b.y);
      const ca=Math.hypot(a.x-c.x,a.y-c.y);
      const cross=Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x));
      if (cross>1e-9) radius=Math.min(radius,(ab*bc*ca)/(2*cross));
    }
    return Math.max(1,Math.min(base,radius-track.halfWidth-1));
  }
  function terrainShelfHeight(nearest) {
    return Math.max(0,nearest.height-.55);
  }
  // Near the crossing the land fill must stay below the lower deck. Any route
  // leg within the shelf corridor contributes a maximum allowed fill height;
  // farther legs fade their constraint out so the bridge ends sit in normal
  // embankment. Outside the crossing zone this is the ordinary akina shelf.
  function suzukaTerrainHeightAt(x,z,nearest) {
    let shelf=terrainShelfHeight(nearest);
    if (!suzukaCrossing) return shelf;
    const crossDistance=Math.hypot(x-suzukaCrossing.x,z-suzukaCrossing.z);
    if (crossDistance>=85) return shelf;
    const shelfWidth=track.halfWidth+(track.shoulder || 4)+8;
    const fade=18;
    const allowedWidth=shelfWidth+fade;
    let allowed=Infinity;
    for (let i=0;i<segmentTotal();i++) {
      const next=pathNext(i);
      const ax=points[i].x, az=points[i].y;
      const vx=points[next].x-ax, vz=points[next].y-az;
      const lengthSquared=vx*vx+vz*vz || 1;
      const s=THREE.MathUtils.clamp(((x-ax)*vx+(z-az)*vz)/lengthSquared,0,1);
      const distance=Math.hypot(x-(ax+vx*s),z-(az+vz*s));
      if (distance>=allowedWidth) continue;
      const height=heights[i]+(heights[next]-heights[i])*s;
      const blend=smooth01((allowedWidth-distance)/fade);
      allowed=Math.min(allowed,Math.max(0,height-.55)+(1-blend)*16);
    }
    return Math.min(shelf,allowed);
  }
  function terrainHeightAt(x,z,knownNearest) {
    if (track.endless || track.pass) {
      const nearest=knownNearest || nearestSegmentCoarse(x,z);
      const shelfWidth=track.halfWidth+track.shoulder+8;
      const shelf=nearest.height-.55;
      if (nearest.distance<=shelfWidth) return shelf;
      const drop=Math.min(90,(nearest.distance-shelfWidth)*.55);
      const ripple=(3*Math.sin(x*.035)+2*Math.cos((x+z)*.027))*smooth01((nearest.distance-shelfWidth)/30);
      return shelf-drop+ripple;
    }
    const base=Math.max(0,(z+380)*.17+8*Math.sin(x*.018)+5*Math.cos((x+z)*.015));
    const nearest=knownNearest || nearestSegment(x,z);
    const shelfWidth=track.halfWidth+track.shoulder+8;
    const shelf=track.id==='suzuka' ? suzukaTerrainHeightAt(x,z,nearest) : Math.max(0,nearest.height-.55);
    if (nearest.distance<=shelfWidth) return shelf;
    return shelf+(base-shelf)*smooth01((nearest.distance-shelfWidth)/30);
  }
  function addStrip(offset,width,yOffset,color,iceZones=null) {
    const vertices=[], indices=[];
    for (let i=0;i<segments;i++) {
      const frame=trackFrame(i), y=heights[i]+yOffset;
      for (const side of [-1,1]) {
        const edge=offset+side*width*.5;
        vertices.push(points[i].x+frame.nx*edge,y,points[i].y+frame.nz*edge);
      }
    }
    for (let i=0;i<segmentTotal();i++) {
      const next=pathNext(i), a=i*2, b=next*2;
      indices.push(a,b,a+1,a+1,b,b+1);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    const material=mat(color); material.side=THREE.DoubleSide; material.flatShading=false;
    material.polygonOffset=true; material.polygonOffsetFactor=-1; material.polygonOffsetUnits=-1;
    if(iceZones) {
      // Tint the road itself so a second sheet cannot fight it at grazing angles.
      const snow=new THREE.Color(color), ice=new THREE.Color(0xa9cbd4);
      const colors=[];
      for(let i=0;i<segments;i++) {
        const u=i/segments;
        const tint=iceZones.some(([a,b])=>u>=a && u<b) ? ice : snow;
        for(let side=0;side<2;side++) colors.push(tint.r,tint.g,tint.b);
      }
      geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
      material.color.set(0xffffff);
      material.vertexColors=true;
    }
    trackGroup.add(new THREE.Mesh(geometry,material));
  }
  function addShoulders() {
    const baseShoulder=track.shoulder || 3;
    for (const side of [-1,1]) {
      const vertices=[], indices=[];
      for (let i=0;i<segments;i++) {
        const frame=trackFrame(i);
        const shoulder=track.id==='suzuka' ? suzukaShoulderWidthAt(i) : baseShoulder;
        const inner=track.halfWidth*side, outer=(track.halfWidth+shoulder)*side;
        const outerX=points[i].x+frame.nx*outer, outerZ=points[i].y+frame.nz*outer;
        const inTunnel=track.endless && endlessTunnels.some(tunnel => i>=tunnel.start-1 && i<=tunnel.end+1);
        // On the Suzuka bridge the upper shoulder rides the deck at road height
        // instead of sampling the carved ground far below, which used to drape
        // an olive wall across the lower pavement.
        const onSuzukaDeck=track.id==='suzuka' && suzukaOnBridge(i);
        const outerY=track.style==='akina' ? (onSuzukaDeck ? heights[i] : (inTunnel ? tunnelCarveShoulder(outerX,outerZ,terrainHeightAt(outerX,outerZ)) : terrainHeightAt(outerX,outerZ))) : 0;
        vertices.push(points[i].x+frame.nx*inner,heights[i],points[i].y+frame.nz*inner);
        vertices.push(outerX,outerY,outerZ);
      }
      for (let i=0;i<segmentTotal();i++) {
        const next=pathNext(i), a=i*2, b=next*2;
        indices.push(a,b,a+1,a+1,b,b+1);
      }
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
      geometry.setIndex(indices); geometry.computeVertexNormals();
      const material=mat(track.style==='snow' ? 0xe9f0f4 : track.style==='coastal' ? 0x857777 : track.style==='gravel' ? 0x9d7950 : track.style==='dakar' ? 0xcf9c58 : track.id==='suzuka' ? 0x62704f : track.style==='akina' ? 0x4b5749 : track.style==='park' ? 0x4c504e : track.elevated ? 0x5b6355 : 0x656c64);
      material.side=THREE.DoubleSide; material.flatShading=false;
      material.polygonOffset=true; material.polygonOffsetFactor=-1; material.polygonOffsetUnits=-1;
      trackGroup.add(new THREE.Mesh(geometry,material));
    }
  }
  function addDashes() {
    const markings=mat(0xe8dfbd);
    for (let i=0;i<segmentTotal();i+=5) {
      // Leave the crossing clear so markings do not obscure one another.
      if (track.id==='figure' && (i<8 || Math.abs(i-segments/2)<8 || i>segments-8)) continue;
      const frame=trackFrame(i);
      const dash=new THREE.Mesh(new THREE.BoxGeometry(.8,.025,.10),markings);
      dash.position.set(points[i].x,heights[i]+.05,points[i].y);
      dash.rotation.y=Math.atan2(-frame.dz,frame.dx);
      trackGroup.add(dash);
    }
  }
  function addAkinaTerrain() {
    let minX,maxX,minZ,maxZ,cols,rows;
    if (track.endless) {
      minX=Infinity; maxX=-Infinity; minZ=Infinity; maxZ=-Infinity;
      for (const point of points) {
        minX=Math.min(minX,point.x); maxX=Math.max(maxX,point.x);
        minZ=Math.min(minZ,point.y); maxZ=Math.max(maxZ,point.y);
      }
      const pad=70;
      minX-=pad; maxX+=pad; minZ-=pad; maxZ+=pad;
      cols=80; rows=64;
    } else {
      minX=-track.bounds.x-40; maxX=track.bounds.x+40;
      minZ=-track.bounds.z-40; maxZ=track.bounds.z+40;
      // Keep roughly one terrain vertex per 12 m as the extended routes cover a
      // much larger footprint than the original four-switchback blockout.
      cols=THREE.MathUtils.clamp(Math.round((maxX-minX)/12),130,480);
      rows=THREE.MathUtils.clamp(Math.round((maxZ-minZ)/12),120,480);
    }
    const vertices=[], indices=[];
    for (let row=0;row<=rows;row++) {
      const z=THREE.MathUtils.lerp(minZ,maxZ,row/rows);
      for (let col=0;col<=cols;col++) {
        const x=THREE.MathUtils.lerp(minX,maxX,col/cols);
        vertices.push(x,tunnelCarveTerrain(x,z,terrainHeightAt(x,z)),z);
      }
    }
    if (track.pass) {
      // Clamp all four corners of every grid cell touched by the road.
      // In hairpins the closest leg to one corner can be several metres higher.
      const dx=(maxX-minX)/cols, dz=(maxZ-minZ)/rows;
      const radius=track.halfWidth+1.5; // half a sample of overlap
      points.forEach((p,i)=>{
        const left=Math.floor((p.x-radius-minX)/dx), right=Math.ceil((p.x+radius-minX)/dx);
        const top=Math.floor((p.y-radius-minZ)/dz), bottom=Math.ceil((p.y+radius-minZ)/dz);
        for (let row=top;row<=bottom;row++) for (let col=left;col<=right;col++) {
          const y=3*(row*(cols+1)+col)+1;
          vertices[y]=Math.min(vertices[y],heights[i]-.55);
        }
      });
    }
    for (let row=0;row<rows;row++) for (let col=0;col<cols;col++) {
      const a=row*(cols+1)+col, b=a+1, c=a+cols+1, d=c+1;
      indices.push(a,c,b,b,c,d);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    const material=mat(0x4a5a4a); material.flatShading=true;
    trackGroup.add(new THREE.Mesh(geometry,material));
  }
  function addAkinaGuardrails() {
    for (const side of [-1,1]) {
      addStrip(side*(track.halfWidth+.28),.10,.74,0xd6d3bf);
      addStrip(side*(track.halfWidth-.38),.24,.018,0x585b52);
    }
    const posts=[];
    for (let i=0;i<segmentTotal();i+=(track.endless ? 10 : 7)) for (const side of [-1,1]) {
      const frame=trackFrame(i);
      posts.push({
        x:points[i].x+frame.nx*(track.halfWidth+.28)*side,
        y:heights[i]+.38,
        z:points[i].y+frame.nz*(track.halfWidth+.28)*side,
        yaw:Math.atan2(-frame.dz,frame.dx)
      });
    }
    const geometry=new THREE.BoxGeometry(.09,.76,.09);
    const material=mat(0x707468);
    const mesh=new THREE.InstancedMesh(geometry,material,posts.length);
    const dummy=new THREE.Object3D();
    posts.forEach((post,index)=>{ dummy.position.set(post.x,post.y,post.z); dummy.rotation.set(0,post.yaw,0); dummy.updateMatrix(); mesh.setMatrixAt(index,dummy.matrix); });
    mesh.instanceMatrix.needsUpdate=true; trackGroup.add(mesh);
  }
  // A real grade-separated deck at the single plan-view crossing: a box-girder
  // deck under the upper road ribbon, concrete parapets, and two support walls
  // placed at the first points on either side that clear the lower pavement and
  // shoulder. Everything follows the shared sampled route.
  function addSuzukaBridge() {
    if (!suzukaCrossing || !suzukaBridgeSpan) return;
    const edgeMaterial=mat(0x8b8f84), pierMaterial=mat(0x767a70);
    const spanIndices=[];
    let index=suzukaBridgeSpan.start;
    for (let guard=0;guard<segments;guard++) {
      spanIndices.push(index);
      if (index===suzukaBridgeSpan.end) break;
      index=(index+1)%segments;
    }
    const deckHalf=suzukaDeckHalf();
    const thickness=1.02;
    const positions=[], deckIndices=[];
    for (const spanIndex of spanIndices) {
      const frame=trackFrame(spanIndex);
      const x=points[spanIndex].x, z=points[spanIndex].y, y=heights[spanIndex];
      positions.push(x+frame.nx*deckHalf,y-.18,z+frame.nz*deckHalf);
      positions.push(x-frame.nx*deckHalf,y-.18,z-frame.nz*deckHalf);
      positions.push(x+frame.nx*deckHalf,y-thickness,z+frame.nz*deckHalf);
      positions.push(x-frame.nx*deckHalf,y-thickness,z-frame.nz*deckHalf);
    }
    for (let ring=0;ring+1<spanIndices.length;ring++) {
      const a=ring*4, b=(ring+1)*4;
      // top, bottom and both outer side faces of the deck box
      deckIndices.push(a,a+1,b,a+1,b+1,b);
      deckIndices.push(a+2,b+2,a+3,a+3,b+2,b+3);
      deckIndices.push(a,b,a+2,a+2,b,b+2);
      deckIndices.push(a+1,a+3,b+1,a+3,b+3,b+1);
    }
    if (deckIndices.length) {
      const last=(spanIndices.length-1)*4;
      deckIndices.push(0,2,1,1,2,3);
      deckIndices.push(last,last+1,last+2,last+1,last+3,last+2);
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      geometry.setIndex(deckIndices); geometry.computeVertexNormals();
      const deckMaterial=mat(0x70746c); deckMaterial.side=THREE.DoubleSide;
      trackGroup.add(new THREE.Mesh(geometry,deckMaterial));
    }
    for (let n=0;n+1<spanIndices.length;n++) {
      const a=spanIndices[n], b=spanIndices[n+1];
      if (pathNext(a)!==b) continue;
      const frame=trackFrame(a);
      const dx=points[b].x-points[a].x, dz=points[b].y-points[a].y;
      const length=Math.hypot(dx,dz)*1.02;
      if (length<.001) continue;
      const x=(points[a].x+points[b].x)*.5, z=(points[a].y+points[b].y)*.5;
      const y=(heights[a]+heights[b])*.5;
      const yaw=Math.atan2(-frame.dz,frame.dx);
      for (const side of [-1,1]) {
        const edge=new THREE.Mesh(new THREE.BoxGeometry(length,.6,.4),edgeMaterial);
        edge.position.set(
          x+frame.nx*(deckHalf+.17)*side,
          y+.3,
          z+frame.nz*(deckHalf+.17)*side
        );
        edge.rotation.y=yaw; trackGroup.add(edge);
      }
    }
    const lowerDistance=(x,z)=>{
      let best=Infinity;
      for (let i=0;i<segmentTotal();i++) {
        const circular=Math.min(Math.abs(i-suzukaCrossing.lowerIndex),segments-Math.abs(i-suzukaCrossing.lowerIndex));
        if (circular>120) continue;
        const next=pathNext(i);
        const ax=points[i].x, az=points[i].y;
        const vx=points[next].x-ax, vz=points[next].y-az;
        const lengthSquared=vx*vx+vz*vz || 1;
        const s=THREE.MathUtils.clamp(((x-ax)*vx+(z-az)*vz)/lengthSquared,0,1);
        best=Math.min(best,Math.hypot(x-(ax+vx*s),z-(az+vz*s)));
      }
      return best;
    };
    const clearance=track.halfWidth+(track.shoulder || 4)+1.5;
    const pierHalf=track.halfWidth+.7;
    const wallClearance=(candidate)=>{
      const frame=trackFrame(candidate);
      const x=points[candidate].x, z=points[candidate].y;
      let best=Infinity;
      for (const along of [-1,0,1]) for (const across of [-1,-.5,0,.5,1]) {
        best=Math.min(best,lowerDistance(
          x+frame.dx*along*.8+frame.nx*pierHalf*across,
          z+frame.dz*along*.8+frame.nz*pierHalf*across
        ));
      }
      return best;
    };
    const pierAt=(direction)=>{
      let candidate=suzukaCrossing.upperIndex;
      for (let step=0;step<40;step++) {
        candidate=(candidate+direction+segments)%segments;
        if (wallClearance(candidate)>=clearance) return candidate;
      }
      return null;
    };
    for (const pierIndex of [pierAt(-1),pierAt(1)]) {
      if (pierIndex===null) continue;
      const frame=trackFrame(pierIndex);
      const x=points[pierIndex].x, z=points[pierIndex].y;
      const half=pierHalf;
      let base=Infinity;
      for (const along of [-1,1]) for (const across of [-1,1]) {
        base=Math.min(base,terrainHeightAt(
          x+frame.dx*along+frame.nx*half*across,
          z+frame.dz*along+frame.nz*half*across
        ));
      }
      base-=1.2;
      const top=heights[pierIndex]-1.18;
      const height=Math.max(1,top-base);
      const yaw=Math.atan2(-frame.dz,frame.dx);
      const pier=new THREE.Mesh(new THREE.BoxGeometry(1.6,height,half*2),pierMaterial);
      pier.position.set(x,base+height*.5,z); pier.rotation.y=yaw; trackGroup.add(pier);
    }
  }
  function addSuzukaStartFinish() {
    const index=0, frame=trackFrame(index), yaw=Math.atan2(-frame.dz,frame.dx);
    const paint=[mat(0xf1efe0),mat(0x2e3533)];
    for (let row=0;row<2;row++) for (let col=0;col<8;col++) {
      const tile=new THREE.Mesh(new THREE.BoxGeometry(track.halfWidth*2/8,.025,.55),paint[(row+col)%2]);
      const across=(col+.5)/8*2-1;
      tile.position.set(
        points[index].x+frame.nx*across*track.halfWidth+frame.dx*(row-.5)*.55,
        heights[index]+.045,
        points[index].y+frame.nz*across*track.halfWidth+frame.dz*(row-.5)*.55
      );
      tile.rotation.y=yaw+Math.PI/2; trackGroup.add(tile);
    }
  }
  function addAkinaRetainingWalls() {
    const items=[];
    for (let i=4;i<segmentTotal();i+=(track.endless ? 14 : 9)) {
      if (track.endless && endlessTunnels.some(tunnel => i>=tunnel.start-4 && i<=tunnel.end+4)) continue;
      const frame=trackFrame(i);
      const left={x:points[i].x+frame.nx*(track.halfWidth+18),z:points[i].y+frame.nz*(track.halfWidth+18)};
      const right={x:points[i].x-frame.nx*(track.halfWidth+18),z:points[i].y-frame.nz*(track.halfWidth+18)};
      const side=terrainHeightAt(left.x,left.z)>terrainHeightAt(right.x,right.z) ? -1 : 1;
      items.push({
        x:points[i].x+frame.nx*(track.halfWidth+.65)*side,
        y:heights[i]+.65,
        z:points[i].y+frame.nz*(track.halfWidth+.65)*side,
        yaw:Math.atan2(-frame.dz,frame.dx)
      });
    }
    const geometry=new THREE.BoxGeometry(.42,1.3,3.4);
    const material=mat(0x777a6c);
    const mesh=new THREE.InstancedMesh(geometry,material,items.length);
    const dummy=new THREE.Object3D();
    items.forEach((item,index)=>{ dummy.position.set(item.x,item.y,item.z); dummy.rotation.set(0,item.yaw+Math.PI/2,0); dummy.updateMatrix(); mesh.setMatrixAt(index,dummy.matrix); });
    mesh.instanceMatrix.needsUpdate=true; trackGroup.add(mesh);
  }
  function addAkinaTrees() {
    let treeSeed=0x51a7c3;
    const randomTree=()=>{ treeSeed=(Math.imul(treeSeed,1664525)+1013904223)>>>0; return treeSeed/4294967296; };
    const trees=[];
    const treeStep=track.endless ? 8 : 4;
    for (let i=2;i<segmentTotal();i+=treeStep) {
      const frame=trackFrame(i);
      for (const side of [-1,1]) {
        if (randomTree()<.20) continue;
        const offset=track.halfWidth+4.5+randomTree()*17;
        const x=points[i].x+frame.nx*offset*side;
        const z=points[i].y+frame.nz*offset*side;
        if (nearestSegmentCoarse(x,z).distance<track.halfWidth+2.2) continue;
        if (track.endless && endlessTunnels.some(tunnel => distanceToRouteRange(x,z,tunnel.start,tunnel.end+1).distance<track.halfWidth+TUNNEL.carveMargin+4)) continue;
        trees.push({x,z,y:terrainHeightAt(x,z),scale:.75+randomTree()*.9,rotation:randomTree()*Math.PI*2});
      }
    }
    const trunkGeometry=new THREE.CylinderGeometry(.16,.27,2.8,5);
    const trunkMaterial=mat(0x4b342a);
    const canopyGeometry=new THREE.IcosahedronGeometry(1.55,0);
    const canopyMaterial=new THREE.MeshLambertMaterial({color:0xffffff,flatShading:true});
    const trunks=new THREE.InstancedMesh(trunkGeometry,trunkMaterial,trees.length);
    const canopies=new THREE.InstancedMesh(canopyGeometry,canopyMaterial,trees.length);
    const dummy=new THREE.Object3D(), color=new THREE.Color();
    trees.forEach((tree,index)=>{
      dummy.position.set(tree.x,tree.y+1.3*tree.scale,tree.z);
      dummy.rotation.set(0,tree.rotation,0); dummy.scale.setScalar(tree.scale); dummy.updateMatrix();
      trunks.setMatrixAt(index,dummy.matrix);
      dummy.position.set(tree.x,tree.y+3.15*tree.scale,tree.z);
      dummy.scale.set(tree.scale*1.05,tree.scale*.82,tree.scale*1.05); dummy.updateMatrix();
      canopies.setMatrixAt(index,dummy.matrix);
      color.setHex(track.id==='irohazaka' ? (index%3===0 ? 0xb44d2e : index%3===1 ? 0xd98938 : 0xd6b25c) : track.id==='akina' ? (index%7===0 ? 0x91a886 : index%5===0 ? 0xe6a0b3 : 0xf0b6c5) : track.endless ? (index%4===0 ? 0xd98938 : index%3===0 ? 0xb44d2e : 0x4e704e) : (index%3===0 ? 0x66815a : 0x4e704e));
      canopies.setColorAt(index,color);
    });
    trunks.instanceMatrix.needsUpdate=true; canopies.instanceMatrix.needsUpdate=true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate=true;
    trackGroup.add(trunks,canopies);
  }
  function addMountainLandmark() {
    // Landmark is offset beside the route, never part of the driven surface.
    const i=track.landmarkIndex ?? Math.floor(segments*.52), frame=trackFrame(i);
    // Check the whole landmark footprint against every road segment, including
    // other nearby switchback legs. Sample its rectangular area conservatively.
    const footprint=track.id==='usui' ? {halfX:13, nearZ:-2, farZ:2} : {halfX:18, nearZ:-93, farZ:5};
    const yaw=Math.atan2(-frame.dz,frame.dx), cos=Math.cos(yaw), sin=Math.sin(yaw);
    let x, z, placed=false;
    for (const offset of [42,-42,65,-65,90,-90,120,-120]) {
      const cx=points[i].x+frame.nx*offset, cz=points[i].y+frame.nz*offset;
      let clear=true;
      for (let lx=-footprint.halfX;lx<=footprint.halfX && clear;lx+=3) for (let lz=footprint.nearZ;lz<=footprint.farZ;lz+=3) {
        const wx=cx+lx*cos+lz*sin, wz=cz-lx*sin+lz*cos;
        if (nearestSegment(wx,wz).distance<track.halfWidth+5) { clear=false; break; }
      }
      if (clear) { x=cx; z=cz; placed=true; break; }
    }
    if (!placed) return;
    const group=new THREE.Group();
    group.name=`${track.id}-landmark`;
    group.position.set(x,terrainHeightAt(x,z),z);
    group.rotation.y=Math.atan2(-frame.dz,frame.dx);
    const box=(w,h,d,px,py,pz,material)=>{ const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material); m.position.set(px,py,pz); group.add(m); };
    if (track.id==='usui') {
      const brick=mat(0x984e39);
      // Four open arches: piers and half-ring voussoirs support a brick deck.
      for (let n=0;n<=4;n++) box(1.2,5,2.6,(n-2)*6,2.5,0,brick);
      for (let n=0;n<4;n++) for (let k=0;k<9;k++) {
        const a=Math.PI*k/8, m=new THREE.Mesh(new THREE.BoxGeometry(1.15,.8,2.6),brick);
        m.position.set((n-1.5)*6+2.45*Math.cos(a),5+2.45*Math.sin(a),0); m.rotation.z=a-Math.PI/2; group.add(m);
      }
      box(25.2,1.1,3,0,8.3,0,brick);
    } else {
      const stone=mat(0xb3aa92);
      box(15,.45,8,0,.25,0,stone);
      for (const px of [-7,7]) box(.3,1.2,8,px,.9,0,stone);
      box(15,.25,.3,0,1.4,3.8,stone);
      const mountain=new THREE.Mesh(new THREE.ConeGeometry(18,28,5),mat(0x87978f));
      mountain.position.set(0,14,-75); group.add(mountain);
      const cap=new THREE.Mesh(new THREE.ConeGeometry(6,9,5),mat(0xd9ded6)); cap.position.set(0,23.5,-75); group.add(cap);
    }
    trackGroup.add(group);
  }
  function addAkinaTorii() {
    const index=track.toriiIndex ?? 7, point=points[index], frame=trackFrame(index);
    const gate=new THREE.Group();
    gate.position.set(point.x,heights[index],point.y);
    gate.rotation.y=Math.atan2(-frame.dz,frame.dx);
    const red=mat(0xa64035);
    const box=(w,h,d,x,y,z)=>{ const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),red); mesh.position.set(x,y,z); gate.add(mesh); };
    for (const side of [-1,1]) box(.38,4.6,.38,0,2.3,side*(track.halfWidth+1.1));
    box(.44,.35,(track.halfWidth+1.45)*2,0,4.55,0);
    box(.32,.22,(track.halfWidth+1.0)*2,0,3.95,0);
    trackGroup.add(gate);
  }
  function addAkinaStartFinish() {
    const line=mat(0xf1efe0);
    for (const index of [2,track.finishIndex-2]) {
      if (index<1) continue;
      const frame=trackFrame(index);
      const bar=new THREE.Mesh(new THREE.BoxGeometry(track.halfWidth*2,.03,.48),line);
      bar.position.set(points[index].x,heights[index]+.045,points[index].y);
      bar.rotation.y=Math.atan2(-frame.dz,frame.dx)+Math.PI/2;
      trackGroup.add(bar);
    }
  }
  function addAkinaMarkings() {
    const paint=0xf3f0df;
    for (const side of [-1,1]) addStrip(side*(track.halfWidth-.18),.18,.035,paint);
    if (track.pass) return;
    // Long white centre dashes are the classic Japanese mountain-road read.
    const material=mat(paint);
    const entries=[];
    for (let i=0;i<segmentTotal();i+=4) {
      const frame=trackFrame(i);
      entries.push({i,yaw:Math.atan2(-frame.dz,frame.dx)});
    }
    const geometry=new THREE.BoxGeometry(2.8,.025,.17);
    const mesh=new THREE.InstancedMesh(geometry,material,entries.length);
    const dummy=new THREE.Object3D();
    entries.forEach(({i,yaw},index)=>{
      dummy.position.set(points[i].x,heights[i]+.055,points[i].y);
      dummy.rotation.set(0,yaw,0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index,dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate=true;
    trackGroup.add(mesh);
  }
  function addParkInfield() {
    const ringMaterial=mat(0xd3ad55);
    ringMaterial.side=THREE.DoubleSide;
    ringMaterial.polygonOffset=true; ringMaterial.polygonOffsetFactor=-1; ringMaterial.polygonOffsetUnits=-1;
    const ring=new THREE.Mesh(new THREE.RingGeometry(18,19,64),ringMaterial);
    ring.rotation.x=-Math.PI/2; ring.position.y=.025; trackGroup.add(ring);
    const inner=new THREE.Mesh(new THREE.RingGeometry(9,9.35,48),mat(0x5c625e));
    inner.rotation.x=-Math.PI/2; inner.position.y=.028; trackGroup.add(inner);
  }
  function addParkCurbs() {
    const zones=track.curbs || [];
    const groups=[[],[]];
    for (const zone of zones) {
      const start=Math.floor(zone.start*segments), end=Math.ceil(zone.end*segments);
      for (let i=start;i<end;i++) {
        const frame=trackFrame(i), side=zone.side, color=Math.floor((i-start)/2)%2;
        groups[color].push({i,side});
      }
    }
    const geometry=new THREE.BoxGeometry(.9,.085,1.18);
    const materials=[mat(0xe0b24d),mat(0x242a28)];
    groups.forEach((entries,color)=>{
      if (!entries.length) return;
      const mesh=new THREE.InstancedMesh(geometry,materials[color],entries.length);
      const dummy=new THREE.Object3D();
      entries.forEach(({i,side},index)=>{
        const frame=trackFrame(i);
        dummy.position.set(
          points[i].x+frame.nx*(track.halfWidth-.44)*side,
          heights[i]+.06,
          points[i].y+frame.nz*(track.halfWidth-.44)*side
        );
        dummy.rotation.set(0,Math.atan2(-frame.dz,frame.dx),0);
        dummy.updateMatrix(); mesh.setMatrixAt(index,dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate=true; trackGroup.add(mesh);
    });
  }
  function addParkStartFinish() {
    const index=2, frame=trackFrame(index), yaw=Math.atan2(-frame.dz,frame.dx);
    const paint=[mat(0xf1efe0),mat(0x2e3533)];
    for (let row=0;row<2;row++) for (let col=0;col<8;col++) {
      const tile=new THREE.Mesh(new THREE.BoxGeometry(track.halfWidth*2/8,.025,.55),paint[(row+col)%2]);
      const across=(col+.5)/8*2-1;
      tile.position.set(
        points[index].x+frame.nx*across*track.halfWidth+frame.dx*(row-.5)*.55,
        heights[index]+.045,
        points[index].y+frame.nz*across*track.halfWidth+frame.dz*(row-.5)*.55
      );
      tile.rotation.y=yaw+Math.PI/2; trackGroup.add(tile);
    }
    const postMaterial=mat(0x3c4443), beamMaterial=mat(0xd7a83f);
    const gantryIndex=0, gframe=trackFrame(gantryIndex), gy=heights[gantryIndex];
    const clearance=options.raceOnly ? 10 : 5.2;
    for (const side of [-1,1]) {
      const post=new THREE.Mesh(new THREE.BoxGeometry(.28,clearance,.28),postMaterial);
      post.position.set(points[gantryIndex].x+gframe.nx*(track.halfWidth+1.1)*side,gy+clearance/2,points[gantryIndex].y+gframe.nz*(track.halfWidth+1.1)*side);
      trackGroup.add(post);
    }
    const beam=new THREE.Mesh(new THREE.BoxGeometry((track.halfWidth+1.8)*2,.55,.55),beamMaterial);
    beam.position.set(points[gantryIndex].x,gy+clearance+.1,points[gantryIndex].y);
    beam.rotation.y=Math.atan2(-gframe.nz,gframe.nx); trackGroup.add(beam);
  }
  function addParkProps() {
    const box=(w,h,d,x,y,z,color,rotation=0)=>{
      const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat(color));
      mesh.position.set(x,y,z); mesh.rotation.y=rotation; trackGroup.add(mesh); return mesh;
    };
    const addContainer=(x,z,color,rotation=0,stacked=false)=>{
      box(7.2,2.7,3.1,x,1.35,z,color,rotation);
      // Dark corrugation bands and a door panel keep the boxes from reading as flat cubes.
      for (let i=-2;i<=2;i++) box(.22,2.2,.08,x+Math.cos(rotation)*i*1.25,1.35,z-Math.sin(rotation)*i*1.25,0x202524,rotation);
      box(1.35,2.25,.09,x-Math.cos(rotation)*3.55,1.3,z+Math.sin(rotation)*3.55,0x1d2221,rotation);
      if (stacked) {
        box(7.2,2.7,3.1,x,4.05,z,0x4b5557,rotation);
        box(1.35,2.25,.09,x-Math.cos(rotation)*3.55,4,z+Math.sin(rotation)*3.55,0x1d2221,rotation);
      }
    };
    const putOutside=(index,side,offset,fn)=>{
      const frame=trackFrame(index);
      const x=points[index].x+frame.nx*side*offset, z=points[index].y+frame.nz*side*offset;
      fn(x,z,surfaceHeightAt(x,z));
    };
    const addDrum=(x,z,color,y=0)=>{
      const drum=new THREE.Mesh(new THREE.CylinderGeometry(.36,.36,.92,10),mat(color));
      drum.position.set(x,y+.46,z); trackGroup.add(drum);
    };
    // Outer industrial yard: containers, warehouses, drums and concrete blocks.
    const containers=[[-170,55,0x355b68,.18,false],[-170,40,0x75483c,.18,true],[160,55,0x46574d,-.2,false],[160,30,0x6b583a,-.2,true],[105,92,0x3d4a55,.04,false],[-95,90,0x724b42,.05,false],[-10,-118,0x3f555e,0,true],[-150,-70,0x61523c,.1,false],[-150,80,0x355b68,.1,false],[150,80,0x4b5557,0,false],[100,80,0x75483c,.2,false],[-130,65,0x3f555e,-.15,false],[130,65,0x6b583a,.2,false]];
    for (const [x,z,color,rotation,stacked] of containers) addContainer(x,z,color,rotation,stacked);
    const warehouses=[[-181,18,26,7,13,0x3b4243],[179,4,24,8,14,0x444a48],[12,112,30,9,15,0x3c4344],[-12,-127,30,8,14,0x464c49]];
    for (const [x,z,w,h,d,color] of warehouses) {
      box(w,h,d,x,h/2,z,color);
      box(w*.72,1.7,.16,x,h*.62,z+d/2+.09,0x242b2d);
      box(w*.72,1.7,.16,x,h*.62,z-d/2-.09,0x242b2d);
    }
    const drumColors=[0xcf783f,0x3c6c88,0xcf783f];
    for (const [index,side] of [[100,-1],[260,1],[430,-1],[620,1]]) putOutside(index,side,track.halfWidth+4.5,(x,z,y)=>{
      addDrum(x,z,drumColors[index%3],y);
      addDrum(x+.85,z+.35,drumColors[(index+1)%3],y);
    });
    const tyreGeometry=new THREE.CylinderGeometry(.38,.38,.52,10);
    const tyreMaterial=mat(0x202422);
    const addTyreStack=(x,z,y,height=3)=>{
      for (let level=0;level<height;level++) {
        const tyre=new THREE.Mesh(tyreGeometry,tyreMaterial);
        tyre.position.set(x,y+.26+level*.54,z); trackGroup.add(tyre);
      }
    };
    for (const [index,side] of [[52,-1],[148,1],[275,-1],[392,1],[512,-1],[628,1]]) putOutside(index,side,track.halfWidth+4.2,(x,z,y)=>addTyreStack(x,z,y,2+(index%2)));
    const coneGeometry=new THREE.ConeGeometry(.2,.58,10);
    const coneMaterial=mat(0xde7d38);
    for (const [index,side] of [[112,1],[210,-1],[330,1],[455,-1],[585,1],[690,-1]]) {
      putOutside(index,side,track.halfWidth+1.1,(x,z,y)=>{
        const cone=new THREE.Mesh(coneGeometry,coneMaterial);
        cone.position.set(x,y+.29,z); trackGroup.add(cone);
      });
    }
    // Low concrete blocks and pallets on the paved outer apron.
    for (const [index,side] of [[70,1],[170,-1],[300,1],[410,-1],[540,1],[660,-1]]) putOutside(index,side,track.halfWidth+3.1,(x,z,y)=>{
      const rotation=Math.atan2(-trackFrame(index).dz,trackFrame(index).dx);
      box(2.8,.55,.8,x,y+.28,z,0x666b67,rotation);
      box(2.5,.16,1.05,x,y+.67,z,0x5b5f5c,rotation);
    });
    const poleMaterial=mat(0x666b67), lightMaterial=mat(0xf0c766);
    for (const [x,z] of [[-44,0],[44,0],[-30,-46],[0,15]]) {
      box(.22,8.5,.22,x,4.25,z,0x666b67);
      box(.7,.35,.7,x,8.55,z,0x3d4442);
      const lamp=new THREE.Mesh(new THREE.BoxGeometry(1.7,.22,.5),lightMaterial);
      lamp.position.set(x,8.35,z); trackGroup.add(lamp);
    }
  }
  function endlessSegmentsCross(a,b,c,d) {
    const orient=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
    return orient(a,b,c)*orient(a,b,d)<0 && orient(c,d,a)*orient(c,d,b)<0;
  }
  function distanceToRouteRange(x,z,start,end) {
    let best=Infinity, bestHeight=0;
    for (let i=start;i<end;i++) {
      const next=pathNext(i);
      const ax=points[i].x, az=points[i].y;
      const bx=points[next].x, bz=points[next].y;
      const vx=bx-ax, vz=bz-az;
      const lengthSquared=vx*vx+vz*vz || 1;
      const s=THREE.MathUtils.clamp(((x-ax)*vx+(z-az)*vz)/lengthSquared,0,1);
      const px=ax+vx*s, pz=az+vz*s;
      const distance=(x-px)**2+(z-pz)**2;
      if (distance<best) {
        best=distance;
        bestHeight=heights[i]+(heights[next]-heights[i])*s;
      }
    }
    return {distance:Math.sqrt(best),height:bestHeight};
  }
  function findEndlessTunnels() {
    if (!track.endless) return [];
    const found=[];
    const minArc=30;
    const shelfWidth=track.halfWidth+(track.shoulder || 3)+8;
    for (let i=0;i<segments-1;i++) {
      for (let j=i+minArc;j<segments-1;j++) {
        if (!endlessSegmentsCross(points[i],points[i+1],points[j],points[j+1])) continue;
        // Heights fall with route index, so the later leg passes underneath.
        const upperStart=Math.max(0,i-24), upperEnd=Math.min(segments-1,i+24);
        const nearUpper=index=>distanceToRouteRange(points[index].x,points[index].y,upperStart,upperEnd).distance;
        let start=j, end=j;
        while (start>1 && nearUpper(start-1)<shelfWidth+6) start--;
        while (end<segments-2 && nearUpper(end+1)<shelfWidth+6) end++;
        if (end-start<2) continue;
        found.push({start,end,crossing:j,upper:i});
      }
    }
    found.sort((a,b)=>a.start-b.start);
    const merged=[];
    for (const tunnel of found) {
      const last=merged.at(-1);
      if (last && tunnel.start<=last.end+3) last.end=Math.max(last.end,tunnel.end);
      else merged.push({...tunnel});
    }
    return merged;
  }
  function addTunnelCeiling(start,end,material,parent=trackGroup) {
    const vertices=[], indices=[];
    const edge=track.halfWidth+TUNNEL.wallMargin;
    for (let i=start;i<=end;i++) {
      const frame=trackFrame(i), y=heights[i]+TUNNEL.height;
      vertices.push(points[i].x+frame.nx*edge,y,points[i].y+frame.nz*edge);
      vertices.push(points[i].x-frame.nx*edge,y,points[i].y-frame.nz*edge);
    }
    for (let i=0;i<end-start;i++) {
      const a=i*2, b=a+2;
      indices.push(a,a+1,b,b,a+1,b+1);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    parent.add(new THREE.Mesh(geometry,material));
  }
  function addTunnelWall(start,end,side,material,parent=trackGroup) {
    const vertices=[], indices=[];
    const edge=(track.halfWidth+TUNNEL.wallMargin)*side;
    for (let i=start;i<=end;i++) {
      const frame=trackFrame(i);
      const x=points[i].x+frame.nx*edge, z=points[i].y+frame.nz*edge;
      vertices.push(x,heights[i]-TUNNEL.floorDrop-.5,z);
      vertices.push(x,heights[i]+TUNNEL.height,z);
    }
    for (let i=0;i<end-start;i++) {
      const a=i*2, b=a+2;
      indices.push(a,b,a+1,a+1,b,b+1);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    parent.add(new THREE.Mesh(geometry,material));
  }
  function addTunnelPortal(index,material,parent=trackGroup) {
    const frame=trackFrame(index);
    const group=new THREE.Group();
    group.position.set(points[index].x,heights[index],points[index].y);
    group.rotation.y=Math.atan2(-frame.dz,frame.dx);
    const opening=track.halfWidth+TUNNEL.wallMargin;
    const thickness=TUNNEL.thickness;
    const height=TUNNEL.height+3.5;
    const box=(w,h,d,x,y,z)=>{ const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material); mesh.position.set(x,y,z); group.add(mesh); };
    for (const side of [-1,1]) box(thickness,height,thickness,0,height/2,side*(opening+thickness/2));
    box(thickness,3,opening*2+thickness*2,0,TUNNEL.height+1.5,0);
    // Wing walls cover the carved trench outside the opening.
    for (const side of [-1,1]) box(thickness,height*.7,7,0,height*.35,side*(opening+thickness+3.5));
    parent.add(group);
  }
  function tunnelCarveTerrain(x,z,height) {
    if (!endlessTunnels.length) return height;
    for (const tunnel of endlessTunnels) {
      const road=distanceToRouteRange(x,z,tunnel.start,tunnel.end+1);
      if (road.distance<track.halfWidth+TUNNEL.carveMargin) {
        const floor=road.height-TUNNEL.floorDrop;
        const ceiling=road.height+TUNNEL.height;
        // Cut only the opening. Terrain above the roof stays as the mountain
        // shell instead of exposing the dark tunnel ceiling from outside.
        if (height>floor && height<ceiling+2) return Math.min(height,floor);
      }
    }
    return height;
  }
  function tunnelCarveShoulder(x,z,height) {
    if (!endlessTunnels.length) return height;
    for (const tunnel of endlessTunnels) {
      const road=distanceToRouteRange(x,z,tunnel.start,tunnel.end+1);
      if (road.distance<track.halfWidth+TUNNEL.carveMargin) {
        return Math.min(height,road.height-TUNNEL.floorDrop);
      }
    }
    return height;
  }
  function addTunnelLights(start,end,material,parent=trackGroup) {
    const entries=[];
    for (let i=start+3;i<end;i+=6) entries.push(i);
    if (!entries.length) return;
    const geometry=new THREE.BoxGeometry(1.6,.12,.5);
    const mesh=new THREE.InstancedMesh(geometry,material,entries.length);
    const dummy=new THREE.Object3D();
    entries.forEach((i,index)=>{
      const frame=trackFrame(i);
      dummy.position.set(points[i].x,heights[i]+TUNNEL.height-.15,points[i].y);
      dummy.rotation.set(0,Math.atan2(-frame.dz,frame.dx),0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index,dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate=true;
    parent.add(mesh);
  }
  function addEndlessTunnels() {
    endlessTunnelGroups=[];
    if (!endlessTunnels.length) return;
    const wallMaterial=new THREE.MeshBasicMaterial({color:0x3a403b,side:THREE.DoubleSide});
    const ceilingMaterial=new THREE.MeshBasicMaterial({color:0x1b201c,side:THREE.DoubleSide});
    const lightMaterial=new THREE.MeshBasicMaterial({color:0xffd98a});
    const stone=mat(0x777a6c);
    for (const tunnel of endlessTunnels) {
      const group=new THREE.Group();
      trackGroup.add(group);
      addTunnelCeiling(tunnel.start,tunnel.end,ceilingMaterial,group);
      addTunnelWall(tunnel.start,tunnel.end,-1,wallMaterial,group);
      addTunnelWall(tunnel.start,tunnel.end,1,wallMaterial,group);
      addTunnelLights(tunnel.start,tunnel.end,lightMaterial,group);
      addTunnelPortal(tunnel.start,stone,group);
      addTunnelPortal(tunnel.end,stone,group);
      endlessTunnelGroups.push({
        start:tunnel.start,
        end:tunnel.end,
        height:(heights[tunnel.start]+heights[tunnel.end])*.5,
        group,
      });
    }
  }
  // --- Dakar Desert rally loop -------------------------------------------------
  // All desert set dressing is deterministic and batched into a few instanced
  // low-poly meshes plus the shared road strips, keeping draw calls low.
  function addDakarInstances(geometry, entries, material) {
    const mesh=new THREE.InstancedMesh(geometry,material,entries.length);
    const matrix=new THREE.Matrix4(), quaternion=new THREE.Quaternion(), scale=new THREE.Vector3(), position=new THREE.Vector3(), axis=new THREE.Vector3(0,1,0);
    const color=new THREE.Color();
    entries.forEach((entry,index) => {
      position.set(entry.x,entry.y,entry.z);
      quaternion.setFromAxisAngle(axis,entry.ry ?? 0);
      scale.set(entry.sx ?? 1,entry.sy ?? 1,entry.sz ?? 1);
      matrix.compose(position,quaternion,scale);
      mesh.setMatrixAt(index,matrix);
      if (entry.color!==undefined) mesh.setColorAt(index,color.setHex(entry.color));
    });
    mesh.instanceMatrix.needsUpdate=true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate=true;
    trackGroup.add(mesh);
    return mesh;
  }
  function makeDakarDuneGeometry() {
    // A skewed ridge dune: eight flat-shaded columns across and six rows along
    // the crest. Base spans x[-1,1], z[-.62,.62] and sits on y=0.
    const columns=8, rows=6, positions=[], grid=[];
    for (let r=0;r<=rows;r++) {
      const v=r/rows, along=Math.sin(v*Math.PI), row=[];
      for (let c=0;c<=columns;c++) {
        const u=c/columns*2-1;
        const crest=.22*Math.sin(v*Math.PI*1.4)+.08*Math.sin(v*Math.PI*3);
        const ridge=Math.pow(Math.max(0,1-Math.abs(u-crest)),1.45);
        const height=ridge*Math.pow(along,.65)*(.82+.18*Math.sin(u*4+v*5));
        row.push([u,height,(v-.5)*1.24]);
      }
      grid.push(row);
    }
    const push=(a,b,c)=>positions.push(a[0],a[1],a[2],b[0],b[1],b[2],c[0],c[1],c[2]);
    for (let r=0;r<rows;r++) for (let c=0;c<columns;c++) {
      const a=grid[r][c], b=grid[r][c+1], d=grid[r+1][c], e=grid[r+1][c+1];
      push(a,d,b); push(b,d,e);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geometry.computeVertexNormals();
    return geometry;
  }
  function makeDakarMesaGeometry() {
    // Stepped sandstone mesa: talus skirt, sheer banded cliff and a flat cap.
    const segments=7, levels=[[0,1.38],[.30,.9],[.36,.82],[.72,.76],[.8,.58],[1,.5]], positions=[];
    const rings=levels.map(([y,radius],li) => {
      const ring=[];
      for (let s=0;s<segments;s++) {
        const angle=s/segments*Math.PI*2+(li%2 ? .18 : 0);
        const jitter=.92+.13*Math.sin(s*2.3+li*1.7);
        const r=radius/1.38*jitter;
        ring.push([Math.cos(angle)*r,y,Math.sin(angle)*r]);
      }
      return ring;
    });
    const push=(a,b,c)=>positions.push(a[0],a[1],a[2],b[0],b[1],b[2],c[0],c[1],c[2]);
    for (let li=0;li<rings.length-1;li++) for (let s=0;s<segments;s++) {
      const n=(s+1)%segments;
      const a=rings[li][s], b=rings[li][n], c=rings[li+1][s], d=rings[li+1][n];
      push(a,c,b); push(b,c,d);
    }
    const top=rings[rings.length-1], center=[0,1,0];
    for (let s=0;s<segments;s++) push(center,top[(s+1)%segments],top[s]);
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geometry.computeVertexNormals();
    return geometry;
  }
  function addDakarStartGate() {
    const start=points[0];
    let index=1, previousDistance=0;
    for (let i=1;i<segments;i++) {
      const distance=Math.hypot(points[i].x-start.x,points[i].y-start.y);
      if (distance>=40) {
        index=Math.abs(previousDistance-40)<Math.abs(distance-40) ? i-1 : i;
        break;
      }
      previousDistance=distance;
    }
    const frame=trackFrame(index), cx=points[index].x, cz=points[index].y;
    const frameLength=Math.hypot(frame.dx,frame.dz)||1;
    const dx=frame.dx/frameLength, dz=frame.dz/frameLength;
    const across=Math.atan2(-frame.nz,frame.nx);
    const entries=[];
    const at=(acrossOffset,y,alongOffset,sx,sy,sz,ry,color) => entries.push({
      x:cx+frame.nx*acrossOffset+dx*alongOffset, y,
      z:cz+frame.nz*acrossOffset+dz*alongOffset, ry, sx, sy, sz, color,
    });
    const postHalf=track.halfWidth+2.4;
    for (const side of [-1,1]) for (let band=0;band<5;band++) {
      at(postHalf*side,.62+band*1.24,0,.56,1.24,.56,across,band%2 ? 0xf1ddb0 : 0xb84a2e);
    }
    const beamHalf=track.halfWidth+3.1, beamWidth=beamHalf*2;
    const colors=[0xb84a2e,0xf1ddb0,0xdd9b3a,0xf1ddb0,0x2f8d88,0xf1ddb0,0xdd9b3a,0xf1ddb0,0xb84a2e];
    const panel=beamWidth/colors.length;
    colors.forEach((color,i) => at(-beamHalf+panel*(i+.5),5.95,0,panel,1.32,.5,across,color));
    at(0,6.72,0,beamWidth+.4,.16,.66,across,0x6f5338);
    at(0,5.22,0,beamWidth+.5,.14,.62,across,0x6f5338);
    const columns=12, tile=track.halfWidth*2/columns;
    for (let row=0;row<2;row++) for (let col=0;col<columns;col++) {
      at(-track.halfWidth+tile*(col+.5),.045,(row-.5)*.56,tile,.05,.54,across,(row+col)%2 ? 0xf1ddb0 : 0x4b3828);
    }
    const gate=addDakarInstances(new THREE.BoxGeometry(1,1,1),entries,new THREE.MeshLambertMaterial({color:0xffffff,flatShading:true,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));
    gate.name='dakar-landmark';
  }
  function addDakarFlags() {
    const stakes=[], poles=[], flags=[];
    const flagColors=[0xc8492d,0xf0dcae,0xdc9a34,0x2f8d88];
    for (let i=0;i<segments;i+=9) {
      const frame=trackFrame(i), along=Math.atan2(-frame.dz,frame.dx);
      for (const side of [-1,1]) {
        const across=(track.halfWidth+1.5)*side;
        stakes.push({
          x:points[i].x+frame.nx*across, y:.75, z:points[i].y+frame.nz*across,
          ry:along, color:(i/9|0)%2 ? 0xf1ddb0 : 0xe3bf80,
        });
      }
    }
    const addFlag=(index,side) => {
      const frame=trackFrame(index), across=(track.halfWidth+3.6)*side;
      const x=points[index].x+frame.nx*across, z=points[index].y+frame.nz*across;
      poles.push({x,y:2.15,z,ry:Math.atan2(-frame.dz,frame.dx),color:0x6f5338});
      flags.push({x,y:4.05,z,ry:Math.atan2(-frame.nz*side,frame.nx*side),color:flagColors[(index/45|0)%flagColors.length]});
    };
    let flagIndex=0;
    for (let i=8;i<segments;i+=45,flagIndex++) addFlag(i,flagIndex%2 ? 1 : -1);
    addFlag(2,1); addFlag(2,-1);
    const flat=()=>new THREE.MeshLambertMaterial({color:0xffffff,flatShading:true});
    addDakarInstances(new THREE.BoxGeometry(.18,1.55,.18),stakes,flat());
    addDakarInstances(new THREE.BoxGeometry(.13,4.3,.13),poles,flat());
    const flagGeometry=new THREE.BufferGeometry();
    flagGeometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,0,-1.0,0,1.55,-.45,0],3));
    flagGeometry.computeVertexNormals();
    const flagMaterial=flat(); flagMaterial.side=THREE.DoubleSide;
    addDakarInstances(flagGeometry,flags,flagMaterial);
  }
  function addDakarScenery() {
    let state=0xDA4A17;
    const rand=()=>{ state=(Math.imul(state,1664525)+1013904223)>>>0; return state/4294967296; };
    const pick=list=>list[Math.floor(rand()*list.length)];
    // Rectangle-perimeter placement keeps every prop outside the drivable bounds.
    const ringPoint=(padMin,padMax) => {
      const angle=rand()*Math.PI*2, c=Math.cos(angle), s=Math.sin(angle);
      const norm=Math.max(Math.abs(c),Math.abs(s)) || 1, pad=padMin+(padMax-padMin)*rand();
      return {
        x:THREE.MathUtils.clamp((track.bounds.x+pad)*c/norm,-400,400),
        z:THREE.MathUtils.clamp((track.bounds.z+pad)*s/norm,-372,372),
      };
    };
    const duneMaterial=new THREE.MeshLambertMaterial({color:0xffffff,flatShading:true});
    const duneGeometry=makeDakarDuneGeometry();
    const duneLayers=[
      {count:34,pads:[34,66],width:[34,76],height:[9,22],length:[30,62],tints:[0xdea75e,0xd69c53,0xe3b36c]},
      {count:30,pads:[66,106],width:[62,124],height:[18,44],length:[46,95],tints:[0xe8bc7a,0xe1ae66,0xedc98f]},
    ];
    const dunes=[];
    for (const layer of duneLayers) for (let i=0;i<layer.count;i++) {
      const p=ringPoint(layer.pads[0],layer.pads[1]);
      dunes.push({
        x:p.x,y:0,z:p.z,ry:rand()*Math.PI*2-Math.PI,
        sx:THREE.MathUtils.lerp(layer.width[0],layer.width[1],rand())/2,
        sy:THREE.MathUtils.lerp(layer.height[0],layer.height[1],rand()),
        sz:THREE.MathUtils.lerp(layer.length[0],layer.length[1],rand())/1.24,
        color:pick(layer.tints),
      });
    }
    addDakarInstances(duneGeometry,dunes,duneMaterial);
    // Sandstone mesas rise behind the dunes, paler with distance into the haze.
    const mesaMaterial=new THREE.MeshLambertMaterial({color:0xffffff,flatShading:true});
    const mesaGeometry=makeDakarMesaGeometry();
    const mesas=[];
    for (let i=0;i<18;i++) {
      const far=i%3!==0;
      const p=ringPoint(far ? 78 : 42,far ? 108 : 66);
      const width=THREE.MathUtils.lerp(far ? 62 : 42,far ? 112 : 76,rand());
      const height=THREE.MathUtils.lerp(far ? 30 : 20,far ? 66 : 44,rand());
      mesas.push({
        x:p.x,y:0,z:p.z,ry:rand()*Math.PI,
        sx:width*.5,sy:height,sz:width*.5*(.72+rand()*.3),
        color:pick(far ? [0xd59166,0xdc9b70,0xcf885d] : [0xbb6d45,0xc37a4e,0xb4663f]),
      });
    }
    addDakarInstances(mesaGeometry,mesas,mesaMaterial);
  }
  function addDakarCourse() {
    // Warm packed dirt with a lighter crown and twin darker tyre ruts, framed
    // by a wide sand apron that merges into the open ochre ground plane.
    addStrip(0,track.halfWidth*2,0,0xa76b3a);
    addStrip(0,track.halfWidth*1.5,.012,0xb2773f);
    addShoulders();
    for (const side of [-1,1]) {
      addStrip(side*(track.halfWidth-.55),.9,.02,0xc79258);
      addStrip(side*2.8,1.7,.022,0x85552f);
      addStrip(side*2.8,.45,.03,0x98653a);
    }
    addDakarStartGate();
    addDakarFlags();
    addDakarScenery();
  }
  function addPortsideCourse() {
    addStrip(0,track.halfWidth*2,0,0x343c3d);
    addStrip(0,track.halfWidth*1.8,.014,0x4b5050);
    addShoulders();
    for (const side of [-1,1]) addStrip(side*(track.halfWidth-.6),.75,.035,0xe2d9b8);
    addDashes();
    const water=new THREE.Mesh(new THREE.PlaneGeometry(520,190),mat(0x356878));
    water.rotation.x=-Math.PI/2; water.position.set(-4,-.02,285); trackGroup.add(water);
    const box=(w,h,d,x,y,z,color,rotation=0)=>{
      const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat(color));
      mesh.position.set(x,y,z); mesh.rotation.y=rotation; trackGroup.add(mesh); return mesh;
    };
    // Quay warehouses, stacked freight and dock cranes give the loop a clear
    // waterfront silhouette while keeping the full track envelope unobstructed.
    [[-255,177,34,13,22],[ -180,186,28,10,17],[-104,190,38,15,25],[10,187,32,12,20],[93,177,38,13,23]].forEach(([x,z,w,h,d],i)=>box(w,h,d,x,h/2,z,[0x475254,0x5b5148,0x3e5053][i%3]));
    for (const [x,z] of [[-230,153],[-126,158],[25,155],[143,140]]) {
      box(1.4,24,1.4,x,12,z,0x4c5351); box(25,.9,1.1,x+10,22,z,0x5b625e);
      box(.8,10,.8,x+19,17,z,0x555c58);
    }
    for (let i=0;i<18;i++) {
      const x=-250+(i%6)*17, z=145+Math.floor(i/6)*12;
      box(7,2.5,3,x,1.25,z,[0x4f6b70,0x8c5947,0x626b55][i%3]);
    }
    for (const index of [90,200,315,420,545,660,770,850]) {
      const frame=trackFrame(index);
      for (const side of [-1,1]) {
        const x=points[index].x+frame.nx*side*(track.halfWidth+3.5), z=points[index].y+frame.nz*side*(track.halfWidth+3.5);
        const post=new THREE.Mesh(new THREE.CylinderGeometry(.11,.14,1.2,6),mat(0xd7d0b7)); post.position.set(x,.6,z); trackGroup.add(post);
      }
    }
    addParkStartFinish();
  }
  function addRedstoneCourse() {
    addStrip(0,track.halfWidth*2,0,0x756047);
    addStrip(0,track.halfWidth*1.72,.018,0x94794e);
    addShoulders();
    for (const side of [-1,1]) {
      addStrip(side*(track.halfWidth-.5),.8,.035,0xb08a55);

    }
    // Layered sandstone outcrops clear both the road and its run-off.
    const strata=[];
    for (let i=0;i<segments;i+=38) {
      const frame=trackFrame(i);
      for (const side of [-1,1]) {
        if ((i/38+side)%5===0) continue;
        const offset=side*(65+24*Math.sin(i*.04)**2);
        const x=points[i].x+frame.nx*offset, z=points[i].y+frame.nz*offset;
        if (points.some(p=>Math.hypot(p.x-x,p.y-z)<48)) continue;
        const h=23+29*Math.cos(i*.17+side)**2;
        for (const [y,height,radius,color] of [[-1,h,.98,0x974f38],[h-1,h*.14,.81,0xd58150],[h*1.14-1,h*.22,.75,0x9d5439]]) {
          strata.push({x,z,y:y+height/2,sy:height,sx:31*radius,sz:26*radius,ry:i*.17,color});
        }
      }
    }
    addDakarInstances(new THREE.CylinderGeometry(.83,1,1,7),strata,mat(0xffffff));
    const rockMat=mat(0x67513c), redMat=mat(0xc7563d), cream=mat(0xd8c89f);
    for (let index=18;index<segments;index+=31) {
      const frame=trackFrame(index), side=(Math.floor(index/31)%2===0)?1:-1;
      const x=points[index].x+frame.nx*side*(track.halfWidth+8+(index%4)), z=points[index].y+frame.nz*side*(track.halfWidth+8+(index%4));
      const rock=new THREE.Mesh(new THREE.DodecahedronGeometry(1.6+(index%3)*.55,0),rockMat);
      const verge=surfaceHeightAt(x,z);
      rock.position.set(x,verge+.6,z); rock.scale.set(1.25,.8,1.5); trackGroup.add(rock);
      if (index%3===0) {
        const pole=new THREE.Mesh(new THREE.CylinderGeometry(.07,.09,3.4,6),cream); pole.position.set(x,verge+1.7,z); trackGroup.add(pole);
        const flag=new THREE.Mesh(new THREE.BoxGeometry(1.5,.8,.07),redMat); flag.position.set(x+.7,verge+2.8,z); trackGroup.add(flag);
      }
    }
    addDashes();
    for (const side of [-1,1]) addStrip(side*(track.halfWidth-.7),.35,.05,0xd5c294);
    addParkStartFinish();
  }
  // Local X follows travel and local Z points across the route. Batch the
  // repeating trackside props so long straights stay cheap to draw.
  function addShowcaseCourse() {
    const coast=track.id==='coastal', ice=track.id==='alpine', raid=track.id==='outback';
    const yard=track.id==='industrial', w=track.halfWidth;
    const boxes=[], cones=[], hills=[];
    function place(batch,i,offset,y,sx,sy,sz,color,grounded=false) {
      const f=trackFrame(i);
      const x=points[i].x+offset*f.nx, z=points[i].y+offset*f.nz;
      batch.push({x,z,y:y+(grounded ? 0 : heights[i]),sx,sy,sz,color,ry:Math.atan2(-f.dz,f.dx)});
    }
    function gate(i,color) {
      for(const sign of [-1,1]) {
        const edge=sign*(w+.6);
        place(boxes,i,edge,3,.55,6,.55,0x313843);
        place(boxes,i,edge,4.6,.65,2.6,.65,color);
        place(boxes,i,edge,6.8,.18,1.9,1.7,color);
      }
      place(boxes,i,0,6,.55,.64,w*2+2,color);
      for(let n=-2;n<=2;n++) place(boxes,i,n*1.6,6,.58,.68,.8,0x273443);
    }
    addStrip(0,w*2,0,ice?0xc9dade:raid?0xbd8454:yard?0x40444c:0x4a4a51,ice ? track.iceZones : null);
    addShoulders();
    for (const sign of [-1,1]) {
      addStrip(sign*(w-.42),.38,.032,ice?0x8daeb7:raid?0xe9b878:0xffe6af);
      if(raid||ice) addStrip(sign*1.65,.52,.022,ice?0xb4cdd1:0xa96d43);
    }
    for(let i=0;i<segments;i++) {
      const u=i/segments;
      const tunnel=coast && u>.29 && u<.346;
      const zone=yard && track.driftZones.some(([a,b])=>u>=a&&u<b);
      if(coast && i%4===0) {
        for(const d of [-4,4]) place(boxes,i,d,.06,4,.035,.18,0xffefd4);
      }
      if(raid && i%200===0) gate(i,0xffc643);
      if(coast && i===Math.round(.18*segments)) gate(i,0x69ece5);
      for(const side of [-1,1]) {
        const edge=side*(w+.25);
        if(i%7===0) {
          place(boxes,i,edge,1,.18,2,.18,0x373637);
          place(boxes,i,edge,1.78,.26,.53,.27,ice?0xf15a30:raid?0xffc547:0xf6eacf);
        }
        if(coast) {
          place(boxes,i,edge, .6,3.14,.4,.38,0x8c959e);
          if(tunnel) {
            place(boxes,i,edge,4,3.3,8,1,0x514d58);
            if(side===1) place(boxes,i,0,8,3.3,.8,w*2+2,0x433c48);
            if(i%4===0) place(boxes,i,side*7,7.48,2,.3,.6,0xffc380);
          } else if (i%24===0) {
            place(boxes,i,edge,5,.21,10,.21,0x484752);
            place(boxes,i,side*(w-1.6),10,.28,.32,4,0x484752);
            place(boxes,i,side*(w-3),9.8,1,.22,1.6,0xffdf83);
          }
        } else if(yard) {
          place(boxes,i,edge,.42,2,.85,.52,zone?(i%4<2?0xff715d:0xffebcf):0x80827f);
          if(zone && i%9===0) place(cones,i,side*(w-1.5),.65,.45,1.3,.45,0xff8741);
          if(i%27===0) {
            place(boxes,i,edge,7,.3,14,.3,0x202933);
            place(boxes,i,edge,14,4.5,1.3,.9,0xffe1a8);
          }
          if(i%8===0) {
            const offset=side*(w+7);
            for(let level=0;level<(i%3)+1;level++) {
              const base=level*3;
              place(boxes,i,offset,base+1.5,11,3,3.6,[0x995847,0x346379,0xc88f39,0x496860][(i/8+level)%4]);
              for(const h of [.14,2.86]) place(boxes,i,offset,base+h,11.1,.15,3.74,0x26323b);
            }
          }
        } else if (ice && i%3===0) {
          const offset=side*(w+track.shoulder+4+Math.sin(i*4)*3);
          const h=7+Math.cos(i*3.7+side)*3.3;
          place(boxes,i,offset,1,.42,2,.42,0x473d39,true);
          place(cones,i,offset,h*.56,h*.27,h,h*.27,0x264f50,true);
          place(cones,i,offset,h*.79,h*.2,h*.73,h*.2,0xe8f4f7,true);
        } else if(raid && i%13===0) {
          place(boxes,i,edge,2.8,.13,5.6,.13,0x644131);
          place(boxes,i,edge+side,5,.15,1.2,2,0xf45a22);
        }
        if((ice||raid||coast) && i%37===0) {
          const offset=side*(100+30*Math.sin(i));
          const f=trackFrame(i), x=points[i].x+f.nx*offset, z=points[i].y+f.nz*offset;
          if((coast && z>400)||points.some(p=>Math.hypot(p.x-x,p.y-z)<80)) continue;
          const h=(ice?110:raid?48:65)*(1+.35*Math.sin(i*.63));
          place(hills,i,offset,.5*h-1,65,h,53,ice?0x788e9f:raid?0x9c4d32:0x775961,true);
          place(hills,i,offset,h*1.01-1,39,h*.25,32,ice?0xe8f5f9:raid?0xdd8348:0xa47362,true);
        }
      }
    }
    if(coast) {
      const sea=new THREE.Mesh(new THREE.PlaneGeometry(3700,920),mat(0x367d91));
      sea.rotation.x=-Math.PI/2; sea.position.set(0,-.03,918); trackGroup.add(sea);
      const sunset=new THREE.Mesh(new THREE.CircleGeometry(58,32),new THREE.MeshBasicMaterial({color:0xffe394,fog:false}));
      sunset.position.set(170,80,500); sunset.rotation.y=-Math.PI/2; trackGroup.add(sunset);
    }
    addDakarInstances(new THREE.BoxGeometry(1,1,1),boxes,mat(0xffffff));
    if(cones.length) addDakarInstances(new THREE.ConeGeometry(1,1,7),cones,mat(0xffffff));
    if(hills.length) addDakarInstances(new THREE.CylinderGeometry(ice?.16:.51,1,1,7),hills,mat(0xffffff));
    if(!raid) addParkStartFinish();
  }
  function buildTrackVisuals() {
    const start=globalThis.performance?.now?.() ?? Date.now();
    buildTrackVisualsInner();
    roadVisuals?.setTrack({track,trackGroup,trackFrame,surfaceHeightAt});
    weatherEffects.setCondition(activeCondition, track);
    applyWeatherLook();
    endlessBuildMs=(globalThis.performance?.now?.() ?? Date.now())-start;
  }
  const roadVisuals=options.createRoadVisuals?.({THREE,scene}) ?? null;
  function addSwitchyard() {
    const w=track.halfWidth, blocks=[];
    const box=(x,y,z,sx,sy,sz,color,ry=0)=>blocks.push({x,y,z,sx,sy,sz,color,ry});
    function roadside(i,d,y,len,h,depth,color) {
      const f=trackFrame(i), p=points[i];
      box(p.x+d*f.nx,y,p.y+d*f.nz,len,h,depth,color,Math.atan2(-f.dz,f.dx));
    }
    addStrip(0,2*w,0,0x41434a);
    addShoulders();
    for (const side of [-1,1]) addStrip(side*(w-.27),.18,.025,0xfff1cb);
    // Raised red/ivory kerbs follow the inside edge of each curved strip.
    for(let i=0;i<segments;i++){
      const a=trackFrame((i+segments-6)%segments), b=trackFrame((i+6)%segments);
      const turn=a.nx*b.nz-a.nz*b.nx;
      if (Math.abs(turn)>.17) {
        const side=Math.sign(turn);
        roadside(i,side*(w-.12),.05,1.65,.10,1.02,i%4<2?0xd4422c:0xfff4d3);
        if(i%5===0) roadside(i,-side*(w+1.8),.46,3.3,.9,.48,0x25393a);
      }
      if(i%14===0) for(const side of [-1,1]) {
        roadside(i,side*(w+1.1),.48,.19,.96,.19,0x25393a);
        roadside(i,side*(w+1.1),.89,.22,.23,.22,0xffc93e);
      }
    }
    // Countdown boards: three, two, one amber bars before the braking point.
    for(const [x,z] of [[182,129],[-155,65],[178,-15]]) {
      let index=0;
      for(let i=1;i<segments;i++) if(Math.hypot(points[i].x-x,points[i].y-z)<Math.hypot(points[index].x-x,points[index].y-z)) index=i;
      for(let n=1;n<=3;n++) {
        const i=index-14*n;
        for(const sign of [-1,1]) {
          roadside(i,sign*(w+1.2),1.4,.24,2.8,.24,0x1b3438);
          roadside(i,sign*(w+1.2),2.3,.28,1.48,1.8,0x1b3438);
          for(let k=0;k<n;k++) roadside(i,sign*(w+1.2)+.47*(k-(n-1)/2),2.3,.34,1.08,.26,0xffbf37);
        }
      }
    }
    // Sector timing lines and paired cyan pennants.
    for(const i of [segments/3,2*segments/3]) {
      roadside(i,0,.04,.28,.04,2*w,0x53e8ec);
      for(const side of [-1,1]) {
        roadside(i,side*(w+1.2),2.5,.15,5,.15,0x1e3542);
        roadside(i,side*(w+1.9),4,.15,2,1.35,0x33dded);
        roadside(i,side*(w+1.9),3.28,.17,.22,1.36,0x123349);
      }
    }
    // Parallel freight lines, wagons and gantry cranes.
    for(const [row,z] of [151,-151,165].entries()) {
      for(const rail of [-1,1]) box(0,.19,z+rail,580,.18,.16,0x4d4640);
      for(let x=-285;x<285;x+=2.6) box(x,.08,z,.32,.18,3.6,0x453930);
      for(let i=0;i<18;i++) {
        const x=-237+i*27+row*12;
        box(x,.92,z,24,.52,3.2,0x202832);
        for(const axle of [-9,9]) box(x+axle,.54,z,3.7,.72,3.38,0x1e2427);
        const paint=[0x3b6971,0xb4472d,0xe0ae49,0x566670][(i+row)%4];
        box(x,3.14,z,23,4,3.18,paint);
        for(let j=-10;j<=10;j+=2) box(x+j,3.1,z,.13,3.95,3.28,0x424647);
      }
    }
    for(const x of [-110,25,150]) {
      for (const z of [141,174]) {
        box(x,8,z,1.6,16,1.6,0xe5a42e);
        box(x,1,z,4,2,2.5,0x25393a);
      }
      box(x,16,157,2.2,2,39,0xe5a42e);
      box(x,13.7,151,3,2.8,4,0x344952);
    }
    for(const x of [-255,250]) {
      box(x,6,0,22,12,194,0x62767d);
      box(x,12,0,24,.9,198,0xe8dcc2);
      for(let i=-87;i<95;i+=19) box(x,7,i,22.4,3.2,16,0x183d49);
    }
    addDakarInstances(new THREE.BoxGeometry(1,1,1),blocks,mat(0xffffff));
    addParkStartFinish();
  }
  function addCourseBoundaries() {
    const blocks=[];
    for(const index of track.ramps ?? []) {
      const f=trackFrame(index);
      for(const side of [-1,1]) {
        const d=side*(track.halfWidth-.5);
        const x=points[index].x+f.nx*d,z=points[index].y+f.nz*d;
        blocks.push({x,z,y:heights[index]+1.8,sx:.24,sy:3.6,sz:.24,color:0x362c28,ry:0});
        blocks.push({x,z,y:heights[index]+3,sx:.4,sy:1.3,sz:2,color:0xff6327,ry:Math.atan2(-f.dz,f.dx)});
      }
      for (let j=0;j<3;j++) {
        const i=index-j*2, frame=trackFrame(i);
        blocks.push({x:points[i].x,z:points[i].y,y:heights[i]+.045,sx:.54,sy:.08,sz:track.halfWidth*1.85,color:0xffda85,ry:Math.atan2(-frame.dz,frame.dx)});
      }
    }
    // The open Dakar bowl keeps its deep-sand recovery area. Mark the
    // existing rectangular collision perimeter instead of boxing in the line.
    if(track.id==='dakar') for(const side of [-1,1]) {
      const {x,z}=track.bounds;
      blocks.push({x:0,z:side*z,y:.6,sx:2*x,sy:1.2,sz:.4,ry:0,color:0x9c5134},
        {x:side*x,z:0,y:.6,sx:.4,sy:1.2,sz:2*z,ry:0,color:0x9c5134});
    }
    // Coastal and Industrial already have continuous rails at road edge.
    if (track.wall>track.halfWidth) for (const side of [-1,1]) {
      const edge=points.map((p,i)=>{
        const f=trackFrame(i),d=side*(track.wall+.18);
        return new THREE.Vector2(p.x+d*f.nx,p.y+d*f.nz);
      });
      for(let i=0;i<segments;i++) {
        const j=pathNext(i),a=edge[i],b=edge[j];
        const y=(heights[i]+heights[j])/2;
        const blend=Math.min(1,(track.wall-track.halfWidth)/track.shoulder);
        const rail=y*(1-blend);
        blocks.push({x:(a.x+b.x)/2,z:(a.y+b.y)/2,y:rail+.12,sx:a.distanceTo(b)+.18,sy:1.55,sz:.36,
          color:i%10<3 ? 0xe5b14b : 0x566265,ry:Math.atan2(a.y-b.y,b.x-a.x)});
      }
    }
    if(blocks.length) addDakarInstances(new THREE.BoxGeometry(1,1,1),blocks,mat(0xffffff));
  }
  function buildTrackVisualsInner() {
    if (track.frames) {
      endlessTunnels=[];
      disposeCourseScenery=options.circuitPack.addCircuitScenery(THREE,track,trackGroup);
      return;
    }
    if (track.wall!=null || track.ramps) addCourseBoundaries();
    if (track.id==='switchyard') { endlessTunnels=[]; addSwitchyard(); return; }
    if (['coastal','alpine','industrial','outback'].includes(track.id)) {
      endlessTunnels=[];
      addShowcaseCourse();
      return;
    }
    endlessTunnels=track.endless ? findEndlessTunnels() : [];
    if (track.id==='suzuka') {
      suzukaCrossing=findSuzukaCrossing();
      suzukaBridgeSpan=suzukaCrossing ? suzukaBridgeBounds(suzukaCrossing) : null;
    }
    if (track.style==='dakar') {
      addDakarCourse();
      return;
    }
    if (track.style==='portside') { addPortsideCourse(); return; }
    if (track.style==='gravel') { addRedstoneCourse(); return; }
    if (track.style==='akina') {
      addAkinaTerrain();
      if (track.pass) {
        // Split the sloped ribbon at the crown so paint follows the pavement.
        for (const side of [-1,1]) addStrip(side*track.halfWidth/2,track.halfWidth,0,0x4c4e49);
      } else addStrip(0,track.halfWidth*2,0,0x4c4e49);
      addShoulders();
      addAkinaMarkings();
      addAkinaGuardrails();
      if (track.pass) {
        addAkinaStartFinish();
        disposeCourseScenery=options.addAkinaScenery?.({
          THREE,track,trackGroup,trackFrame,terrainHeightAt,nearestSegment:nearestSegmentCoarse,scene,sun,
        });
        return;
      }
      if (track.id==='suzuka') {
        addSuzukaBridge();
        addSuzukaStartFinish();
        return;
      }
      addAkinaRetainingWalls();
      addAkinaTrees();
      addEndlessTunnels();
      if (track.id==='akina') addAkinaTorii();
      if (track.id==='usui' || track.id==='hakone') addMountainLandmark();
      if (!track.endless) addAkinaStartFinish();
      return;
    }
    if (track.style==='park') {
      addStrip(0,track.halfWidth*2,0,0x414844);
      addShoulders();
      for (const side of [-1,1]) addStrip(side*(track.halfWidth-.14),.18,.028,0xe8dfbd);
      addDashes();
      addParkInfield();
      addParkCurbs();
      addParkStartFinish();
      addParkProps();
      return;
    }
    if (track.elevated) {
      addStrip(0,track.halfWidth*2,0,0x756b5b);
      addShoulders();
      for (const side of [-1,1]) addStrip(side*(track.halfWidth-.14),.18,.028,0xe8dfbd);
      const jumpIndex=track.jumpIndex;
      if (jumpIndex!==null) {
        // Two painted bars and edge posts make the launch lip readable.
        const warning=mat(0xf0d98b);
        for (const back of [16,11]) {
          const index=(jumpIndex-back+segments)%segments, frame=trackFrame(index);
          const bar=new THREE.Mesh(new THREE.BoxGeometry(track.halfWidth*1.5,.025,.42),warning);
          bar.position.set(points[index].x,heights[index]+.055,points[index].y);
          bar.rotation.y=Math.atan2(-frame.dz,frame.dx)+Math.PI/2;
          trackGroup.add(bar);
        }
        const postMaterial=mat(0xd99a48);
        for (const side of [-1,1]) {
          const frame=trackFrame(jumpIndex), edge=track.halfWidth-.4;
          const post=new THREE.Mesh(new THREE.BoxGeometry(.22,1.1,.22),postMaterial);
          post.position.set(points[jumpIndex].x+frame.nx*edge*side,heights[jumpIndex]+.55,points[jumpIndex].y+frame.nz*edge*side);
          trackGroup.add(post);
        }
      }
    } else {
      for (const side of [-1,1]) addStrip(side*track.halfWidth,.2,.025,0xe8dfbd);
    }
    addDashes();
  }
  buildTrackVisuals();
  const car = options.raceOnly ? new THREE.Group() : gmVan();
  if (!options.raceOnly) applyRetroMaterials(car,resolution);
  scene.add(car);
  car.rotation.order='YXZ';
  const roadlinerParts = [...car.children];
  const vehicleSpecs = {
    roadliner: { label:'ROADLINER', rear:-1.22, lean:1, sway:36, damping:9, pitchScale:1 },
    daytripper: { label:'DAYTRIPPER', make:popUpVan, rear:-1.22, lean:1.15, sway:30, damping:8, pitchScale:1.1 },
    rambler: { label:'RAMBLER', make:truckCamper, rear:-1.1, lean:1.35, sway:26, damping:7.5, pitchScale:1.15 },
    campout: { label:'CAMPOUT', make:towCamper, rear:.95, lean:.65, sway:42, damping:10, pitchScale:.8 },
    longhaul: {
      label:'LONGHAUL', make:longTowCamper, cameraDistance:15, cameraHeight:9, cameraLookAhead:0,
      rear:.95, lean:.65, sway:42, damping:10, pitchScale:.8,
      trailerMotion: { spring:12, damping:8, driftGain:.95, maxYaw:.65 },
    },
    mintbosozoku: { label:'MINT BOSOZOKU', make:mintBosozokuVan, cameraDistance:13, cameraHeight:7.5, cameraLookAhead:0, rear:-1.43, lean:.25, sway:35, damping:11, pitchScale:.25 },
    bosozoku: { label:'BOSOZOKU CAMPER', make:bosozokuCamper, cameraDistance:16, cameraHeight:9, cameraLookAhead:0, rear:-1.35, lean:.8, sway:25, damping:9, pitchScale:.8 },
    silverline: { label:'SILVERLINE', make:silverMotorhome, rear:-1.65, lean:.8, sway:22, damping:8, pitchScale:.7 },
    sunliner: {
      label:'DAKAR SUNLINER', make:sunlinerDakar, cameraDistance:13, cameraHeight:8.8, cameraLookAhead:1.2,
      rear:-.95, lean:.35, sway:26, damping:8, pitchScale:.35, heaveScale:1.25,
    },
  };
  const showcaseModels=options.showcaseModels ?? {};
  for (const id of Object.keys(showcaseModels)) {
    const profile=sportProfiles[id];
    const rally=profile.discipline==='Rally';
    vehicleSpecs[id]={
      label:profile.label.toUpperCase(), make:showcaseModels[id],
      cameraDistance:profile.wheelbase*2+3.4, cameraHeight:rally?5.6:4.65, cameraLookAhead:2.7,
      rear:-profile.rearAxle, lean:rally?.55:.27, sway:48, damping:11, pitchScale:rally?.55:.3,
    };
  }
  const vehicleModels = new Map();
  let ghostEnabled = true, ghostRoot = null, ghostModel = null, ghostChoice = '', ghostMaterial = null;
  let ghostActive = false, ghostSample = null;
  let selectedVehicle = 'roadliner';
  let activeHandling = handlingProfile('roadliner');
  let lagThrottle = 0, lagBrake = 0, lagSteer = 0;
  let frontWheels = [], spinWheels = [], rearEffects = null, trailerPivot = null, collisionFootprint = null;
  let effectClock = 0;
  const jets = [];
  let burstTime=0, previousLoad=0, previousGear=1;
  function resetJets() {
    burstTime=previousLoad=0;
    previousGear=1;
    for (const jet of jets) jet.visible=false;
  }
  let trailerYaw = 0, trailerYawVelocity = 0;
  // Race wheel visuals: capture each showcase hub's authored rest pose once,
  // then rebuild the pose from that anchor every frame. Offsets never
  // accumulate and vehicle switches restore the exact original pose.
  const wheelAnchors = new WeakMap();
  const wheelSpinAngle = new WeakMap();
  const wheelSteerAngle = new WeakMap();
  const wheelTemp = {
    bodyInverse:new THREE.Quaternion(), yaw:new THREE.Quaternion(),
    bank:new THREE.Quaternion(), grade:new THREE.Quaternion(),
    road:new THREE.Quaternion(), steer:new THREE.Quaternion(),
    spin:new THREE.Quaternion(), local:new THREE.Quaternion(),
    world:new THREE.Vector3(),
  };
  const WHEEL_AXIS_X = new THREE.Vector3(1,0,0);
  const WHEEL_AXIS_Y = new THREE.Vector3(0,1,0);
  const WHEEL_AXIS_Z = new THREE.Vector3(0,0,1);
  let wheelViewReset = -1;
  function raceWheelsActive() {
    return typeof setup !== 'undefined' && typeof chassis !== 'undefined' &&
      !!setup && !!chassis && !!sportProfiles[selectedVehicle];
  }
  function wheelRestHub(part) {
    if (part.userData.steeringWheel) return part.position;
    return part.parent?.userData.steeringWheel ? part.parent.position : part.position;
  }
  function anchorWheelPart(part) {
    if (wheelAnchors.has(part)) return;
    const hub = wheelRestHub(part).clone();
    // Model +X is forward and +Z is right, so FL FR RL RR follows z - + - +.
    const front = hub.x >= 0, left = hub.z < 0;
    wheelAnchors.set(part, {
      position:part.position.clone(), quaternion:part.quaternion.clone(), hub,
      index:(front ? 0 : 2) + (left ? 0 : 1),
    });
  }
  function restoreWheelPart(part) {
    const anchor = wheelAnchors.get(part);
    if (!anchor) return;
    part.position.copy(anchor.position);
    part.quaternion.copy(anchor.quaternion);
    wheelSpinAngle.set(part,0);
    wheelSteerAngle.set(part,0);
  }
  function collectDrivingParts(models) {
    resetJets();
    jets.length=0;
    // Put the outgoing vehicle's wheels back before dropping the references.
    for (const part of frontWheels) restoreWheelPart(part);
    for (const part of spinWheels) restoreWheelPart(part);
    frontWheels = []; spinWheels = []; rearEffects = null; trailerPivot = null; collisionFootprint = null;
    for (const model of models) model.traverse(part => {
      if (part.userData.jet) jets.push(part);
      if (part.userData.steeringWheel) frontWheels.push(part);
      if (part.userData.spinWheel) spinWheels.push(part);
      if (part.userData.afterfire || part.userData.roost) {
        if (!rearEffects) rearEffects = { afterfire:null, roost:[] };
        if (part.userData.afterfire) rearEffects.afterfire = part;
        if (part.userData.roost) rearEffects.roost.push(part);
      }
      if (part.userData.trailerPivot) trailerPivot = part;
      if (part.userData.collisionFootprint) collisionFootprint = part.userData.collisionFootprint;
    });
    for (const part of frontWheels) anchorWheelPart(part);
    for (const part of spinWheels) anchorWheelPart(part);
  }
  collectDrivingParts([car]);
  function ensureGhostVisual(id) {
    if (ghostChoice === id && ghostRoot) return ghostRoot;
    if (ghostRoot) {
      scene.remove(ghostRoot);
      ghostRoot = null; ghostModel = null;
    }
    const source = vehicleModels.get(id);
    if (!source) return null;
    if (!ghostMaterial) ghostMaterial = new THREE.MeshBasicMaterial({
      color: 0x9be8ff, transparent: true, opacity: .34, depthWrite: false, toneMapped: false,
    });
    const clone = source.clone(true);
    clone.visible = true;
    clone.traverse(part => {
      if (!part.isMesh) return;
      part.material = ghostMaterial;
      part.castShadow = false;
      part.receiveShadow = false;
      part.renderOrder = 4;
      if (part.userData.jet || part.userData.afterfire || part.userData.roost) part.visible = false;
    });
    ghostRoot = new THREE.Group();
    ghostRoot.visible = false;
    ghostRoot.add(clone);
    scene.add(ghostRoot);
    ghostChoice = id;
    ghostModel = clone;
    return ghostRoot;
  }
  function updateGhostVisual() {
    ghostSample = null;
    ghostActive = false;
    const ghost = ghostEnabled && !aiEnabled && !finished ? raceSession.ghost : null;
    const lapTime = raceSession.lapTime;
    if (!ghost || !(lapTime > 0)) {
      if (ghostRoot?.visible) ghostRoot.visible = false;
      return;
    }
    const root = ensureGhostVisual(selectedVehicle);
    if (!root) return;
    const sample = raceSession.ghostAt(lapTime);
    if (!sample || sample.finished) { root.visible = false; return; }
    root.visible = true;
    root.scale.copy(car.scale);
    root.position.set(sample.x, sample.y, sample.z);
    root.rotation.y = sample.heading;
    ghostSample = sample;
    ghostActive = true;
  }
  const vehicleSelect = section.querySelector('.drive-vehicle');
  const dynamics=options.dynamics;
  let setup=null, chassis=null, tires=null;
  let aiSetup=null;
  let assistMode='auto', frontDrive=0, rearDrive=0;
  let dynamicCar=false, setupKey='', setupMode='';
  let lastDeliveredAx=0, lastDeliveredAy=0, landingImpact=0;
  let padShiftLb=false, padShiftY=false;
  const sportControls=document.createElement?.('label');
  if (vehicleSelect?.append && sportControls) {
    if (options.raceOnly) vehicleSelect.replaceChildren();
    for (const id of Object.keys(showcaseModels)) {
      vehicleSelect.append(new Option(sportProfiles[id].label,id));
    }
    sportControls.className='drive-vehicle-label';
    sportControls.hidden=true;
    sportControls.style.display="none";
    sportControls.innerHTML='ASSIST <select aria-label="Driving assist"><option value="auto">Sport · Auto</option><option value="drift">Arcade</option><option value="minimal">Simulation</option><option value="custom" disabled>Custom</option></select> <small></small>';
    vehicleSelect.parentElement.after(sportControls);
    sportControls.querySelector('select').addEventListener('change',event=>{
      const mode=event.target.value;
      if (mode!=='auto' && mode!=='drift' && mode!=='minimal') return;
      assistMode=mode;
      dynamics?.setMode?.(mode);
      clearTrial(); reset();
    });
  }
  if (vehicleSelect) vehicleSelect.addEventListener('change', () => {
    const choice = vehicleSelect.value;
    const spec = vehicleSpecs[choice];
    if (!spec) return;
    if (spec.make && !vehicleModels.has(choice)) {
      const model = spec.make();
      if (choice==='nsorchid' || choice==='xtbase85') {
        // The source doors only have exterior skins. Tie the inner door
        // panels to the dash end caps and sill beneath the side glass.
        const trim=new THREE.MeshLambertMaterial({color:0x242637});
        const pad=new THREE.MeshLambertMaterial({color:0x44465a});
        const lip=choice==='nsorchid' ? .785 : .873;
        function panel(x,y,z,length,height,width,material) {
          const mesh=new THREE.Mesh(new THREE.BoxGeometry(length,height,width),material);
          mesh.position.set(x,y,z);
          model.add(mesh);
        }
        for(const side of [-1,1]) {
          panel(.154,lip-.306,side*.724,1.22,.606,.094,trim);
          panel(.154,lip-.036,side*.715,1.22,.068,.116,pad);
          panel(.17,lip-.25,side*.64,.54,.065,.115,pad);
          panel(.565,lip-.194,side*.61,.41,.366,.162,trim);
        }
      }
      // Keep each factory's own proportions despite the Roadliner root scale.
      model.scale.set(model.scale.x / car.scale.x, model.scale.y / car.scale.y, model.scale.z / car.scale.z);
      applyRetroMaterials(model, resolution);
      model.userData.animateCabin=options.prepareCockpit?.(model,choice);
      car.add(model);
      vehicleModels.set(choice, model);
    }
    for (const pane of cabinGlass) pane.visible=true;
    selectedVehicle = choice;
    cabinGlass=[];
    if (!mounts[choice] || (cameraMode===3 && !hasCabin())) cameraMode=0;
    if (hasCabin()) vehicleModels.get(choice)?.traverse(part=>{
      if (!part.isMesh) return;
      const name=part.material.name;
      if (/glazing|Glass$|rx-glass|clear87|^glass959-|^(xtgreen85|nsglass)-.*x(89|98|84|192)$/i.test(name)) cabinGlass.push(part);
      // The XT's window surround is authored as a single outward-facing skin.
      if (/^(xtgreen85|nsglass)-/.test(name) && name.endsWith('x255')) part.material.side=THREE.DoubleSide;
    });
    updateCabinGlass();
    cutCamera=true;
    activeHandling = handlingProfile(choice);
    if (sportControls?.querySelector && vehicleSelect.append) {
      const p=sportProfiles[choice] && activeHandling;
      sportControls.hidden=!p;
      sportControls.style.display=p?'':'none';
      if (p) {
        const layout=p.frontPower===1?'FWD':p.frontPower===0?'RWD':'AWD';
        sportControls.querySelector('small').textContent=
          `${layout} · ${p.discipline} · Accel ${p.engineForce} m/s² · Brakes ${p.brakeForce} m/s² · Wheelbase ${p.wheelbase.toFixed(2)} m`;
      }
    }
    roadlinerParts.forEach(part => { part.visible = choice === 'roadliner'; });
    for (const [name, model] of vehicleModels) model.visible = name === choice;
    collectDrivingParts(choice === 'roadliner' ? roadlinerParts : [vehicleModels.get(choice)]);
    const caption = section.querySelector('.drive-speedo-caption');
    if (caption) caption.textContent = spec.label;
    clearTrial(); reset();
  });
  // Use heading and authoring metres, independent of the render root's scale,
  // body lean and interpolation. The trailer never enters this physical shape.
  function footprintOffsets(angle) {
    const c=Math.cos(angle), s=Math.sin(angle);
    return collisionFootprint ? collisionFootprint.map(([x,z])=>({x:x*c+z*s,z:-x*s+z*c})) : [{x:0,z:0}];
  }
  function constrainTrailerToWalls() {
    if (!trailerPivot?.userData.wallFootprint || airborne) return;
    const c=Math.cos(car.rotation.y), s=Math.sin(car.rotation.y);
    const boundX=track.bounds?.x ?? V.lotX, boundZ=track.bounds?.z ?? V.lotZ;
    function intrusion(angle) {
      const tc=Math.cos(angle), ts=Math.sin(angle);
      let worst=0;
      for (const [x,z] of trailerPivot.userData.wallFootprint) {
        const lx=trailerPivot.position.x+x*tc+z*ts;
        const lz=trailerPivot.position.z-x*ts+z*tc;
        const wx=car.position.x+lx*c+lz*s, wz=car.position.z-lx*s+lz*c;
        worst=Math.max(worst,Math.abs(wx)-boundX,Math.abs(wz)-boundZ);
        if (track.style==='akina') worst=Math.max(worst,Math.abs(nearestSegmentNear(wx,wz).lateral)-(track.halfWidth+.14));
      }
      return worst;
    }
    if (intrusion(trailerYaw)<=0) return;
    // Prefer the nearest safe articulation. If the entire range is obstructed,
    // choose the least penetrating pose instead of pushing the pickup away.
    let best=trailerYaw, bestCost=Infinity;
    for (let i=0;i<=60;i++) {
      const angle=-.9+i*.03, penetration=intrusion(angle);
      const cost=penetration>0 ? 10+penetration : Math.abs(angle-trailerYaw);
      if (cost<bestCost) { best=angle; bestCost=cost; }
    }
    trailerYaw=best; trailerYawVelocity=0;
  }
  // A soft blob shadow makes the jump readable by showing the ground under the RV.
  const shadowGroup=new THREE.Group(); scene.add(shadowGroup);
  const shadowMesh=new THREE.Mesh(
    new THREE.CircleGeometry(1,24),
    new THREE.MeshBasicMaterial({color:0x20251f,transparent:true,opacity:0,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2})
  );
  shadowMesh.rotation.x=-Math.PI/2; shadowMesh.scale.set(2.2,1.15,1);
  shadowGroup.add(shadowMesh); shadowGroup.visible=false;
  // World-space debug vectors: heading (gold) and travel (cyan).
  const debugGroup=new THREE.Group(); scene.add(debugGroup);
  const facingArrow=new THREE.ArrowHelper(new THREE.Vector3(1,0,0),new THREE.Vector3(),8,0xf1c85b,1.5,.7);
  const travelArrow=new THREE.ArrowHelper(new THREE.Vector3(1,0,0),new THREE.Vector3(),8,0x7ed4cf,1.5,.7);
  debugGroup.add(facingArrow,travelArrow);
  let vectorsVisible=true;
  const vectorsButton=section.querySelector('.drive-vectors');
  function setVectors(enabled) {
    vectorsVisible=enabled;
    debugGroup.visible=enabled;
    if (vectorsButton) { vectorsButton.setAttribute('aria-pressed',String(enabled)); vectorsButton.textContent=enabled ? 'VECTORS ON' : 'VECTORS OFF'; }
  }
  if (options.raceOnly) setVectors(false);
  if (vectorsButton) vectorsButton.addEventListener('click',()=>setVectors(!vectorsVisible));
  const smokeGeometry = new THREE.SphereGeometry(.22,6,4), smoke = [];
  let smokeTimer=0;
  function puff(feedback=feedbackState) {
    car.updateMatrixWorld();
    for (const side of [-1,1]) {
      const material = new THREE.MeshLambertMaterial({color:feedback.particleColor,transparent:true,opacity:feedback.particleOpacity,depthWrite:false,flatShading:true});
      const particle = new THREE.Mesh(smokeGeometry,material);
      particle.position.copy(car.localToWorld(new THREE.Vector3(vehicleSpecs[selectedVehicle].rear,.35,side*.9)));
      scene.add(particle);
      smoke.push({particle,age:0,opacity:feedback.particleOpacity,vy:feedback.kind==='roost'?.95:feedback.kind==='dust'?.45:.55,scale:feedback.kind==='roost'?1.3:feedback.surfaceKind==='asphalt'?1:.85});
    }
  }
  // One InstancedMesh + fixed material per surface kind: emitted marks are
  // immutable (never recolored/faded by later surfaces or slip levels).
  const skidGeometry = new THREE.BoxGeometry(.17,.014,1);
  const skidLayers = new Map(Object.keys({asphalt:1,'packed-dirt':1,'loose-sand':1,'deep-sand':1}).map(kind => {
    const spec = presentationSkidSpec(kind);
    const mesh = new THREE.InstancedMesh(skidGeometry,new THREE.MeshBasicMaterial({color:spec.color,transparent:true,opacity:spec.opacity,depthWrite:false}),320);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count=0; mesh.frustumCulled=false;
    // Marks persist around the circuit; a fixed non-culling sphere avoids a
    // full pool scan on every emission while keeping debug bounds meaningful.
    mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(),1e6);
    scene.add(mesh);
    return [kind,{mesh,index:0}];
  }));
  const skidDummy = new THREE.Object3D();
  const skidLast=[new THREE.Vector3(),new THREE.Vector3()];
  const skidCurrent=[new THREE.Vector3(),new THREE.Vector3()];
  const skidOffsets=[new THREE.Vector3(),new THREE.Vector3()];
  let skidLastSurface='';
  function clearSkidLayers() {
    for (const layer of skidLayers.values()) { layer.index=0; layer.mesh.count=0; }
    skidLastSurface=''; skidLast[0].set(0,0,0); skidLast[1].set(0,0,0);
  }
  function addSkid(feedback=feedbackState) {
    const layer = skidLayers.get(feedback.surfaceKind) || skidLayers.get('asphalt');
    car.updateMatrixWorld();
    for (let tire=0;tire<2;tire++) {
      const side=tire===0 ? -1 : 1;
      skidOffsets[tire].set(vehicleSpecs[selectedVehicle].rear,.03,side*.84);
      skidCurrent[tire].copy(car.localToWorld(skidOffsets[tire]));
      skidDummy.position.copy(skidCurrent[tire]);
      skidDummy.rotation.set(0,heading+Math.PI/2,0);
      if (track.frames) {
        const {x,z}=skidCurrent[tire];
        skidDummy.position.y=surfaceHeightAt(x,z)+.026;
        const grade=groundPitch;
        const bank=groundBank;
        skidDummy.rotation.set(-grade,heading+Math.PI/2,bank,'YXZ');
      }
      skidCurrent[tire].y=skidDummy.position.y;
      if (skidLastSurface!==feedback.surfaceKind || skidLast[tire].lengthSq()===0) skidLast[tire].copy(skidCurrent[tire]);
      const delta=skidCurrent[tire].distanceTo(skidLast[tire]);
      if (delta<.55) continue;
      skidDummy.position.copy(skidCurrent[tire]).add(skidLast[tire]).multiplyScalar(.5);
      const dx=skidCurrent[tire].x-skidLast[tire].x, dz=skidCurrent[tire].z-skidLast[tire].z;
      const horizontal=Math.hypot(dx,dz)||.001;
      skidDummy.rotation.set(-Math.atan2(skidCurrent[tire].y-skidLast[tire].y,horizontal),Math.atan2(dx,dz),groundBank,'YXZ');
      skidDummy.scale.set(1,1,delta+.22);
      // Each mark is a short segment between distance-spaced samples; overlapping
      // segments make the twin tracks continuous through tight drift corners.
      skidDummy.updateMatrix();
      layer.mesh.setMatrixAt(layer.index%320,skidDummy.matrix);
      layer.index++;
      skidLast[tire].copy(skidCurrent[tire]);
    }
    skidLastSurface=feedback.surfaceKind;
    layer.mesh.count=Math.min(320,layer.index);
    layer.mesh.instanceMatrix.needsUpdate=true;
  }
  function clearPresentationEffects() {
    for (const {particle} of smoke) { scene.remove(particle); particle.material.dispose(); } smoke.length=0; smokeTimer=0;
    clearSkidLayers();
    heave=0; heaveVelocity=0; heaveTarget=0; measuredAlphaFront=0; measuredAlphaRear=0;
    suspLatLoad=0; suspLongLoad=0; feedbackState=presentationFeedback({surface:currentSurface});
    cameraDistanceExtra=0; cameraHeightExtra=0; cameraSwayTarget=0; cameraFovTarget=52;
    if (rearEffects) {
      if (rearEffects.afterfire) { rearEffects.afterfire.visible=false; rearEffects.afterfire.scale.setScalar(.001); }
      for (const roost of rearEffects.roost) { roost.visible=false; roost.scale.setScalar(.001); }
    }
    if (audio) { const t=audio.context.currentTime; audio.tyreGain.gain.setTargetAtTime(0,t,.03); audio.filter.frequency.setTargetAtTime(800,t,.03); }
  }
  const keys = new Set(), aiKeys = new Set(), velocity = new THREE.Vector2(), cameraDirection = new THREE.Vector2();
  const aiButton = section.querySelector('.drive-ai');
  const indicators = Object.fromEntries([...section.querySelectorAll('[data-key]')].map(element => [element.dataset.key,element]));
  let aiEnabled=false, pathIndex=0;
  let baselinePolicy={...(track.style==='akina' ? akinaPolicy : track.id==='playground' ? playgroundPolicy : defaultPolicy)};
  let policy={...baselinePolicy}, bestPolicy={...baselinePolicy}, bestScore=-Infinity;
  let trial=1, trialTime=0, trialProgress=0, trialSlide=0, trialOffCourse=0, seed=options.trainingSeed ?? 7249;
  let trialDriftAngle=0, trialDriftSpeed=0, trialSpeedSum=0, trialSpeedTime=0, trialLowSpeed=0, trialRail=0, trialRailEvents=0, trialSpin=0;
  let trialCornerDriftDistance=0, trialCornerDriftTime=0, trialCornerDriftSpeed=0, trialCornerDriftAngle=0;
  let trialCornerBandDistance=0, trialCornerBandTime=0, trialCornerBandSpeed=0, trialAngleMiss=0, trialMaxSpeed=0;
  const trialSeconds = options.trialSeconds ?? 60;
  function random() { seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; }
  function clearTrial() { trialTime=0; trialProgress=0; trialSlide=0; trialOffCourse=0; trialDriftAngle=0; trialDriftSpeed=0; trialSpeedSum=0; trialSpeedTime=0; trialLowSpeed=0; trialRail=0; trialRailEvents=0; trialSpin=0; trialCornerDriftDistance=0; trialCornerDriftTime=0; trialCornerDriftSpeed=0; trialCornerDriftAngle=0; trialCornerBandDistance=0; trialCornerBandTime=0; trialCornerBandSpeed=0; trialAngleMiss=0; trialMaxSpeed=0; }
  let heading=0, yawRate=0, steerAngle=0, handbrakeBlend=0, driftEntryTimer=0;
  let previousSpace=false, previousAssist=false, wasDrifting=false, driftPeak=0, driftExitCooldown=0, driftImpulse=0;
  let roll=0, rollVelocity=0, pitch=0, pitchVelocity=0;
  let heave=0, heaveVelocity=0, heaveTarget=0;
  let measuredAlphaFront=0, measuredAlphaRear=0, loadFrontShare=.5, loadRearShare=.5;
  let suspLatLoad=0, suspLongLoad=0;
  let feedbackState=presentationFeedback({surface:asphaltSurface()});
  let cameraDistanceExtra=0, cameraHeightExtra=0, cameraSwayTarget=0, cameraFovTarget=52;
  const cameraLook=new THREE.Vector3(0,1,0);
  const cameraLookOffset=new THREE.Vector3(0,1.2,0);
  // Model-space mounts in metres from the axle midpoint (+X nose, +Y up,
  // +Z driver's right). The fourth component is downward aim per metre.
  const mounts={
    lotus:   {bumper:[2.41,.49,0,.038],hood:[.94,1.44,0,.16],interior:[-.245,1.248,-.345,.108]},
    mbattack:{bumper:[1.84,.35,0,.025],hood:[.77,1.17,0,.15],interior:[-.10,.994,.30,.125]},
    arctic88:{bumper:[2.28,.57,0,.042],hood:[.85,1.42,0,.17],interior:[-.13,1.205,-.318,.085]},
    toyota:  {bumper:[2.55,1.11,0,.067],hood:[1.78,2.36,0,.17],interior:[.83,2.193,-.386,.145]},
    nsorchid:{bumper:[2.54,.36,0,.03],hood:[.53,1.21,0,.21],interior:[-.19,1.015,-.34,.115]},
    xtbase85:{bumper:[2.28,.42,0,.031],hood:[.83,1.27,0,.153],interior:[-.18,1.077,-.35,.125]},
    sunliner:{bumper:[1.83,.96,0,.06],hood:[1.84,2.55,0,.18]},
    p959stock:  {bumper:[1.99,.42,0,.035],hood:[.88,1.16,0,.16],interior:[-.18,1.0,-.33,.105]},
    p959attack: {bumper:[2.33,.35,0,.03], hood:[.92,1.17,0,.16],interior:[.05,1.15,-.30,.10]},
    p959dakar:  {bumper:[2.05,.50,0,.045],hood:[.90,1.26,0,.17],interior:[-.16,1.10,-.32,.10]},
    p959midnight:{bumper:[2.12,.37,0,.03],hood:[.88,1.08,0,.16],interior:[-.16,.96,-.32,.115]},
    p959lemans: {bumper:[2.34,.34,0,.028],hood:[.88,1.08,0,.15],interior:[-.18,1.02,-.32,.11]},
  };
  const cameraModes=['Chase','Hood','Bumper','Interior','Close Follow'];
  const cameraName=()=>cameraModes[cameraMode];
  const hasCabin=()=>Boolean(mounts[selectedVehicle]?.interior);
  let cabinGlass=[];
  function updateCabinGlass() {
    for(const pane of cabinGlass) pane.visible=cameraMode!==3;
  }
  let passAimPitch=null;
  let headTurn=0, cameraMode=0, cutCamera=false, cameraSurge=0;
  const closeDistanceFor=id=>id==='sunliner' ? 7.6 : id==='toyota' ? 7.3 : 5.7;
  const closeHeightFor=distance=>distance>7 ? 4.25 : 2.5;
  const closeFov=64;
  let closeYaw=0, closeTurnSign=1, closeHeave=0;
  function cycleCamera() {
    if (!mounts[selectedVehicle]) return 'Chase';
    cameraMode=(cameraMode+1)%cameraModes.length;
    if(cameraMode===3 && !hasCabin()) cameraMode=4;
    updateCabinGlass();
    cutCamera=true;
    return cameraModes[cameraMode];
  }
  let cameraSway=0, cameraRoll=0, tunnelBlend=0, cameraTurnLead=0, cameraGearPulse=0, cameraLastGear=1;
  let longAccel=0, latAccel=0, slideAngle=0, signedSlide=0, drifting=false, offCourse=false, elapsed=0;
  let previous=null, accumulator=0, padSteer=0, padThrottle=0, padBrake=0, padDrift=false, padBoost=false;
  let touchInput={};
  // DOM events and update(now) use the same millisecond clock. Retain edges
  // between renders so a whole press and release can occur in one frame.
  const pendingInputs=[];
  function clearDriverInput() {
    pendingInputs.length=0;
    keys.clear();
    keyboardSteerHold=0;
    if (raceEvent) touchInput={};
  }
  function changeInput(timeStamp,key,value) {
    if (paused) return;
    if (raceEvent && previous!==null && Number.isFinite(timeStamp)) {
      pendingInputs.push({timeStamp,key,value});
      return;
    }
    // An untimed touch snapshot (including pointer cancellation) replaces
    // all pending touch samples without dropping a simultaneous key press.
    for (let i=pendingInputs.length-1;i>=0;i--) {
      if (pendingInputs[i].key===key) pendingInputs.splice(i,1);
    }
    applyInput(key,value);
  }
  function applyInput(key,value) {
    if (key===null) touchInput=value;
    else if (value) keys.add(key);
    else keys.delete(key);
  }
  let keyboardSteerHold=0;
  const driftAssist=createDriftAssistState();
  let sandDig=0, currentSurface=asphaltSurface(), lastLateralSigned=0;
  let driftIntent=null, driftForces=null, boundsHit=0, lastRearLatCapacity=0;
  let aiTargetSpeed=0, aiWantDrift=false, lastThrottle=0, lastThrottleInput=0, lastBrake=0, lastReverseRequest=false, lastSteerInput=0, lastBoostInput=false, audio=null;
  let masterVolume=1, paused=false, userPaused=false, menuPaused=false, audioPaused=false, padWasActive=false;
  const feedbackSettings={engine:1,effects:1,wind:1,motion:0.7};
  const roadCooldowns={curb:0,wall:0,opponent:0,landing:0};
  let landingGrace=0, previousGroundHeight=0;
  let curbContactLatch=false, wallContactLatch=false, rivalContactLatch=false;
  let simX=0, simZ=0, previousX=0, previousZ=0, previousHeading=0;
  let carY=0, simY=0, previousY=0, verticalVelocity=0, airborne=false, groundPitch=0, jumpCooldown=0, lastRouteIndex=0, barrierHit=0, barrierContact=false, curbHit=0;
  let groundBank=0;
  let finished=false, started=false, finishTime=0, bestFinishTimes={}, mapProjection=null;
  let endlessDistance=0, endlessTrims=0;
  let resetCount=0, contactCount=0, contactLatch=false, contactThisStep=false;
  // With a route hint, prefer the leg the car is already following. The
  // endless generator can fold switchbacks close together in plan view; pure
  // nearest-distance selection would otherwise snap the car onto a higher or
  // lower leg at a crossing.
  function nearestSegment(x,z,hint=null,rangeStart=0,rangeEnd=segmentTotal()) {
    let nearest=Infinity, bestDistance=Infinity, bestIndex=0, bestS=0, bestHeight=0;
    let bestNormalX=0, bestNormalZ=0, bestPointX=0, bestPointZ=0;
    const routePenalty=hint===null ? 0 : ENDLESS.routePenalty;
    for (let i=rangeStart;i<rangeEnd;i++) {
      const next=pathNext(i);
      const ax=points[i].x, az=points[i].y;
      const bx=points[next].x, bz=points[next].y;
      const vx=bx-ax, vz=bz-az;
      const lengthSquared=vx*vx+vz*vz || 1;
      const s=THREE.MathUtils.clamp(((x-ax)*vx+(z-az)*vz)/lengthSquared,0,1);
      const px=ax+vx*s, pz=az+vz*s;
      const distance=(x-px)**2+(z-pz)**2;
      const delta=i-hint;
      const score=distance+delta*delta*routePenalty;
      if (score<nearest) {
        nearest=score; bestDistance=distance; bestIndex=i; bestS=s;
        bestHeight=heights[i]+(heights[next]-heights[i])*s;
        const inverseLength=1/Math.sqrt(lengthSquared);
        bestNormalX=-vz*inverseLength; bestNormalZ=vx*inverseLength;
        bestPointX=px; bestPointZ=pz;
      }
    }
    return {
      distance:Math.sqrt(bestDistance),index:bestIndex,s:bestS,height:bestHeight,
      normalX:bestNormalX,normalZ:bestNormalZ,pointX:bestPointX,pointZ:bestPointZ,
      lateral:(x-bestPointX)*bestNormalX+(z-bestPointZ)*bestNormalZ
    };
  }
  function nearestSegmentNear(x,z) {
    if (track.frames) {
      // At racing speeds only the adjacent cells are reachable in one
      // step. Fall back to a full search after teleporting to a new leg.
      const a=lastRouteIndex-8,b=lastRouteIndex+9;
      let near=nearestSegment(x,z,null,Math.max(0,a),Math.min(segments,b));
      if (a<0 || b>segments) {
        const wrap=a<0 ? nearestSegment(x,z,null,segments+a,segments) : nearestSegment(x,z,null,0,b-segments);
        if (wrap.distance<near.distance) near=wrap;
      }
      if (near.distance<=track.wall+5 && Math.min(Math.abs(near.index-lastRouteIndex),
          segments-Math.abs(near.index-lastRouteIndex))<8) return near;
    }
    if (track.pass) {
      // Open downhill pass: stay on the last confirmed leg instead of
      // scanning all 2628 nodes for every wheel and visual query. Only fall
      // back to a full scan at an interior window edge or a teleport. This
      // path is open, so never wrap indices across the finish.
      const total=segmentTotal();
      const center=THREE.MathUtils.clamp(lastRouteIndex|0,0,total-1);
      const radius=10;
      const start=Math.max(0,center-radius), end=Math.min(total,center+radius+1);
      const near=nearestSegment(x,z,null,start,end);
      const reach=track.halfWidth+(track.shoulder ?? 0)+5;
      const edgeStart=start>0 && near.index<=start;
      const edgeEnd=end<total && near.index>=end-1;
      if (near.distance<=reach && !edgeStart && !edgeEnd) return near;
      return nearestSegment(x,z);
    }
    return track.endless ? nearestSegment(x,z,lastRouteIndex) : nearestSegment(x,z);
  }
  // Visual terrain only: sample every eighth segment, then refine. This keeps
  // the endless window rebuild cheap without changing car physics.
  function nearestSegmentCoarse(x,z) {
    if (!track.endless && !track.pass) return nearestSegment(x,z);
    let best=Infinity, bestIndex=0;
    const step=8;
    for (let i=0;i<segmentTotal();i+=step) {
      const next=pathNext(i);
      const mx=(points[i].x+points[next].x)*.5, mz=(points[i].y+points[next].y)*.5;
      const distance=(x-mx)**2+(z-mz)**2;
      if (distance<best) { best=distance; bestIndex=i; }
    }
    const start=Math.max(0,bestIndex-step-4);
    const end=Math.min(segmentTotal(),bestIndex+step+4);
    return nearestSegment(x,z,null,start,end);
  }
  function surfaceHeightAt(x,z,knownNearest) {
    if (!track.elevated) return 0;
    const nearest=knownNearest || nearestSegmentNear(x,z);
    if (track.frames) return track.heightAt(x,z,nearest);
    // Both endpoint aprons continue flat beyond the sampled road.
    if (track.pass && ((nearest.index===0 && nearest.s===0) ||
        (nearest.index===segments-2 && nearest.s===1))) return nearest.height;
    const shoulder=track.shoulder || 3;
    if (nearest.distance>track.halfWidth+shoulder) {
      return track.style==='akina' ? terrainHeightAt(x,z,nearest) : 0;
    }
    const centerHeight=nearest.height ?? heights[nearest.index] ?? 0;
    if (nearest.distance<=track.halfWidth) return centerHeight;
    const blend=(nearest.distance-track.halfWidth)/shoulder;
    const outerHeight=track.style==='akina' ? terrainHeightAt(x,z,nearest) : 0;
    return centerHeight+(outerHeight-centerHeight)*(track.style==='gravel' ? blend : smooth01(blend));
  }
  function surfacePitchAt(x,z,forward) {
    if (!track.elevated || airborne) return 0;
    const sample=1.1;
    const ahead=surfaceHeightAt(x+forward.x*sample,z+forward.y*sample);
    const behind=surfaceHeightAt(x-forward.x*sample,z-forward.y*sample);
    return Math.atan2(ahead-behind,sample*2);
  }
  function formatTime(seconds) {
    const whole=Math.max(0,Math.floor(seconds));
    return `${Math.floor(whole/60)}:${String(whole%60).padStart(2,'0')}.${Math.floor((seconds-Math.floor(seconds))*10)}`;
  }
  function updateMapProjection() {
    if (!track.map) { mapProjection=null; return; }
    let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    for (const point of points) {
      minX=Math.min(minX,point.x); maxX=Math.max(maxX,point.x);
      minZ=Math.min(minZ,point.y); maxZ=Math.max(maxZ,point.y);
    }
    const padding=14, width=mapCanvas?.width ?? 220, height=mapCanvas?.height ?? 170;
    const scale=Math.min((width-padding*2)/Math.max(1,maxX-minX),(height-padding*2)/Math.max(1,maxZ-minZ));
    const offsetX=(width-(maxX-minX)*scale)/2;
    const offsetY=(height-(maxZ-minZ)*scale)/2;
    mapProjection={minX,minZ,scale,offsetX,offsetY,width,height};
  }
  function passRemaining() {
    const metres=Math.max(0,track.finishIndex-2-lastRouteIndex)*points[0].distanceTo(points[1]);
    return metres>=1000 ? `${(metres/1000).toFixed(2)} KM` : `${Math.round(metres)} M`;
  }
  function drawMap() {
    if (!mapContext || !track.map || !mapProjection) {
      if (mapWrap) mapWrap.hidden=true;
      return;
    }
    if (mapWrap) mapWrap.hidden=false;
    const title=section.querySelector('.drive-map-title');
    if (title) title.innerHTML=`${track.mapTitle || track.label} <span>${track.mapTag || track.japanese || 'CIRCUIT'}</span>`;
    mapCanvas?.setAttribute('aria-label',`${track.label} route map with car position`);
    const {width,height}=mapProjection;
    let {minX,minZ,scale,offsetX,offsetY}=mapProjection;
    if (track.pass && !finished) {
      // North stays up. Bias the moving map toward the next 75 m of road.
      const ahead=points[Math.min(track.finishIndex,lastRouteIndex+30)];
      minX=(car.position.x+ahead.x)/2;
      minZ=(car.position.z+ahead.y)/2;
      scale=height/360;
      offsetX=width/2;
      offsetY=height/2;
    }
    const toX=x=>(x-minX)*scale+offsetX;
    const toY=z=>(z-minZ)*scale+offsetY;
    const context=mapContext;
    context.setTransform(1,0,0,1,0,0);
    context.clearRect(0,0,width,height);
    const background=context.createLinearGradient(0,0,0,height);
    background.addColorStop(0,'#2a3b31'); background.addColorStop(.55,'#24332a'); background.addColorStop(1,'#18231c');
    context.fillStyle=background; context.fillRect(0,0,width,height);
    // Faint contour bands make the small map read as a mountain rather than a diagram.
    context.strokeStyle='rgba(213,225,205,.075)'; context.lineWidth=1;
    for (let row=0;row<7;row++) {
      context.beginPath();
      const base=18+row*23;
      for (let x=0;x<=width;x+=8) {
        const y=base+Math.sin(x*.033+row*1.9)*4+Math.cos(x*.014+row*.7)*2.5;
        if (x===0) context.moveTo(x,y); else context.lineTo(x,y);
      }
      context.stroke();
    }
    context.strokeStyle='rgba(235,230,214,.28)'; context.lineWidth=1; context.strokeRect(4.5,4.5,width-9,height-9);
    const routePath=(last=points.length-1,first=0)=>{
      context.beginPath();
      for (let i=first;i<=last;i++) {
        const point=points[i];
        if (i===first) context.moveTo(toX(point.x),toY(point.y));
        else context.lineTo(toX(point.x),toY(point.y));
      }
    };
    context.lineJoin='round'; context.lineCap='round';
    routePath(); context.strokeStyle='rgba(10,18,13,.75)'; context.lineWidth=8; context.stroke();
    routePath(); context.strokeStyle='#eee8d4'; context.lineWidth=4; context.stroke();
    if (track.frames) {
      for (const [a,b] of track.iceZones ?? track.driftZones ?? []) {
        routePath(Math.floor(b*segments),Math.ceil(a*segments));
        context.strokeStyle=track.iceZones ? '#76ccff' : '#64edcb';
        context.lineWidth=5;context.stroke();
      }
      for(const i of track.ramps ?? (track.jump ? [track.jumpIndex] : [])) {
        const x=toX(points[i].x),y=toY(points[i].y);
        context.beginPath();context.moveTo(x-4,y+3);context.lineTo(x,y-4);context.lineTo(x+4,y+3);context.closePath();
        context.fillStyle='#ffa36c';context.fill();context.strokeStyle='#162321';context.lineWidth=1;context.stroke();
      }
    }
    const progressIndex=finished ? points.length-1 : THREE.MathUtils.clamp(lastRouteIndex,0,points.length-1);
    if (progressIndex>0) { routePath(progressIndex); context.strokeStyle='#e8b85f'; context.lineWidth=2; context.stroke(); }
    const start=points[0], finish=points[track.finishIndex ?? 0];
    const sx=toX(start.x), sy=toY(start.y), fx=toX(finish.x), fy=toY(finish.y);
    context.font='700 7px "DM Sans", sans-serif'; context.textAlign='left';
    context.fillStyle='#9ed09b'; context.beginPath(); context.arc(sx,sy,4,0,Math.PI*2); context.fill();
    const startLeft=track.frames && sx>width*.64;
    const startY=track.frames ? THREE.MathUtils.clamp(sy,20,height-16) : sy;
    const startX=sx+(startLeft ? -7 : 7);
    context.textAlign=startLeft ? 'right' : 'left';
    context.fillStyle='#c8dfc3'; context.fillText(track.mapStart || 'LAKE HARUNA',startX,startY-5);
    context.fillStyle='#a9b8a1'; context.fillText(`${Math.round(heights[0])}m`,startX,startY+7);
    if (!track.closed) {
      context.fillStyle='#d8796c'; context.beginPath(); context.arc(fx,fy,4,0,Math.PI*2); context.fill();
      context.textAlign='right'; context.fillStyle='#e3b1a7'; context.fillText(track.mapFinish || 'IKAHO FINISH',fx-7,fy-5);
      context.fillStyle='#a9b8a1'; context.fillText(track.id==='akina' ? '0m' : `${Math.round(heights[track.finishIndex])}m`,fx-7,fy+7);
    }
    if (track.pass) {
      context.font='700 10px "DM Sans", sans-serif';
      context.textAlign='center';
      track.hairpins.forEach((index,n)=>{
        const x=toX(points[index].x), y=toY(points[index].y);
        context.fillStyle=finished || index<=lastRouteIndex ? '#708479' : '#f4ba67';
        context.beginPath(); context.arc(x,y,7,0,Math.PI*2); context.fill();
        context.fillStyle='#192721'; context.fillText(String(n+1),x,y+3.5);
      });
    } else {
      const feature=points[Math.floor(segments*(track.featureAt ?? .30))];
      const x=toX(feature.x),y=toY(feature.y),alignLeft=track.frames && x>width*.6;
      context.textAlign=alignLeft ? 'right' : 'left';
      context.fillStyle='rgba(238,232,212,.92)'; context.font='700 7px "DM Sans", sans-serif';
      context.fillText(track.mapFeature || 'HAIRPINS',x+(alignLeft?-8:8),track.frames && y<23 ? y+14 : y-7);
    }
    if (track.id==='outback' || track.id==='coastal') {
      const raid=track.id==='outback';
      const next=raid ? raceEvent?.snapshot().nextGate ?? raceSession.snapshot().gate : 1;
      for(let i=1;i<=(raid ? 8 : 1);i++) {
        const point=points[Math.round(segments*(raid ? i/8 : .18))%segments];
        context.beginPath();
        context.arc(toX(point.x),toY(point.y),i===next ? 4 : 2.5,0,Math.PI*2);
        context.fillStyle=i===next ? '#63eee4' : i<next ? '#719384' : '#f9b659';
        context.strokeStyle='#162321'; context.lineWidth=1.5;
        context.fill(); context.stroke();
      }
    }
    // Compass.
    context.textAlign='center'; context.fillStyle='#d9d4c2'; context.fillText('N',width-14,17);
    context.strokeStyle='#d9d4c2'; context.lineWidth=1; context.beginPath(); context.moveTo(width-14,21); context.lineTo(width-14,31); context.moveTo(width-14,21); context.lineTo(width-18,26); context.moveTo(width-14,21); context.lineTo(width-10,26); context.stroke();
    const carX=toX(car.position.x), carYMap=toY(car.position.z);
    context.save(); context.translate(carX,carYMap); context.rotate(-heading);
    context.fillStyle='#f1c85b'; context.beginPath(); context.moveTo(6,0); context.lineTo(-4,3.5); context.lineTo(-4,-3.5); context.closePath(); context.fill();
    context.restore();
    if (mapTime) mapTime.textContent=finished ? formatTime(finishTime) : formatTime(!raceEvent && track.closed && !aiEnabled ? raceSession.lapTime : elapsed);
    if (mapProgress) mapProgress.textContent=finished ? 'FINISH' : track.pass ? passRemaining()+' LEFT'
      : track.frames ? ((segments-lastRouteIndex)*track.step/1000).toFixed(2)+' KM LEFT'
      : `${Math.round(100*lastRouteIndex/Math.max(1,segments-1))}%`;
  }
  function applyWeatherLook() {
    const look=weatherSceneLook(activeCondition,track.id);
    if (!look) return;
    scene.background.set(look.sky);
    scene.fog=new THREE.Fog(look.fog,look.fogNear,look.fogFar);
    sun.color.set(look.sun);
    sun.intensity=look.sunIntensity;
    hemi.color.set(look.hemiSky);
    hemi.groundColor.set(look.hemiGround);
    hemi.intensity=look.hemiIntensity;
    // The Akina pass owns a fixed blue-hour shader sky; hide it under weather
    // so the plain dark/storm background and fog take over.
    trackGroup.traverse(node=>{
      if(node.isMesh && node.material?.isShaderMaterial && node.material.uniforms?.sunrise) node.visible=false;
    });
  }
  function applyTrackStyle() {
    camera.far=Math.max(1300,(track.palette?.range ?? 0)+30);
    camera.updateProjectionMatrix();
    if (track.pass) {
      // The standalone scenery owns the sky, fog and sunlight.
      ground.visible=false;
      applyWeatherLook();
      updateMapProjection();
      return;
    }
    ground.visible=true;
    if (track.frames) {
      const palette=track.palette;
      scene.background.set(palette.sky);
      scene.fog=new THREE.Fog(palette.fog,Math.min(110,palette.range*.18),palette.range);
      ground.material.color.set(palette.ground);
      ground.position.set(0,-.05,0);
      ground.scale.setScalar((Math.max(track.bounds.x,track.bounds.z)+palette.range)/420);
      sun.color.set(palette.sun);
      sun.intensity=2.1;
      applyWeatherLook();
      updateMapProjection();
      return;
    }
    if (track.style==='snow' || track.style==='coastal' || track.style==='industrial' || track.style==='switchyard') {
      const [sky,dirt,light,far]={
        snow:[0xb7d4e4,0xe8f1f6,0xfff6ea,550],
        coastal:[0xf4aa80,0x8b7661,0xffc480,1100],
        switchyard:[0xa6cada,0x777b60,0xffe6c7,430],
        industrial:[0x696a83,0x454552,0xffe0bd,425],
      }[track.style];
      scene.background.set(sky); scene.fog=new THREE.Fog(sky,80,far);
      ground.material.color.set(dirt);
      sun.color.set(light); sun.intensity=2;
    } else if (track.style==='dakar') {
      scene.background.set(0xeac18d);
      scene.fog=new THREE.Fog(0xeac18d,120,560);
      ground.material.color.set(0xd2a05a);
      sun.color.set(0xffdca8); sun.intensity=2.35;
    } else if (track.style==='gravel') {
      scene.background.set(0xb7a382);
      scene.fog=new THREE.Fog(0xb7a382,190,780);
      ground.material.color.set(0x8b7657);
      sun.color.set(0xffdfad); sun.intensity=2.25;
    } else if (track.style==='portside') {
      scene.background.set(0x9eb8c0);
      scene.fog=new THREE.Fog(0x9eb8c0,220,900);
      ground.material.color.set(0x586061);
      sun.color.set(0xffe2c0); sun.intensity=2.1;
    } else if (track.style==='akina') {
      scene.background.set(0x8d9990);
      scene.fog=new THREE.Fog(0x9aa69a,180,850);
      ground.material.color.set(0x4f5b4c);
      sun.color.set(0xf2ead6); sun.intensity=2.1;
    } else if (track.style==='park') {
      scene.fog=null;
      scene.background.set(0x667174);
      ground.material.color.set(0x4e5352);
      sun.color.set(0xffe1ad); sun.intensity=2.4;
    } else {
      scene.fog=null;
      scene.background.set(0x838b80);
      ground.material.color.set(0x656c64);
      sun.color.set(0xfff6dd); sun.intensity=2.5;
    }
    ground.scale.setScalar(({coastal:5,alpine:3,outback:3,redstone:2})[track.id] ?? 1);
    if (!track.endless) ground.position.set(0,['portside','redstone','coastal','alpine','industrial','outback','switchyard'].includes(track.id) ? -.08 : 0,0);
    applyWeatherLook();
    updateMapProjection();
  }
  const raceSession = createRaceSession(section);
  const raceEvent=options.createRaceEvent?.();
  let eventMode=options.eventMode==='drift' ? 'drift' : 'race';
  let eventRivals=eventMode==='race' && options.rivalsEnabled!==false;
  let eventUsedAI=false;
  const rivals=options.createOpponents?.(id=>{
    const model=showcaseModels[id]();
    // Whole-pixel vertex snapping breaks up distant moving silhouettes.
    scene.add(model);
    return model;
  });
  let motor;
  const speedo=section.querySelector('.drive-speedo');
  speedo?.insertAdjacentHTML?.('afterend','<div class="drive-tach"><b></b><span></span><i></i></div><div class="drive-boost" role="img" aria-label="Turbo boost gauge" hidden><div class="drive-boost-head"><span>BOOST</span><b>0.0</b><small>PSI</small></div><div class="drive-boost-track"><i></i><em></em></div><div class="drive-boost-foot"><span>-10</span><span class="drive-boost-state">VACUUM</span><strong>+18</strong></div></div>');
  const tach=section.querySelector('.drive-tach');
  const boostGauge=section.querySelector('.drive-boost');
  const boostPsiEl=boostGauge?.querySelector?.('b');
  const boostStateEl=boostGauge?.querySelector?.('.drive-boost-state');
  const boostMaxEl=boostGauge?.querySelector?.('.drive-boost-foot strong');
  // Sport gates both drift and momentum aids to Drift events; Arcade allows
  // both everywhere; custom follows each flag independently; Simulation is
  // always off. Watch AI never takes drift gestures or manual input.
  function dynamicDriftEvent() {
    return raceEvent ? eventMode==='drift'
      : activeHandling.discipline==='Drift' || track.id==='industrial';
  }
  function dynamicDriftGate() {
    if (!setup?.aids?.drift || aiEnabled) return false;
    if (setup.mode==='auto') return dynamicDriftEvent();
    if (setup.mode==='minimal') return false;
    return true;
  }
  function dynamicMomentumGate() {
    if (!setup?.aids?.momentum || aiEnabled) return false;
    if (setup.mode==='auto') return dynamicDriftEvent();
    if (setup.mode==='minimal') return false;
    return true;
  }
  // Four contact heights for FL FR RL RR (z - + - +) at the rotated tyre
  // offsets. Local nearest-segment search keeps this cheap at 120 Hz.
  function sampleWheelHeights(x,z,h,P,activeSetup,dig,loose,centerOffCourse,speed,airborne) {
    if (!track.elevated) return {heights:[0,0,0,0],wheelGrip:null};
    const c=Math.cos(h), s=Math.sin(h);
    const half=Number(setup?.halfTrack)>0 ? setup.halfTrack : .8;
    const front=P.frontAxle, rear=P.rearAxle;
    const heights=[0,0,0,0];
    const nearests=[null,null,null,null];
    const splitSurface=track.style==='snow'||track.style==='gravel'||track.style==='dakar';
    const halfWidth=Number(track.halfWidth)||0;
    let nearEdge=Boolean(centerOffCourse);
    for (let i=0;i<4;i++) {
      const lx=i<2 ? front : -rear, lz=i%2 ? half : -half;
      const wx=x+lx*c+s*lz, wz=z-lx*s+c*lz;
      const nearest=nearestSegmentNear(wx,wz);
      nearests[i]=nearest;
      heights[i]=surfaceHeightAt(wx,wz,nearest);
      if (!nearEdge && halfWidth>0 && Math.abs(nearest.lateral)>halfWidth-.5) nearEdge=true;
    }
    let wheelGrip=null;
    if (!airborne && (splitSurface || nearEdge)) {
      wheelGrip=[0,0,0,0];
      for (let i=0;i<4;i++) {
        const nearest=nearests[i];
        const surface=surfaceForTrack(track,Math.abs(nearest.lateral),(nearest.index+nearest.s)/segments);
        let grip=dynamics.surfaceFactors(activeSetup,surface).grip*activeWeather.grip;
        if (loose) grip*=dig.gripScale;
        else if (speed>1 && Math.abs(nearest.lateral)>halfWidth) grip*=track.style==='park' ? .96 : V.offCourseGrip;
        wheelGrip[i]=grip;
      }
    }
    return {heights,wheelGrip};
  }
  // Soft steering lock as the front tyre approaches its peak slip angle.
  // Countersteer (opposite sign to the measured slip) is never reduced.
  function softSlipLock(targetSteer,P) {
    if (!tires || Math.abs(targetSteer)<1e-4) return targetSteer;
    const peak=Math.max(.05,Number(P.peakFront)||.15);
    const alpha=Number(tires.alphaFront)||0;
    if (!Number.isFinite(alpha) || alpha*targetSteer<=0) return targetSteer;
    const over=(Math.abs(alpha)-peak*.85)/(peak*.6);
    if (over<=0) return targetSteer;
    const reduce=THREE.MathUtils.smoothstep(over,0,1)*.5;
    return targetSteer*(1-reduce);
  }
  function shiftGear(direction) {
    if (!dynamicCar || aiEnabled || !setup || !motor || setup.aids?.automatic!==false ||
        typeof dynamics?.shift!=='function') return 0;
    const dir=Math.sign(Number(direction));
    if (!dir) return 0;
    return dynamics.shift(motor,dir);
  }
  function reset() {
    muteDrivingAudio();
    resetRoadSoundState();
    const firstReset=resetCount===0;
    const previousKey=setupKey, previousMode=setupMode;
    const sport=sportProfiles[selectedVehicle];
    if (dynamics && sport) {
      setup=dynamics.build(selectedVehicle,activeHandling);
      setupKey=typeof setup.key==='string' ? setup.key : '';
      setupMode=typeof setup.mode==='string' ? setup.mode : 'auto';
      chassis=dynamics.createChassis();
      tires=dynamics.createTires();
      dynamicCar=true;
    } else {
      setup=null; chassis=null; tires=null;
      setupKey=''; setupMode=''; dynamicCar=false;
    }
    aiSetup=null;
    if (dynamicCar && (setupMode==='minimal' || setupMode==='custom')) {
      aiSetup={...setup,aids:{...setup.aids,abs:true,traction:true}};
    }
    lastDeliveredAx=0; lastDeliveredAy=0; landingImpact=0;
    if (dynamicCar) assistMode=setupMode;
    motor=engineState(selectedVehicle,activeHandling.topSpeedKmh);
    if (dynamicCar) dynamics.configureMotor(motor,setup);
    if (dynamicCar) {
      const select=sportControls?.querySelector?.('select');
      if (select) {
        const custom=setupMode==='custom';
        const customOption=select.querySelector?.('option[value="custom"]');
        if (customOption) customOption.disabled=true;
        select.value=custom ? 'custom' : setupMode==='drift' ? 'drift' : setupMode==='minimal' ? 'minimal' : 'auto';
      }
    }
    if (!firstReset && dynamicCar && (setupKey!==previousKey || setupMode!==previousMode)) aiProfile=null;
    const assist=sport ? assistMode : 'auto';
    // Keep the mode/assist key separate while preserving both the track
    // revision and the deterministic setup/assist key in lap and drift records.
    // Weather gets its own record bucket whenever it changes grip.
    const conditionRevision=activeCondition==='clear' ? null : activeCondition;
    const recordVersion=dynamicCar && setup?.key
      ? [track.recordVersion,conditionRevision,setup.key].filter(Boolean).join('.')
      : [track.recordVersion,conditionRevision].filter(Boolean).join('.');
    raceSession.reset(track.id,selectedVehicle,assist,recordVersion);
    if (raceEvent) {
      clearDriverInput();
      eventUsedAI=aiEnabled;
      const eventTrack=(dynamicCar && setup?.key) || conditionRevision ? {...track,recordVersion} : track;
      raceEvent.reset({mode:eventMode,track:eventTrack,vehicle:selectedVehicle,assist,rivals:eventRivals});
      rivals?.setEnabled(eventRivals);
    }
    if (track.endless) {
      if (!track.fresh) {
        regenerateEndless(track);
        disposeTrackVisuals();
        buildTrackVisuals();
      }
      track.fresh=false;
      endlessDistance=0; endlessTrims=0;
    }
    const pace=(dynamics && setup) ? {dynamics,handlingProfile,weather:activeWeather} : null;
    rivals?.reset(track,selectedVehicle,vehicleModels.get(selectedVehicle)?.userData.bounds,raceEvent?.snapshot().laps,pace);
    const spawn=track.spawn;
    // Spawn on the actual sampled surface height (not heights[0]) so elevated
    // tracks never start airborne and slam down on the first simulated frame.
    // Rebase the route window first: lastRouteIndex still refers to the
    // outgoing track, so a windowed lookup could sample the wrong leg.
    lastRouteIndex=0;
    carY=surfaceHeightAt(spawn.x,spawn.y,nearestSegment(spawn.x,spawn.y)) ?? heights[0] ?? 0;
    landingGrace=.45;
    previousGroundHeight=carY;
    car.position.set(spawn.x,carY,spawn.y); heading=track.spawnHeading; yawRate=0; steerAngle=0; handbrakeBlend=0; driftEntryTimer=0;
    simX=spawn.x; simZ=spawn.y; simY=carY; previousX=spawn.x; previousZ=spawn.y; previousY=carY; previousHeading=heading;
    verticalVelocity=0; airborne=false; groundPitch=0; groundBank=0; jumpCooldown=0; lastRouteIndex=0;
    elapsed=0; finished=false; started=false; finishTime=0; barrierHit=0; barrierContact=false; curbHit=0;
    shadowGroup.visible=false; shadowMesh.material.opacity=0;
    debugGroup.visible=vectorsVisible;
    previousSpace=false; previousAssist=false; wasDrifting=false; driftPeak=0; driftExitCooldown=0; driftImpulse=0;
    lastThrottle=lastThrottleInput=lastBrake=lastSteerInput=0;
    lastReverseRequest=lastBoostInput=false;
    keyboardSteerHold=0;
    resetDriftAssist(driftAssist); driftIntent=null; driftForces=null; boundsHit=0; contactLatch=false; sandDig=0; currentSurface=surfaceForTrack(track,0);
    lagThrottle=0; lagBrake=0; lagSteer=0;
    resetCount++;
    frontDrive=rearDrive=0;
    roll=0; rollVelocity=0; pitch=0; pitchVelocity=0; heave=0; heaveVelocity=0; heaveTarget=0; longAccel=0; latAccel=0; slideAngle=0; signedSlide=0; drifting=false; offCourse=false;
    if (dynamicCar) {
      // Seed the spring reference from the same wheel contacts as live physics.
      const spawnHeights=sampleWheelHeights(simX,simZ,heading,setup.P,setup,0,false,false,0,false).heights;
      // Settle grounded static/ride loads before the countdown or first input
      // so telemetry and the chassis camera do not show zero suspension travel.
      chassis=dynamics.stepChassis(chassis,setup,{
        dt:V.fixedStep,vLong:0,vLat:0,yawRate:0,ax:0,ay:0,support:V.g,
        heights:spawnHeights,airborne:false,impact:0,
      });
      heave=chassis.heave;
    }
    trailerYaw=0; trailerYawVelocity=0;
    effectClock=0;
    resetJets();
    audio?.updateMotor?.reset?.(motor);
    audio?.effects?.reset?.();
    for (const wheel of frontWheels) wheel.rotation.y=0;
    for (const wheel of spinWheels) wheel.rotation.z=0;
    if (rearEffects) {
      if (rearEffects.afterfire) { rearEffects.afterfire.visible=false; rearEffects.afterfire.scale.setScalar(.001); }
      for (const roost of rearEffects.roost) { roost.visible=false; roost.scale.setScalar(.001); }
    }
    for (const model of vehicleModels.values()) model.traverse(part => {
      if (part.userData.trailerPivot) part.rotation.set(0,0,0);
    });
    velocity.set(0,0); car.rotation.set(0,heading,0);
    cameraDirection.set(Math.cos(heading),-Math.sin(heading));
    passAimPitch=null;
    headTurn=0; cameraSway=0; cameraRoll=0; tunnelBlend=0; cameraSurge=0; cameraTurnLead=0; cameraGearPulse=0;
    roadVisuals?.reset();
    weatherEffects.reset();
    if (ghostRoot) ghostRoot.visible=false;
    ghostActive=false; ghostSample=null;
    pathIndex=0; aiKeys.clear();
    const cameraSpec=vehicleSpecs[selectedVehicle];
    const close=cameraMode===4;
    closeYaw=heading; closeTurnSign=1; closeHeave=0;
    const resetDistance=close ? closeDistanceFor(selectedVehicle) : cameraSpec.cameraDistance ?? 11;
    const resetHeight=close ? closeHeightFor(resetDistance) : cameraSpec.cameraHeight ?? 8;
    const resetLookAhead=cameraSpec.cameraLookAhead ?? 0;
    camera.position.set(spawn.x-Math.cos(heading)*resetDistance,carY+resetHeight,spawn.y+Math.sin(heading)*resetDistance);
    cameraLook.set(spawn.x+Math.cos(heading)*resetLookAhead,carY+1.2,spawn.y-Math.sin(heading)*resetLookAhead);
    cameraLookOffset.copy(cameraLook).sub(car.position);
    camera.lookAt(cameraLook);
    camera.fov=close ? closeFov : 52; camera.updateProjectionMatrix();
    clearPresentationEffects();
    cameraFovTarget=camera.fov;
    if (speedoNumber) speedoNumber.textContent='0';
    if (speedoFill) speedoFill.setAttribute('stroke-dasharray','0 302');
    if (driftNumber) driftNumber.textContent='0';
    if (driftFill) driftFill.style.width='0%';
    if (driftSide) driftSide.textContent='';
    if (driftState) driftState.textContent='GRIP';
    if (driftGauge) { driftGauge.dataset.zone='false'; driftGauge.dataset.combo='0'; }
    if (options.makeAkinaPass && status.style) status.style.display='';
    status.textContent=`${track.label} reset. Click the course to drive.`;
    updateTrackButtons();
    drawMap();
  }
  function disposeTrackVisuals() {
    disposeCourseScenery?.();
    disposeCourseScenery=undefined;
    trackGroup.traverse(child => {
      if ((track.pass || track.frames) && child.isInstancedMesh) child.dispose();
      child.geometry?.dispose();
      if (Array.isArray(child.material)) child.material.forEach(material => material.dispose());
      else child.material?.dispose();
    });
    for (const child of [...trackGroup.children]) trackGroup.remove(child);
  }
  function setCondition(value) {
    const next=normalizeWeather(value);
    const nextActive=resolveWeather(next,track.id);
    if (next===condition && nextActive===activeCondition) return activeCondition;
    condition=next;
    if (nextActive!==activeCondition) {
      switchTrack(track.id);
    } else {
      activeCondition=nextActive;
      activeWeather=weatherPreset(condition,track.id);
      weatherEffects.setCondition(activeCondition,track);
      applyWeatherLook();
    }
    return activeCondition;
  }
  function updateTrackButtons() {
    for (const button of trackButtons) button.setAttribute('aria-pressed',String(button.dataset?.track===track.id));
  }
  function switchTrack(id) {
    if (!TRACK_DEFS[id]) return;
    disposeTrackVisuals();
    track=makeTrackForCondition(id);
    points=track.points; segments=track.segments; heights=track.heights;
    baselinePolicy={...(track.style==='akina' ? akinaPolicy : track.id==='playground' ? playgroundPolicy : defaultPolicy)};
    policy={...baselinePolicy}; bestPolicy={...baselinePolicy}; bestScore=-Infinity;
    applyTrackStyle();
    buildTrackVisuals();
    updateTrackButtons();
    clearTrial(); reset();
  }
  applyTrackStyle();
  reset();
  function rebaseFireState(engineAlreadyReset=false) {
    previousLoad=0;
    previousGear=motor?.gear ?? 1;
    burstTime=0;
    // updateMotor.reset() already rebases engine FX when WebAudio exists;
    // otherwise use the shared helper so disabled/muted motors stay silent.
    if (!engineAlreadyReset) resetEngineFx(motor);
  }
  function resetRoadSoundState() {
    for (const kind in roadCooldowns) roadCooldowns[kind]=0;
    curbContactLatch=wallContactLatch=rivalContactLatch=false;
  }
  function fireRoadSound(kind,strength,cooldown) {
    if (paused || finished || !started || elapsed<1) return false;
    if ((roadCooldowns[kind] ?? 0)>0) return false;
    const amount=Math.max(0,Math.min(1,Number(strength)||0));
    if (amount<=0) return false;
    roadCooldowns[kind]=cooldown;
    audio?.effects?.hit?.(kind,amount);
    return true;
  }
  function setFeedbackSettings(partial={}) {
    for(const key of ['engine','effects','wind','motion']) {
      if(Object.prototype.hasOwnProperty.call(partial,key)) {
        const value=Number(partial[key]);
        feedbackSettings[key]=Number.isFinite(value) ? Math.max(0,Math.min(1,value)) : feedbackSettings[key];
      }
    }
    if(audio) {
      const now=audio.context.currentTime;
      for(const key of ['engine','effects','wind']) {
        const bus=audio[`${key}Bus`];
        if(bus?.gain) {
          bus.gain.cancelScheduledValues(now);
          bus.gain.setTargetAtTime(paused?0:feedbackSettings[key],now,.08);
        }
      }
    }
    return {...feedbackSettings,master:masterVolume};
  }
  function applyMasterVolume(value) {
    const numeric=Number(value);
    masterVolume=Number.isNaN(numeric) ? 0 : Math.max(0,Math.min(1,numeric));
    if (audio?.volume) {
      const t=audio.context.currentTime;
      audio.volume.gain.cancelScheduledValues(t);
      audio.volume.gain.setTargetAtTime(masterVolume,t,.02);
    }
    return masterVolume;
  }
  function syncPausedState() {
    const next=userPaused || menuPaused || audioPaused;
    if (next===paused) return;
    paused=next;
    previous=null;
    accumulator=0;
    if (paused) {
      clearDriverInput();
      touchInput={};
      padSteer=padThrottle=padBrake=0; padDrift=true; padBoost=false;
      // Require a fresh manual shift press after pause, never a stale held edge.
      // padDrift=true also suppresses a stale A/B retry press on a finished race.
      padShiftLb=padShiftY=true;
      padWasActive=false;
      keyboardSteerHold=0;
      resetRoadSoundState();
      muteDrivingAudio();
      rebaseFireState(Boolean(audio?.updateMotor?.reset));
    } else {
      // Clear anything that could have been queued while frozen before rebasing time.
      clearDriverInput();
      touchInput={};
      keyboardSteerHold=0;
    }
  }
  function muteDrivingAudio() {
    audio?.updateMotor?.reset?.(motor);
    if (!audio) return;
    audio.playing=false;
    const t=audio.context.currentTime;
    audio.master.gain.cancelScheduledValues(t);
    audio.master.gain.setTargetAtTime(0,t,.05);
    for(const key of ['engine','effects','wind']) {
      const bus=audio[`${key}Bus`];
      bus?.gain?.cancelScheduledValues(t);
      bus?.gain?.setTargetAtTime(0,t,.05);
    }
    // Cancel both tire channels too so a pause/reset cannot resume a stale slide.
    for (const gain of [audio.tyreGain,audio.frontTyreGain,audio.windGain]) {
      if (!gain) continue;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setTargetAtTime(0,t,.02);
    }
    audio.effects?.reset?.();
    audio.environment?.reset?.();
  }
  function disposeAudioContext(context) {
    if (!context || typeof context.close!=='function') return;
    try {
      const closing=context.close();
      if (closing && typeof closing.catch==='function') closing.catch(()=>{});
    } catch { /* context already unusable */ }
  }
  function ensureAudio() {
    if (paused) return null;
    const AudioCtor=globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audio) {
      let context=null;
      try {
        context=new AudioCtor();
        const required=['createGain','createBiquadFilter','createBuffer','createBufferSource','createOscillator','createPeriodicWave'];
        if (!context || required.some(name=>typeof context[name]!=='function')) {
          disposeAudioContext(context);
          return null;
        }
        // All sources share a silent playback gate, then the user volume.
        // Volume and gate stay separate so mute always wins over driving.
        const master=context.createGain();
        master.gain.value=0;
        const volume=context.createGain();
        volume.gain.value=masterVolume;
        master.connect(volume);
        volume.connect(context.destination);
        const engineBus=context.createGain(), effectsBus=context.createGain(), windBus=context.createGain();
        engineBus.gain.value=feedbackSettings.engine;
        effectsBus.gain.value=feedbackSettings.effects;
        windBus.gain.value=feedbackSettings.wind;
        engineBus.connect(master); effectsBus.connect(master); windBus.connect(master);
        const buffer=context.createBuffer(1,context.sampleRate,context.sampleRate);
        const samples=buffer.getChannelData(0);
        for (let i=0;i<samples.length;i++) samples[i]=Math.random()*2-1;
        const noise=context.createBufferSource(); noise.buffer=buffer; noise.loop=true;
        const filter=context.createBiquadFilter(); filter.type='bandpass'; filter.frequency.value=390; filter.Q.value=.85;
        const rolloff=context.createBiquadFilter();
        rolloff.type='lowpass'; rolloff.frequency.value=1450; rolloff.Q.value=-4;
        const tyreGain=context.createGain(); tyreGain.gain.value=0;
        noise.connect(filter).connect(rolloff).connect(tyreGain).connect(effectsBus); noise.start();
        // Separate gentle front scrub voice reuses the same noise source so no
        // per-frame allocation or second buffer is needed.
        const frontFilter=context.createBiquadFilter(); frontFilter.type='bandpass'; frontFilter.frequency.value=1050; frontFilter.Q.value=.9;
        const frontTyreGain=context.createGain(); frontTyreGain.gain.value=0;
        noise.connect(frontFilter).connect(frontTyreGain).connect(effectsBus);
        const wind=context.createBiquadFilter(), windGain=context.createGain();
        wind.type='lowpass'; wind.frequency.value=680;
        windGain.gain.value=0;
        noise.connect(wind).connect(windGain).connect(windBus);
        let effects=null;
        try {
          if (typeof options.createRoadAudio==='function') effects=options.createRoadAudio(context,noise,effectsBus) ?? null;
        } catch { effects=null; }
        let environment=null;
        try { if(typeof options.createRaceEnvironment==='function') environment=options.createRaceEnvironment(context,{engineBus,effectsBus,windBus,master,noise}) ?? null; } catch { environment=null; }
        audio={context,master,volume,engineBus,effectsBus,windBus,playing:false,updateMotor:createEngineAudio(context,noise,engineBus),filter,rolloff,tyreGain,frontFilter,frontTyreGain,wind,windGain,effects,environment};
      } catch {
        disposeAudioContext(context);
        audio=null;
        return null;
      }
    }
    if (audio.context.state==='suspended' || audio.context.state==='interrupted') {
      try {
        const resumed=audio.context.resume?.();
        if (resumed && typeof resumed.catch==='function') resumed.catch(()=>{});
      } catch { /* Autoplay policy: retry on a later user gesture. */ }
    }
    return audio;
  }
  canvas.addEventListener('pointerdown', () => { if (paused) return; canvas.focus(); ensureAudio(); });
  function retry() {
    if (raceEvent && finished && aiEnabled) setAI(false);
    clearTrial();
    reset();
  }
  canvas.addEventListener('keydown', event => {
    const key=event.key.toLowerCase();
    if (['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright','shift',' ','r','t','v','q','e'].includes(key)) {
      event.preventDefault(); event.stopPropagation();
      // Paused: ignore held/repeated keydowns, fresh queueing and hotkeys.
      if (paused) return;
      ensureAudio();
      if (key === 'r') { if (!event.repeat) retry(); }
      else if (key === 't') {
        if (!event.repeat) {
          const nextIndex=(trackOrder.indexOf(track.id)+1)%trackOrder.length;
          switchTrack(trackOrder[nextIndex]);
        }
      }
      else if (key === 'v') { if (!event.repeat) setVectors(!vectorsVisible); }
      else if (key === 'q' || key === 'e') {
        // Manual down/up shifts: one edge per press, player manual gearbox only.
        if (!event.repeat && !aiEnabled && setup?.aids?.automatic===false) shiftGear(key==='q' ? -1 : 1);
      }
      else if (!raceEvent || !event.repeat) {
        // Boost alone should not take over the AI demonstration.
        if (aiEnabled && key!=='shift') setAI(false);
        changeInput(event.timeStamp,key,true);
      }
    }
  });
  canvas.addEventListener('keyup', event => changeInput(event.timeStamp,event.key.toLowerCase(),false));
  canvas.addEventListener('blur', () => {
    clearDriverInput();
    if (Math.abs(padSteer)<=.05 && Math.abs(padThrottle)<=.05 && padBrake<=.05 && !padDrift) releaseDriftAssist(driftAssist);
  });
  section.querySelector('.drive-reset').addEventListener('click',retry);
  for (const button of trackButtons) button.addEventListener('click', () => { if (button.dataset?.track) { keys.clear(); switchTrack(button.dataset.track); canvas.focus(); } });
  function setAI(enabled) {
    // Takeover can happen between a Shift edge and its simulation step.
    let keepBoost=keys.has('shift');
    for (const input of pendingInputs) {
      if (input.key==='shift') keepBoost=input.value;
    }
    clearDriverInput();
    aiEnabled=enabled; aiKeys.clear();
    if (!enabled && keepBoost) keys.add('shift');
    resetDriftAssist(driftAssist); driftIntent=null; driftForces=null; boundsHit=0; sandDig=0;
    lagThrottle=0; lagBrake=0; lagSteer=0;
    if (!enabled) {
      // Taking over a moving AI car preserves position and velocity, but not
      // AI handbrake/yaw transients or an inherited drift target.
      handbrakeBlend=0; driftEntryTimer=0; driftImpulse=0;
      previousSpace=false; previousAssist=false; wasDrifting=false;
      driftPeak=0; driftExitCooldown=0;
    }
    aiButton.setAttribute('aria-pressed',String(enabled));
    aiButton.textContent=enabled ? 'TAKE CONTROL' : 'WATCH AI DRIVE';
    if (enabled) { policy={...baselinePolicy}; bestPolicy={...baselinePolicy}; bestScore=-Infinity; trial=1; seed=options.trainingSeed ?? 7249; clearTrial(); reset(); }
    else { status.textContent='You have control. WASD drive · Space/brake+steer drift · feather throttle to hold · lift = grip · countersteer to catch · Shift boost.'; canvas.focus(); }
  }
  aiButton.addEventListener('click', () => { if (!aiEnabled) ensureAudio(); setAI(!aiEnabled); });
  function finishTrial(failed=false,completed=false) {
    // Closed courses reward progress and controlled slides. The Akina
    // point-to-point run rewards finishing and then rewards a lower time.
    let score;
    const driftSeconds=Math.max(.01,trialSlide);
    const driftAngleAverage=trialDriftAngle/driftSeconds;
    const driftSpeedAverage=trialDriftSpeed/driftSeconds;
    const movingAverage=trialSpeedSum/Math.max(.01,trialSpeedTime);
    const cornerSpeed=trialCornerDriftSpeed/Math.max(.01,trialCornerDriftTime);
    let bandSpeed=0;
    if (!track.closed) {
      score=completed
        ? 1200-finishTime*4+driftAngleAverage*35+driftSpeedAverage*3+movingAverage*4-trialLowSpeed*12-trialRail*30-trialRailEvents*500-trialSpin*40-trialOffCourse*20
        : trialProgress*.2+driftAngleAverage*20+driftSpeedAverage*2+movingAverage*3-trialLowSpeed*12-trialRail*30-trialRailEvents*500-trialSpin*40-trialOffCourse*20-400-(failed ? 60 : 0);
    } else if (track.id==='playground') {
      bandSpeed=trialCornerBandSpeed/Math.max(.01,trialCornerBandTime);
      score=trialProgress*.03
        +trialCornerBandDistance*8
        +trialCornerBandTime*20
        +bandSpeed*15
        +trialCornerDriftDistance*2
        +movingAverage*4
        +trialMaxSpeed*5
        -trialAngleMiss*6
        -trialLowSpeed*25
        -trialOffCourse*15
        -trialSpin*60
        -trialRail*30-trialRailEvents*500
        -(failed ? 100 : 0);
    } else {
      score=trialProgress*.18+trialSlide*1.1-trialOffCourse*1.8-trialRail*30-trialRailEvents*500-(failed ? 60 : 0);
    }
    if (score>bestScore) { bestScore=score; bestPolicy={...policy}; }
    options.onTrial?.({trial,score,policy:{...policy},bestScore,bestPolicy:{...bestPolicy},duration:trialTime,progress:trialProgress,slideSeconds:trialSlide,offCourseSeconds:trialOffCourse,failed,completed,finishTime,driftAngleAverage,driftSpeedAverage,movingAverage,lowSpeedSeconds:trialLowSpeed,railSeconds:trialRail,railEvents:trialRailEvents,spinSeconds:trialSpin,cornerDriftDistance:trialCornerDriftDistance,cornerDriftSeconds:trialCornerDriftTime,cornerDriftSpeed:cornerSpeed,cornerDriftAngle:trialCornerDriftAngle/Math.max(.01,trialCornerDriftTime),bandDistance:trialCornerBandDistance,bandSeconds:trialCornerBandTime,bandSpeed:bandSpeed,angleMiss:trialAngleMiss,maxSpeed:trialMaxSpeed});
    trial++;
    // Keep returning to the champion; periodically retest it unchanged.
    policy={...bestPolicy};
    if (trial%6!==0) {
      const vary=(key,amount,min,max) => { policy[key]=THREE.MathUtils.clamp(policy[key]+(random()*2-1)*amount,min,max); };
      vary('lookahead',.3,.8,2.2); vary('speed',1.6,11,20);
    }
    clearTrial(); reset();
  }
  let aiLine, aiOrigin, aiProfile, aiPedal=0, aiSteer=0;
  let aiPass=null, aiPassAbs=0, aiPassBlend=0, aiPassReset=-1, aiPassCooldown=0, aiPassCooldownSlot=-1;

  function prepareDriver(P) {
    aiOrigin=points[0];
    aiProfile=P;
    aiPass=null; aiPassAbs=0; aiPassBlend=0; aiPassReset=resetCount;
    aiPassCooldown=0; aiPassCooldownSlot=-1;
    // Leave room on either side for landing on the short Ridgeline oval.
    const lineWidth=track.pass || track.frames ? track.halfWidth-1 : track.id==='ridge' ? 4 : track.halfWidth;
    aiLine=planRaceLine(lineWidth===track.halfWidth ? track : {...track,halfWidth:lineWidth});
    const modeled=Boolean(dynamics && setup && typeof dynamics.envelope==='function' &&
      (setup.P===P || setup.id===selectedVehicle));
    const reserve=track.style==='snow' && P.discipline==='Drift' ? .43 : track.id==='ridge' ? .57 : .65;
    const loose=['dakar','gravel','snow'].includes(track.style);
    for (const [i,p] of aiLine.entries()) {
      const road=surfaceForTrack(track,Math.abs(p.offset),i/segments);
      if (modeled) {
        // Shared Motor Club envelope: fitted tire and surface grip, aero and
        // the conservative pace reserve. One plan guides Solo advice and AI.
        const envelope=dynamics.envelope(setup,road,p.curvature);
        p.lateral=envelope.lateral;
        p.decel=envelope.decel;
        p.limit=envelope.limit;
      } else {
        const grip=loose ? road.grip*P.sandGrip : 1;
        const traction=loose ? road.traction*P.sandTraction : 1;
        p.lateral=reserve*V.g*Math.min(P.muFront,P.muRear)*grip;
        p.decel=Math.min(P.brakeForce*traction*.75,p.lateral*.85);
        p.limit=Math.sqrt(p.lateral/Math.max(.0001,Math.abs(p.curvature)));
      }
      p.limit*=activeWeather.pace;
      p.lateral*=activeWeather.grip;
      p.decel*=activeWeather.brake;
      // A jump consumes the braking and steering distance until touchdown.
      // At 21 m/s the Dakar lip launches at ~5 m/s vertically. This
      // leaves room on the 32 m downslope to land before the next bend.
      if (track.id==='dakar' && track.ramps.includes(i)) p.limit=Math.min(p.limit,21);
      if (i===track.jumpIndex) {
        const flight=2*track.jump.launch/V.g;
        p.limit=Math.min(p.limit,Math.max(track.jump.minSpeed+2,Math.sqrt(track.halfWidth/Math.max(.001,Math.abs(p.curvature)))/flight));
      }
    }
    if (modeled) {
      // Damp single-node curvature noise downward before braking propagation
      // so the shared pace never snaps between adjacent samples.
      const n=aiLine.length;
      for (let i=0;i<n;i++) {
        const p=aiLine[i];
        const prev=aiLine[track.closed ? (i-1+n)%n : Math.max(0,i-1)];
        const next=aiLine[track.closed ? (i+1)%n : Math.min(n-1,i+1)];
        p.limit=Math.min(p.limit,(prev.limit+2*p.limit+next.limit)*.25);
      }
    }
    // Propagate each apex speed upstream, reserving some grip for turning
    // under brakes. The second pass carries the constraint across start/finish.
    const n=aiLine.length;
    for (let i=(track.closed ? n*2 : n)-2;i>=0;i--) {
      const p=aiLine[i%n], next=aiLine[(i+1)%n];
      const braking=p.decel*p.pathLen+V.g*(next.height-p.height)*.8;
      p.limit=Math.min(p.limit,Math.sqrt(next.limit**2+2*Math.max(0,braking)));
    }
  }

  function driveAI(dt) {
    aiKeys.clear(); aiSteer=aiPedal=0;
    if (finished) {
      if (options.learning) { finishTrial(false,true); return; }
      if (velocity.length()>1.2) { aiPedal=-1; aiKeys.add('s'); }
      return;
    }
    // Follow successive points in order, so the crossing cannot switch loops.
    // The open desert loop lets the car run far onto the sand and still rejoin.
    const search=track.style==='dakar' ? 34 : 18;
    let best=Infinity, bestOffset=0;
    for (let offset=0;offset<=search;offset++) {
      const index=track.closed ? (pathIndex+offset)%segments : Math.min(segments-1,pathIndex+offset);
      const point=points[index];
      const distance=(point.x-car.position.x)**2+(point.y-car.position.z)**2;
      if (distance<best) { best=distance; bestOffset=offset; }
    }
    pathIndex=track.closed ? (pathIndex+bestOffset)%segments : Math.min(segments-1,pathIndex+bestOffset);
    if (options.learning) {
      trialTime+=dt;
      if (best<100) trialProgress+=bestOffset;
      else trialOffCourse+=dt;
      const testSpeed=velocity.length();
      const travelHeading=testSpeed>.5 ? Math.atan2(-velocity.y,velocity.x) : heading;
      const testSlide=Math.abs(Math.atan2(Math.sin(heading-travelHeading),Math.cos(heading-travelHeading)));
      if (testSpeed>2) { trialSpeedSum+=testSpeed*dt; trialSpeedTime+=dt; }
      trialMaxSpeed=Math.max(trialMaxSpeed,testSpeed);
      if (trialTime>3 && testSpeed<4 && !finished) trialLowSpeed+=dt;
      if (best<100 && testSpeed>8 && testSlide>.2 && testSlide<1.25) { trialSlide+=dt; trialDriftAngle+=testSlide*dt; trialDriftSpeed+=testSpeed*dt; }
      if (testSlide>1.2) trialSpin+=dt;
      if (trialTime>=trialSeconds || best>400) { finishTrial(best>400); return; }
    } else if (best>(track.style==='dakar' ? 2500 : 400)) { reset(); return; }
    const P=activeHandling;
    if (aiOrigin!==points[0] || P!==aiProfile) prepareDriver(P);
    const modeled=Boolean(dynamics && setup && typeof dynamics.envelope==='function' &&
      (setup.P===P || setup.id===selectedVehicle));
    const speed=velocity.length(), line=aiLine[pathIndex];
    const travel=speed>1 ? Math.atan2(-velocity.y,velocity.x) : heading;
    const beta=wrapAngle(heading-travel);
    // Deterministic lane choice around slower traffic. Keep one side through
    // the whole overlap, then ease back to the racing line.
    let traffic=null;
    const snowPass=track.style==='snow';
    const passEdge=snowPass ? 1.1 : .65;
    const passRate=snowPass ? 1.0 : 1.6;
    const passBlendTime=snowPass ? 1.0 : .6;
    if (modeled && rivals?.trafficInfo) {
      if (aiPassReset!==resetCount) { aiPassReset=resetCount; aiPass=null; aiPassAbs=0; aiPassBlend=0; aiPassCooldown=0; aiPassCooldownSlot=-1; }
      if (aiPassCooldown>0) aiPassCooldown=Math.max(0,aiPassCooldown-dt);
      const info=rivals.trafficInfo();
      traffic=info;
      if (info) {
        if (aiPass) {
          const target=info.cars.find(c=>c.slot===aiPass.slot);
          if (!target || target.lead<-12 || target.lead>45) {
            if (target && target.lead>45) { aiPassCooldown=Math.max(aiPassCooldown,1.5); aiPassCooldownSlot=aiPass.slot; }
            aiPass=null;
          }
        }
        if (!aiPass && aiPassCooldown<=0 && !airborne && speed>4 && Math.abs(line.curvature)<.015) {
          let blocker=null;
          for (const c of info.cars) {
            if (c.airborne || c.lead<=0 || c.lead>Math.min(35,12+speed*.5)) continue;
            if (Math.abs(c.offset-info.offset)>c.width+info.width+1.1) continue;
            if (!blocker || c.lead<blocker.lead) blocker=c;
          }
          if (blocker) {
            const baseTarget=Math.max(6,Math.min(P.topSpeedKmh/3.6,line.limit));
            if ((baseTarget>blocker.speed+1.2 && speed>blocker.speed+1) || blocker.speed<4) {
              const edge=Math.max(0,(Number.isFinite(info.edge)?info.edge:track.halfWidth-1.55)-passEdge);
              const need=blocker.width+info.width+1.7;
              const choices=[-1,1].map(side=>({side,abs:blocker.offset+side*need}))
                .filter(choice=>Math.abs(choice.abs)<=edge)
                .map(choice=>({...choice,margin:edge-Math.abs(choice.abs)}))
                .filter(choice=>choice.margin>=.4)
                .sort((a,b)=>b.margin-a.margin);
              for (const choice of choices) {
                const occupied=info.cars.some(c=>c!==blocker &&
                  Math.abs(c.lead)<(c.length+info.length)*.5+8 &&
                  Math.abs(c.offset-choice.abs)<c.width+info.width+.9);
                if (occupied) continue;
                aiPass={slot:blocker.slot,side:choice.side,time:0,stagnant:0,bestLead:blocker.lead,slow:0,yield:false,yielded:false};
                aiPassAbs=info.offset;
                aiPassBlend=0;
                aiPassCooldownSlot=-1;
                break;
              }
            }
          }
        }
        if (aiPass) {
          const target=info.cars.find(c=>c.slot===aiPass.slot);
          if (target) {
            const edge=Math.max(0,(Number.isFinite(info.edge)?info.edge:track.halfWidth-1.55)-passEdge);
            const need=target.width+info.width+1.7;
            const goalAbs=THREE.MathUtils.clamp(target.offset+aiPass.side*need,-edge,edge);
            aiPass.time+=dt;
            if (target.lead<aiPass.bestLead-.5) { aiPass.bestLead=target.lead; aiPass.stagnant=0; }
            else aiPass.stagnant+=dt;
            if (info.speed>target.speed+.5 || Math.abs(goalAbs-info.offset)>.8) aiPass.slow=0; else aiPass.slow+=dt;
            const behind=target.lead>target.length+info.length+1;
            let cornerAhead=Math.abs(line.curvature)>.02;
            if (!cornerAhead) for (let k=1;k<=4;k++) {
              if (!track.closed && pathIndex+k>=segments-1) break;
              if (Math.abs(aiLine[(pathIndex+k)%segments].curvature)>.045) { cornerAhead=true; break; }
            }
            const roomOK=Math.abs(goalAbs-target.offset)>=target.width+info.width+1.0;
            const occupied=info.cars.some(c=>c!==target &&
              Math.abs(c.lead)<(c.length+info.length)*.5+8 &&
              Math.abs(c.offset-goalAbs)<c.width+info.width+.9);
            // If a turn or no room arrives while still overlapping, keep the
            // lateral avoidance but lift so the other car clears ahead first.
            const speedMargin=info.speed-target.speed;
            aiPass.yield=!behind && (cornerAhead || !roomOK);
            if (aiPass.yield) aiPass.yielded=true;
            const abort=behind && (aiPass.stagnant>3.2 || aiPass.slow>3.0 ||
              (cornerAhead && (speedMargin<2.5 || aiPass.yielded)) || !roomOK || occupied);
            if (abort) {
              aiPassCooldown=3.5; aiPassCooldownSlot=aiPass.slot; aiPass=null;
            } else {
              aiPassAbs+=THREE.MathUtils.clamp(goalAbs-aiPassAbs,-passRate*dt,passRate*dt);
              aiPassBlend=Math.min(1,aiPassBlend+dt/passBlendTime);
            }
          } else aiPass=null;
        }
        // Gradual return avoids snapping rear-drive cars back under power after a wide pass.
        if (!aiPass) aiPassBlend=Math.max(0,aiPassBlend-dt/1.65);
      } else {
        aiPass=null; aiPassBlend=0;
      }
    } else {
      aiPass=null; aiPassBlend=0;
    }
    // Project onto the racing line and walk a speed-dependent distance.
    // Interpolate between samples to keep steering continuous on sparse roads.
    const along=(simX-line.x)*line.fx+(simZ-line.z)*line.fz;
    const preview=track.id==='ridge' ? 3+speed*.36 : 5+speed*.5;
    const horizon=(preview+speed*P.steerLag)*(options.learning ? policy.lookahead/baselinePolicy.lookahead : 1);
    let distance=-along, tx=line.x, tz=line.z, limit=line.limit;
    for (let k=0;k<segments;k++) {
      if (!track.closed && pathIndex+k+1>=segments) break;
      const a=aiLine[(pathIndex+k)%segments], b=aiLine[(pathIndex+k+1)%segments];
      if (distance<=speed*(.18+P.brakeLag)) limit=Math.min(limit,a.limit);
      const f=THREE.MathUtils.clamp((horizon-distance)/Math.max(.001,a.pathLen),0,1);
      const baseOffset=a.offset+(b.offset-a.offset)*f;
      const passOffset=aiPassBlend>0 ? (aiPassAbs-baseOffset)*aiPassBlend : 0;
      tx=a.x+(b.x-a.x)*f+(a.nx+(b.nx-a.nx)*f)*passOffset;
      tz=a.z+(b.z-a.z)*f+(a.nz+(b.nz-a.nz)*f)*passOffset;
      distance+=a.pathLen;
      if (distance>=horizon) break;
    }
    const bearing=wrapAngle(Math.atan2(simZ-tz,tx-simX)-travel);
    const curvature=2*Math.sin(bearing)/Math.max(2,Math.hypot(tx-simX,tz-simZ));
    const targetYaw=speed*curvature;
    // Ask the front tyres for the slip angle needed for lateral acceleration,
    // subtract measured sideslip and damp excess yaw before it becomes a spin.
    const lateral=Math.max(.0001,line.lateral);
    const angle=P.frontAxle*curvature+P.peakFront*.65*targetYaw*speed/lateral
      -beta+.14*(targetYaw-yawRate);
    const lock=steeringLimit(P,speed);
    aiSteer=THREE.MathUtils.clamp(angle/lock,-1,1);
    // The shared envelope limit already includes the pace reserve and aero,
    // so the modeled path follows the propagated line limit directly.
    aiTargetSpeed=modeled
      ? Math.max(6,Math.min(P.topSpeedKmh/3.6,limit))
      : Math.max(6,Math.min(P.topSpeedKmh/3.6,limit,Math.sqrt(line.lateral*1.28/Math.max(.0001,Math.abs(curvature)))));
    if (options.learning) aiTargetSpeed*=policy.speed/baselinePolicy.speed;
    // Modeled Motor Club races run on every course, not only pass/frames
    // tracks, so apply the same following limit to avoid driving through
    // slower traffic while preserving the legacy path elsewhere.
    if ((modeled || track.frames || track.pass) && !airborne && rivals?.trafficLimit) {
      aiTargetSpeed=Math.min(aiTargetSpeed,rivals.trafficLimit());
    }
    // Hold station behind the blocker until the lane change gives a full
    // clearance margin; only then accelerate alongside and past.
    if (modeled && traffic && aiPass) {
      const target=traffic.cars.find(c=>c.slot===aiPass.slot);
      if (target && target.lead>0) {
        if (aiPass.yield) aiTargetSpeed=Math.min(aiTargetSpeed,Math.max(0,target.speed-.4));
        const separation=Math.abs(traffic.offset-target.offset);
        const clear=target.width+traffic.width+1.0;
        if (separation<clear) {
          const room=Math.max(0,target.lead-target.length-traffic.length-3);
          aiTargetSpeed=Math.min(aiTargetSpeed,target.speed+room*.6);
        }
      }
    }
    // After aborting a blocked pass, stay behind that car while easing back
    // to the normal line; the cooldown prevents an immediate retry.
    if (modeled && traffic && aiPassCooldown>0 && aiPassCooldownSlot>=0) {
      const target=traffic.cars.find(c=>c.slot===aiPassCooldownSlot);
      if (target && target.lead>0 && target.lead<25) aiTargetSpeed=Math.min(aiTargetSpeed,target.speed);
    }
    aiPedal=modeled
      ? (aiTargetSpeed<speed
        ? -THREE.MathUtils.clamp((speed-aiTargetSpeed)/1.8,0,1)
        : THREE.MathUtils.clamp((aiTargetSpeed-speed)/3,0,1))
      : THREE.MathUtils.clamp((aiTargetSpeed-speed)/3,-1,1);
    if (track.style==='snow' && P.discipline==='Drift') {
      const reserve=THREE.MathUtils.clamp(1-Math.abs(targetYaw)*speed/lateral,.25,1);
      aiPedal=THREE.MathUtils.clamp(aiPedal,-.7,reserve);
    }
    if (aiPedal>.05) aiKeys.add('w');
    if (aiPedal<-.05) aiKeys.add('s');
    if (Math.abs(aiSteer)>.05) aiKeys.add(aiSteer>0 ? 'a' : 'd');
  }
  function routeDistance(x,z) {
    return nearestSegmentNear(x,z).distance;
  }
  function pollGamepad() {
    const pads=globalThis.navigator?.getGamepads?.();
    const pad=pads && Array.from(pads).find(candidate => candidate && candidate.connected);
    if (!pad) { padSteer=0; padThrottle=0; padBrake=0; padDrift=false; padBoost=false; padShiftLb=false; padShiftY=false; padWasActive=false; return; }
    const axis=pad.axes && pad.axes[0] || 0;
    padSteer=Math.abs(axis)>.08 ? -axis : 0;
    // Standard gamepad: RT is button 7, LT is button 6, A/B drift.
    const rt=pad.buttons?.[7]?.value || 0, lt=pad.buttons?.[6]?.value || 0;
    padThrottle=rt>.05 ? rt : 0;
    padBrake=lt>.05 ? lt : 0;
    const pressed=Boolean(pad.buttons?.[0]?.pressed || pad.buttons?.[1]?.pressed);
    if (raceEvent && finished && pressed && !padDrift) retry();
    padDrift=pressed;
    padBoost=Boolean(pad.buttons?.[2]?.pressed || pad.buttons?.[5]?.pressed);
    // Unlock audio once per controller activity edge, never every frame.
    const anyButton=Array.from(pad.buttons || []).some(button=>button && (button.pressed || (Number(button.value)||0)>.05));
    const active=Math.abs(axis)>.2 || rt>.05 || lt>.05 || anyButton;
    if (active && !padWasActive) ensureAudio();
    padWasActive=active;
    // LB downshifts and Y upshifts on rising edges only; never manual AI.
    const lb=Boolean(pad.buttons?.[4]?.pressed), y=Boolean(pad.buttons?.[3]?.pressed);
    if (lb && !padShiftLb && !aiEnabled && setup?.aids?.automatic===false) shiftGear(-1);
    if (y && !padShiftY && !aiEnabled && setup?.aids?.automatic===false) shiftGear(1);
    padShiftLb=lb; padShiftY=y;
    if (raceEvent && aiEnabled && (Math.abs(axis)>.2 || rt>.15 || lt>.15 || padDrift)) setAI(false);
  }
  function driftAssistEnabled() {
    if (dynamicCar) return dynamicDriftGate();
    return !sportProfiles[selectedVehicle] || assistMode==='drift' ||
      (assistMode==='auto' && (raceEvent ? eventMode==='drift' :
        activeHandling.discipline==='Drift' || track.id==='industrial'));
  }
  // A backing car is aligned when it travels tail first. Keep world
  // velocity unchanged for contacts, route progress and scoring.
  function bodySlip(speed,backing) {
    if (speed<=1) return 0;
    return wrapAngle(heading-Math.atan2(-velocity.y,velocity.x)-(backing ? Math.PI : 0));
  }
  function stopInPassChute(dt) {

    // The hotel forecourt is 85 m long. Reserve the last 20 m even for
    // high-speed crossings, and let slower cars roll to a natural stop.
    const end=points[track.finishIndex], {nx,nz}=trackFrame(track.finishIndex);
    const along=(simX-end.x)*nz-(simZ-end.y)*nx;
    const speed=velocity.length();
    const decel=Math.max(8,speed*speed/(2*Math.max(.001,65-along)));
    const nextSpeed=Math.max(0,speed-decel*dt);
    velocity.set(nz*nextSpeed,-nx*nextSpeed);
    simX+=velocity.x*dt; simZ+=velocity.y*dt;
    const target=Math.atan2(nx,nz);
    heading=wrapAngle(heading+wrapAngle(target-heading)*(1-Math.exp(-4*dt)));
    const surface=nearestSegmentNear(simX,simZ);
    simY=carY=surface.height;
    lastRouteIndex=surface.index;
    groundPitch*=Math.exp(-6*dt);
    steerAngle*=Math.exp(-7*dt);
    longAccel=THREE.MathUtils.clamp((nextSpeed-speed)/dt,-12,0);
    latAccel=yawRate=slideAngle=signedSlide=handbrakeBlend=0;
    lastThrottle=lastThrottleInput=lastSteerInput=frontDrive=rearDrive=0;
    lastBrake=nextSpeed>0 ? 1 : 0;
    lastBoostInput=lastReverseRequest=airborne=drifting=offCourse=false;
    barrierHit=curbHit=boundsHit=0;
    if (dynamicCar) {
      const passSetup=aiEnabled && aiSetup ? aiSetup : setup;
      dynamics.engineStep(motor,passSetup,{dt,vLong:nextSpeed,throttle:0,slideAngle:0,loose:false,airborne:false,reverse:false,speeds:tires?.speeds,ai:aiEnabled});
      lastDeliveredAx=longAccel; lastDeliveredAy=0; landingImpact=0;
    } else stepEngine(motor,dt,nextSpeed,0,0,false,false,false);
    feedbackState=presentationFeedback({surface:currentSurface});
    reportPhysicsStep();
  }
  function simulate(dt) {
    if (dt<=0) return;
    for (const kind in roadCooldowns) roadCooldowns[kind]=Math.max(0,roadCooldowns[kind]-dt);
    const P=activeHandling;
    const sports=P.frontPower!==undefined;
    const expert=sports && assistMode==='minimal';
    const sportAssist=sports && assistMode==='auto';
    const driftHelp=driftAssistEnabled();
    const momentumOn=dynamicCar ? dynamicMomentumGate() : true;
    const physicsSetup=dynamicCar && aiEnabled && aiSetup ? aiSetup : setup;
    contactThisStep=false;
    car.position.x=simX; car.position.y=simY; car.position.z=simZ; car.rotation.y=heading;
    previousX=simX; previousY=simY; previousZ=simZ; previousHeading=heading;
    if (track.pass && finished) return stopInPassChute(dt);
    if (raceEvent) {
      const start=keys.has('w') || keys.has('arrowup') || padThrottle>.1;
      if (!raceEvent.stage(dt,start,aiEnabled)) return;
      started=true;
    }
    // Countdown steps return before physics; keep the startup grace intact so
    // the first grounded frame after GO is never treated as a landing.
    landingGrace=Math.max(0,landingGrace-dt);
    if (aiEnabled) driveAI(dt);
    const input=aiEnabled ? aiKeys : keys;
    const keyThrottle=Number(input.has('w') || input.has('arrowup'));
    const keyBrake=input.has('s') || input.has('arrowdown') ? 1 : 0;
    const keyboardSteer=Number(input.has('a') || input.has('arrowleft'))-Number(input.has('d') || input.has('arrowright'));
    let steerInput=keyboardSteer;
    let throttle, brake;
    if (aiEnabled) {
      steerInput=aiSteer;
      throttle=aiPedal;
      brake=throttle<0 ? -throttle : 0;
    } else {
      throttle=keyThrottle;
      brake=keyBrake;
      if (Math.abs(padSteer)>.05) steerInput=padSteer;
      throttle=Math.max(throttle, Math.max(0,padThrottle));
      brake=Math.max(brake, padBrake);
    }
    // Service braking and residual handbrake drag don't change the driver's
    // rack map. Drift intent still sees the original input below.
    const steeringAid=dynamicCar ? Boolean(setup.aids.steering) : true;
    const manualKeys=sports && !sportAssist && keyboardSteer && Math.abs(padSteer)<=.05;
    const gripSteering=P.gripLock && steeringAid && !aiEnabled && driftAssist.phase==='grip' &&
      !airborne && !padDrift && !input.has(' ') &&
      (sports ? (dynamicCar ? true : sportAssist || manualKeys) : !brake && driftEntryTimer<=0 && handbrakeBlend<.01);
    let gripHeld=0;
    if (aiEnabled || !keyboardSteer) keyboardSteerHold=0;
    else {
      const direction=Math.sign(keyboardSteer);
      const held=Math.sign(keyboardSteerHold)===direction ? Math.abs(keyboardSteerHold) : 0;
      if (gripSteering) gripHeld=held;
      const inHold=driftAssist.phase==='hold';
      let pressure=1;
      if (inHold && driftAssist.side===direction) {
        pressure=KEYBOARD_STEER_RAMP_START+(1-KEYBOARD_STEER_RAMP_START)*Math.min(1,held/KEYBOARD_STEER_RAMP_TIME);
      }
      if (Math.abs(padSteer)<=.05) steerInput=keyboardSteer*pressure;
      // Track held direction even outside hold so entry/link presses stay full.
      const ramp=sports && gripSteering ? MAX_KEYBOARD_RAMP : KEYBOARD_STEER_RAMP_TIME;
      keyboardSteerHold=direction*(inHold || gripSteering ? Math.min(ramp,held+dt) : ramp);
    }
    // Bounded delayed response (dj9): long-lag profiles filter throttle,
    // brake and steering toward the raw input; zero-lag profiles (incl.
    // Roadliner) pass inputs through exactly. State resets in reset()/setAI().
    // Drift-assist intent/edge gating keeps the lagged steering (entry
    // timing/signatures unchanged), but the RAW steering is also passed so
    // a fresh opposite press — which exists only on its first physics step,
    // when lagged steer is still on the old side — can arm the assist's
    // short pending-transition buffer (see drift-assist.js). Lagged steer
    // drives steerAngle/wheels/tyre forces. For zero-lag profiles
    // raw==lagged and the buffer gate is off, so Roadliner is bit-identical.
    const rawSteerInput=steerInput;
    if (P.throttleLag>0) lagThrottle += (throttle-lagThrottle)*(1-Math.exp(-dt/P.throttleLag)); else lagThrottle=throttle;
    if (P.brakeLag>0) lagBrake += (brake-lagBrake)*(1-Math.exp(-dt/P.brakeLag)); else lagBrake=brake;
    if (P.steerLag>0) lagSteer += (steerInput-lagSteer)*(1-Math.exp(-dt/P.steerLag)); else lagSteer=steerInput;
    if (P.throttleLag>0 || P.brakeLag>0 || P.steerLag>0) { throttle=lagThrottle; brake=lagBrake; steerInput=lagSteer; }
    const speed=velocity.length();
    if (!started && (throttle>.05 || brake>.05 || Math.abs(steerInput)>.05 || speed>.5)) started=true;
    if (started) elapsed+=dt;
    if (track.endless) endlessDistance+=velocity.length()*dt;
    lastThrottle=aiEnabled ? throttle : throttle-brake; lastThrottleInput=throttle; lastBrake=brake; lastSteerInput=steerInput;
    const forward = new THREE.Vector2(Math.cos(heading),-Math.sin(heading));
    const right = new THREE.Vector2(Math.sin(heading),Math.cos(heading));
    const vLong=velocity.dot(forward), vLat=velocity.dot(right);
    // S and the touch brake select reverse at a standstill. LT is brake only.
    const reverseRequest=!aiEnabled && (keyBrake>0 || touchInput.brake>0) && throttle<=0 && vLong<=.5;
    lastReverseRequest=reverseRequest;
    const preSurface=nearestSegmentNear(car.position.x,car.position.z);
    const lateralDistance=Math.abs(preSurface.lateral); lastLateralSigned=preSurface.lateral;
    const isLooseSurface=track.style==='dakar'||track.style==='gravel'||track.style==='snow';
    currentSurface=surfaceForTrack(track,lateralDistance,(preSurface.index+preSurface.s)/segments);
    if (!airborne) sandDig=stepSandDig(sandDig,{throttle:Math.max(0,throttle),speed,dt,surface:currentSurface,digScale:P.digRate});
    const digRaw=digEffects(sandDig,currentSurface);
    const surfaceDig={...digRaw,dragExtra:digRaw.dragExtra*P.digDrag};
    const surfaceSteerScale=isLooseSurface?currentSurface.steer*surfaceDig.steerScale:1;
    const maxSteer=steeringLimit(P,speed)*surfaceSteerScale;
    // Keep full front-wheel steering authority during the player slide.
    let targetSteer=steerInput*maxSteer;
    if (gripSteering && vLong>0 && manualKeys) {
      // Arcade and Expert keep the full rack. Fade out the key ramp when
      // steering against an established slide (roughly 5–12 degrees).
      const counter=THREE.MathUtils.smoothstep(-signedSlide*keyboardSteer,.09,.21);
      targetSteer*=THREE.MathUtils.lerp(keyboardDemand(gripHeld,vLong),1,counter);
    } else if (gripSteering && vLong>0) {
      targetSteer=gripSteeringTarget(steerInput,Math.abs(padSteer)>.05,gripHeld,vLong,
        maxSteer,P.gripLock*surfaceSteerScale,P.stickResponse,sports);
    }
    if (dynamicCar && steeringAid && !aiEnabled && driftAssist.phase==='grip' &&
        !airborne && !padDrift && !input.has(' ') && vLong>0) {
      targetSteer=softSlipLock(targetSteer,P);
    }
    const reversing=sports && gripSteering && Math.abs(padSteer)<=.05 && steerAngle*targetSteer<0;
    const steerRate=reversing ? P.steerReturn*1.35 :
      Math.abs(targetSteer)>Math.abs(steerAngle) ? P.steerRate : P.steerReturn;
    steerAngle += THREE.MathUtils.clamp(targetSteer-steerAngle,-steerRate*dt,steerRate*dt);
    const playerCar=sports && !aiEnabled;
    // Keep the existing AI and RV brake gesture. Player cars use the same
    // acceptance edge for both the drift controller and the chassis.
    const assistBrakeDrift=!playerCar && driftHelp && brake>.2 && Math.abs(steerInput)>.25 && speed>6 && vLong>1;
    const space=Boolean(input.has(' ')) || (!aiEnabled && padDrift);
    const driftPressed=Boolean(space && !previousSpace);
    const boostHeld=driftHelp && !aiEnabled && (input.has('shift') || padBoost) &&
      (!dynamicCar || momentumOn);
    lastBoostInput=boostHeld;
    const retap=!aiEnabled&&space&&(driftPressed ? driftAssist.phase==='hold' : driftAssist.retapHeld);
    driftAssist.retapHeld=retap;
    // Dakar: assist fade is the smooth surface assistFade (floor .55, never
    // invalidates at the painted edge). Other tracks keep legacy roadFade.
    const roadFade=isLooseSurface?currentSurface.assistFade:THREE.MathUtils.clamp((track.halfWidth-lateralDistance)/2,0,1);
    const backing=playerCar && vLong<0;
    const preBeta=bodySlip(speed,backing);
    const contact=barrierHit>0 || curbHit>0 || boundsHit>0;
    let driftIntentStep=null;
    if (!aiEnabled && driftHelp) {
      driftIntentStep=stepDriftIntent(driftAssist,{
        speed,forwardSpeed:vLong,beta:preBeta,yawRate,
        travelCurvature:speed>1 ? yawRate/speed : 0,
        grounded:!airborne,airborne,finished,
        roadFade,contact,
      },{throttle,brake,steer:steerInput,rawSteer:rawSteerInput,driftHeld:space,driftPressed,
        brakeEntryBuffer:sports ? .16 : undefined,bufferFreshPress:P.steerLag>0,steerLag:P.steerLag},dt);
    }
    const brakeKick=playerCar ? driftIntentStep?.acceptedBrakeEntry : assistBrakeDrift && !previousAssist;
    const driftKickAllowed=!dynamicCar || Boolean(driftHelp);
    if (driftKickAllowed && ((driftPressed && !retap) || brakeKick)) { driftEntryTimer=.3; driftImpulse=.38; }
    driftImpulse=Math.max(0,driftImpulse-dt);
    const handbrakeImpulse=driftImpulse>0 && (!dynamicCar || driftHelp) ? .55 : 0;
    const handbrakeAssist=assistBrakeDrift && (!dynamicCar || driftHelp) ? .35 : 0;
    const handbrakeTarget=Math.max(space && !retap ? 1 : 0, handbrakeAssist, handbrakeImpulse);
    previousSpace=space; previousAssist=assistBrakeDrift;
    const handbrakeOffRate=sports ? 4 : V.handbrakeOffRate;
    handbrakeBlend += (handbrakeTarget-handbrakeBlend)*(1-Math.exp(-(handbrakeTarget>handbrakeBlend ? 18 : handbrakeOffRate)*dt));
    driftIntent=driftIntentStep;
    const playerAssist=!aiEnabled && driftIntentStep ? driftIntentStep.weight*(sportAssist?.85:1) : 0;
    const suppressEntryImpulse=!aiEnabled && driftIntentStep && driftIntentStep.phase==='transition';
    const entryKickScale=dynamicCar
      ? (setup.aids.drift ? (!aiEnabled ? .35 : 1) : 0)
      : (expert ? 0 : !aiEnabled ? .35 : 1);
    if (backing) driftEntryTimer=0;
    if (!airborne && driftEntryTimer>0 && !suppressEntryImpulse && (!dynamicCar || driftHelp)) {
      yawRate += steerInput*THREE.MathUtils.clamp(speed/8,0,1)*P.entryKick*entryKickScale*dt;
      driftEntryTimer-=dt;
    } else if (dynamicCar && driftEntryTimer>0) driftEntryTimer=Math.max(0,driftEntryTimer-dt);
    offCourse=lateralDistance>track.halfWidth && speed>1;
    let gripScale, tractionScale;
    let surfaceRollingFactor=1, dynamicGrip=1;
    if (dynamicCar) {
      const factors=dynamics.surfaceFactors(physicsSetup,currentSurface);
      surfaceRollingFactor=factors.rolling*activeWeather.rolling;
      dynamicGrip=factors.grip*activeWeather.grip;
      if (isLooseSurface) dynamicGrip*=surfaceDig.gripScale;
      else if (offCourse) dynamicGrip*=track.style==='park' ? .96 : V.offCourseGrip;
      if (airborne) dynamicGrip=0;
      gripScale=1; tractionScale=1;
    } else {
      gripScale=(isLooseSurface ? currentSurface.grip*P.sandGrip*surfaceDig.gripScale : (offCourse ? (track.style==='park' ? .96 : V.offCourseGrip) : 1))*activeWeather.grip;
      tractionScale=(isLooseSurface ? currentSurface.traction*P.sandTraction*surfaceDig.tractionScale : 1)*activeWeather.traction;
    }
    let propulsion;
    let engineBrakeDemand=0;
    if (dynamicCar) {
      const engine=dynamics.engineStep(motor,physicsSetup,{
        dt, vLong, throttle, slideAngle, loose:isLooseSurface, airborne,
        reverse:reverseRequest, speeds:tires?.speeds, ai:aiEnabled,
      });
      propulsion=Math.max(0,Number(engine?.propulsion)||0)*activeWeather.traction;
      engineBrakeDemand=Math.max(0,Number(engine?.engineBrake)||0);
    } else {
      stepEngine(motor,dt,vLong,throttle,slideAngle,isLooseSurface,airborne,reverseRequest);
      propulsion=P.engineForce*motor.torque;
    }
    const roadFrame=track.frames?.[preSurface.index];
    // Let a dip load the tires and a crest unload them. Use the velocity
    // along the road, with a mild response away from the authored jumps.
    const along=roadFrame ? velocity.x*roadFrame.nz-velocity.y*roadFrame.nx : 0;
    const support=roadFrame ? V.g+THREE.MathUtils.clamp(.38*roadFrame.bendY*along*along,-1.5,1.1) : V.g;
    const travelDirection=speed>1 ? velocity.clone().normalize() : forward.clone();
    const travelNormal=new THREE.Vector2(travelDirection.y,-travelDirection.x);
    const stabilityOn=dynamicCar ? (aiEnabled || Boolean(physicsSetup.aids.stability)) : false;
    const counterOn=dynamicCar ? (aiEnabled || Boolean(physicsSetup.aids.counter)) : false;
    const driftDamping=P.yawDamping+(dynamicCar ? (stabilityOn?P.spinDamping:0) : P.spinDamping)
      *THREE.MathUtils.smoothstep(Math.abs(preBeta),.7,1.3);
    let driveForce=0, latAccelBase=0, yawAccel=0;
    let driveDirection, baseAccelX, baseAccelZ;
    if (dynamicCar) {
      // Four contact heights and the chassis use the previous tick's actual
      // delivered body acceleration; tires then receive the resulting loads.
      const {heights,wheelGrip}=sampleWheelHeights(simX,simZ,heading,P,physicsSetup,surfaceDig,isLooseSurface,offCourse,speed,airborne);
      if (!chassis) chassis=dynamics.createChassis();
      chassis=dynamics.stepChassis(chassis,physicsSetup,{
        dt,vLong,vLat,yawRate,
        ax:lastDeliveredAx, ay:lastDeliveredAy,
        support, heights, airborne, impact:(landingGrace>0 || elapsed<.5) ? 0 : landingImpact*.7,
      });
      landingImpact=0;
      if (!tires) tires=dynamics.createTires();
      let powerRequest=0, serviceBrake=0;
      if (aiEnabled) {
        if (throttle>0) powerRequest=throttle*propulsion;
        else if (throttle<0) {
          if (vLong>.5) serviceBrake=Math.min(1,-throttle);
          else powerRequest=throttle*P.reverseForce;
        }
      } else if (reverseRequest) {
        powerRequest=-P.reverseForce;
      } else {
        if (throttle>0) powerRequest=throttle*propulsion;
        serviceBrake=THREE.MathUtils.clamp(brake,0,1);
      }
      serviceBrake*=activeWeather.brake;
      const driftingAssist=Boolean(driftHelp && driftIntentStep && driftIntentStep.weight>0);
      tires=dynamics.stepTires(tires,physicsSetup,{
        dt,vLong,vLat,yawRate,steer:steerAngle,
        power:powerRequest, brake:serviceBrake,
        handbrake:THREE.MathUtils.clamp(handbrakeBlend,0,1),
        grip:dynamicGrip, wheelGrip, loads:chassis.loads, airborne,
        drifting:driftingAssist, engineBrake:engineBrakeDemand,
      });
      const totalLoad=chassis.loads[0]+chassis.loads[1]+chassis.loads[2]+chassis.loads[3];
      loadFrontShare=totalLoad>1e-9 ? (chassis.loads[0]+chassis.loads[1])/totalLoad : .5;
      loadRearShare=1-loadFrontShare;
      const tireForward=airborne ? 0 : Number(tires.forward)||0;
      const tireRight=airborne ? 0 : Number(tires.right)||0;
      const tireYaw=airborne ? 0 : Number(tires.yaw)||0;
      lastDeliveredAx=tireForward; lastDeliveredAy=tireRight;
      frontDrive=airborne ? 0 : Number(tires.frontDrive)||0;
      rearDrive=airborne ? 0 : Number(tires.rearDrive)||0;
      measuredAlphaFront=Number(tires.alphaFront)||0;
      measuredAlphaRear=Number(tires.alphaRear)||0;
      lastRearLatCapacity=Number(tires.rearCapacity)||0;
      const driftGrip=P.driftGrip;
      const gripAssist=(stabilityOn && !backing && slideAngle>.12 && speed>3
        ? -steerInput*driftGrip*(throttle>0?1:.55)*THREE.MathUtils.smoothstep(slideAngle,.12,.55) : 0)*(1-playerAssist);
      latAccelBase=tireRight+gripAssist;
      yawAccel=tireYaw;
      driveForce=tireForward;
      longAccel=tireForward;
      driveDirection=forward;
      baseAccelX=right.x*tireRight+forward.x*tireForward;
      baseAccelZ=right.y*tireRight+forward.y*tireForward;
    } else {
      if (aiEnabled) {
        if (throttle>0) driveForce=throttle*propulsion;
        else if (throttle<0) driveForce=vLong>.5 ? throttle*P.brakeForce : throttle*P.reverseForce;
      } else {
        if (throttle>0) driveForce=throttle*propulsion;
        if (brake>0) {
          if (reverseRequest) driveForce-=P.reverseForce;
          else if (vLong>.5) driveForce-=brake*P.brakeForce;
        }
      }
      driveForce*=tractionScale;
      const handbrakeDragScale=playerAssist>0 ? driftIntentStep.handbrakeDragScale : 1;
      if (handbrakeBlend>0) driveForce -= handbrakeBlend*P.handbrakeDrag*handbrakeDragScale*Math.sign(vLong || 1);
      longAccel=THREE.MathUtils.clamp(driveForce,-14,14);
      const loadFront=THREE.MathUtils.clamp(support*P.rearAxle/P.wheelbase-longAccel*P.cgHeight/P.wheelbase,.3,12);
      const loadRear=THREE.MathUtils.clamp(support*P.frontAxle/P.wheelbase+longAccel*P.cgHeight/P.wheelbase,.3,12);
      // Gentle steering keeps a broad slide; into-slide steering restores bite.
      const playerTyreScale=1-playerAssist*(1-DRIFT_TUNING.tyreScaleNeutral)*(1-Math.max(0,steerInput*driftAssist.side));
      const frontCapacity=P.muFront*loadFront*gripScale*playerTyreScale;
      const handbrakeGrip=playerAssist>0 ? driftIntentStep.handbrakeGrip : P.handbrakeGrip;
      let rearCapacity=P.muRear*loadRear*gripScale*playerTyreScale*(1-(1-handbrakeGrip)*handbrakeBlend);
      // Player-only combined longitudinal/lateral friction circle at the rear:
      // longitudinal demand consumes lateral capacity, strongly at full power
      // (util .92 -> 39% lateral left) and negligibly at light throttle, so
      // throttle materially varies rear slip. AI input path is untouched.
      // Lift (intent.liftRecovery) progressively restores rear capacity.
      const rearThrottleUtil=!aiEnabled&&playerAssist>0 ? THREE.MathUtils.clamp(throttle,0,1)*.92 : 0;
      if(playerAssist>0) rearCapacity*=1+(driftIntentStep?.liftRecovery||0)*1.2;
      lastRearLatCapacity=rearCapacity;
      let frontLatCapacity, rearLatCapacity;
      if (sports) {
        // Propulsion follows the differential. Service brakes are front-biased,
        // while the handbrake affects the rear axle alone.
        const service=vLong>.5 ? (aiEnabled?Math.max(0,-throttle):brake)*P.brakeForce*tractionScale : 0;
        const handDrag=handbrakeBlend*P.handbrakeDrag*handbrakeDragScale*Math.sign(vLong || 1);
        const power=driveForce+service+handDrag;
        const transfer=THREE.MathUtils.clamp(Math.abs(latAccel)*P.cgHeight/(V.g*.8),0,1);
        const front=axleBudget(frontCapacity,power*P.frontPower-service*.65,transfer);
        const rear=axleBudget(rearCapacity,power*(1-P.frontPower)-service*.35-handDrag,transfer);
        // A centre differential can send unused drive torque to the axle
        // with reserve grip, without moving brake or handbrake demand.
        if (P.frontPower>0 && P.frontPower<1 && power>0 && !service && !handDrag) {
          const spare=Math.max(0,power-front.longitudinal-rear.longitudinal);
          if (spare>0) {
            if (front.longitudinal<power*P.frontPower)
              Object.assign(rear,axleBudget(rearCapacity,rear.longitudinal+spare,transfer));
            else Object.assign(front,axleBudget(frontCapacity,front.longitudinal+spare,transfer));
          }
        }
        frontDrive=front.longitudinal;
        rearDrive=rear.longitudinal;
        driveForce=frontDrive+rearDrive;
        longAccel=driveForce;
        frontLatCapacity=front.lateral;
        rearLatCapacity=rear.lateral;
      } else {
        const frontBrake=aiEnabled ? Math.max(0,-throttle)*P.brakeForce*.45 : (reverseRequest ? 0 : brake*P.brakeForce*.45);
        const fxFront=THREE.MathUtils.clamp(frontBrake,-frontCapacity,frontCapacity);
        const fxRear=THREE.MathUtils.clamp(driveForce,-rearCapacity*.75,rearCapacity*.75);
        frontLatCapacity=Math.sqrt(Math.max(0,frontCapacity**2-fxFront**2));
        rearLatCapacity=Math.sqrt(Math.max(0,rearCapacity**2-fxRear**2))
          *Math.sqrt(Math.max(.05,1-rearThrottleUtil*rearThrottleUtil));
      }
      lastRearLatCapacity=rearLatCapacity;
      const slipFront=vLat-yawRate*P.frontAxle+vLong*Math.tan(steerAngle);
      const slipRear=vLat+yawRate*P.rearAxle;
      const denominator=Math.max(1,Math.abs(vLong));
      const wheel=P.wheelForces && frontWheelResponse(vLong,vLat-yawRate*P.frontAxle,steerAngle,
        frontDrive,frontLatCapacity,P.peakFront,P.slideRatio);
      if (wheel) longAccel=driveForce=wheel.forward+rearDrive;
      const alphaFront=wheel ? wheel.alpha : Math.atan2(slipFront,denominator);
      const alphaRear=Math.atan2(slipRear,denominator);
      measuredAlphaFront=alphaFront; measuredAlphaRear=alphaRear; loadFrontShare=loadFront/(loadFront+loadRear); loadRearShare=1-loadFrontShare;
      const forceFront=wheel ? wheel.right : -tyreCurve(alphaFront,frontLatCapacity,P.peakFront,P.slideRatio);
      const forceRear=-tyreCurve(alphaRear,rearLatCapacity,P.peakRear,P.slideRatio);
      const driftGrip=P.driftGrip;
      const gripAssist=(!backing && slideAngle>.12 && speed>3 ? -steerInput*driftGrip*(throttle>0?1:.55)*THREE.MathUtils.smoothstep(slideAngle,.12,.55) : 0)*(1-playerAssist);
      latAccelBase=forceFront+forceRear+gripAssist;
      yawAccel=(-forceFront*P.frontAxle+forceRear*P.rearAxle)/P.yawInertia;
      driveDirection=forward.clone().lerp(travelDirection,DRIFT_TUNING.engineTravelBlend*playerAssist).normalize();
      baseAccelX=right.x*latAccelBase+driveDirection.x*driveForce;
      baseAccelZ=right.y*latAccelBase+driveDirection.y*driveForce;
    }
    driftForces=driftIntentStep ? computeDriftAssist(driftIntentStep,{
      speed,beta:preBeta,yawRate,steer:steerInput,throttle,brake,
      boost:boostHeld && (!dynamicCar || momentumOn),contact,
      yawLoss:yawRate*driftDamping,
      forwardSpeed:vLong,airborne,roadFade,assistScale:isLooseSurface?currentSurface.assistScale:1,
    },{
      yawAccel, normalAccel:baseAccelX*travelNormal.x+baseAccelZ*travelNormal.y,
      travelAccel:baseAccelX*travelDirection.x+baseAccelZ*travelDirection.y,
    }) : null;
    // Momentum aid owns every artificial speed bonus, including drift
    // speed support and Shift boost; the angle controller stays independent.
    if (dynamicCar && driftForces && !momentumOn) {
      driftForces={...driftForces,tangentAccel:0,boostAccel:0};
    }
    if (airborne) {
      driveForce=latAccelBase=yawAccel=frontDrive=rearDrive=0;
      if (dynamicCar) { lastDeliveredAx=0; lastDeliveredAy=0; }
    } else if (speed>.6 || throttle>0) {
      if (roadFrame) {
        // Downhill gravity acts in world space, including in a slide.
        const {nx,nz,grade,slope}=roadFrame;
        const dv=V.g*dt/(1+grade*grade+slope*slope);
        velocity.x+=dv*(slope*nx-.8*grade*nz);
        velocity.y+=dv*(slope*nz+.8*grade*nx);
      } else driveForce-=V.g*Math.sin(groundPitch)*.8;
    }
    velocity.addScaledVector(right,latAccelBase*dt);
    if (driftForces && driftForces.normalAccel!==0) velocity.addScaledVector(travelNormal,driftForces.normalAccel*dt);
    signedSlide=bodySlip(speed,backing);
    slideAngle=Math.abs(signedSlide);
    const countersteering=!backing && steerInput*signedSlide<0 && speed>2;
    const counterAmount=countersteering ? Math.min(1,Math.abs(steerInput)*THREE.MathUtils.smoothstep(slideAngle,.12,.6)) : 0;
    const counterFactor=dynamicCar ? (counterOn?1:0) : (expert?0:1);
    yawAccel -= counterFactor*signedSlide*P.counterAssist*counterAmount*(1-playerAssist);
    const driftBuildOn=dynamicCar ? Boolean(driftHelp) : !expert;
    if (!backing && driftBuildOn && handbrakeBlend>.25 && throttle>0 && speed>4 && !countersteering) {
      const direction=Math.sign(signedSlide)||Math.sign(steerInput);
      if (slideAngle<V.driftTarget) yawAccel += direction*P.driftBuild*(1-slideAngle/V.driftTarget)*(1-playerAssist);
      else if (slideAngle>V.driftTarget+.12) yawAccel -= direction*P.slideDamping*THREE.MathUtils.smoothstep(slideAngle,V.driftTarget+.12,1.2)*(1-playerAssist);
    }
    if (!backing) {
      const slideDampingScale=dynamicCar ? (stabilityOn?1:0) : 1;
      if (slideDampingScale) yawAccel -= signedSlide*P.slideDamping*THREE.MathUtils.smoothstep(slideAngle,.6,1.2)*(1-playerAssist);
      if (slideDampingScale && slideAngle>.95) yawAccel -= signedSlide*P.highSlideDamping*THREE.MathUtils.smoothstep(slideAngle,.95,1.45)*(1-playerAssist);
    }
    if (driftForces && driftForces.yawAccel!==0) yawAccel += driftForces.yawAccel;
    // Dynamic weight-transfer yaw inertia (player only): under power the RV's
    // effective yaw inertia grows, giving controlled pendulum lag while the
    // entry kick/countersteer path keeps entry approachable. AI untouched.
    if (!aiEnabled && playerAssist>0) yawAccel/=1+.18*playerAssist*THREE.MathUtils.clamp(throttle,0,1);
    const stabilityStabilizer=dynamicCar ? (stabilityOn && !aiEnabled) : (sportAssist && !aiEnabled);
    if (stabilityStabilizer && !airborne && vLong>6 && !space &&
        driftAssist.phase==='grip' && handbrakeBlend<.1) {
      // Dampen only yaw growing faster than the path turns. A correcting
      // driver can unwind the car without fighting a return-to-centre force.
      const pathRate=(baseAccelX*travelNormal.x+baseAccelZ*travelNormal.y)/speed;
      const growth=yawRate-pathRate;
      const gain=THREE.MathUtils.smoothstep(slideAngle,.06,.24)*
        THREE.MathUtils.smoothstep(vLong,6,15)*(1-THREE.MathUtils.smoothstep(handbrakeBlend,0,.1));
      if (growth*signedSlide>0) yawAccel-=growth*11*gain;
      if (!driftHelp) yawAccel-=signedSlide*1.6*THREE.MathUtils.smoothstep(slideAngle,.1,.55);
    }
    if (!airborne) yawRate += yawAccel*dt;
    const spinDamping=dynamicCar ? (stabilityOn?P.spinDamping:0) : P.spinDamping;
    yawRate *= Math.exp(-(P.yawDamping+spinDamping*THREE.MathUtils.smoothstep(slideAngle,.7,1.3))*dt);
    const transitionLimit=!aiEnabled && driftIntentStep?.phase==='transition'
      ? DRIFT_TUNING.transitionYawRateLimit : THREE.MathUtils.lerp(2.1,1.3,THREE.MathUtils.smoothstep(slideAngle,.7,1.3));
    const yawLimit=dynamicCar ? (stabilityOn ? transitionLimit : 12) : transitionLimit;
    yawRate=THREE.MathUtils.clamp(yawRate,-yawLimit,yawLimit);
    velocity.addScaledVector(driveDirection,driveForce*dt);
    let rolling;
    if (dynamicCar) {
      const looseDrag=isLooseSurface ? currentSurface.rolling*surfaceRollingFactor+surfaceDig.dragExtra : 0;
      const offRoadDrag=!isLooseSurface && offCourse ? (track.style==='park' ? .12 : V.offCourseDrag) : 0;
      rolling=airborne ? 0 : P.rolling+looseDrag+offRoadDrag;
    } else {
      const offCourseDrag=isLooseSurface ? currentSurface.rolling*P.sandRolling+surfaceDig.dragExtra : (track.style==='park' ? .12 : V.offCourseDrag);
      const inflight=airborne && Boolean(roadFrame);
      rolling=inflight ? 0 : P.rolling+((isLooseSurface||offCourse)?offCourseDrag:0);
    }
    const inFlight=airborne && Boolean(roadFrame);
    const dragCoefficient=dynamicCar ? setup.drag : P.drag;
    velocity.multiplyScalar(Math.exp(-(dragCoefficient*velocity.length()+rolling)*dt));
    if (!dynamicCar) {
      // Player-only extra scrub grows with slide angle, so extreme sideways
      // holds bleed speed that shallow efficient angles keep. AI uses P.scrub.
      const playerScrub=playerAssist*(sports?1:.62)*DRIFT_TUNING.extremeScrub*THREE.MathUtils.smoothstep(slideAngle,.5,1.15);
      if (!inFlight) velocity.multiplyScalar(Math.exp(-(P.scrub*Math.abs(Math.sin(signedSlide))+playerScrub*Math.abs(Math.sin(signedSlide)))*dt));
    }
    // Arcade speed retention: throttle offsets the worst scrub while the RV
    // is sideways. This acts along travel, never rotates the path. The player
    // assist supplies its own speed support, so the generic bonus fades out.
    const momentumRetention=dynamicCar ? momentumOn : !expert;
    if (!backing && !airborne && momentumRetention && throttle>0 && speed>2 && slideAngle>.12) {
      velocity.addScaledVector(velocity.clone().normalize(),(sports ? 1.5*throttle : 4)*THREE.MathUtils.smoothstep(slideAngle,.12,.9)*(1-playerAssist)*dt);
    }
    const driftMomentum=dynamicCar ? momentumOn : true;
    if (driftMomentum && driftForces && driftForces.tangentAccel>0) velocity.addScaledVector(travelDirection,driftForces.tangentAccel*dt);
    if (driftMomentum && driftForces && driftForces.boostAccel>0) velocity.addScaledVector(travelDirection,driftForces.boostAccel*dt);
    if (dynamicCar) {
      if (velocity.length()>150) velocity.setLength(150);
    } else if (velocity.length()>P.hardMaxSpeed) velocity.setLength(P.hardMaxSpeed);
    if (vLong<-P.maxReverse) velocity.addScaledVector(forward,(-P.maxReverse-vLong)*Math.min(1,dt*4));
    heading=wrapAngle(heading+yawRate*dt);
    if (track.pass && preSurface.index===0) {
      // Ease reverse speed to zero 14 m back on the 24 m summit apron.
      const {nx,nz}=trackFrame(0);
      const along=(simX-points[0].x)*nz-(simZ-points[0].y)*nx;
      const speedAlong=velocity.x*nz-velocity.y*nx;
      const correction=Math.max(0,-2*Math.max(0,14+along)-speedAlong);
      velocity.x+=nz*correction;
      velocity.y-=nx*correction;
    }
    const nextX=car.position.x+velocity.x*dt, nextZ=car.position.z+velocity.y*dt;
    const boundX=track.bounds?.x ?? V.lotX, boundZ=track.bounds?.z ?? V.lotZ;
    const offsets=footprintOffsets(heading);
    const minX=Math.min(...offsets.map(p=>p.x)), maxX=Math.max(...offsets.map(p=>p.x));
    const minZ=Math.min(...offsets.map(p=>p.z)), maxZ=Math.max(...offsets.map(p=>p.z));
    const lowX=-boundX-minX, highX=boundX-maxX, lowZ=-boundZ-minZ, highZ=boundZ-maxZ;
    car.position.x=THREE.MathUtils.clamp(nextX,lowX,highX);
    car.position.z=THREE.MathUtils.clamp(nextZ,lowZ,highZ);
    let wallImpactSpeed=0, boundsContactStep=false;
    if (nextX<lowX || nextX>highX) {
      if ((nextX<lowX && velocity.x<0) || (nextX>highX && velocity.x>0)) {
        wallImpactSpeed=Math.max(wallImpactSpeed,Math.abs(velocity.x));
        velocity.x*=-.35;
      }
      boundsHit=.2; contactThisStep=true; boundsContactStep=true;
    }
    if (nextZ<lowZ || nextZ>highZ) {
      if ((nextZ<lowZ && velocity.y<0) || (nextZ>highZ && velocity.y>0)) {
        wallImpactSpeed=Math.max(wallImpactSpeed,Math.abs(velocity.y));
        velocity.y*=-.35;
      }
      boundsHit=.2; contactThisStep=true; boundsContactStep=true;
    }
    boundsHit=Math.max(0,boundsHit-dt);
    let rivalContactStep=false;
    if (started && !finished && rivals) {
      const beforeVx=velocity.x, beforeVz=velocity.y;
      rivalContactStep=Boolean(rivals.step(dt,car.position,velocity,heading,Boolean(track.frames && airborne)));
      if (rivalContactStep) {
        contactThisStep=true;
        const impulse=Math.hypot(velocity.x-beforeVx,velocity.y-beforeVz);
        if (!rivalContactLatch && impulse>.4) fireRoadSound('opponent',(impulse+.5)/5,.22);
      }
    }
    rivalContactLatch=rivalContactStep;
    let surface=nearestSegmentNear(car.position.x,car.position.z);
    let barrierContactStep=false;
    const courseWall=track.wall!=null && surface.distance>track.wall-4;
    if ((track.style==='akina' || courseWall) && (!airborne || track.frames)) {
      // Check the pickup's rotated corners against the actual rail inner face.
      // Keep the established contact margin for vehicles with no custom shape.
      const limit=courseWall ? track.wall : collisionFootprint ? track.halfWidth+.14 : track.halfWidth-.8;
      let corners=offsets;
      if(courseWall && !collisionFootprint) {
        const bounds=vehicleModels.get(selectedVehicle)?.userData.bounds;
        const xs=bounds ? [bounds.min[0],bounds.max[0]] : [-2,2];
        const width=bounds ? bounds.max[2]*.92 : 1;
        const c=Math.cos(heading),s=Math.sin(heading);
        corners=xs.flatMap(x=>[-width,width].map(z=>({x:x*c+z*s,z:-x*s+z*c})));
      }
      for (let pass=0;pass<3;pass++) {
        let hit=null, penetration=0;
        for (const offset of corners) {
          const candidate=nearestSegmentNear(car.position.x+offset.x,car.position.z+offset.z);
          const depth=Math.abs(candidate.lateral)-limit;
          if (depth>penetration) { penetration=depth; hit=candidate; }
        }
        if (!hit) break;
        const side=Math.sign(hit.lateral);
        car.position.x-=hit.normalX*penetration*side;
        car.position.z-=hit.normalZ*penetration*side;
        const outwardSpeed=(velocity.x*hit.normalX+velocity.y*hit.normalZ)*side;
        if (outwardSpeed>0) {
          wallImpactSpeed=Math.max(wallImpactSpeed,outwardSpeed);
          velocity.x-=hit.normalX*side*outwardSpeed*1.08;
          velocity.y-=hit.normalZ*side*outwardSpeed*1.08;
          velocity.multiplyScalar(courseWall ? Math.exp(-.85*dt) : .94);
        }
        barrierContactStep=true; contactThisStep=true;
        if (!barrierContact) { barrierContact=true; trialRailEvents++; }
        barrierHit=.35;
      }
      if (barrierContactStep) {
        surface=nearestSegmentNear(car.position.x,car.position.z);
        offCourse=Math.abs(surface.lateral)>track.halfWidth && velocity.length()>1;
      }
    }
    if (!barrierContactStep) barrierContact=false;
    if (barrierContactStep || boundsContactStep) {
      if (!wallContactLatch && wallImpactSpeed>2.5) fireRoadSound('wall',(wallImpactSpeed-.8)/8,.28);
      wallContactLatch=true;
    } else wallContactLatch=false;
    if (options.learning && barrierContactStep) trialRail+=dt;
    barrierHit=Math.max(0,barrierHit-dt);
    let curbContactStep=false;
    if (track.style==='park' && !airborne && velocity.length()>2) {
      const touchesCurb=offsets.some(offset=>{
        const sample=collisionFootprint ? nearestSegment(car.position.x+offset.x,car.position.z+offset.z) : surface;
        const fraction=sample.index/segments;
        const zone=(track.curbs || []).find(zone=>fraction>=zone.start && fraction<=zone.end && Math.sign(sample.lateral)===zone.side);
        return zone && Math.abs(sample.lateral)>track.halfWidth-(collisionFootprint ? .05 : .95);
      });
      if (touchesCurb) {
        curbContactStep=true;
        const curbSpeed=velocity.length();
        if (!curbContactLatch && curbSpeed>3.5) fireRoadSound('curb',(curbSpeed-2)/10,.15);
        curbHit=.12; contactThisStep=true;
        velocity.multiplyScalar(Math.exp(-.35*dt));
      }
    }
    curbContactLatch=curbContactStep;
    curbHit=Math.max(0,curbHit-dt);
    if (contactThisStep && !contactLatch) contactCount++;
    contactLatch=contactThisStep;
    const previousRouteIndex=lastRouteIndex;
    lastRouteIndex=surface.index;
    if (!raceEvent && !finished) rivals?.updateRank(surface.index,surface.s);
    const progress=(surface.index+surface.s)/segments;
    const onRoad=surface.distance<=track.halfWidth;
    if (!raceEvent || eventMode==='race') {
      raceSession.step(dt,progress,onRoad || (track.id!=='outback' && surface.distance<=track.halfWidth+(track.shoulder ?? 0)),
        velocity.length(),slideAngle,contactThisStep || airborne,aiEnabled || eventUsedAI,
        {x:car.position.x,y:carY,z:car.position.z,heading});
    }
    let groundHeight=surfaceHeightAt(car.position.x,car.position.z,surface);
    // Reject single-step height teleports when the contact point crosses a
    // shoulder/apron or segment seam; they would fake a fall and a landing bang.
    if (!airborne) {
      const maxStep=Math.max(.25,speed*dt*.9);
      groundHeight=previousGroundHeight+THREE.MathUtils.clamp(groundHeight-previousGroundHeight,-maxStep,maxStep);
    }
    previousGroundHeight=groundHeight;
    let crossedFinish=false;
    if (!track.closed && !track.endless && !finished) {
      const finishPoint=points[track.finishIndex];
      const finishDistance=Math.hypot(car.position.x-finishPoint.x,car.position.z-finishPoint.y);
      const acrossLine=track.pass ? surface.index>=track.finishIndex-2
        : (surface.index>=segments-3 && surface.s>.5) || finishDistance<track.halfWidth+.8;
      crossedFinish=acrossLine;
      if (acrossLine && !raceEvent) {
        finished=true; finishTime=elapsed;
        raceSession.finish({x:car.position.x,y:carY,z:car.position.z,heading},aiEnabled);
        bestFinishTimes[track.id]=Math.min(bestFinishTimes[track.id] ?? Infinity,finishTime);
        aiKeys.clear();
        muteDrivingAudio();
        resetRoadSoundState();
        rebaseFireState(Boolean(audio?.updateMotor?.reset));
      }
    }
    jumpCooldown=Math.max(0,jumpCooldown-dt);
    if (!airborne && track.ramps && jumpCooldown<=0 && !offCourse) {
      const along=velocity.x*surface.normalZ-velocity.y*surface.normalX;
      if (along>10 && track.ramps.some(i=>previousRouteIndex<i && surface.index>=i && surface.index-previousRouteIndex<5)) {
        airborne=true; carY=groundHeight;
        verticalVelocity=Math.min(7.7,along*.235);
        jumpCooldown=1.8;
      }
    }
    if (!airborne && !track.ramps && track.jump && jumpCooldown<=0 && velocity.length()>track.jump.minSpeed && !offCourse) {
      const routeDelta=(surface.index-previousRouteIndex+segments)%segments;
      const lipDelta=(track.jumpIndex-previousRouteIndex+segments)%segments;
      const forwardCrossing=routeDelta>0 && routeDelta<segments/2 && lipDelta>0 && lipDelta<=routeDelta;
      if (forwardCrossing) {
        airborne=true; verticalVelocity=track.jump.launch; jumpCooldown=2.2;
      }
    }
    if (landingGrace>0) {
      // Pin to ground during startup/transition grace; no false drop or bang.
      carY=groundHeight; verticalVelocity=0; airborne=false;
    } else if (!airborne) {
      if (carY>groundHeight+.32) { airborne=true; verticalVelocity=0; }
      else carY=groundHeight;
    }
    if (airborne) {
      verticalVelocity-=V.g*dt;
      carY+=verticalVelocity*dt;
      if (carY<=groundHeight && (roadFrame || verticalVelocity<=0)) {
        let landingClosing=0;
        if (dynamicCar) {
          // Ground-relative closing speed: terrainClimb (downhill negative)
          // minus body vertical velocity (downward negative), so descending
          // ground absorbs part of the approach.
          const previousGround=surfaceHeightAt(previousX,previousZ,preSurface);
          const terrainClimb=THREE.MathUtils.clamp((groundHeight-previousGround)/Math.max(dt,1e-4),-4,4);
          landingImpact=THREE.MathUtils.clamp(terrainClimb-verticalVelocity,0,12);
          landingClosing=landingImpact;
        } else landingClosing=Math.max(0,-verticalVelocity);
        if (landingClosing>4.2 && elapsed>.5) fireRoadSound('landing',(landingClosing-2)/9,.18);
        carY=groundHeight; verticalVelocity=0; airborne=false;
      }
    }
    car.position.y=carY;
    groundPitch=airborne ? 0 : surfacePitchAt(car.position.x,car.position.z,new THREE.Vector2(Math.cos(heading),-Math.sin(heading)));
    if (roadFrame) {
      const {x,z}=car.position, dx=Math.sin(heading)*.85, dz=Math.cos(heading)*.85;
      const bank=airborne ? 0 : Math.atan2(surfaceHeightAt(x-dx,z-dz)-surfaceHeightAt(x+dx,z+dz),1.7);
      groundBank+=(bank-groundBank)*(1-Math.exp(-dt/.055));
    }
    const movingBack=playerCar && velocity.x*Math.cos(heading)-velocity.y*Math.sin(heading)<0;
    signedSlide=bodySlip(velocity.length(),movingBack);
    slideAngle=Math.abs(signedSlide);
    drifting=!movingBack && velocity.length()>2.5 && slideAngle>.12;
    const was=wasDrifting;
    driftPeak=Math.max(driftPeak,slideAngle);
    const suppressExitBoost=(!aiEnabled && driftAssist.exitBoostSuppressed) || (dynamicCar && !momentumOn);
    if (!movingBack && was && !drifting && throttle>0 && driftPeak>.2 && driftExitCooldown<=0 && !suppressExitBoost) {
      velocity.addScaledVector(forward,P.exitBoost);
      driftExitCooldown=P.exitBoostCooldown;
    }
    if (!drifting) driftPeak=0;
    wasDrifting=drifting;
    driftExitCooldown=Math.max(0,driftExitCooldown-dt);
    latAccel=latAccelBase+(driftForces?.normalAccel || 0);
    car.rotation.y=heading;
    simX=car.position.x; simZ=car.position.z; simY=carY;
    if (raceEvent && raceEvent.step({
      dt,progress,onRoad,speed:velocity.length(),slide:slideAngle,signedSlide,contact:contactThisStep,airborne,
      forwardSpeed:velocity.x*Math.cos(heading)-velocity.y*Math.sin(heading),
      ai:aiEnabled,finished:crossedFinish,
      standings(rejectedLaps) {
        rivals?.updateRank(surface.index,surface.s,rejectedLaps);
        return rivals?.standings();
      },
    })) {
      finished=true;
      finishTime=elapsed;
      if (!track.closed) raceSession.finish({x:car.position.x,y:carY,z:car.position.z,heading},aiEnabled || eventUsedAI);
      aiKeys.clear();
      if (track.closed) {
        velocity.set(0,0);
        lastThrottle=lastThrottleInput=lastBrake=lastSteerInput=0;
        motor=engineState(selectedVehicle,activeHandling.topSpeedKmh);
        if (dynamicCar) dynamics.configureMotor(motor,setup);
      }
      muteDrivingAudio();
      resetRoadSoundState();
      rebaseFireState(Boolean(audio?.updateMotor?.reset));
    }
    feedbackState=presentationFeedback({alphaRear:measuredAlphaRear,alphaFront:measuredAlphaFront,speed:velocity.length(),airborne,contact:!airborne,surface:currentSurface,dig:sandDig});
    if (feedbackState.active && feedbackState.level>.12) {
      smokeTimer-=dt;
      if (smokeTimer<=0) { puff(feedbackState); smokeTimer=.09/Math.max(.35,feedbackState.level); }
      if (!airborne) addSkid(feedbackState);
      else { skidLastSurface=''; skidLast[0].set(0,0,0); skidLast[1].set(0,0,0); }
    } else { smokeTimer=0; skidLastSurface=''; skidLast[0].set(0,0,0); skidLast[1].set(0,0,0); }
    reportPhysicsStep();
  }
  function reportPhysicsStep() {
    options.onPhysicsStep?.({
      elapsed, x:simX, z:simZ, y:carY, heading, speed:velocity.length(),
      vLong:velocity.dot(new THREE.Vector2(Math.cos(heading),-Math.sin(heading))),
      beta:signedSlide, slideAngle, yawRate, airborne, offCourse, finished,
      contact:contactThisStep, barrierHit, curbHit, boundsHit,
      resetCount, contactCount,
    });
  }
  function update(now) {
    if (paused) return;
    pollGamepad();
    const steer=padSteer, throttle=padThrottle, brake=padBrake, drift=padDrift, boost=padBoost;
    const frameDt=previous===null ? 0 : Math.min((now-previous)/1000,MAX_FRAME_SECONDS);
    previous=now;
    if (frameDt<=0) { updateVisuals(0); return; }
    accumulator+=frameDt;
    let steps=0;
    while (accumulator>=V.fixedStep && steps<MAX_FIXED_STEPS) {
      // Sample at this step's end, including any fraction carried from the
      // previous render. After a stall only the newest 100 ms are simulated.
      const stepEnd=now-(accumulator-V.fixedStep)*1000;
      while (pendingInputs.length && pendingInputs[0].timeStamp<=stepEnd+1e-6) {
        const {key,value}=pendingInputs.shift();
        applyInput(key,value);
      }
      // Recombine with the once-per-frame pad sample, including releases.
      padSteer=touchInput.steer ? -touchInput.steer : steer;
      padThrottle=touchInput.throttle ? Math.max(throttle,touchInput.throttle) : throttle;
      padBrake=touchInput.brake ? Math.max(brake,touchInput.brake) : brake;
      padDrift=drift || !!touchInput.handbrake;
      padBoost=boost || !!touchInput.boost;
      simulate(V.fixedStep);
      accumulator-=V.fixedStep; steps++;
    }
    // The step budget covers the full frame clamp; any remainder at the cap
    // is float error, not deferred gameplay. Drop whole-step residue so the
    // accumulator cannot bank a later catch-up burst.
    // The endless track keeps a fixed-size window around the car: append new
    // switchbacks ahead, then drop the same count behind. Rebuild the visuals
    // once per slide so the discarded road disappears from the world too.
    if (track.endless && lastRouteIndex>ENDLESS.trimAt) {
      let trimmed=0;
      while (lastRouteIndex>ENDLESS.trimAt) {
        const count=Math.min(ENDLESS.trimCount,lastRouteIndex);
        if (!count) break;
        trimEndlessWindow(track,count);
        lastRouteIndex-=count;
        pathIndex=Math.max(0,pathIndex-count);
        trimmed+=count;
        endlessTrims++;
      }
      if (trimmed) {
        disposeTrackVisuals();
        buildTrackVisuals();
      }
    }
    if (accumulator>=V.fixedStep) accumulator%=V.fixedStep;
    updateVisuals(frameDt);
  }
  let soloLineRenderer=null;
  function updateVisuals(dt) {
    const assisted=driftAssistEnabled();
    if (tach?.querySelector) {
      tach.querySelector('b').textContent=motor.gear<0 ? 'R' : motor.gear;
      tach.querySelector('span').textContent=Math.round(motor.rpm/10)*10+' RPM';
      tach.style.setProperty('--rev',Math.min(1,motor.rpm/motor.limit));
      tach.classList.toggle('redline',motor.rpm>motor.limit*.9);
    }
    if (boostGauge?.style) {
      const turbo=['turbo4','turbo6','turbo8'].includes(motor.family);
      if (boostGauge.hidden===turbo) boostGauge.hidden=!turbo;
      if (turbo) {
        const fx=motor.fx||{};
        const boost=Number.isFinite(fx.boost)?fx.boost:0;
        const psi=Number.isFinite(fx.boostPsi)?fx.boostPsi:-8.5;
        const maxPsi=Number.isFinite(fx.maxBoostPsi)&&fx.maxBoostPsi>0?fx.maxBoostPsi:18;
        const span=maxPsi+10, frac=Math.max(0,Math.min(1,(psi+10)/span));
        boostGauge.style.setProperty('--boost',frac.toFixed(3));
        boostGauge.style.setProperty('--zero',(10/span).toFixed(3));
        boostGauge.classList.toggle('has-boost',psi>1);
        boostGauge.classList.toggle('is-spooling',boost>.06&&boost<.93&&(motor.load||0)>.25);
        boostGauge.classList.toggle('is-als',(fx.antiLag||0)>.08);
        const psiText=(psi>=0?'+':'')+psi.toFixed(1);
        if (boostPsiEl&&boostPsiEl.textContent!==psiText) boostPsiEl.textContent=psiText;
        const state=(fx.antiLag||0)>.08 ? 'ANTI-LAG'
          : (motor.load||0)<.18 && boost>.25 ? 'BLOW-OFF'
          : boost>.93 ? 'FULL BOOST' : boost>.06 ? 'SPOOLING' : 'VACUUM';
        if (boostStateEl&&boostStateEl.textContent!==state) boostStateEl.textContent=state;
        const maxText='+'+Math.round(maxPsi);
        if (boostMaxEl&&boostMaxEl.textContent!==maxText) boostMaxEl.textContent=maxText;
      }
    }
    raceSession.render(currentSurface,yawRate,steerAngle,aiEnabled,raceEvent?.snapshot());
    updateGhostVisual();
    const alpha=THREE.MathUtils.clamp(accumulator/V.fixedStep,0,1);
    rivals?.interpolate(started && !finished ? alpha : 1);
    car.position.set(previousX+(simX-previousX)*alpha,previousY+(simY-previousY)*alpha,previousZ+(simZ-previousZ)*alpha);
    car.rotation.y=previousHeading+wrapAngle(heading-previousHeading)*alpha;
    if (track.endless) ground.position.set(car.position.x,car.position.y-180,car.position.z);
    const soloLineOn=Boolean(options.soloLineEnabled && options.createSoloLine && raceEvent &&
      eventMode==='race' && !eventRivals && !finished);
    const near=track.elevated || soloLineOn ? nearestSegmentNear(car.position.x,car.position.z) : undefined;
    const shadowGround=surfaceHeightAt(car.position.x,car.position.z,near);
    if (soloLineOn) {
      if (!soloLineRenderer) soloLineRenderer=options.createSoloLine(scene);
      if (aiOrigin!==points[0] || aiProfile!==activeHandling) prepareDriver(activeHandling);
      // Match the shared envelope's geared top-speed cap so Solo advice does
      // not flag an unattainable straight as a corner target.
      let soloProfile=activeHandling;
      if (dynamics && setup && (setup.P===activeHandling || setup.id===selectedVehicle)) {
        const gears=setup.tune?.gears;
        const topGear=Array.isArray(gears) && gears.length ? gears[gears.length-1] : 1;
        const finalDrive=Number.isFinite(setup.tune?.finalDrive) ? setup.tune.finalDrive : 1;
        const gearedTop=activeHandling.topSpeedKmh/3.6/Math.max(1,topGear*finalDrive);
        soloProfile={...activeHandling,topSpeedKmh:Math.min(activeHandling.topSpeedKmh,gearedTop*3.6)};
      }
      const cue=soloLineRenderer.update(track,aiLine,near,velocity.length(),soloProfile);
      options.soloLineCue?.(cue);
    } else {
      soloLineRenderer?.hide();
      options.soloLineCue?.(null);
    }
    const altitude=Math.max(0,car.position.y-shadowGround);
    const showShadow=airborne || altitude>.25;
    shadowGroup.visible=showShadow;
    if (showShadow) {
      const spread=1+Math.min(altitude*.12,.55);
      shadowGroup.position.set(car.position.x,shadowGround+.04,car.position.z);
      shadowGroup.rotation.y=car.rotation.y;
      shadowMesh.scale.set(2.2*spread,1.15*spread,1);
      shadowMesh.material.opacity=Math.min(.42,.18+altitude*.06);
    } else {
      shadowMesh.material.opacity=0;
    }
    for (const wheel of frontWheels) wheel.rotation.y += (steerAngle*.9-wheel.rotation.y)*(1-Math.exp(-12*dt));
    const input=aiEnabled ? aiKeys : keys;
    indicators.w.classList.toggle('active',input.has('w') || input.has('arrowup') || padThrottle>.2);
    indicators.s.classList.toggle('active',input.has('s') || input.has('arrowdown') || padBrake>.2);
    indicators.a.classList.toggle('active',input.has('a') || input.has('arrowleft') || padSteer>.2);
    indicators.d.classList.toggle('active',input.has('d') || input.has('arrowright') || padSteer<-.2);
    indicators.space.classList.toggle('active',input.has(' ') || (!aiEnabled && padDrift));
    indicators.shift.classList.toggle('active',lastBoostInput);
    // Presentation only: these springs never write to velocity, heading or forces.
    const spec=vehicleSpecs[selectedVehicle];
    const raceSuspension=raceWheelsActive();
    const susp=suspensionTargets({latAccel,longAccel:longAccel,airborne,dig:sandDig,surfaceKind:presentationSurfaceKind(currentSurface),verticalVelocity,groundPitch});
    suspLatLoad=susp.latLoadTransfer; suspLongLoad=susp.longLoadTransfer;
    heaveTarget=THREE.MathUtils.clamp(susp.heaveTarget*(spec.heaveScale ?? 1),-.075,.075);
    const targetRoll=THREE.MathUtils.clamp(-susp.latLoadTransfer*.016*spec.lean,-.18,.18);
    const targetPitch=THREE.MathUtils.clamp(susp.pitchLoad+longAccel*.007*spec.pitchScale,-.5,.5);
    // In grip the trailer trails the turn. In a slide it swings the opposite
    // way about the hitch, exaggerating the pickup's tail-out angle. Blend the
    // targets through drift entry/exit, and fade at rest and in reverse.
    const forwardSpeed=velocity.x*Math.cos(heading)-velocity.y*Math.sin(heading);
    for (const wheel of spinWheels) {
      if (raceSuspension) continue; // race wheels spin from tires.speeds below
      const radius=wheel.userData.spinWheel;
      if (radius>0) wheel.rotation.z -= forwardSpeed*dt/radius;
    }
    effectClock += dt;
    // Engine worker supplies motor.fx.fireSeconds for overrun/shift bursts;
    // keep the legacy per-render detection when that state is absent.
    if (jets.length) {
      const fireSeconds=motor.fx?.fireSeconds;
      if (Number.isFinite(fireSeconds)) {
        burstTime=Math.max(0,fireSeconds,(motor.fx?.antiLag||0)*.24);
      } else {
        const lift=previousLoad>.62 && motor.load<.12 && motor.rpm>motor.limit*.64;
        const upshift=previousGear>0 && motor.gear>previousGear && motor.load>.4;
        burstTime=lift ? .24 : upshift ? .18 : Math.max(0,burstTime-dt);
      }
      previousGear=motor.gear;
      previousLoad=motor.load;
      const sustained=(lastBoostInput && velocity.length()>2) || motor.limiter>.052;
      for (const [i,jet] of jets.entries()) {
        jet.visible=sustained || burstTime>0;
        if (!jet.visible) continue;
        const pulse=.87+.18*Math.sin(effectClock*53+i*2)+.13*Math.sin(effectClock*83);
        const length=pulse*(sustained ? 1 : Math.min(1,burstTime*10));
        jet.scale.setScalar(length);
        if (selectedVehicle==='nsorchid') jet.scale.z*=1.6;
      }
    }
    if (rearEffects) {
      const speed=velocity.length();
      if (rearEffects.afterfire) {
        const active=lastBoostInput && speed>2;
        rearEffects.afterfire.visible=active;
        if (active) {
          const flicker=.5+.5*Math.sin(effectClock*36);
          rearEffects.afterfire.scale.set(.56+flicker*.14,.56+flicker*.14,.34+flicker*.12);
        } else {
          rearEffects.afterfire.scale.setScalar(.001);
        }
      }
      for (const roost of rearEffects.roost) {
        const active=!airborne && feedbackState.roostLevel>.03 && speed>4;
        roost.visible=active;
        if (active) {
          const reach=Math.min(1,(speed/16)*(0.45+0.85*feedbackState.roostLevel));
          const phase=effectClock*19+roost.position.z;
          roost.scale.set(
            reach*(.88+.12*Math.sin(phase)),
            reach*(.86+.14*Math.sin(phase*.7+1.3)),
            reach*(.88+.12*Math.cos(phase)),
          );
        } else {
          roost.scale.setScalar(.001);
        }
      }
    }
    const moving=THREE.MathUtils.smoothstep(forwardSpeed,.5,6);
    const driftFlair=THREE.MathUtils.smoothstep(Math.abs(signedSlide),.12,.5);
    const trailingYaw=-yawRate*.45-signedSlide*.25;
    const trailerMotion=spec.trailerMotion;
    const outwardYaw=signedSlide*(trailerMotion?.driftGain ?? 1.25);
    const maxTrailerYaw=trailerMotion?.maxYaw ?? .85;
    const targetTrailerYaw=THREE.MathUtils.clamp(
      THREE.MathUtils.lerp(trailingYaw,outwardYaw,driftFlair)*moving,-maxTrailerYaw,maxTrailerYaw
    );
    // Small visual substeps keep damping consistent even on slow render frames.
    const visualSteps=Math.ceil(dt/(1/120));
    const visualDt=visualSteps ? dt/visualSteps : 0;
    for (let i=0;i<visualSteps;i++) {
      if (!raceSuspension) {
        rollVelocity+=((targetRoll-roll)*spec.sway-rollVelocity*spec.damping)*visualDt;
        roll+=rollVelocity*visualDt;
        pitchVelocity+=((targetPitch-pitch)*34-pitchVelocity*8)*visualDt;
        pitch+=pitchVelocity*visualDt;
        heaveVelocity+=((heaveTarget-heave)*(spec.sway*.9)-heaveVelocity*spec.damping)*visualDt;
        heave+=heaveVelocity*visualDt;
        heave=THREE.MathUtils.clamp(heave,-.09,.09);
      }
      // A damped spring follows changing drift targets without a fixed-rate lag.
      const trailerAccel=(targetTrailerYaw-trailerYaw)*(trailerMotion?.spring ?? 22)
        -trailerYawVelocity*(trailerMotion?.damping ?? 6);
      trailerYawVelocity+=trailerAccel*visualDt;
      trailerYaw+=trailerYawVelocity*visualDt;
      if (Math.abs(trailerYaw)>.9) { trailerYaw=THREE.MathUtils.clamp(trailerYaw,-.9,.9); trailerYawVelocity=0; }
    }
    if (raceSuspension) {
      // The chassis integrates its own springs at 120 Hz; use those body
      // attitudes directly instead of stacking a second slow visual spring.
      roll=chassis.roll;
      heave=chassis.heave; // includes the tune's ride-height offset
      pitch=groundPitch+chassis.pitch; // chassis pitch is relative to the road
    }
    car.rotation.x=roll+groundBank; car.rotation.z=pitch; car.position.y=(previousY+(simY-previousY)*alpha)+heave;
    if (raceSuspension) {
      // Wheels stay anchored to the terrain in a yaw-only frame, then are
      // expressed in the body's tilting/heaving frame so body roll, pitch and
      // heave show as real suspension travel without moving the contact patch.
      const currentTires=typeof tires!=='undefined' ? tires : null;
      if (resetCount!==wheelViewReset) {
        wheelViewReset=resetCount;
        for (const part of frontWheels) { wheelSpinAngle.set(part,0); wheelSteerAngle.set(part,0); }
        for (const part of spinWheels) wheelSpinAngle.set(part,0);
      }
      const yaw=car.rotation.y, cosYaw=Math.cos(yaw), sinYaw=Math.sin(yaw);
      const renderX=car.position.x, renderZ=car.position.z;
      const travel=THREE.MathUtils.clamp(Number(setup.travel)||.08,.02,.25);
      const droop=travel*1.15, bump=travel, sample=.5;
      wheelTemp.bodyInverse.copy(car.quaternion).invert();
      wheelTemp.yaw.setFromAxisAngle(WHEEL_AXIS_Y,yaw);
      for (const part of frontWheels) {
        const anchor=wheelAnchors.get(part);
        if (!anchor) continue;
        const hub=anchor.hub;
        const wx=renderX+hub.x*cosYaw+hub.z*sinYaw;
        const wz=renderZ-hub.x*sinYaw+hub.z*cosYaw;
        const groundY=surfaceHeightAt(wx,wz);
        let bank=0, grade=0;
        if (!airborne && track.elevated) {
          const fx=cosYaw*sample, fz=-sinYaw*sample;
          const rx=sinYaw*sample, rz=cosYaw*sample;
          grade=Math.atan2(surfaceHeightAt(wx+fx,wz+fz)-surfaceHeightAt(wx-fx,wz-fz),sample*2);
          bank=Math.atan2(surfaceHeightAt(wx-rx,wz-rz)-surfaceHeightAt(wx+rx,wz+rz),sample*2);
        }
        wheelTemp.road.copy(wheelTemp.yaw)
          .multiply(wheelTemp.bank.setFromAxisAngle(WHEEL_AXIS_X,bank))
          .multiply(wheelTemp.grade.setFromAxisAngle(WHEEL_AXIS_Z,grade));
        let steer=wheelSteerAngle.get(part)||0;
        steer+=(steerAngle*.9-steer)*(1-Math.exp(-12*Math.max(dt,0)));
        wheelSteerAngle.set(part,steer);
        wheelTemp.steer.setFromAxisAngle(WHEEL_AXIS_Y,steer);
        wheelTemp.local.copy(wheelTemp.bodyInverse).multiply(wheelTemp.road)
          .multiply(wheelTemp.steer).multiply(anchor.quaternion);
        part.quaternion.copy(wheelTemp.local);
        wheelTemp.world.set(wx,groundY+hub.y,wz).sub(car.position).applyQuaternion(wheelTemp.bodyInverse);
        const restY=anchor.position.y;
        wheelTemp.world.y=THREE.MathUtils.clamp(wheelTemp.world.y,restY-droop,restY+bump);
        part.position.copy(wheelTemp.world);
      }
      for (const part of spinWheels) {
        const anchor=wheelAnchors.get(part);
        if (!anchor) continue;
        const radius=part.userData.spinWheel;
        const speeds=currentTires?.speeds;
        const wheelSpeed=speeds && Number.isFinite(speeds[anchor.index]) ? speeds[anchor.index] : forwardSpeed;
        let spin=wheelSpinAngle.get(part)||0;
        if (radius>0) spin-=wheelSpeed*dt/radius;
        if (spin>Math.PI*2 || spin<-Math.PI*2) spin%=Math.PI*2;
        wheelSpinAngle.set(part,spin);
        wheelTemp.spin.setFromAxisAngle(WHEEL_AXIS_Z,spin);
        if (part.parent?.userData.steeringWheel) {
          // Front spin child follows the steer hub that was placed above.
          part.position.copy(anchor.position);
          wheelTemp.local.copy(anchor.quaternion).multiply(wheelTemp.spin);
          part.quaternion.copy(wheelTemp.local);
          continue;
        }
        const hub=anchor.hub;
        const wx=renderX+hub.x*cosYaw+hub.z*sinYaw;
        const wz=renderZ-hub.x*sinYaw+hub.z*cosYaw;
        const groundY=surfaceHeightAt(wx,wz);
        let bank=0, grade=0;
        if (!airborne && track.elevated) {
          const fx=cosYaw*sample, fz=-sinYaw*sample;
          const rx=sinYaw*sample, rz=cosYaw*sample;
          grade=Math.atan2(surfaceHeightAt(wx+fx,wz+fz)-surfaceHeightAt(wx-fx,wz-fz),sample*2);
          bank=Math.atan2(surfaceHeightAt(wx-rx,wz-rz)-surfaceHeightAt(wx+rx,wz+rz),sample*2);
        }
        wheelTemp.road.copy(wheelTemp.yaw)
          .multiply(wheelTemp.bank.setFromAxisAngle(WHEEL_AXIS_X,bank))
          .multiply(wheelTemp.grade.setFromAxisAngle(WHEEL_AXIS_Z,grade));
        wheelTemp.local.copy(wheelTemp.bodyInverse).multiply(wheelTemp.road)
          .multiply(anchor.quaternion).multiply(wheelTemp.spin);
        part.quaternion.copy(wheelTemp.local);
        wheelTemp.world.set(wx,groundY+hub.y,wz).sub(car.position).applyQuaternion(wheelTemp.bodyInverse);
        const restY=anchor.position.y;
        wheelTemp.world.y=THREE.MathUtils.clamp(wheelTemp.world.y,restY-droop,restY+bump);
        part.position.copy(wheelTemp.world);
      }
    }
    if (trailerPivot) {
      constrainTrailerToWalls();
      trailerPivot.rotation.y=trailerYaw;
      trailerPivot.rotation.x=roll*.35;
      trailerPivot.rotation.z=0;
      groundTrailer(trailerPivot,(x,z)=>surfaceHeightAt(x,z),{airborne});
    }
    for (let i=smoke.length-1;i>=0;i--) {
      const entry=smoke[i]; entry.age+=dt; entry.particle.position.y+=dt*(entry.vy ?? .55);
      entry.particle.scale.setScalar((entry.scale ?? 1)*(1+entry.age*2)); entry.particle.material.opacity=Math.max(0,(entry.opacity ?? .5)*(1-entry.age/1.1));
      if (entry.age>=1.1) { scene.remove(entry.particle); entry.particle.material.dispose(); smoke.splice(i,1); }
    }
    const speed=velocity.length();
    const facing3=new THREE.Vector3(Math.cos(heading),0,-Math.sin(heading));
    const travelLength=velocity.length();
    const travel3=travelLength>.5 ? new THREE.Vector3(velocity.x/travelLength,0,velocity.y/travelLength) : facing3.clone();
    const debugOrigin=new THREE.Vector3(car.position.x,car.position.y+2.55,car.position.z);
    facingArrow.position.copy(debugOrigin); facingArrow.setDirection(facing3); facingArrow.visible=vectorsVisible;
    travelArrow.position.copy(debugOrigin); travelArrow.setDirection(travel3); travelArrow.visible=vectorsVisible && travelLength>.4;
    debugGroup.visible=vectorsVisible;
    const kmh=Math.round(speed*3.6);
    if (speedoNumber) speedoNumber.textContent=String(kmh);
    if (speedoFill) {
      const ratio=THREE.MathUtils.clamp(kmh/260,0,1);
      speedoFill.setAttribute('stroke-dasharray',`${(ratio*226.2).toFixed(1)} 302`);
    }
    const driftDegrees=slideAngle*180/Math.PI;
    if (driftNumber) driftNumber.textContent=String(Math.round(driftDegrees));
    if (driftFill) {
      driftFill.style.width=`${THREE.MathUtils.clamp(driftDegrees/70,0,1)*100}%`;
      driftFill.style.background=driftDegrees>45 ? '#e8b85f' : driftDegrees>15 ? '#e6a7b8' : 'rgba(230,167,184,.55)';
    }
    if (driftSide) driftSide.textContent=driftDegrees>8 ? (signedSlide>0 ? 'L' : 'R') : '';
    const eventFrame=raceEvent?.snapshot();
    if (driftGauge) {
      driftGauge.dataset.zone=eventFrame?.inZone ? 'true' : 'false';
      driftGauge.dataset.combo=String(eventFrame?.combo ?? 0);
    }
    if (driftState) driftState.textContent=eventFrame?.combo>0 && driftDegrees>15
      ? eventFrame.combo+' LINK' : driftDegrees>45 ? 'BIG ANGLE' : driftDegrees>15 ? 'DRIFT' : 'GRIP';
    const facing = new THREE.Vector2(Math.cos(heading),-Math.sin(heading));
    const travel = speed>2 && velocity.dot(facing)>0 ? velocity.clone().normalize() : facing.clone();
    const desiredDirection = facing.clone().lerp(travel,.45).normalize();
    cameraDirection.lerp(desiredDirection,1-Math.exp(-3*dt)).normalize();
    const close=cameraMode===4;
    // Keep Chase running independently. Close Follow orbits the rendered
    // anchor, so acceleration cannot change its offset through world lag.
    let axis=cameraDirection;
    if (close) {
      const blend=.45*THREE.MathUtils.smoothstep(speed,2,6)
        *THREE.MathUtils.smoothstep(velocity.dot(facing),0,4);
      const target=facing.clone().lerp(travel,blend);
      const yaw=Math.atan2(-target.y,target.x);
      if (cutCamera) {
        closeYaw=yaw; closeTurnSign=1; closeHeave=heave;
      } else if (Number.isFinite(yaw)) {
        // Shortest arc avoids a normalized lerp stalling after a half spin.
        let error=Math.atan2(Math.sin(yaw-closeYaw),Math.cos(yaw-closeYaw));
        if (Math.abs(error)>Math.PI-1e-6) error=closeTurnSign*Math.PI;
        else if (Math.abs(error)>1e-6) closeTurnSign=Math.sign(error);
        // Limit the pan step to 5 rad/s during spin recovery. This still
        // settles a held half-turn to within 5% in 1.1 s at 30–120 fps.
        const step=error*(1-Math.exp(-3*dt));
        closeYaw+=THREE.MathUtils.clamp(step,-5*dt,5*dt);
        closeHeave+=(heave-closeHeave)*(1-Math.exp(-5*dt));
      }
      axis=new THREE.Vector2(Math.cos(closeYaw),-Math.sin(closeYaw));
    }
    const camRight = new THREE.Vector2(-axis.y,axis.x);
    const camT=cameraTargets({speed,slideAngle,signedSlide,surfaceKind:presentationSurfaceKind(currentSurface)});
    const driftStrength=camT.driftStrength;
    const motionLevel=THREE.MathUtils.clamp(Number(feedbackSettings.motion ?? 1),0,1);
    const swayTarget=camT.swayTarget*motionLevel; cameraSwayTarget=swayTarget;
    cameraSway += (swayTarget-cameraSway)*(1-Math.exp(-5*dt));
    const lateralOffset=close ? 0 : cameraSway;
    let insideTunnel=track.id==='coastal' && lastRouteIndex>segments*(track.tunnel?.[0] ?? .28) &&
      lastRouteIndex<segments*(track.tunnel?.[1] ?? .355);
    if (track.endless) {
      for (const tunnel of endlessTunnels) {
        if (lastRouteIndex>=tunnel.start-2 && lastRouteIndex<=tunnel.end+2) { insideTunnel=true; break; }
      }
      for (const tunnel of endlessTunnelGroups) {
        tunnel.group.visible=lastRouteIndex>=tunnel.start-60
          && lastRouteIndex<=tunnel.end+60
          && Math.abs(car.position.y-tunnel.height)<14;
      }
    }
    tunnelBlend += ((insideTunnel ? 1 : 0)-tunnelBlend)*(1-Math.exp(-5*dt));
    cameraDistanceExtra=camT.distanceExtra; cameraHeightExtra=camT.heightExtra;
    if (motor.gear!==cameraLastGear) { cameraGearPulse=.11*motionLevel; cameraLastGear=motor.gear; }
    cameraGearPulse*=Math.exp(-5*dt);
    const surgeTarget=THREE.MathUtils.clamp(longAccel*.035,-.25,.38)*motionLevel;
    cameraSurge+=(surgeTarget-cameraSurge)*(1-Math.exp(-3.5*dt));
    const closeDistance=closeDistanceFor(selectedVehicle);
    const chaseBase=THREE.MathUtils.clamp((spec.cameraDistance ?? 10.5)-1.4,6.2,10.8);
    const distance=close ? closeDistance+speed*.009 : chaseBase+Math.min(1.35,speed*.032)+THREE.MathUtils.clamp(camT.distanceExtra,-.55,1.05)+cameraSurge+cameraGearPulse;
    const roughness=airborne ? .018 : Math.min(1,speed/24)*(currentSurface.name==='asphalt' ? 0 : .025);
    const landingPulse=airborne ? 0 : Math.min(.035,Math.abs(heaveVelocity)*.0015)*motionLevel;
    const vibration=motionLevel*(roughness*(Math.sin(effectClock*31)+.34*Math.sin(effectClock*47))+landingPulse*Math.sin(effectClock*14));
    const baseHeight=THREE.MathUtils.lerp(vehicleSpecs[selectedVehicle].cameraHeight ?? 7.5,4.8,tunnelBlend);
    const height=(close ? closeHeightFor(closeDistance) : baseHeight+(cameraMode===0 ? -1.0 : 0)+vibration)+speed*.012+camT.heightExtra;
    const anchorY=close ? car.position.y-heave+closeHeave : car.position.y;
    const cameraTarget = new THREE.Vector3(
      car.position.x-axis.x*distance+camRight.x*lateralOffset,
      anchorY+height,
      car.position.z-axis.y*distance+camRight.y*lateralOffset
    );
    if (cameraMode===0 && !cutCamera) {
      camera.position.x=cameraTarget.x;
      camera.position.z=cameraTarget.z;
      camera.position.y+=(cameraTarget.y-camera.position.y)*(1-Math.exp(-12*dt));
    } else camera.position.lerp(cameraTarget,close || cutCamera ? 1 : 1-Math.exp(-12*dt));
    const lead=(spec.cameraLookAhead ?? 2)+Math.min(4,speed*.075);
    const rawTurnLead=close ? 0 : THREE.MathUtils.clamp(-yawRate*speed*.045,-1.7,1.7);
    cameraTurnLead+=(rawTurnLead-cameraTurnLead)*(1-Math.exp(-2.8*dt));
    const turnLead=close ? 0 : cameraTurnLead;
    const lookTarget=new THREE.Vector3(
      car.position.x+axis.x*lead+camRight.x*(turnLead+lateralOffset*.55),
      anchorY+1.2,
      car.position.z+axis.y*lead+camRight.y*(turnLead+lateralOffset*.55)
    );
    const interior=cameraMode===3;
    if (interior) vehicleModels.get(selectedVehicle)?.userData.animateCabin?.(steerAngle,motor.rpm/motor.limit);
    if (options.raceOnly) section.classList.toggle('in-cabin',interior);
    camera.near=interior ? .035 : .1;
    // Eye turns toward travel relative to the nose. Suppress reverse and
    // blend back to centre during recovery instead of snapping at zero slip.
    const glance=interior && velocity.dot(facing)>0
      ? THREE.MathUtils.clamp(signedSlide*.81,-.92,.92)*THREE.MathUtils.smoothstep(speed,3,10) : 0;
    headTurn+=(glance-headTurn)*(1-Math.exp(-7*dt));
    if (cameraMode && !close) {
      const bumper=cameraMode===2;
      const rig=mounts[selectedVehicle];
      const [forward,up,right,down]=rig[cameraName().toLowerCase()];
      car.visible=!bumper;
      debugGroup.visible=false;
      // Keep the eye fixed to the sprung body. Stabilize the horizon and
      // look slightly into the turn without moving the eye through the seat.
      camera.position.set(forward,up,right).applyQuaternion(car.quaternion).add(car.position);
      camera.position.y+=vibration*(interior ? .15 : .5);
      let aimPitch=THREE.MathUtils.lerp(groundPitch,pitch,interior ? .48 : .2);
      if ((track.pass || track.frames) && !bumper) {
        if (!cutCamera && passAimPitch!==null) aimPitch=THREE.MathUtils.lerp(passAimPitch,aimPitch,1-Math.exp(-dt/.08));
        passAimPitch=aimPitch;
      }
      lookTarget.set(interior ? 15*Math.cos(headTurn) : 15,15*(aimPitch-down),interior ? 15*Math.sin(headTurn)+turnLead*.28 : turnLead*.5)
        .applyAxisAngle(new THREE.Vector3(0,1,0),car.rotation.y).add(camera.position);
    } else car.visible=true;
    // Smooth the look target in car-relative space. A world-space filter lags
    // by speed/8 metres, pitching the chase camera down and closing the view
    // as the car approaches 300 km/h.
    const lookOffsetX=lookTarget.x-car.position.x;
    const lookOffsetY=lookTarget.y-car.position.y;
    const lookOffsetZ=lookTarget.z-car.position.z;
    if (cameraMode || cutCamera) {
      cameraLookOffset.set(lookOffsetX,lookOffsetY,lookOffsetZ);
      cameraLook.copy(lookTarget);
    } else {
      const follow=1-Math.exp(-8*dt);
      cameraLookOffset.x+=(lookOffsetX-cameraLookOffset.x)*follow;
      cameraLookOffset.y+=(lookOffsetY-cameraLookOffset.y)*follow;
      cameraLookOffset.z+=(lookOffsetZ-cameraLookOffset.z)*follow;
      cameraLook.set(car.position.x+cameraLookOffset.x,car.position.y+cameraLookOffset.y,car.position.z+cameraLookOffset.z);
    }
    camera.lookAt(cameraLook);
    const rollTarget=camT.rollTarget*motionLevel;
    cameraRoll += (rollTarget-cameraRoll)*(1-Math.exp(-4*dt));
    if (!close) camera.rotateZ(cameraRoll);
    const speedFov=THREE.MathUtils.smoothstep(speed,12,52)*5.5*motionLevel;
    const feedbackFov=(camT.fovTarget-52)*motionLevel;
    const fovTarget=close ? closeFov : interior ? 72+feedbackFov*.38 : 52+feedbackFov+(cameraMode ? 16 : 0)+speedFov;
    cameraFovTarget=fovTarget;
    camera.fov += (fovTarget-camera.fov)*(cutCamera ? 1 : 1-Math.exp(-2.1*dt));
    cutCamera=false;
    camera.updateProjectionMatrix();
    const passingCue=roadVisuals?.update({dt,track,index:lastRouteIndex,car,vehicle:selectedVehicle,heading,speed,brake:lastBrake,airborne,tunnelBlend,interior,cameraMode,rivals:rivals?.soundCars?.() ?? [],started,finished,surfaceHeightAt}) ?? null;
    weatherEffects.update({dt,car,heading,speed,playerModel:vehicleModels.get(selectedVehicle),rivals:rivals?.soundCars?.() ?? [],camera,started:started&&!finished});
    if (audio && !paused && !finished) {
      const now=audio.context.currentTime;
      if (!audio.playing && (motor.load>.02 || speed>1)) {
        audio.playing=true;
        // Slow fades: opening the gate on the same frame the engine load
        // jumps stacks every voice's first transient into one loud bang.
        for(const key of ['engine','effects','wind']) {
          const bus=audio[`${key}Bus`];
          bus?.gain?.cancelScheduledValues(now);
          bus?.gain?.setTargetAtTime(feedbackSettings[key],now,.35);
        }
        audio.master.gain.cancelScheduledValues(now);
        audio.master.gain.setTargetAtTime(1,now,.35);
      }
      audio.updateMotor(motor,{interior});
      audio.wind.frequency.setTargetAtTime(480+Math.min(980,speed*15),now,.12);
      audio.windGain.gain.cancelScheduledValues(now);
      const cabinWind=interior?.18:1;
      audio.windGain.gain.setTargetAtTime(speed>1 ? cabinWind*(.009+.042*Math.min(1,(speed/64)**2)) : 0,now,.13);
      audio.windGain.gain.setTargetAtTime(0,now+.25,.1);
      audio.environment?.update?.({
        player:{x:car.position.x,z:car.position.z,vx:velocity.x,vz:velocity.y,speed,heading},
        cars:rivals?.soundCars?.() ?? [],
        passingCue:typeof passingCue!=='undefined' ? passingCue : null,
        tunnelBlend,interior,active:started && audio.playing,
      });
      let frontLevel=0, rearLevel=0;
      const raceAudio=raceSuspension && typeof tires!=='undefined' && !!tires;
      if (raceAudio) {
        // Race tires separate a gentle front scrub from the rear slide. Both
        // thresholds sit near the peak slip so steady cornering stays quiet.
        const t=tires;
        const P=setup.P || activeHandling;
        const peakF=Math.max(Number(P.peakFront)||.145,.04);
        const peakR=Math.max(Number(P.peakRear)||.17,.04);
        const slips=t.slips;
        const frontLong=slips ? Math.max(Math.abs(slips[0]||0),Math.abs(slips[1]||0)) : 0;
        const rearLong=slips ? Math.max(Math.abs(slips[2]||0),Math.abs(slips[3]||0)) : 0;
        const frontAngle=THREE.MathUtils.smoothstep(Math.abs(t.alphaFront||0),peakF*.9,peakF*1.9);
        const frontLock=THREE.MathUtils.smoothstep(frontLong,.16,.55);
        const rearAngle=THREE.MathUtils.smoothstep(Math.abs(t.alphaRear||0),peakR*.85,peakR*1.8);
        const rearSpin=THREE.MathUtils.smoothstep(rearLong,.14,.55);
        const frontRaw=Math.max(frontAngle,frontLock*.8);
        const rearRaw=Math.max(rearAngle,rearSpin);
        const rolling=airborne ? 0 : THREE.MathUtils.smoothstep(speed,4,16);
        const surfaceName=String(currentSurface?.name||'');
        const surfaceScale=/ice|snow/.test(surfaceName) ? .52 : /gravel|dirt|sand/.test(surfaceName) ? .7 : 1;
        const frontScrub=frontRaw*(1-.35*rearRaw)*rolling*surfaceScale;
        const rearSlide=rearRaw*rolling*surfaceScale;
        frontLevel=frontScrub*.022;
        rearLevel=rearSlide*.04;
        audio.slipStart=now;
        audio.frontFilter.frequency.setTargetAtTime(880+frontRaw*640,now,.12);
        audio.filter.frequency.setTargetAtTime(340+rearRaw*480,now,.11);
      } else {
        // Legacy RV path keeps the original single rear/general tyre sound.
        if (!feedbackState.tyreGainLevel) audio.slipStart=now;
        const held=now-(audio.slipStart ??= now);
        rearLevel=feedbackState.tyreGainLevel*(.63+.37*Math.exp(-held/.48));
        audio.filter.frequency.setTargetAtTime(feedbackState.tyreFilterFreq,now,.11);
      }
      audio.tyreGain.gain.cancelScheduledValues(now);
      audio.tyreGain.gain.setTargetAtTime(rearLevel,now,.085);
      audio.tyreGain.gain.setTargetAtTime(0,now+.25,.1);
      if (audio.frontTyreGain) {
        audio.frontTyreGain.gain.cancelScheduledValues(now);
        audio.frontTyreGain.gain.setTargetAtTime(frontLevel,now,.09);
        audio.frontTyreGain.gain.setTargetAtTime(0,now+.25,.12);
      }
      audio.effects?.update?.({
        active:started && audio.playing,
        speed,
        airborne,
        surface:currentSurface?.name || 'asphalt',
        surfaceKind:presentationSurfaceKind(currentSurface),
        weights:currentSurface?.weights,
      });
    }
    if (raceEvent && finished) {
      status.textContent='';
    } else if (track.pass) {
      const passed=track.hairpins.filter(index=>lastRouteIndex>=index).length;
      const stage=(aiEnabled ? 'AI · ' : '')+track.label;
      // The cockpit hides the live HUD. Reveal only the final result below the canvas.
      if (finished && status.style) status.style.display='block';
      status.textContent=finished
        ? `${stage} · FINISH · ${formatTime(finishTime)} · R TO RETRY`
        : `${stage} · ${formatTime(elapsed)} · ${passRemaining()} LEFT · HAIRPINS ${passed}/${track.hairpins.length}`;
    } else if (aiEnabled || document.activeElement === canvas) {
      if (track.endless) {
        const state=offCourse ? 'OFF ROAD' : airborne ? 'AIRBORNE' : drifting ? `${(slideAngle*180/Math.PI).toFixed(0)}° DRIFT` : 'DESCENDING';
        status.textContent=`${aiEnabled ? 'AI ' : ''}ENDLESS DOWNHILL · ${formatTime(elapsed)} · ${(endlessDistance/1000).toFixed(2)} KM · ${Math.round(track.startHeight-carY)} M DOWN · ${state}`;
      } else if (track.style==='akina') {
        const progress=Math.round(100*(finished ? 1 : lastRouteIndex/Math.max(1,segments-1)));
        status.textContent=finished
          ? `${track.label} · FINISH · ${formatTime(finishTime)}`
          : `${aiEnabled ? 'AI TOUGE' : track.label} · ${formatTime(elapsed)} · ${progress}% · ${barrierHit>0 ? 'GUARDRAIL' : curbHit>0 ? 'CURB' : offCourse ? 'OFF ROAD' : drifting ? `${(slideAngle*180/Math.PI).toFixed(0)}° DRIFT` : 'DOWNHILL'}`;
      } else {
        status.textContent = aiEnabled
          ? (options.learning ? `AI LEARNING · Trial ${trial} · ${Math.max(0,trialSeconds-trialTime).toFixed(0)}s left · Best score ${Number.isFinite(bestScore) ? bestScore.toFixed(1) : '—'}` : 'AI DRIVER · Following the racing line.')
          : (offCourse ? 'OFF COURSE · GRIP REDUCED' : airborne ? 'AIRBORNE' : drifting ? `DRIFTING · ${(slideAngle*180/Math.PI).toFixed(0)}° · COUNTERSTEER TO CATCH · LIFT TO REGAIN GRIP` : `${track.label} · ${assisted ? 'SPACE/BRAKE+STEER TO DRIFT · FEATHER TO HOLD · LIFT = GRIP · SHIFT BOOST' : 'BRAKE TO SLOW · SPACE FOR HANDBRAKE'}${(track.style==='dakar'||track.style==='gravel') ? ` · ${(track.style==='gravel' ? currentSurface.name : presentationSurfaceKind(currentSurface)).toUpperCase()}` : ''}.`);
      }
    }
    drawMap();
  }
  function resize(w,h) {
    const aspect=w/h;
    if (camera.aspect !== aspect) { camera.aspect=aspect; camera.updateProjectionMatrix(); }
  }
  return {canvas,renderer:null,resolution,scene,camera,update,resize,
    getMotionState:()=>({speed:velocity.length(),cameraMode}),
    cycleCamera,cameraName,shiftGear,setCondition,
    get condition() { return condition; },
    get activeCondition() { return activeCondition; },
    get weather() { return activeWeather; },
    setGhostEnabled(value) {
      ghostEnabled=Boolean(value);
      if(!ghostEnabled && ghostRoot) ghostRoot.visible=false;
      if(!ghostEnabled) { ghostActive=false; ghostSample=null; }
      return ghostEnabled;
    },
    get ghostEnabled() { return ghostEnabled; },
    get ghostAvailable() { return Boolean(raceSession.ghost); },
    eventSnapshot:()=>raceEvent?.snapshot(),
    get canBoost() { return dynamicCar ? Boolean(dynamicDriftGate() && dynamicMomentumGate()) : driftAssistEnabled(); },
    setTouchInput(input={},timeStamp) {
      if (paused) return;
      if (input.steer || input.throttle || input.brake || input.handbrake) {
        if (aiEnabled) setAI(false);
        ensureAudio();
      } else if (!document.hidden && audio?.context.state==='suspended') ensureAudio();
      changeInput(timeStamp,null,input);
    },
    setPaused(value) {
      userPaused=Boolean(value);
      syncPausedState();
      if (!userPaused) { previous=null; accumulator=0; }
      return paused;
    },
    setTouchMenuOpen(open) {
      menuPaused=Boolean(open);
      syncPausedState();
      previous=null; accumulator=0;
    },
    setMasterVolume(value) {
      return applyMasterVolume(value);
    },
    setFeedbackSettings(partial) {
      return setFeedbackSettings(partial);
    },
    getFeedbackSettings() {
      return {...feedbackSettings,master:masterVolume};
    },
    unlockAudio() {
      return ensureAudio()!==null;
    },
    setEventMode(mode,enabled=true) {
      if (!raceEvent) return;
      eventMode=mode==='drift' ? 'drift' : 'race';
      eventRivals=eventMode==='race' && enabled;
      if (aiEnabled) setAI(false);
      keys.clear();
      retry();
    },
    ...(fixtureId ? { seedOppositeCameraForTest() { closeYaw=heading+Math.PI; } } : {}),
    setOpponents(enabled) {
      if (raceEvent) eventRivals=eventMode==='race' && enabled;
      rivals?.setEnabled(enabled);
      clearTrial(); reset();
    },
    pauseAudio(paused) {
      audioPaused=Boolean(paused);
      syncPausedState();
      previous=null; accumulator=0;
    },
    previewModel:id=>(vehicleSpecs[id].make ?? gmVan)(),
    seedHighAngleSlideForTest,telemetry:()=>({setup,chassis,tires,
      rpm:motor?.rpm ?? 0,rpmLimit:motor?.limit ?? 0,gear:motor?.gear ?? 1,
      boost:motor?.fx?.boost ?? 0,boostPsi:motor?.fx?.boostPsi ?? 0,
      boostMaxPsi:motor?.fx?.maxBoostPsi ?? 0,antiLag:motor?.fx?.antiLag ?? 0,
      turboSize:motor?.turboSize ?? 1,
      weather:activeCondition,weatherGrip:activeWeather.grip,weatherTraction:activeWeather.traction,weatherBrake:activeWeather.brake,weatherPace:activeWeather.pace,
      headTurn,speed:velocity.length(),vLong:velocity.dot(new THREE.Vector2(Math.cos(heading),-Math.sin(heading))),slideAngle,yawRate,steerAngle,handbrakeBlend,throttle:lastThrottle,throttleInput:lastThrottleInput,brake:lastBrake,reverseRequest:lastReverseRequest,steerInput:lastSteerInput,offCourse,aiTargetSpeed,aiWantDrift,track:track.id,closed:track.closed,finished,finishTime,elapsed,routeIndex:lastRouteIndex,routeSegments:segments,height:carY,airborne,groundPitch,pitch,barrierHit,curbHit,courseDistance:routeDistance(car.position.x,car.position.z),heading,x:simX,z:simZ,endless:Boolean(track.endless),endlessDistance,endlessTrims,endlessTunnels:endlessTunnels.length,endlessBuildMs,endlessDescent:track.endless ? track.startHeight-carY : 0,renderX:car.position.x,renderZ:car.position.z,profile:aiEnabled?'ai':'player',vehicle:selectedVehicle,throttleLagState:lagThrottle,brakeLagState:lagBrake,steerLagState:lagSteer,driftPhase:driftAssist.phase,driftBlend:driftAssist.blend,driftTransitionSeconds:driftAssist.transitionTimer,resetCount,contactCount,contactActive:contactThisStep,driftBeta:signedSlide,driftTargetBeta:driftForces?.targetBeta ?? 0,driftEntrySpeed:driftAssist.entrySpeed,driftRetainedSpeed:driftForces?.targetSpeed ?? 0,driftCurvature:driftForces?.curvature ?? 0,assistNormalAccel:driftForces?.normalAccel ?? 0,assistYawAccel:driftForces?.yawAccel ?? 0,assistSpeedAccel:driftForces?.tangentAccel ?? 0,assistBoostAccel:driftForces?.boostAccel ?? 0,boostInput:lastBoostInput,baselineNormalAccel:driftForces?.baselineNormalAccel ?? 0,baselineTravelAccel:driftForces?.baselineTravelAccel ?? 0,desiredNormalAccel:driftForces?.totalNormalAccel ?? 0,driftLiftRecovery:driftIntent?.liftRecovery ?? 0,driftRearLatCapacity:lastRearLatCapacity,driftThrottleTarget:driftIntent?.throttleTargetAngle ?? 0,driftProtectiveActive:driftIntent?.protectiveActive ?? false,driftExtremeActive:driftIntent?.extremeActive ?? false,driftTargetMag:driftAssist.targetMag,driftSide:driftAssist.side,surface:currentSurface.name,surfaceLat:currentSurface.lat||0,surfaceLatSigned:lastLateralSigned,surfaceGrip:currentSurface.grip,surfaceTraction:currentSurface.traction,surfaceSteer:currentSurface.steer,surfaceRolling:currentSurface.rolling,surfaceAssistFade:(track.style==='dakar'||track.style==='gravel')?currentSurface.assistFade:0,surfaceAssistScale:(track.style==='dakar'||track.style==='gravel')?currentSurface.assistScale:1,sandDig,
frontDrive,rearDrive,assistMode,roll,pitchHeave:heave,heaveTarget,heaveVelocity,suspLatLoad,suspLongLoad,loadFrontShare,loadRearShare,
measuredSlipRear:measuredAlphaRear,measuredSlipFront:measuredAlphaFront,
feedbackLevel:feedbackState.level,feedbackKind:feedbackState.kind,feedbackSurface:feedbackState.surfaceKind,feedbackActive:feedbackState.active,
particleOpacity:feedbackState.particleOpacity,particleColor:feedbackState.particleColor,skidOpacity:feedbackState.skidOpacity,skidColor:feedbackState.skidColor,
tyreGainLevel:feedbackState.tyreGainLevel,tyreFilterFreq:feedbackState.tyreFilterFreq,roostLevel:feedbackState.roostLevel,
smokeCount:smoke.length,skidCount:[...skidLayers.values()].reduce((n,l)=>n+l.mesh.count,0),skidLayers:Object.fromEntries([...skidLayers.entries()].map(([kind,l])=>[kind,{count:l.mesh.count,color:l.mesh.material.color.getHex(),opacity:l.mesh.material.opacity}])),
ghostActive,ghostX:ghostSample?.x ?? 0,ghostY:ghostSample?.y ?? 0,ghostZ:ghostSample?.z ?? 0,ghostTime:ghostSample?.t ?? 0,ghostDelta:raceSession.ghostDelta,
cameraSway:cameraMode===4 ? 0 : cameraSway,cameraSwayTarget:cameraMode===4 ? 0 : cameraSwayTarget,cameraRoll:cameraMode===4 ? 0 : cameraRoll,cameraFov:camera.fov,cameraFovTarget,cameraDistanceExtra,cameraHeightExtra})};
  // Headless-only fixture (guarded by fixtureId): seed a high-angle slide by
  // rotating the existing world velocity relative to heading and putting the
  // assist in hold, so the real fixed-step forces/assist run the recovery.
  // No product path calls this; testFixture is never set in the browser demo.
  function seedHighAngleSlideForTest(beta,speed) {
    if (!fixtureId) return false;
    const targetBeta=THREE.MathUtils.clamp(beta,-1.3,1.3);
    const targetSpeed=THREE.MathUtils.clamp(speed ?? Math.max(velocity.length(),20),10,30);
    const travelHeading=heading-targetBeta;
    velocity.set(Math.cos(travelHeading)*targetSpeed,-Math.sin(travelHeading)*targetSpeed);
    yawRate=0; steerAngle=0;
    signedSlide=targetBeta; slideAngle=Math.abs(targetBeta);
    driftAssist.phase='hold'; driftAssist.side=Math.sign(targetBeta)||1;
    driftAssist.blend=1; driftAssist.weight=1;
    driftAssist.entrySpeed=targetSpeed;
    driftAssist.targetMag=DRIFT_TUNING.nominalAngle;
    driftAssist.targetSmoothed=targetBeta;
    driftAssist.holdTime=0; driftAssist.counterDwell=0; driftAssist.lowAngleTimer=0;
    driftAssist.liftTimer=0; driftAssist.brakeTimer=0; driftAssist.exitBoostSuppressed=true;
    resetDriftAssistLinkClear(driftAssist);
    return true;
  }
  function resetDriftAssistLinkClear(s) { s.linkArmed=false; s.linkPreLiftTimer=0; s.linkWindowTimer=0; s.oppositeTimer=0; }
}
