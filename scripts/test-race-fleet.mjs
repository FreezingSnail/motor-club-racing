// Player-only regression. The fixture starts on the flat oversized test pad.
// Keep the gamepad, input filtering and actual 120 Hz simulation in the loop.
import assert from 'node:assert/strict';
import { demo, frame, select, trackButtons } from './race-fixture.mjs';

// Baseline braking distances from 22 to 0.55 m/s and full-power radii from 80 km/h.
// Recorded before the wheel force and steering changes at fcdc221.
const reference={
  mbattack:[18.7,40.5], nsorchid:[19.9,49.1], lotus:[20.2,57.7],
  arctic88:[21.1,54.1], toyota:[24.7,60.1], sunliner:[25.5,42.2],
};
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
assert.equal(demo.telemetry().track,'test');

function accelerate(id,speed) {
  let t=select(id);
  for(let i=0;i<600 && t.speed<speed;i++) t=frame({throttle:1});
  assert.ok(t.speed>=speed && t.vehicle===id);
  return t;
}

function clean(input) {
  const t=frame(input);
  assert.ok(!t.offCourse && !t.contactActive && !t.airborne && Number.isFinite(t.speed+t.heading));
  return t;
}

function reversal(id,kmh) {
  let t=accelerate(id,kmh/3.6);
  for(let i=0;i<30;i++) t=clean({throttle:.6,steer:.45});
  assert.ok(t.yawRate>.1,id+' positive response');
  for(let i=0;i<90;i++) t=clean({throttle:.4,steer:-.35});
  assert.ok(t.yawRate<-.1,id+' opposite response');
  for(let i=0;i<120;i++) t=clean({throttle:.25});
  assert.ok(Math.abs(t.yawRate)<.1 && Math.abs(t.steerAngle)<.001,id+' straightens after release');
}

function radius(id) {
  let t=accelerate(id,80/3.6), distance=0, angle=0;
  for(let i=0;i<60;i++) {
    const before=t;
    t=clean({steer:1,throttle:1});
    distance+=(t.speed+before.speed)/120;
    angle+=wrap((t.heading-t.driftBeta)-(before.heading-before.driftBeta));
  }
  assert.ok(angle>0 && t.speed>22,id+' full-power exit');
  return distance/angle;
}

function braking(id) {
  let t=accelerate(id,22), distance=0;
  // Service braking ends at 0.5 m/s. Exclude the low-speed coast to rest.
  for(let i=0;i<600 && t.speed>.55;i++) {
    const before=t;
    t=clean({brake:1});
    distance+=Math.hypot(t.x-before.x,t.z-before.z);
  }
  assert.ok(t.speed<=.55,id+' reaches walking speed');
  return distance;
}

for(const [id,[stop,turn]] of Object.entries(reference)) {
  reversal(id,50);
  reversal(id,80);
  const metres=braking(id), arc=radius(id);
  assert.ok(Math.abs(metres/stop-1)<.05,id+' braking consistency');
  assert.ok(arc<turn,id+' tighter path under power');
  console.log(id,'stop m',metres.toFixed(1),'turn m',arc.toFixed(1));
}

// Ensure grip control releases the rack for both directions of a linked drift.
for(const side of [-1,1]) {
  accelerate('nsorchid',18);
  function drive(frames,steer,drift=false) {
    let t;
    for(let i=0;i<frames;i++) t=clean({throttle:.74,steer:side*steer,drift});
    return t;
  }
  drive(15,.65,true);
  const first=drive(32,0);
  assert.equal(first.driftPhase,'hold');
  assert.equal(first.driftSide,side);
  assert.equal(drive(9,-1,true).driftPhase,'transition');
  const linked=drive(55,-.25);
  assert.equal(linked.driftPhase,'hold');
  assert.equal(linked.driftSide,-side);
  assert.ok(linked.speed>=first.speed*.9);
}

// At the same entry speed, the AWD rally car should pull out harder and
// turn more sharply than Voltage on each loose surface.
for(const [track,surface] of [['dakar','packed-dirt'],['redstone','gravel'],['alpine','snow']]) {
  trackButtons.find(b=>b.dataset.track===track).handlers.click();
  function looseTurn(id) {
    let t=accelerate(id,10);
    const start=t.heading-t.driftBeta;
    for(let i=0;i<30;i++) {
      t=clean({throttle:.7,steer:1});
      assert.equal(t.surface,surface);
    }
    return {turn:wrap(t.heading-t.driftBeta-start),speed:t.speed};
  }
  const street=looseTurn('mbattack'), rally=looseTurn('arctic88');
  const drift=looseTurn('nsorchid'), truck=looseTurn('toyota'), raid=looseTurn('lotus');
  assert.ok(Math.min(truck.speed,rally.speed,raid.speed)>drift.speed,track+' rally exits');
  assert.ok(rally.turn>Math.max(truck.turn,raid.turn,drift.turn),track+' Arctic rotation');
  assert.ok(street.turn>0 && street.turn<rally.turn*.9 && street.speed<rally.speed,track);
}
