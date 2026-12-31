import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createRaceMotion, raceMotionAmount } from '../src/race-motion.js';

test('peripheral motion is gradual, bounded, and respects reduced motion and camera mode',()=>{
  assert.equal(raceMotionAmount(17),0);
  assert.ok(raceMotionAmount(32)>0 && raceMotionAmount(32)<raceMotionAmount(58));
  assert.equal(raceMotionAmount(200,0),0);
  assert.equal(raceMotionAmount(58,1,3),0);
  assert.ok(raceMotionAmount(200)<=.012);
});

test('motion pass draws at canvas resolution only for fast chase views',()=>{
  const canvas={width:640,height:320};
  const draws=[],copies=[];
  const renderer={autoClear:true,render(scene,camera){draws.push({scene,camera});},copyFramebufferToTexture(texture){copies.push(texture);}};
  const motion=createRaceMotion({THREE,canvas});
  motion.attach(renderer);
  const world=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  assert.equal(motion.render(world,camera,{speed:50,cameraMode:0},1),true);
  assert.equal(draws.length,2);
  assert.equal(copies.length,1);
  assert.equal(copies[0].isFramebufferTexture,true);
  assert.deepEqual([copies[0].image.width,copies[0].image.height],[640,320]);
  assert.equal(renderer.autoClear,true);
  draws.length=0;
  assert.equal(motion.render(world,camera,{speed:50,cameraMode:3},1),true);
  assert.equal(motion.render(world,camera,{speed:50,cameraMode:0},0),true);
  assert.equal(draws.length,2,'fallback still draws normally in cabin and reduced-motion modes');
  assert.equal(copies.length,1);
});
