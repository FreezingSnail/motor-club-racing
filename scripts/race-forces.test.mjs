import assert from 'node:assert/strict';
import { driving } from './race-fixture.mjs';

const { axleBudget, frontWheelResponse, steeringLimit, gripSteeringTarget } = driving;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
const wheel=(u,w,angle,X=0,Ymax=10)=>frontWheelResponse(u,w,angle,X,Ymax,.145,.85);

// Forward, reverse, rest and the signed yaw contribution of drive and braking.
assert.ok(wheel(20,0,.2).right<0);
assert.ok(wheel(-20,0,.2).right>0);
near(wheel(0,0,.2).right,0);
assert.ok(wheel(20,0,.2,4,0).right<0);
assert.ok(wheel(20,0,.2,-4,0).right>0);
near(wheel(20,0,.145).right,-10*Math.cos(.145));
near(wheel(20,0,.435).right,-8.5*Math.cos(.435));

for (const u of [-10,-.5,0,.5,30]) for (const w of [-5,0,3])
for (const angle of [0,.15,.55]) for (const demand of [-15,0,6,15]) {
  const {longitudinal:X,lateral:Y}=axleBudget(10,demand,1);
  near(X*X+Y*Y,8.6**2);
  const f=wheel(u,w,angle,X,Y), mirror=wheel(u,-w,-angle,X,Y);
  near(f.alpha,-mirror.alpha);
  near(f.forward,mirror.forward);
  near(f.right,-mirror.right);
  assert.ok(Math.hypot(f.forward,f.right)<=8.6+1e-9);
  // Only longitudinal drive can supply positive work at the contact patch.
  assert.ok(f.forward*u+f.right*w<=X*(u*Math.cos(angle)-w*Math.sin(angle))+1e-9);
  if (!angle) near(f.forward,X);
}

const profile={maxSteerLow:.6,maxSteerHigh:.24};
near(steeringLimit(profile,0),.6);
near(steeringLimit(profile,30),.24);
near(gripSteeringTarget(.08,true,0,25,.24,.16),0);
near(gripSteeringTarget(-.54,true,0,25,.24,.16),-.08);
near(gripSteeringTarget(1,false,0,22,.24,.16),.14*.16);
near(gripSteeringTarget(-1,false,.27,45,.24,.16),-.16);
near(gripSteeringTarget(1,false,.2,5,.5,.16),.5);
console.log('Wheel force and steering checks passed');
