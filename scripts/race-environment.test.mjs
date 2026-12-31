import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createOpponents } from '../src/opponents.js';
import { createRaceEnvironment } from '../src/race-environment.js';

class Param {
  constructor(value=0){this.value=value;this.calls=[];}
  setTargetAtTime(value,time,constant){this.value=value;this.calls.push({value,time,constant});}
  setValueAtTime(value,time){this.value=value;this.calls.push({value,time});}
  cancelScheduledValues(){}
}
class Node {
  constructor(){this.connections=[];this.gain=new Param(1);this.frequency=new Param(440);this.pan=new Param(0);this.Q=new Param(1);this.delayTime=new Param(.1);}
  connect(node){this.connections.push(node);return node;}
  start(){this.started=true;}
}
class Context {
  constructor(){this.currentTime=1;this.nodes=[];}
  createGain(){const node=new Node();this.nodes.push(node);return node;}
  createOscillator(){const node=new Node();this.nodes.push(node);return node;}
  createBiquadFilter(){const node=new Node();this.nodes.push(node);return node;}
  createStereoPanner(){const node=new Node();this.nodes.push(node);return node;}
  createDelay(){const node=new Node();this.nodes.push(node);return node;}
}

test('rivals are attenuated and panned from actual positions with bounded Doppler',()=>{
  const context=new Context(),output=new Node(),engineBus=new Node(),audio=createRaceEnvironment(context,{effectsBus:output,engineBus});
  const cars=[{id:'lotus',x:5,z:3,vx:38,vz:0,speed:40}];
  audio.update({player:{x:0,z:0,vx:30,vz:0},cars,active:true});
  const firstCount=context.nodes.length;
  const voiceGains=context.nodes.filter(n=>n.gain.calls.length);
  const panner=context.nodes.find(n=>n.pan.calls.length);
  assert.ok(panner.pan.value>0,'rival on +Z while travelling +X pans right');
  const closeNode=voiceGains.find(n=>n.gain.calls.some(c=>c.value>0 && Math.abs(c.value-.105)>.001));
  const closeGain=closeNode?.gain.calls.at(-2)?.value;
  assert.ok(closeGain>0 && closeGain<.075);
  const pitchNode=context.nodes.find(n=>n.frequency.calls.length);
  assert.ok(pitchNode.frequency.value<=260 && pitchNode.frequency.value>=38);
  context.currentTime=1.1; cars[0].x=90;
  audio.update({player:{x:0,z:0,vx:30,vz:0},cars,active:true});
  assert.ok(closeNode.gain.calls.at(-2).value<closeGain,'far rival is quieter');
  assert.equal(context.nodes.length,firstCount,'updates allocate no WebAudio nodes');
});

test('trackside pass cues are directional, tunnel reflections are damped, reset is silent',()=>{
  const context=new Context(),output=new Node(),engineBus=new Node(),audio=createRaceEnvironment(context,{effectsBus:output,engineBus});
  audio.update({player:{x:0,z:0,vx:20,vz:0},passingCue:{side:-1,strength:.5,kind:'tree'},tunnelBlend:1,active:true});
  const voiceGains=context.nodes.filter(n=>n.gain.calls.length);
  assert.ok(voiceGains.some(n=>n.gain.calls.some(c=>c.value>0 && c.value<.04)));
  const reflection=context.nodes.find(n=>n.gain.value===.105);
  assert.ok(reflection,'tunnel reflection gain follows tunnel blend');
  assert.equal(context.nodes.filter(n=>n.started).length,6,'passing voice is filtered noise without a tonal oscillator');
  audio.reset();
  assert.ok(voiceGains.every(n=>n.gain.value===0));
  assert.equal(createRaceEnvironment(null).update(),undefined);
});

test('opponent brake-light signal starts dark, stays dark while accelerating, and follows deceleration',()=>{
  const rivals=createOpponents({make:id=>{const model=new THREE.Group();model.name=id;return model;}});
  const points=Array.from({length:601},(_,i)=>new THREE.Vector2(i,0));
  const track={id:'portside',style:'asphalt',closed:false,points,halfWidth:9};
  rivals.reset(track,'lotus');
  const playerPosition=new THREE.Vector3(140,0,0),playerVelocity=new THREE.Vector2(0,0);
  const initial=rivals.soundCars();
  assert.ok(initial.every(car=>car.braking===false),'spawned rivals have dark brake lights');
  rivals.step(1/60,playerPosition,playerVelocity,0);
  let cars=rivals.soundCars();
  assert.ok(cars.every(car=>car.braking===false),'accelerating rivals have dark brake lights');
  let observed=false;
  for(let frame=0;frame<120*9 && !observed;frame++) {
    const before=cars.map(car=>car.speed);
    rivals.step(1/60,playerPosition,playerVelocity,0);
    cars=rivals.soundCars();
    observed=cars.some((car,i)=>car.braking && car.speed<before[i]);
  }
  assert.ok(observed,'brake signal turns on only during a speed-reducing step');
});
