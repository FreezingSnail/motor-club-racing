// Run with --report for baseline capture without the new handling gates.
// Add --trace to emit one CSV sample per frame on stdout.
import assert from 'node:assert/strict';
import { frame, select, elements } from './race-fixture.mjs';

const baseline=process.argv.includes('--baseline');
const report=process.argv.includes('--report'), trace=process.argv.includes('--trace');
const degrees=180/Math.PI;
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
const direction=t=>t.heading-t.driftBeta;
const check=(condition,label)=>{ if(!report && !baseline) assert.ok(condition,label); };
if(trace) console.log('target,steer,mode,frame,speed,throttle,angle,frontSlip,rearSlip,frontLoad,frontDrive,rearDrive,yawRate,travel,contacts');
function enter(kmh) {
  let t=select('mbattack');
  for(let i=0;i<900 && t.speed*3.6<kmh;i++) t=frame({throttle:1});
  assert(t.speed*3.6>=kmh && !t.offCourse && !t.contactActive);
  return t;
}

function arc(kmh,steer,mode='power') {
  let t=enter(kmh);
  const start=t, matched=mode==='matched', frames=matched?180:60;
  let distance=0, turn=0, first=0, maxRear=0;
  for(let i=0;i<frames;i++) {
    const prev=t;
    // Compensate for the steered tire's forward drag to match baseline speed.
    const throttle=matched ? Math.min(1,Math.max(0,(baseline ? .3 : .51)+.7*(kmh/3.6-t.speed))) :
      mode==='coast' ? 0 : mode==='half' ? .5 : 1;
    t=frame({throttle,steer});
    if(trace) console.log([kmh,steer,mode,i,t.speed,t.throttleInput,t.steerAngle,t.measuredSlipFront,
      t.measuredSlipRear,t.loadFrontShare,t.frontDrive,t.rearDrive,t.yawRate,direction(t),t.contactCount].join(','));
    assert(!t.offCourse && t.contactCount===start.contactCount && t.resetCount===start.resetCount && !t.airborne);
    assert.equal(t.rearDrive,0);
    if(matched && i<60) continue;
    turn+=wrap(direction(t)-direction(prev))*Math.sign(steer);
    distance+=(prev.speed+t.speed)/120;
    if(i===11) first=turn*degrees;
    maxRear=Math.max(maxRear,Math.abs(t.measuredSlipRear));
  }
  const result={kmh,steer,mode,angle:turn*degrees,radius:distance/turn,exit:t.speed*3.6,
    meanSpeed:distance*3.6/(matched?2:1),first,maxRear};
  assert(Object.values(result).every(v=>typeof v==='string'||Number.isFinite(v)) && turn>0);
  if(!trace) console.log(JSON.stringify(result,(_,v)=>typeof v==='number'?+v.toFixed(3):v));
  return result;
}
for(const kmh of [50,80,120]) {
  const sweep=Array.from({length:10},(_,i)=>arc(kmh,(i+1)/10));
  const full=sweep.at(-1), mirrored=arc(kmh,-1);
  check(Math.abs(full.radius/mirrored.radius-1)<.02,'Left/right radius');
  if(kmh===50) continue;
  for(let i=6;i<10;i++) check(sweep[i].radius<=sweep[i-1].radius/.98,kmh+' curvature step '+(i+1));
  if(kmh===80) {
    check(full.angle>=41 && full.radius<=35 && full.exit>=93 && full.first>=5.5,'80 km/h turn-in and exit');
    check(sweep[5].radius/full.radius>=1.1,'Last 40% of steering should tighten the line');
  } else check(full.angle>=30 && full.radius<=66 && full.exit>=123,'120 km/h turn-in and exit');
  const held=arc(kmh,1,'matched');
  check(Math.abs(held.meanSpeed-(kmh===80?79.85:118.65))<=1,'Comparable speed');
  check(held.radius<=(kmh===80?20.91:49.1),'Matched-speed radius');
  const half=arc(kmh,1,'half'), coast=arc(kmh,1,'coast');
  check(coast.radius<half.radius && half.radius<full.radius,'Throttle should still control the line');
}

// Exercise the actual keyboard handlers independently of the gamepad.
const keyDown=key=>elements.canvas.handlers.keydown({key,preventDefault(){},stopPropagation(){}});
const keyUp=key=>elements.canvas.handlers.keyup({key});
const taps=[];
for(const ticks of [3,6,12]) {
  enter(80);
  keyDown('a');
  let t;
  for(let i=0;i<ticks;i++) t=frame({throttle:.5});
  taps.push(t.steerAngle);
  keyUp('a');
  keyDown('d');
  for(let i=0;i<6;i++) t=frame({throttle:.5});
  check(t.steerAngle<0,'Keyboard reversal');
  keyUp('d');
  for(let i=0;i<60;i++) t=frame({throttle:.5});
  check(Math.abs(t.steerAngle)<1e-5 && Math.abs(t.yawRate)<.05,'Keyboard release');
}
if(!trace) console.log('Keyboard tap angles',taps);
check(taps[0]>0 && taps[0]<taps[1] && taps[1]<=taps[2],'Progressive keyboard response');
