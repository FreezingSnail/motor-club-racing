import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { surfaceForTrack } from '../src/drift-assist.js';

const source=await readFile(new URL('../src/driving.js',import.meta.url),'utf8');
const definition=source.slice(source.indexOf('const TRACK_DEFS ='),source.indexOf('export function createDrivingDemo'));
const {makeTrack,order}=new Function('THREE',`${definition}; return {makeTrack,order:TRACK_ORDER};`)(THREE);
const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const intersects=(a,b,c,d)=>cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0;

for (const [id,minLength,maxLength] of [['portside',1250,2100],['redstone',1950,3150]]) {
  const route=makeTrack(id);
  assert(order.includes(id),`${id}: T cycle registration`);
  assert(source.includes(`data-track="${id}"`),`${id}: selector registration`);
  assert(route.closed&&route.map&&route.points.length===route.segments,`${id}: closed mapped route`);
  let length=0;
  const planarLength=[];
  for (let i=0;i<route.points.length;i++) {
    const a=route.points[i], b=route.points[(i+1)%route.points.length];
    const d=a.distanceTo(b); planarLength.push(d); length+=Math.hypot(d,route.heights[(i+1)%route.points.length]-route.heights[i]);
    assert(d>0&&Number.isFinite(route.heights[i]),`${id}: finite nonzero sample`);
    assert(Math.abs(a.x)<route.bounds.x&&Math.abs(a.y)<route.bounds.z,`${id}: route bounds`);
    for(let j=i+2;j<route.points.length;j++) {
      if(i===0&&j===route.points.length-1) continue;
      if(intersects(a,b,route.points[j],route.points[(j+1)%route.points.length])) {
        console.log('cross details',id,i,j,a.toArray(),b.toArray(),route.points[j].toArray(),route.points[(j+1)%route.points.length].toArray());
        assert.fail(`${id}: centreline crossing ${i}/${j}`);
      }
    }
  }
  let arc=0;
  for(let i=0;i<route.points.length;i++) {
    arc+=planarLength[i]; let separation=0;
    for(let step=2;step<route.points.length-2;step++) {
      const j=(i+step)%route.points.length;
      separation+=planarLength[(i+step-1)%route.points.length];
      if(separation<70) continue;
      if(length-separation<70) break;
      assert(route.points[i].distanceTo(route.points[j])>2*route.halfWidth,`${id}: road strip overlap ${i}/${j}`);
    }
  }
  assert(length>=minLength&&length<=maxLength,`${id}: route length ${length.toFixed(0)}m`);
  const seam=route.points.at(-1).distanceTo(route.points[0]);
  const typical=length/route.points.length;
  assert(seam<typical*1.8,`${id}: closed seam spacing ${seam.toFixed(2)}m vs ${typical.toFixed(2)}m`);
  const mid=surfaceForTrack(route,0), shoulder=surfaceForTrack(route,route.halfWidth+5), outside=surfaceForTrack(route,route.halfWidth+30);
  if(id==='portside') assert.equal(mid.name,'asphalt');
  else {
    assert.equal(mid.name,'gravel');
    assert(mid.grip>shoulder.grip&&shoulder.grip>outside.grip,`${id}: progressive gravel shoulder grip`);
    assert(mid.rolling<shoulder.rolling&&shoulder.rolling<outside.rolling,`${id}: progressive gravel shoulder drag`);
  }
  console.log(`${id}: ${length.toFixed(0)}m, ${route.segments} samples, closed seam ${seam.toFixed(1)}m, surface ${mid.name}`);
}
