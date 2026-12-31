import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import * as THREE from 'three';
import {surfaceForTrack} from '../src/drift-assist.js';

const source=await readFile(new URL('../src/driving.js',import.meta.url),'utf8');
const routes=source.slice(source.indexOf('const TRACK_DEFS ='),source.indexOf('export function createDrivingDemo'));
const {makeTrack,order}=new Function('THREE',routes+';return {makeTrack,order:TRACK_ORDER}')(THREE);
const expected=[
  ['switchyard',1600,2300],
  ['coastal',5000,7000],['alpine',3000,4200],['industrial',1100,1500],['outback',3600,4600],
  ['akina-sprint',1400,2000],['usui-sprint',1300,1800],
];
for(const [id,min,max] of expected) test(id+' route, boundaries and width',()=>{
  const t=makeTrack(id);
  assert.equal(order.filter(x=>x===id).length,1);
  assert(source.includes('data-track="'+id+'"'));
  assert.equal(t.closed,!id.endsWith('-sprint'));
  assert.equal(t.finishIndex,t.closed ? null : t.segments-1);
  assert(t.map && Number.isFinite(t.spawnHeading));
  assert.equal(t.spawn.distanceTo(t.points[0]),0);
  let length=0;
  for(let i=0;i<t.segments;i++){
    const a=t.points[i], next=(i+1)%t.segments;
    assert(Math.abs(a.x)+t.halfWidth<t.bounds.x && Math.abs(a.y)+t.halfWidth<t.bounds.z);
    if(!t.closed && next===0) break;
    const run=a.distanceTo(t.points[next]),rise=t.heights[next]-t.heights[i];
    assert(run>.3 && run<6 && Math.abs(rise/run)<.25,'continuous sample '+i);
    length+=Math.hypot(run,rise);
    // Independent strips must not overlap even on the tightest turns.
    for(let j=i+1;j<t.segments;j++) {
      const gap=t.closed ? Math.min(j-i,t.segments-j+i) : j-i;
      if(gap*min/t.segments>4*t.halfWidth)
        assert(a.distanceTo(t.points[j])>2*t.halfWidth,'overlap '+i+'/'+j);
    }
  }
  assert(length>=min && length<=max,String(length));
});
test('alpine surface windows correspond to frozen sections',()=>{
  const track=makeTrack('alpine');
  const snow=surfaceForTrack(track,0,0);
  assert.equal(snow.name,'snow');
  for(const [start,end] of track.iceZones) {
    const ice=surfaceForTrack(track,0,(start+end)/2);
    assert.equal(ice.name,'ice');
    assert(ice.grip<snow.grip);
  }
});

test('Switchyard links alternating hairpins with room for a full-width racing line',()=>{
  const {points,segments,halfWidth}=makeTrack('switchyard');
  assert.equal(segments%3,0,'sector markers at exact samples');
  let minRadius=Infinity, left=0, right=0;
  for(let i=0;i<segments;i++){
    const a=points[(i+segments-1)%segments], b=points[i], c=points[(i+1)%segments];
    const cross=(b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);
    const radius=a.distanceTo(b)*b.distanceTo(c)*a.distanceTo(c)/(2*Math.abs(cross));
    minRadius=Math.min(minRadius,radius);
    if(radius<40) { if(cross>0) left++; else right++; }
  }
  assert(minRadius>halfWidth*1.8 && minRadius<20);
  assert(left>segments*.04 && right>segments*.04);
});
