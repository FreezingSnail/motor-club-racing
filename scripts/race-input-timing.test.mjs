import assert from 'node:assert/strict';
import test from 'node:test';
import {demo,elements,setInput} from './race-fixture.mjs?events&circuits';

const key=(key,down,timeStamp)=>elements.canvas.handlers[down?'keydown':'keyup']({
  key,timeStamp,preventDefault(){},stopPropagation(){}
});
// 4.0 s run-up lets the car reach the same test speed with the current launch/inertia.
const start=4000;
function approach() {
  elements['.drive-vehicle'].value='mbattack';
  elements['.drive-vehicle'].handlers.change();
  demo.setEventMode('race',false);
  demo.pauseAudio(false);
  setInput({throttle:1});
  for(let ms=0;ms<=start;ms+=25) demo.update(ms);
  setInput({});
  const t=demo.telemetry();
  assert.ok(t.speed>27);
  return t;
}

function tap(fps,delay,duration,touch) {
  const before=approach();
  const changes=[[delay,true],[delay+duration,false]];
  for(let n=1;n<=fps*.6;n++) {
    const now=n*1000/fps;
    while(changes.length && changes[0][0]<=now) {
      const [offset,down]=changes.shift();
      if(touch) demo.setTouchInput({steer:down ? -.42 : 0},start+offset);
      else key('a',down,start+offset);
    }
    demo.update(start+now);
  }
  const t=demo.telemetry();
  assert.equal(t.contactCount,before.contactCount);
  assert.equal(t.steerAngle,0);
  return t.heading-before.heading;
}

for(const touch of [false,true]) {
  test((touch?'touch':'keyboard')+' taps survive slow renders at the same physics steps',()=>{
    for(const [delay,duration] of [[5,25],[20,50],[44,50]]) {
      const reference=tap(120,delay,duration,touch);
      assert.ok(reference>.005);
      for(const fps of [10,30,60]) {
        const actual=tap(fps,delay,duration,touch);
        assert.ok(Math.abs(actual-reference)<1e-6,JSON.stringify({fps,actual,reference}));
      }
    }
  });
}

test('pointer cancellation discards touch history while preserving keyboard timing',()=>{
  approach();
  demo.setTouchInput({steer:-1,handbrake:true},start+5);
  key('d',true,start+40);
  demo.setTouchInput({});
  demo.update(start+50);
  const t=demo.telemetry();
  assert.equal(t.handbrakeBlend,0);
  assert.ok(t.steerAngle<0);
  key('d',false,start+55);
  demo.update(start+100);
  assert.equal(demo.telemetry().steerAngle,0);
});

test('blur, pause, menus, AI and retry discard pending driving input',()=>{
  for(const interrupt of [
    ()=>elements.canvas.handlers.blur(),
    ()=>{demo.pauseAudio(true);demo.pauseAudio(false);},
    ()=>{demo.setTouchMenuOpen(true);demo.setTouchMenuOpen(false);},
    ()=>{elements['.drive-ai'].handlers.click();elements['.drive-ai'].handlers.click();},
    ()=>elements['.drive-reset'].handlers.click()
  ]) {
    approach();
    key('w',true,start+10);
    demo.setTouchInput({steer:1,throttle:1},start+20);
    interrupt();
    demo.update(start+50);
    demo.update(start+100);
    const t=demo.telemetry();
    assert.equal(t.steerInput,0);
    assert.equal(t.throttleInput,0);
    assert.notEqual(demo.eventSnapshot().phase,'countdown');
  }
});

test('a long stall consumes old edges and only simulates the latest 100 ms',()=>{
  const before=approach();
  key('a',true,start+5);
  key('a',false,start+55);
  demo.update(start+500);
  const t=demo.telemetry();
  assert.ok(t.elapsed-before.elapsed<=.100001);
  assert.equal(t.steerAngle,0);
  assert.ok(Math.abs(t.heading-before.heading)<.001);
});

for(const pressed of [false,true]) {
  test('AI takeover honors a pending Shift '+(pressed?'press':'release'),()=>{
    setInput({});
    demo.setEventMode('drift');
    elements['.drive-ai'].handlers.click();
    demo.pauseAudio(false);
    demo.update(0);
    if(!pressed) key('Shift',true,25);
    demo.update(40);
    assert.equal(demo.telemetry().profile,'ai');
    key('Shift',pressed,42);
    key('a',true,45);
    for(const now of [60,100]) {
      demo.update(now);
      const t=demo.telemetry();
      assert.equal(t.profile,'player');
      assert.equal(t.boostInput,pressed);
    }
    elements.canvas.handlers.blur();
  });
}
