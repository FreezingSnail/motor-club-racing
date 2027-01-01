export { planRaceLine } from './opponents.js';
import { createGhostRecorder, ghostTimeAtProgress, sampleGhost, sanitizeGhost } from './race-ghost.js';
// One fixed-step clock per driving demo. Only complete, forward laps count.
export function createRaceSession(section) {
  const courses = {
    portside:'Asphalt · Intermediate', redstone:'Gravel · Advanced',
    industrial:'Drift park', coastal:'Expressway', alpine:'Snow & ice', outback:'Cross-country',
    switchyard:'Time attack', dakar:'Desert', playground:'Drift practice',
    'akina-sprint':'Asphalt · Sprint', 'usui-sprint':'Asphalt · Sprint',
  };
  const actions = section.querySelector('.drive-actions');
  let panel, details, route, trap, inZone, gateCount;
  if (actions?.insertAdjacentHTML) {
    actions.insertAdjacentHTML('beforebegin', '<div class="race-panel" hidden><strong></strong><details><summary>Telemetry</summary><output></output></details></div>');
    panel = section.querySelector('.race-panel');
    details = panel.querySelector('details');
  }
  const records = new Map();
  const ghostRecorder = createGhostRecorder();
  let splits, bestSplits, splitDelta, bestGhost, ghostDelta;
  // Store the two elapsed split times with the lap that set the record.
  // A quick sector from a cut or an abandoned lap must never become the target.
  function restore(record) {
    if (!record || !Number.isFinite(record.time) || record.time<=0 || record.time>=best) return;
    const times=record.splits;
    if (route==='switchyard' && !(Array.isArray(times) && times.length===2 &&
      times.every(Number.isFinite) && times[0]>0 && times[1]>times[0] && times[1]<record.time)) return;
    best=record.time;
    bestSplits=times ?? [];
    bestGhost=sanitizeGhost(record.ghost);
  }
  let key, course, last, best, previous, gate, valid, time, points, chain, grace, active, lapProgressNow;
  function reset(track, vehicle, assist='auto', revision) {
    course = courses[track];
    route = track;
    trap = 0;
    inZone = false;
    gateCount = route==='outback' ? 8 : 16;
    key = 'comfyrv.lap.v2.' + track + '.' + vehicle + '.' + assist + (revision ? '.'+revision : '');
    splits=[];
    bestSplits=[];
    splitDelta=null;
    bestGhost=null;
    ghostDelta=null;
    ghostRecorder.reset();
    best=Infinity;
    restore(records.get(key));
    if (course && typeof window !== 'undefined') try {
      const saved = JSON.parse(localStorage.getItem(key));
      restore(typeof saved==='number' ? {time:saved} : saved);
    } catch { /* Storage may be unavailable in private browsing. */ }
    previous = last = time = points = chain = grace = 0;
    lapProgressNow = 0;
    gate = 1;
    valid = true;
    active = false;
    if (panel) panel.hidden = !course;
  }
  function step(dt, progress, onRoad, speed, angle, contact, ai, pose) {
    if (!course) return;
    if (ai) { valid = false; active = false; ghostDelta = null; ghostRecorder.reset(); return; }
    if (!active && speed < .5) return;
    active = true;
    time += dt;
    const from = previous;
    const delta = progress - from;
    previous = progress;
    const travel = delta - Math.round(delta);
    const lapProgress = progress + (delta < -.5 ? 1 : 0);
    lapProgressNow = lapProgress;
    if (pose && valid) {
      ghostRecorder.sample(time, pose.x, pose.y, pose.z, pose.heading, lapProgress);
    }
    // Raid allows off-road lines between gates. Require the car to cross
    // each gate on the route itself, in order, including the finish.
    const raid=route==='outback';
    if (!raid && (!onRoad || Math.abs(travel) > .025)) {
      valid = false;
      ghostRecorder.reset();
      ghostDelta = null;
    }
    if (valid && bestGhost) ghostDelta = time - ghostTimeAtProgress(bestGhost, lapProgress);
    else ghostDelta = null;
    const crossing=travel>0 && travel<.025 && onRoad;
    if (route==='switchyard' && valid && crossing && splits.length<2) {
      const line=(splits.length+1)/3;
      if (from<line && progress>=line) {
        const reference=bestSplits[splits.length];
        splits.push(time);
        splitDelta=reference===undefined ? null : time-reference;
      }
    }
    if (route==='coastal' && crossing && from<.18 && progress>=.18) trap=Math.round(speed*3.6);
    inZone=route==='industrial' && ((progress>=.12 && progress<=.33) || (progress>=.55 && progress<=.83));
    if (delta < -.5) {
      splitDelta=null;
      if (valid && gate === gateCount && crossing && (route!=='switchyard' || splits.length===2)) {
        if (route==='switchyard' && Number.isFinite(best)) splitDelta=time-best;
        last = time;
        if (time < best) {
          best = time;
          bestSplits=splits;
          const ghost=pose ? ghostRecorder.finish(time,{...pose,progress:lapProgress}) : null;
          bestGhost=ghost;
          const record={time:best,splits:bestSplits};
          if (ghost) record.ghost=ghost;
          records.set(key,record);
          if (typeof window !== 'undefined') try {
            localStorage.setItem(key,JSON.stringify(record));
          } catch { /* Session record retained. */ }
        }
      }
      ghostRecorder.reset();
      ghostDelta=null;
      splits=[];
      time = 0;
      gate = 1;
      valid = onRoad && travel > 0 && travel < .025;
    } else if (delta > .5) {
      valid = false;
      ghostRecorder.reset();
      ghostDelta = null;
    }
    else if (crossing && progress >= gate / gateCount && from < gate / gateCount) gate++;
    if (contact || !onRoad || angle > 1.3) grace = 0;
    else if (speed > 6 && angle > .2 && travel > 0) {
      chain += dt;
      grace = .8;
      points += speed * angle * dt * (inZone ? 2 : 1) * Math.min(5, 1 + Math.floor(chain / 2));
    } else grace -= dt;
    if (grace <= 0) chain = 0;
  }
  // Open point-to-point stages finish once instead of wrapping a lap.
  function finish(pose, ai = false) {
    if (!course || ai || !active || !valid || gate < gateCount || !(time > 0)) return false;
    last = time;
    if (time < best) {
      best = time;
      bestSplits = splits;
      const ghost = pose ? ghostRecorder.finish(time, { ...pose, progress: pose.progress ?? lapProgressNow }) : null;
      bestGhost = ghost;
      const record = { time: best, splits: bestSplits };
      if (ghost) record.ghost = ghost;
      records.set(key, record);
      if (typeof window !== 'undefined') try {
        localStorage.setItem(key, JSON.stringify(record));
      } catch { /* Session record retained. */ }
    }
    ghostRecorder.reset();
    ghostDelta = null;
    splits = [];
    time = 0;
    active = false;
    return true;
  }
  const clock = seconds => Number.isFinite(seconds) && seconds > 0
    ? Math.floor(seconds / 60) + ':' + (Math.floor(seconds * 100) % 6000 / 100).toFixed(2).padStart(5,'0') : '—';
  function render(surface, yaw, steer, ai, event) {
    if (!panel || (!course && !event)) return;
    panel.hidden=false;
    const lap = ai ? 'AI practice' : valid ? 'Lap ' + clock(time) : 'Invalid lap';
    const delta=splitDelta===null ? '' : '  '+(splitDelta>0 ? '+' : '')+splitDelta.toFixed(2)+'s vs best';
    const ghostText=!ai && ghostDelta!==null ? 'Ghost '+(ghostDelta>0 ? '+' : '')+ghostDelta.toFixed(2)+'s' : '';
    const sector = route==='switchyard' ? (valid ? 'Sector '+(splits.length+1)+'/3'+
        (splits.length ? ' · Split '+clock(splits.at(-1)) : '') + delta : 'Cross the line to retry')
      : route==='outback' ? (gate===8 ? 'Finish gate' : 'Next gate '+gate+'/7')
      : route==='coastal' ? 'Speed trap '+(trap ? trap+' km/h' : 'ahead')
      : route==='industrial' ? (inZone ? 'Double drift points' : 'Link the marked turns') : '';
    let fields;
    if (event) {
      const gate=event.missedGate ? 'Missed gate · return to the marker' :
        route==='outback' ? event.nextGate===8 ? 'Finish gate' : 'Gate '+event.nextGate+'/7' : '';
      const label=event.aiPractice ? 'AI practice' : event.practice ? 'Solo' : event.mode==='race' ? 'Race' : 'Drift';
      fields=event.mode==='drift'
        ? [label,event.score.toLocaleString()+' pts','×'+event.multiplier+(event.combo ? ' · '+event.combo+' link' : ''),
          event.inZone ? 'Double zone ×2' : gate,
          'Best '+event.bestScore.toLocaleString()+' pts']
        : [label,event.total>1 && 'P'+event.place+'/'+event.total,
          route==='akina-sprint' ? 'Downhill' : 'Lap '+event.lap+'/'+event.laps,clock(event.elapsed),
          gate || (!event.aiPractice && route!=='industrial' && sector),
          !event.aiPractice && Number.isFinite(best) && 'Best lap '+clock(best),
          !event.aiPractice && ghostText];
    } else {
      fields=[course, ai ? '' : sector, lap, 'Last ' + clock(last), 'Best ' + clock(best), ghostText,
        route==='switchyard' ? '' : 'Drift ' + Math.floor(points) + ' ×' + Math.min(5,1 + Math.floor(chain / 2))];
    }
    panel.querySelector('strong').textContent=fields.filter(Boolean).join('   ·   ');
    if (details.open) details.querySelector('output').textContent =
      surface.name + ' · Grip ' + surface.grip.toFixed(2) + ' · Yaw ' + Math.round(yaw*180/Math.PI) + '°/s · Steer ' + Math.round(steer*180/Math.PI) + '°';
  }
  return {reset,step,render,finish,
    get lapTime() { return time; },
    get ghost() { return bestGhost; },
    ghostAt(at) { return sampleGhost(bestGhost, at); },
    get ghostDelta() { return ghostDelta; },
    snapshot:()=>({last,best,valid,gate,points,chain,trap,inZone,splits:[...splits],splitDelta,ghostDelta})};
}
