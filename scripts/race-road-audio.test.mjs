import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoadAudio, ROAD_SURFACE_TUNING, ROAD_HIT_TUNING } from '../src/race-road-audio.js';

class Param {
  constructor(value=0) { this.value=value; this.calls=[]; }
  _log(op,...args) { this.calls.push({op,args}); }
  cancelScheduledValues(t) { this._log('cancel',t); return this; }
  setValueAtTime(v,t) { this.value=v; this._log('set',v,t); return this; }
  linearRampToValueAtTime(v,t) { this.value=v; this._log('linear',v,t); return this; }
  exponentialRampToValueAtTime(v,t) { this.value=v; this._log('exponential',v,t); return this; }
  setTargetAtTime(v,t,c) { this.value=v; this._log('target',v,t,c); return this; }
}
class BaseNode {
  constructor(context) { this.context=context; this.outputs=[]; }
  connect(node) { this.outputs.push(node); return node; }
  disconnect() { this.outputs=[]; }
}
class GainNode extends BaseNode {
  constructor(context,value=1) { super(context); this.gain=new Param(value); context.gains.push(this); }
}
class FilterNode extends BaseNode {
  constructor(context) {
    super(context);
    this.type='lowpass'; this.frequency=new Param(350); this.Q=new Param(1); this.gain=new Param(0);
    context.filters.push(this);
  }
}
class OscNode extends BaseNode {
  constructor(context) {
    super(context);
    this.type='sine'; this.frequency=new Param(440); this.detune=new Param(0); this.started=false;
    context.oscs.push(this);
  }
  start() { this.started=true; }
  stop() { this.stopped=true; }
}
class NoiseNode extends BaseNode {
  constructor(context) { super(context); this.buffer=null; this.loop=false; this.started=false; context.sources.push(this); }
  start() { this.started=true; }
  stop() { this.stopped=true; }
}
class FakeContext {
  constructor() {
    this.currentTime=0; this.sampleRate=800; this.destination={};
    this.gains=[]; this.filters=[]; this.oscs=[]; this.sources=[];
  }
  createGain() { return new GainNode(this); }
  createBiquadFilter() { return new FilterNode(this); }
  createOscillator() { return new OscNode(this); }
  createBufferSource() { return new NoiseNode(this); }
}
function setup() {
  const context=new FakeContext();
  const noise=new NoiseNode(context);
  const master=new GainNode(context);
  const audio=createRoadAudio(context,noise,master);
  return {context,noise,master,audio};
}
function scheduledTarget(param,time) {
  const calls=param.calls.filter(call=>call.op==='target' && call.args[1]<=time);
  return calls.length ? calls.at(-1).args[0] : param.value;
}

test('rolling texture is surface-dependent, bounded and fades with speed or airborne',()=>{
  const {context,audio}=setup();
  const rollGain=context.gains[1];
  const nodes=context.gains.length+context.filters.length+context.oscs.length;
  context.currentTime=1;
  audio.update({active:true,speed:24,airborne:false,surface:'gravel'});
  const gravel=scheduledTarget(rollGain.gain,1);
  audio.update({active:true,speed:24,airborne:false,surface:'asphalt'});
  const asphalt=scheduledTarget(rollGain.gain,1);
  audio.update({active:true,speed:24,airborne:false,surface:'deep-sand'});
  const sand=scheduledTarget(rollGain.gain,1);
  assert.ok(gravel>asphalt && asphalt>0,'gravel louder than quiet asphalt');
  assert.ok(gravel<=ROAD_SURFACE_TUNING.gravel.gain+1e-9 && sand<=ROAD_SURFACE_TUNING['deep-sand'].gain+1e-9);
  audio.update({active:true,speed:0,airborne:false,surface:'gravel'});
  assert.equal(scheduledTarget(rollGain.gain,1),0,'rest is silent');
  audio.update({active:true,speed:24,airborne:true,surface:'gravel'});
  assert.equal(scheduledTarget(rollGain.gain,1),0,'airborne fades out');
  audio.update({active:false,speed:24,airborne:false,surface:'gravel'});
  assert.equal(scheduledTarget(rollGain.gain,1),0,'inactive gate is silent');
  for(let i=0;i<8;i++) audio.update({active:true,speed:i*8,airborne:false,surface:'loose-gravel'});
  assert.equal(context.gains.length+context.filters.length+context.oscs.length,nodes,'updates allocate no nodes');
});

test('contact and landing hits are distinct, bounded, gated and pooled',()=>{
  const {context,audio}=setup();
  const voiceGains=context.gains.slice(2);
  const nodes=context.gains.length+context.filters.length+context.oscs.length;
  context.currentTime=10;
  assert.equal(audio.hit('curb',ROAD_HIT_TUNING.curb.min/2),false,'feeble hit is ignored');
  const order=['curb','wall','opponent','landing'];
  for(const kind of order) assert.equal(audio.hit(kind,1),true,kind+' first hit plays');
  assert.equal(audio.hit('wall',1),false,'same-kind cooldown suppresses repeats');
  assert.equal(context.oscs.filter(osc=>osc.started).length,4,'fixed oscillator pool');
  const peaks=[];
  for(let i=0;i<voiceGains.length;i++) {
    const calls=voiceGains[i].gain.calls;
    const attack=calls.find(call=>call.op==='linear');
    const tail=calls.find(call=>call.op==='exponential');
    assert.ok(attack && attack.args[0]>0 && attack.args[0]<.2,'bounded attack');
    assert.ok(tail && tail.args[1]>attack.args[1] && tail.args[1]-attack.args[1]<.5,'short tail');
    peaks.push(attack.args[0]);
  }
  assert.ok(Math.max(...peaks)<=ROAD_HIT_TUNING.wall.level+.001);
  assert.ok(new Set(order.map(kind=>ROAD_HIT_TUNING[kind].osc)).size===4,'distinct thud pitches');
  context.currentTime=10.3;
  assert.equal(audio.hit('wall',.5),true,'cooldown clears with context time');
  assert.equal(context.gains.length+context.filters.length+context.oscs.length,nodes,'hits reuse fixed nodes');
  const resetTime=10.4;
  context.currentTime=resetTime;
  audio.reset();
  const resetSet=call=>call.op==='set' && call.args[0]===0 && call.args[1]===resetTime;
  assert.ok(context.gains.slice(1).every(gain=>gain.gain.calls.some(resetSet)),'reset silences rolling and all voices');
  assert.equal(audio.hit('wall',1),true,'reset clears hit cooldown for fresh driving');
});

test('unsupported WebAudio degrades to a safe silent controller',()=>{
  const audio=createRoadAudio(null,null,null);
  assert.doesNotThrow(()=>audio.update({speed:10,surface:'gravel'}));
  assert.equal(audio.hit('wall',1),false);
  assert.doesNotThrow(()=>audio.reset());
});
