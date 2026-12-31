import test from 'node:test';
import assert from 'node:assert/strict';
import { engineState, stepEngine, engineLabel } from '../src/engine-audio.js';

function run(e,speed,gas,angle=0,loose=false,air=false,reverse=false,frames=120) {
  for(let i=0;i<frames;i++) stepEngine(e,1/120,speed,gas,angle,loose,air,reverse);
}
test('vehicle families, bounded RPM, inertia and automatic shifting',()=>{
  const families=new Set();
  for(const id of ['nsorchid','xtbase85','mbstock','mbattack','sunset','exa88','lotus','arctic88','toyota',
    'roadliner','daytripper','rambler','campout','longhaul','silverline','bosozoku','mintbosozoku','sunliner']) {
    const e=engineState(id);
    families.add(e.family);
    assert.equal(e.rpm,e.idle);
    stepEngine(e,1/120,6,1,0,false,false,false);
    assert.ok(e.rpm>e.idle && e.rpm<e.limit*.5);
    for(let speed=1;speed<=55;speed++) {
      run(e,speed,1,0,false,false,false,12);
      assert.ok(e.rpm>=e.idle && e.rpm<=e.limit*1.021);
    }
    assert.ok(e.gear>=5);
    run(e,0,0,0,false,false,false,600);
    assert.equal(e.gear,1);
    assert.ok(Math.abs(e.rpm-e.idle)<1);
    run(e,-3,0,0,false,false,true);
    assert.equal(e.gear,-1);
  }
  assert.equal(families.size,7);
  assert.equal(engineState('lotus').id,'lotus');
  assert.equal(engineState('lotus').family,'turbo8');
  assert.equal(engineState('lotus').cylinders,8);
  assert.equal(engineLabel('lotus'),'Twin-turbo V8');
  assert.equal(engineLabel('nsorchid'),'Turbo flat-six');
  assert.equal(engineLabel('toyota'),'Twin-turbo inline-six');
  assert.equal(typeof engineLabel('unknown'),'string');
});
test('slide and loose surfaces raise revs without road speed changes',()=>{
  const [grip,gravel,slide]=Array.from({length:3},()=>engineState('sunset'));
  run(grip,9,1);
  run(gravel,9,1,0,true);
  run(slide,9,1,.9);
  assert.ok(grip.rpm<gravel.rpm && gravel.rpm<slide.rpm);
  assert.ok(slide.limiter>0);
  run(slide,9,0);
  assert.equal(slide.pop,true);
  assert.equal(slide.limiter,0);
  const diesel=engineState('sunliner');
  run(diesel,9,1,.9);
  run(diesel,9,0);
  assert.equal(diesel.pop,false);
});
