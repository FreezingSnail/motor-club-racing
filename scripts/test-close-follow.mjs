// Measure the actual sightline. --report also runs against the original rig.
import assert from 'node:assert/strict';
const report=process.argv.includes('--report');
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
const deg=180/Math.PI;
const rows=[];

function close(demo) {
  for(let i=0;i<5 && demo.cameraName()!=='Close Follow';i++) demo.cycleCamera();
  assert.equal(demo.cameraName(),'Close Follow');
}

function sample({demo,THREE},t) {
  const c=demo.camera;
  const d=c.getWorldDirection(new THREE.Vector3());
  const anchor=new THREE.Vector3(t.renderX,t.height+1.2,t.renderZ);
  const offset=Math.abs(anchor.clone().project(c).x)/2;
  const cross=Math.abs((anchor.x-c.position.x)*d.z-(anchor.z-c.position.z)*d.x)/Math.hypot(d.x,d.z);
  assert.ok(Number.isFinite(offset+cross+c.fov));
  if(!report) {
    assert.ok(cross<.001 && offset<.05,JSON.stringify({cross,offset}));
    assert.ok(Math.abs(c.matrixWorld.elements[1])<1e-5);
    assert.equal(c.fov,64);
    assert.equal(t.cameraRoll,0);
    assert.equal(t.cameraSway,0);
  }
  return {yaw:Math.atan2(d.x,d.z),offset};
}

function run(fixture,cadence,series) {
  const {select,demo,frame}=fixture;
  let t=select('mbattack');
  close(demo);
  const fps=cadence[0];
  for(let i=0;i<30*fps && t.speed*3.6<100;i++) t=frame({throttle:1},fps);
  assert.ok(t.speed*3.6>=100);
  const {contactCount,resetCount}=t;
  let previous,prevRate,peak=0,peakFrame=0,pan=0,accel=0,maxOffset=0;
  const rates=[];
  // frame() advances the mock clock AFTER updating the camera.
  for(let i=0,time=0,dt=1/fps;time<4-1e-8;i++) {
    const hz=cadence[i%cadence.length];
    t=frame({throttle:.5,steer:Math.floor(2*time+1e-8)%2?-1:1},hz);
    const {yaw,offset}=sample(fixture,t);
    maxOffset=Math.max(maxOffset,offset);
    if(previous!==undefined) {
      const delta=wrap(yaw-previous)*deg, rate=delta/dt;
      rates.push(Math.abs(rate));
      if(Math.abs(rate)>peak) {peak=Math.abs(rate);peakFrame=i;}
      if(prevRate!==undefined) accel=Math.max(accel,Math.abs(rate-prevRate)/dt);
      pan+=Math.abs(delta);
      prevRate=rate;
    }
    previous=yaw;
    dt=1/hz;
    time+=dt;
  }
  assert.equal(t.contactCount,contactCount);
  assert.equal(t.resetCount,resetCount);
  rates.sort((a,b)=>a-b);
  const p95=rates[Math.ceil(.95*rates.length)-1];
  rows.push({series,fps:cadence.join('/'),peak,peakFrame,p95,pan,accel,maxOffset});
  if(!report) assert.ok(peak<=75 && pan<=110,JSON.stringify(rows.at(-1)));
}

for(const fps of [30,60,120]) {
  run(await import('./race-fixture.mjs?fps='+fps),[fps],'fresh');
}
const shared=await import('./race-fixture.mjs');
for(const fps of [30,60,120,30,60,120]) run(shared,[fps],'reused');
run(shared,[30,60,120],'mixed');
console.table(rows);

if(!report) {
  const {demo,select,reset,frame,elements}=shared;
  reset();
  elements.canvas.handlers.keydown({key:'s',preventDefault(){},stopPropagation(){}});
  for(let i=0;i<90;i++) sample(shared,frame({}));
  assert.ok(demo.telemetry().vLong<0);
  elements.canvas.handlers.keyup({key:'s'});
  for(const id of ['sunliner','toyota','mbattack']) {
    select(id);
    close(demo);
    assert.ok(demo.seedHighAngleSlideForTest(1.25,24));
    for(let i=0;i<60;i++) sample(shared,frame({steer:-1}));
    assert.equal(demo.cycleCamera(),'Chase');
    frame({});
    close(demo);
    sample(shared,frame({}));
    demo.pauseAudio(true);
    sample(shared,frame({}));
    demo.pauseAudio(false);
    sample(shared,reset());
    const {heading}=demo.telemetry();
    const {yaw}=sample(shared,demo.telemetry());
    assert.ok(Math.abs(wrap(yaw-heading-Math.PI/2))<1e-6);
  }
  // Hold the car still, starting the real camera filter at the antipode.
  for(const fps of [30,60,120]) {
    const {heading}=reset();
    demo.seedOppositeCameraForTest();
    demo.pauseAudio(false); // zero-dt sample at the selected cadence
    let remaining=Math.PI;
    for(let i=0;i<=Math.round(1.1*fps);i++) {
      const t=frame({},fps);
      assert.equal(t.heading,heading);
      const {yaw}=sample(shared,t);
      const error=Math.abs(wrap(yaw-heading-Math.PI/2));
      if(i===0) assert.ok(Math.abs(error-Math.PI)<1e-6);
      else assert.ok(error<remaining && remaining-error<=5/fps+1e-6);
      remaining=error;
    }
    console.log('Half-turn residual at 1.1s',fps,remaining*deg);
    assert.ok(remaining<=.05*Math.PI);
  }
}
