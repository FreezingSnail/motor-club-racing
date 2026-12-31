// Headless Solo Watch-AI flight check for the shared race dynamics on all
// nine courses and five race cars. Uses the event/circuit fixture with Solo
// line enabled and runs real event timing at fixed 120 Hz physics.
//
// Usage:
//   node poc/scripts/check-race-dynamics.mjs
//   node poc/scripts/check-race-dynamics.mjs --course=dakar --car=toyota
//   node poc/scripts/check-race-dynamics.mjs --course=portside,dakar --car=mbattack,arctic88
// Filters also via env: RACE_CHECK_COURSE, RACE_CHECK_CAR.
// Default limits (every course/car run is counted separately):
//   contacts = 0, off-road <= 2 s, peak slip <= 12 deg, p95 slip <= 8 deg,
//   peak roll <= 4 deg, time budget <= 600 s per run (enough for snow/ice).
// Override via env or CLI: RACE_CHECK_MAX_CONTACTS/--max-contacts,
//   RACE_CHECK_MAX_OFFROAD/--max-offroad, RACE_CHECK_MAX_SLIP/--max-slip,
//   RACE_CHECK_MAX_P95_SLIP/--max-p95-slip, RACE_CHECK_MAX_ROLL/--max-roll,
//   RACE_CHECK_MAX_SECONDS/--max-seconds, RACE_CHECK_FRAMES/--max-frames,
//   RACE_CHECK_FPS/--fps (default 10). Completion, finished event phase, AI
//   practice, zero extra resets and finite telemetry are mandatory.
// Exit 0 when every run passes, 1 when any threshold fails.
import * as fixture from './race-fixture.mjs?events&circuits&akinaPass&soloLine';

const args=process.argv.slice(2);
function option(name,env,fallback) {
  const eq=args.find(value=>value.startsWith(`--${name}=`));
  if (eq!==undefined) return eq.slice(name.length+3);
  const at=args.indexOf(`--${name}`);
  if (at>=0 && args[at+1] && !args[at+1].startsWith('--')) return args[at+1];
  if (process.env[env]!==undefined && process.env[env]!=='') return process.env[env];
  return fallback;
}
function listOption(name,env,all) {
  const raw=option(name,env,null);
  if (raw===null || raw==='all' || raw==='*') return all;
  const picked=String(raw).split(',').map(v=>v.trim()).filter(Boolean);
  if (!picked.length) throw new Error(`empty ${name} selection (use ids, all, or *)`);
  const unknown=picked.filter(v=>!all.includes(v));
  if (unknown.length) throw new Error(`unknown ${name}: ${unknown.join(', ')} (valid: ${all.join(', ')})`);
  return [...new Set(picked)];
}
const ALL_COURSES=['portside','switchyard','coastal','industrial','akina-sprint','redstone','alpine','outback','dakar'];
const ALL_CARS=['mbattack','nsorchid','lotus','arctic88','toyota'];
const courses=listOption('course','RACE_CHECK_COURSE',ALL_COURSES);
const cars=listOption('car','RACE_CHECK_CAR',ALL_CARS);
const fps=Math.max(1,Number(option('fps','RACE_CHECK_FPS',10)));
if (!Number.isFinite(fps)) throw new Error('invalid fps');
const maxSeconds=Math.max(1,Number(option('max-seconds','RACE_CHECK_MAX_SECONDS',600)));
if (!Number.isFinite(maxSeconds)) throw new Error('invalid max-seconds');
const explicitFrames=option('max-frames','RACE_CHECK_FRAMES',null);
const maxFrames=explicitFrames===null
  ? Math.ceil(maxSeconds*fps)
  : Math.max(1,Math.floor(Number(explicitFrames)));
