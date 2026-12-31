// Run in a fresh process with node scripts/akina-pass.test.mjs.
import assert from 'node:assert/strict';
import { akinaPass, demo, elements, frame, select, trackButtons } from './race-fixture.mjs?akinaPass';

trackButtons.find(button=>button.dataset.track==='akina-sprint').handlers.click();
assert.ok(akinaPass?.pass, 'track switch must use the standalone downhill');
const {points, heights, segments, halfWidth, shoulder, bounds, hairpins} = akinaPass;
assert.equal(segments, points.length);
assert.equal(segments, heights.length);
assert.equal(akinaPass.finishIndex, segments-1);
assert.equal(akinaPass.closed, false);
assert.equal(akinaPass.style, 'akina');
assert.ok(halfWidth>=6.3 && halfWidth<=7);
assert.ok(akinaPass.spawn.equals(points[0]));
const edge = halfWidth+shoulder;
let length=0, lastDirection, previousGrade;
const turns=[0];
for (let i=0; i<segments; i++) {
  const p=points[i];
  assert.ok(Math.abs(p.x)+edge<bounds.x && Math.abs(p.y)+edge<bounds.z, 'shoulder outside bounds at '+i);
  assert.ok(heights[i]>0);
  if (!i) continue;
  const direction=p.clone().sub(points[i-1]);
  const step=direction.length(), grade=(heights[i-1]-heights[i])/step;
  assert.ok(step>=2 && step<=3 && grade>0 && grade<.11, 'spacing or grade at '+i);
  length+=step;
  if (lastDirection) {
    assert.ok(Math.abs(grade-previousGrade)<.002, 'abrupt grade change at '+i);
    const angle=Math.atan2(lastDirection.cross(direction),lastDirection.dot(direction));
    turns.push(angle);
    assert.ok(2*Math.sin(Math.abs(angle)/2)*Math.max(20,edge)<step, 'fold or tight bend at '+i);
  }
  lastDirection=direction;
  previousGrade=grade;
  // Even with a full sampling interval of slack, separate shelves must
  // keep both shoulders and collision barriers clear of one another.
  for (let j=0; j<i-40; j++) {
    if (p.distanceToSquared(points[j])<(2*edge+3)**2) assert.fail('road overlap at '+j+' and '+i);
  }
}
assert.ok(length>=5500 && length<=8000);
const drop=heights[0]-heights.at(-1);
assert.ok(drop>=300 && drop<=500);
assert.equal(hairpins.length,5);
let previousTurn=0;
for (const [n,index] of hairpins.entries()) {
  const gap=index-hairpins[n-1];
  if (n) assert.ok(gap>=60 && gap<=125, 'unlinked pin '+n);
  const turn=turns.slice(index-32,index+33).reduce((a,b)=>a+b,0);
  assert.ok(Math.abs(turn)>2.6 && turn*previousTurn<=0, 'missing reversal at '+index);
  previousTurn=turn;
}
console.log('Akina', length.toFixed(0),'m, drop',drop.toFixed(1),'m, apex indices',hairpins);

const cars=['mbattack','nsorchid','lotus','arctic88','toyota'];
const end=points.at(-1);
const forward=end.clone().sub(points.at(-2)).normalize();
const along=t=>(t.x-end.x)*forward.x+(t.z-end.y)*forward.y;
for (const id of cars) {
  select(id);
  elements['.drive-ai'].handlers.click();
  const start=demo.telemetry();
  assert.equal(start.profile,'ai');
  assert.equal(start.vehicle,id);
  assert.equal(start.routeSegments,segments);
  let t=start;
  // Fixed physics substeps, sampled at 10 Hz. No rivals are installed.
  for (let i=0; i<4500 && !t.finished; i++) {
    t=frame({},10);
    assert.ok(Number.isFinite(t.speed) && Number.isFinite(t.height), id);
  }
  // The gate is two samples before the road endpoint. At 10 Hz the
  // crossing can be observed several metres into the braking zone.
  assert.ok(t.finished && t.finishTime>0 && Math.abs(along(t)+5)<8, id+' missed the gate');
  const time=t.finishTime;
  for (let i=0; i<80; i++) {
    const previousSpeed=t.speed;
    t=frame({},10);
    assert.ok(t.finished && t.speed<=previousSpeed+1e-6 && along(t)<=65.01, id+' braking chute');
    assert.equal(t.finishTime,time);
    assert.equal(t.elapsed,time);
  }
  assert.equal(t.speed,0);
  assert.ok(along(t)>0 && Math.abs((t.x-end.x)*forward.y-(t.z-end.y)*forward.x)<halfWidth);
  assert.ok(Math.abs(t.height-heights.at(-1))<.1);
  console.log(id,time.toFixed(2),'s, stopped at',along(t).toFixed(1),'m',t.contactCount-start.contactCount,'contacts',t.resetCount-start.resetCount,'resets');
  assert.equal(t.contactCount,start.contactCount,id+' hit a rail');
  assert.equal(t.resetCount,start.resetCount,id+' reset');
  elements['.drive-reset'].handlers.click();
  const retry=demo.telemetry();
  assert.equal(retry.finished,false);
  assert.equal(retry.finishTime,0);
  assert.equal(retry.elapsed,0);
  assert.ok(Math.hypot(retry.x-points[0].x,retry.z-points[0].y)<1);
  elements['.drive-ai'].handlers.click();
}

// Deliberately drive into both rails on the straight start. A contact-free
// AI run alone would also pass if the collision response were disabled.
for (const steer of [-1,1]) {
  const start=select('toyota');
  let t=start;
  for (let i=0; i<300 && !t.barrierHit; i++) t=frame({throttle:1,steer},60);
  assert.ok(t.barrierHit>0 && t.contactCount>start.contactCount, 'missing rail on steering input '+steer);
  const lateral=Math.abs(t.z-akinaPass.spawn.y);
  assert.ok(lateral>halfWidth-2 && lateral<=halfWidth, 'unexpected rail position '+lateral);
}
