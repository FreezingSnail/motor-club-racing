import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createRoadVisuals } from '../src/race-road-visuals.js';

function course(style='coastal',id=style) {
  const segments=120,radius=60,points=[],heights=[];
  for(let i=0;i<segments;i++) {
    const angle=i/segments*Math.PI*2;
    points.push(new THREE.Vector2(Math.cos(angle)*radius,Math.sin(angle)*radius));
    heights.push(Math.sin(angle*2)*1.5);
  }
  const track={id,style,segments,points,heights,closed:true,halfWidth:9,shoulder:6,wall:9,
    palette:{sun:style==='industrial'?0x687081:0xe9b16d}};
  const trackFrame=i=>{
    const a=points[(i-1+segments)%segments],b=points[(i+1)%segments];
    const dx=b.x-a.x,dz=b.y-a.y,n=Math.hypot(dx,dz)||1;
    return {dx,dz,nx:-dz/n,nz:dx/n};
  };
  return {track,trackFrame};
}

test('road visuals build bounded batched posts and paved detail on race tracks',()=>{
  for(const [style,id] of [['portside','portside'],['snow','alpine'],['dakar','outback'],['gravel','redstone'],['industrial','industrial']]) {
    const scene=new THREE.Scene(),group=new THREE.Group(),visuals=createRoadVisuals({THREE,scene});
    const {track,trackFrame}=course(style,id);
    // A throwing callback proves first-build geometry uses the supplied arrays,
    // not surfaceHeightAt before the driving state has finished initialization.
    visuals.setTrack({track,trackGroup:group,trackFrame,surfaceHeightAt(){throw new Error('late height callback called during setTrack');}});
    assert.ok(group.children.some(child=>child.isInstancedMesh),id+' has batched roadside geometry');
    if(['snow','dakar','gravel'].includes(style)) assert.equal(group.children.filter(child=>child.isInstancedMesh).length,1,id+' skips asphalt curb/grate paint');
    else assert.ok(group.children.filter(child=>child.isInstancedMesh).length>=4,id+' has posts, paint and utility details');
    if(style==='industrial') assert.equal(scene.children.filter(child=>child.isMesh).length,12,'four spill pools and four brake pairs are prepared');
  }
});

test('side pass cue is one-shot, proximity gated, and resettable',()=>{
  const scene=new THREE.Scene(),group=new THREE.Group(),visuals=createRoadVisuals({THREE,scene});
  const {track,trackFrame}=course();
  visuals.setTrack({track,trackGroup:group,trackFrame,surfaceHeightAt:()=>2});
  const i=10,p=track.points[i],f=trackFrame(i),side=1;
  const car=new THREE.Object3D();
  car.position.set(p.x+f.nx*(track.halfWidth-2),2,p.y+f.nz*(track.halfWidth-2));
  assert.equal(visuals.update({dt:.016,index:1,car,speed:30,brake:0,started:true}),null);
  const cue=visuals.update({dt:.016,index:10,car,speed:30,brake:0,started:true});
  assert.equal(cue.side,side);
  assert.equal(cue.kind,'verge-post');
  assert.ok(cue.strength>.7 && cue.strength<.8);
  assert.equal(visuals.update({dt:.016,index:11,car,speed:30,started:true}),null);
  visuals.reset();
  assert.equal(visuals.update({dt:.016,index:12,car,speed:30,started:false}),null);
});

test('player and three rival brake pairs follow their car bounds and gate on state',()=>{
  const scene=new THREE.Scene(),group=new THREE.Group(),visuals=createRoadVisuals({THREE,scene});
  const {track,trackFrame}=course();visuals.setTrack({track,trackGroup:group,trackFrame,surfaceHeightAt:()=>0});
  const makeCar=(x)=>{const model=new THREE.Group();model.position.set(x,1,0);model.userData.bounds={min:[-2,0,-1],max:[2,1,1]};return model;};
  const player=makeCar(0),rivals=[{model:makeCar(10),braking:true},{model:makeCar(20),braking:false},{model:makeCar(30),braking:true}];
  visuals.update({dt:.016,index:3,car:player,heading:0,speed:20,brake:.7,started:true,rivals,vehicle:'mbattack'});
  const lamps=scene.children.filter(child=>child.isMesh && child.geometry?.parameters?.depth===.19);
  assert.equal(lamps.length,8);
  assert.ok(lamps[0].material.opacity>.1,'player tail pair lights');
  assert.ok(lamps[2].material.opacity>.1,'braking rival pair lights');
  assert.equal(lamps[4].material.opacity,0,'coasting rival pair remains dark');
  assert.ok(lamps[6].material.opacity>.1,'third rival pair lights');
  assert.ok(Math.abs(lamps[0].position.x-(-1.552))<1e-6,'player lamps use the authored MB attack lens position');
  visuals.update({dt:.016,index:3,car:player,heading:0,speed:20,brake:.7,started:true,rivals,vehicle:'toyota'});
  assert.ok(lamps[0].position.x<0,'Toyota red lens anchor is behind its root');
  const patches=scene.children.filter(child=>child.isMesh && child.geometry?.parameters?.width===3.3);
  assert.equal(patches.length,4);
  assert.ok(patches[0].geometry.getAttribute('normal').getY(0)>.99,'spill geometry faces up on a flat track');
  visuals.setTrack({track,trackGroup:group,trackFrame,surfaceHeightAt:()=>0});
  assert.equal(scene.children.filter(child=>child.isMesh).length,12,'track switches reuse the lamp and spill pools');
  visuals.update({dt:.016,index:3,car:player,heading:0,speed:20,brake:.7,started:true,interior:true,rivals,vehicle:'mbattack'});
  assert.equal(lamps[0].visible,false,'own lamps hide in cabin view');
  assert.equal(lamps[2].visible,true,'rival lamps remain visible in cabin view');
  visuals.update({dt:.016,index:3,car:player,heading:0,speed:20,brake:.7,started:true,finished:true,rivals});
  assert.ok(lamps.every(mesh=>mesh.material.opacity===0),'finish extinguishes every brake pair');
  visuals.reset();
  const point=track.points[10],centerCar=new THREE.Object3D();centerCar.position.set(point.x,0,point.y);
  visuals.update({dt:.016,index:1,car:centerCar,speed:40,started:true});
  const centerCue=visuals.update({dt:.016,index:10,car:centerCar,speed:40,started:true});
  assert.ok(centerCue && centerCue.strength>.5 && centerCue.strength<.7,'center pass remains audible at speed with lower verge intensity');
});