if (!Number.isFinite(maxFrames)) throw new Error('invalid max-frames');
const limits={
  offRoadSeconds:Math.max(0,Number(option('max-offroad','RACE_CHECK_MAX_OFFROAD',2))),
  contacts:Math.max(0,Number(option('max-contacts','RACE_CHECK_MAX_CONTACTS',0))),
  peakSlipDeg:Math.max(0,Number(option('max-slip','RACE_CHECK_MAX_SLIP',12))),
  p95SlipDeg:Math.max(0,Number(option('max-p95-slip','RACE_CHECK_MAX_P95_SLIP',8))),
  peakRollDeg:Math.max(0,Number(option('max-roll','RACE_CHECK_MAX_ROLL',4))),
};
for (const [name,value] of Object.entries(limits)) if (!Number.isFinite(value)) throw new Error('invalid limit '+name);
const DEG=180/Math.PI;
const dt=1/fps;
const p95=values=>{
  if (!values.length) return 0;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.floor(.95*sorted.length)];
};

function finiteTelemetry(t) {
  if (!t || typeof t!=='object') return false;
  if (!t.setup || !t.setup.tune || !t.setup.aids) return false;
  for (const value of Object.values(t.setup.tune)) {
    if (Array.isArray(value)) { if (!value.every(Number.isFinite)) return false; }
    else if (typeof value==='number' && !Number.isFinite(value)) return false;
  }
  for (const aids of Object.values(t.setup.aids)) if (typeof aids!=='boolean') return false;
  if (!t.chassis || !t.tires) return false;
  for (const key of ['roll','pitch','heave','downforce']) if (!Number.isFinite(t.chassis[key])) return false;
  for (const key of ['loads','compression']) {
    const list=t.chassis[key];
    if (!Array.isArray(list) || list.length!==4 || !list.every(Number.isFinite)) return false;
  }
  for (const key of ['forward','right','yaw','alphaFront','alphaRear','rearCapacity']) if (!Number.isFinite(t.tires[key])) return false;
  for (const key of ['slips','speeds','usage']) {
    const list=t.tires[key];
    if (!Array.isArray(list) || list.length!==4 || !list.every(Number.isFinite)) return false;
  }
  for (const [key,value] of Object.entries(t)) {
    if (key==='setup' || key==='chassis' || key==='tires') continue;
    if (typeof value==='number' && !Number.isFinite(value)) return false;
    if (Array.isArray(value) && value.some(item=>typeof item==='number' && !Number.isFinite(item))) return false;
  }
  return true;
}

fixture.select(cars[0]);
const wiringProbe=fixture.demo.telemetry();
if (!wiringProbe.setup || !wiringProbe.chassis || !wiringProbe.tires) {
  throw new Error('driving.js did not build race dynamics setup/chassis/tires for options.dynamics');
}

