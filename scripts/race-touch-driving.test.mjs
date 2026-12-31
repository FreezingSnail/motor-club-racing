import test from 'node:test';
import assert from 'node:assert/strict';
import {demo,elements,frame,select,setInput,trackButtons} from './race-fixture.mjs?events&circuits';

const run=(n,input={})=>{for(let i=0;i<n;i++) frame(input,60);return demo.telemetry();};

test('touch and controller inputs drive the same car through the same fixed steps',()=>{
  // Pick the car without the fixture's four 60 Hz warm-up frames.
  elements['.drive-vehicle'].value='mbattack';
  elements['.drive-vehicle'].handlers.change();
  trackButtons.find(b=>b.dataset.track==='switchyard').handlers.click();
  demo.setEventMode('drift');
  const pilot=(touch)=>{
    demo.setEventMode('drift');
    // Integer milliseconds keep both replays on identical substep boundaries.
    let now=0;
    demo.pauseAudio(false);
    demo.update(now);
    const path=[];
    for(const [n,throttle,steer,handbrake] of [[80,1,0,false],[10,1,.6,true],[13,0,-.7,false],[20,1,0,false]]) {
      if(touch) demo.setTouchInput({throttle,steer,handbrake});
      setInput(touch?{}:{steer:-steer,throttle,drift:handbrake});
      for(let i=0;i<n;i++) demo.update(now+=25);
      const t=demo.telemetry();
      path.push([t.speed,t.heading,t.steerAngle,t.handbrakeBlend,t.throttleInput]);
    }
    demo.setTouchInput({});
    setInput({});
    demo.pauseAudio(false);
    return path;
  };
  const pad=pilot(false);
  assert.ok(pad[1][2]<0 && pad[1][3]>0);
  assert.deepEqual(pilot(true),pad);
});

test('menu pauses the clock and clears touch state, including without a gamepad API',()=>{
  const pads=navigator.getGamepads;
  try {
    navigator.getGamepads=undefined;
    demo.setEventMode('race');
    assert.equal(demo.canBoost,false);
    demo.setTouchInput({throttle:1,steer:.4});
    run(69);
    const staged=demo.eventSnapshot();
    assert.equal(staged.phase,'countdown');
    demo.setTouchMenuOpen(true);
    run(260);
    assert.deepEqual(demo.eventSnapshot(),staged);
    demo.setTouchMenuOpen(false);
    const t=run(180);
    assert.equal(t.throttleInput,0);
    assert.equal(t.steerInput,0);
    demo.setTouchInput({throttle:1});
    run(48);
    demo.setTouchMenuOpen(true);
    const paused=demo.telemetry();
    run(130);
    assert.deepEqual(demo.telemetry(),paused);
    demo.setTouchMenuOpen(false);
    assert.equal(run(12).throttleInput,0);
  } finally { navigator.getGamepads=pads; }
});

test('a thumb takes over Watch AI and the brake pedal can back out of a stop',()=>{
  select('nsorchid');
  demo.setEventMode('drift');
  assert.equal(demo.canBoost,true);
  elements['.drive-ai'].handlers.click();
  run(96);
  demo.setTouchInput({brake:1});
  const reverse=run(145);
  assert.equal(reverse.profile,'player');
  assert.equal(demo.eventSnapshot().aiPractice,true);
  assert.ok(reverse.reverseRequest && reverse.vLong<0,JSON.stringify([reverse.reverseRequest,reverse.vLong]));
  demo.setTouchInput({});
  assert.equal(run(15).brake,0);
});
