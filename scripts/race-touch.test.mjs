import test from 'node:test';
import assert from 'node:assert/strict';
import { readTouches, bindDriveControls } from '../src/race-touch.js';

test('multiple pedals and duplicate fingers release independently', () => {
  const held = new Map([
    [1, {action:'right', steer:.75}], [2, {action:'throttle'}],
    [3, {action:'throttle'}], [4, {action:'handbrake'}], [5, {action:'boost'}],
  ]);
  held.delete(2);
  assert.deepEqual(readTouches(held), {steer:.75, throttle:1, brake:0, handbrake:true, boost:true});
  held.delete(3);
  held.delete(5);
  held.set(6, {action:'brake'});
  assert.deepEqual(readTouches(held), {steer:.75, throttle:0, brake:1, handbrake:true, boost:false});
  held.clear();
  assert.deepEqual(readTouches(held), {steer:0, throttle:0, brake:0, handbrake:false, boost:false});
});

test('releasing the newest steering pointer restores the previous thumb', () => {
  const held = new Map([[5, {action:'left', steer:-1}], [3, {action:'right', steer:1}]]);
  assert.equal(readTouches(held).steer, 1);
  held.delete(3);
  assert.equal(readTouches(held).steer, -1);
});

// Exercise the actual pointer handlers with a minimal DOM and captured routes.
// The pedal seams are x=300 and y=200. Steering has 60px of travel.
function rig({buttons=false, canBoost=true}={}) {
  const host = new EventTarget();
  const doc = Object.assign(new EventTarget(), {defaultView:host});
  const controls = Object.assign(new EventTarget(), {ownerDocument:doc});
  const steering = Object.assign(new EventTarget(), {
    style:{setProperty(){}}, getBoundingClientRect:()=>({left:10, width:60/.33}),
  });
  const pedals = new EventTarget();
  const captured = new Map();
  const targets = {'.touch-steer':steering, '.touch-pedals':pedals};
  const keys = {};
  for (const action of ['left','right','brake','throttle','boost','handbrake']) {
    const group = ['left','right'].includes(action) ? steering : pedals;
    keys[action] = targets['[data-drive='+action+']'] = Object.assign(new EventTarget(), {
      dataset:{drive:action}, setAttribute(name,value){this[name]=value;},
      setPointerCapture(id){captured.set(id,group);},
      getBoundingClientRect:()=>({left:304, top:204, right:296, bottom:196}),
    });
  }
  controls.querySelector = selector => targets[selector];
  controls.querySelectorAll = () => Object.values(keys);
  const viewer = {canBoost, canvas:{focus(){}},
    setTouchInput(input,time){this.input=input; this.time=time;}};
  const actions = bindDriveControls(controls,viewer,{checked:buttons});
  function send(target,type,pointerId,clientX,clientY) {
    const event = Object.assign(new Event(type), {pointerId,clientX,clientY,button:0});
    target.dispatchEvent(event);
    if (['pointerdown','pointerup'].includes(type)) assert.equal(viewer.time,event.timeStamp);
    return viewer.input;
  }
  return {...actions,keys,viewer,
    down:(action,id,x,y)=>send(keys[action],'pointerdown',id,x,y),
    move:(id,x,y)=>send(captured.get(id),'pointermove',id,x,y),
    end:(id,type='pointerup')=>send(host,type,id),
    hide:()=>send(doc,'visibilitychange'),
  };
}

test('floating pad starts neutral, unwinds overshoot immediately and crosses through center',()=>{
  const {down,move,end}=rig();
  assert.equal(down('left',1,45,240).steer,0);
  assert.equal(move(1,45,150).steer,0);
  assert.ok(Math.abs(move(1,75,200).steer-.5)<1e-8);
  assert.equal(move(1,170,150).steer,1);
  assert.ok(Math.abs(move(1,155,200).steer-.75)<1e-8);
  assert.equal(move(1,110,240).steer,0);
  assert.equal(move(1,30,240).steer,-1);
  assert.equal(end(1).steer,0);
  assert.equal(down('right',2,135,240).steer,0);
});

test('two thumbs can steer while switching pedals, pulling the handbrake and boosting',()=>{
  const {down,move,end,keys}=rig();
  down('right',1,120,240);
  move(1,60,240);
  down('throttle',2,350,240);
  assert.equal(move(2,298,240).throttle,1);
  assert.deepEqual(move(2,250,240),{steer:-1,throttle:0,brake:1,handbrake:false,boost:false});
  assert.equal(move(2,304,240).brake,1);
  move(2,350,240);
  assert.equal(move(2,350,197).handbrake,false);
  assert.deepEqual(move(2,350,175),{steer:-1,throttle:1,brake:0,handbrake:true,boost:false});
  assert.equal(keys.throttle['aria-pressed'],'true');
  assert.equal(keys.handbrake['aria-pressed'],'true');
  assert.deepEqual(move(2,250,175),{steer:-1,throttle:1,brake:0,handbrake:false,boost:true});
  assert.equal(move(2,350,240).boost,false);
  assert.equal(end(1).throttle,1);
  assert.equal(end(2).throttle,0);
});

test('without boost the whole upper row pulls the handbrake, with optional power',()=>{
  const {down,move,end}=rig({canBoost:false});
  assert.equal(down('handbrake',4,250,175).throttle,0);
  assert.equal(move(4,350,175).handbrake,true);
  end(4);
  down('throttle',5,350,240);
  assert.deepEqual(move(5,250,175),{steer:0,throttle:1,brake:0,handbrake:true,boost:false});
});

test('cancel and capture loss release each pointer independently, hiding clears all',()=>{
  const {down,move,end,hide,viewer}=rig();
  down('throttle',1,350,240);
  down('throttle',2,350,240);
  assert.equal(end(1,'pointercancel').throttle,1);
  assert.equal(viewer.time,undefined);
  assert.equal(end(2,'lostpointercapture').throttle,0);
  down('left',3,60,240);
  move(3,120,240);
  down('brake',4,250,240);
  assert.deepEqual(hide(),{steer:0,throttle:0,brake:0,handbrake:false,boost:false});
  assert.equal(move(3,10,240).steer,0);
});

test('optional steering buttons start gently, transfer across the seam and release',()=>{
  const {down,move,end,advance,viewer}=rig({buttons:true});
  assert.equal(down('left',1,45,240).steer,-.28);
  advance();
  assert.ok(viewer.input.steer<=-.28);
  advance(performance.now()+240);
  assert.equal(viewer.input.steer,-1);
  assert.equal(move(1,150,240).steer,.28);
  assert.equal(end(1).steer,0);
});

test('edge starts shorten only the left drag and unwind immediately at the screen edge',()=>{
  const {down,move}=rig();
  assert.equal(down('left',1,30,240).steer,0);
  assert.equal(move(1,20,240).steer,-.5);
  assert.equal(move(1,10,240).steer,-1);
  assert.equal(move(1,4,240).steer,-1);
  assert.equal(move(1,9,240).steer,-.75);
  assert.equal(move(1,24,240).steer,0);
  assert.ok(Math.abs(move(1,54,240).steer-.5)<1e-8);
});