const rows=[];
let failures=0;
for (const course of courses) {
  for (const car of cars) {
    fixture.select(car);
    fixture.demo.setEventMode('race',false); // Solo practice, no rivals
    const button=fixture.trackButtons.find(candidate=>candidate.dataset.track===course);
    if (!button) throw new Error('missing course button '+course);
    button.handlers.click();
    fixture.elements['.drive-ai'].handlers.click(); // Watch AI
    let t=fixture.demo.telemetry();
    const startContact=t.contactCount;
    const startReset=t.resetCount;
    let frames=0, offRoadSeconds=0, peakSlipDeg=0, peakRollDeg=0, peakTireSlip=0, airborneFrames=0;
    let finite=true, finiteFirstFailure=null, sawAI=false, maxLatG=0;
    const slipSamples=[], rollSamples=[];
    for (let i=0;i<maxFrames && !t.finished;i++) {
      t=fixture.frame({},fps);
      frames++;
      if (!finiteTelemetry(t)) { finite=false; if (!finiteFirstFailure) finiteFirstFailure={frame:frames,phase:fixture.demo.eventSnapshot()?.phase}; }
      if (t.profile==='ai') sawAI=true;
      if (t.offCourse && t.speed>1) offRoadSeconds+=dt;
      const bodySlip=t.slideAngle*DEG;
      peakSlipDeg=Math.max(peakSlipDeg,bodySlip);
      slipSamples.push(bodySlip);
      if (t.chassis) {
        const roll=t.chassis.roll*DEG;
        peakRollDeg=Math.max(peakRollDeg,Math.abs(roll));
        rollSamples.push(roll);
      }
      if (t.tires) {
        for (const slip of t.tires.slips) peakTireSlip=Math.max(peakTireSlip,Math.abs(slip));
        maxLatG=Math.max(maxLatG,Math.abs(t.tires.right)/9.81);
      }
      if (t.airborne) airborneFrames++;
    }
    const event=fixture.demo.eventSnapshot() ?? {};
    const finished=Boolean(t.finished && event.phase==='finished');
    const elapsed=Number.isFinite(event.elapsed) ? event.elapsed : t.elapsed;
    const finishTime=Number.isFinite(t.finishTime) ? t.finishTime : null;
    const contacts=Math.max(0,t.contactCount-startContact);
    const resets=Math.max(0,t.resetCount-startReset);
    const p95SlipDeg=p95(slipSamples);
    const p95RollDeg=Math.abs(p95(rollSamples.map(value=>Math.abs(value))));
    const row={
      course, car,
      finished, phase:event.phase ?? null,
      laps:event.laps ?? null, lap:event.lap ?? null,
      eventElapsed:Number.isFinite(elapsed) ? +elapsed.toFixed(3) : null,
      finishTime:finishTime===null ? null : +finishTime.toFixed(3),
      frames, fps,
      offRoadSeconds:+offRoadSeconds.toFixed(2),
      contacts,
      resets,
      peakSlipDeg:+peakSlipDeg.toFixed(1),
      p95SlipDeg:+p95SlipDeg.toFixed(1),
      peakTireSlip:+peakTireSlip.toFixed(3),
      peakRollDeg:+peakRollDeg.toFixed(2),
      p95RollDeg:+p95RollDeg.toFixed(2),
      peakLatG:+maxLatG.toFixed(2),
      airborneFrames,
      finite,
      aiPractice:Boolean(event.aiPractice),
      ai:sawAI,
    };
    const failed=[];
    if (!finished) failed.push((event.phase ?? 'no-finish')+' after '+frames+' frames / '+maxSeconds+'s budget');
    if (!sawAI) failed.push('not AI-driven');
    if (!event.aiPractice) failed.push('event not marked AI practice');
    if (resets!==0) failed.push(`unexpected ${resets} reset(s) inside event`);
    if (!finite) failed.push('non-finite telemetry'+(finiteFirstFailure?' at frame '+finiteFirstFailure.frame:''));
    if (offRoadSeconds>limits.offRoadSeconds) failed.push(`off-road ${row.offRoadSeconds}s > ${limits.offRoadSeconds}s`);
    if (contacts>limits.contacts) failed.push(`contacts ${contacts} > ${limits.contacts}`);
    if (peakSlipDeg>limits.peakSlipDeg) failed.push(`peak slip ${row.peakSlipDeg}deg > ${limits.peakSlipDeg}deg`);
    if (p95SlipDeg>limits.p95SlipDeg) failed.push(`p95 slip ${row.p95SlipDeg}deg > ${limits.p95SlipDeg}deg`);
    if (peakRollDeg>limits.peakRollDeg) failed.push(`peak roll ${row.peakRollDeg}deg > ${limits.peakRollDeg}deg`);
    if (failed.length) {
      failures++;
      rows.push({...row, failed});
      console.log('FAIL '+JSON.stringify({...row, failed}));
    } else {
      rows.push(row);
      console.log('ok   '+JSON.stringify(row));
    }
  }
}
const passed=rows.length-failures;
console.log(`SUMMARY ${passed}/${rows.length} passed; failures=${failures}; limits=${JSON.stringify(limits)}; maxSeconds=${maxSeconds}; fps=${fps}; courses=${courses.join(',')}; cars=${cars.join(',')}`);
if (failures) process.exit(1);
