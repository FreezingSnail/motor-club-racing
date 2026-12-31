// Run in a fresh process with node scripts/circuits.test.mjs.
import assert from 'node:assert/strict';
import { createRaceSession } from '../src/race-session.js';
import { circuit, demo, elements, frame, scene, select, trackButtons } from './race-fixture.mjs?circuits';

// Closed centerlines in the original driving demo, measured in XZ, rounded up.
const originalMetres={
  portside:1706, coastal:5771, switchyard:2010, industrial:1368,
  dakar:1460, outback:4386, alpine:3959, redstone:2686
};

function checkRoad(track) {
  const {id,segments:n,points,frames,heights,bounds,halfWidth,shoulder,wall,edges}=track;
  assert.ok(track.closed && points[0].equals(track.spawn),id);
  for (const samples of [points,frames,heights]) assert.equal(samples.length,n,id);
  assert.ok(shoulder>0 && wall===halfWidth+shoulder,id);
  const limits=[-wall,-halfWidth,halfWidth,wall];
  assert.ok([edges[0],edges[1],edges.at(-2),edges.at(-1)].every((x,i)=>Math.abs(x-limits[i])<1e-6));
  assert.ok(track.mapStart && track.mapFeature && track.featureAt>0 && track.featureAt<1,id);
  const clearance=2*(wall+3);
  const surface=scene.getObjectByName('circuit-surface').geometry.attributes.position;
  const barriers=scene.getObjectByName('circuit-barriers').geometry.attributes.position;
  assert.equal(surface.count,n*(edges.length-1)*6);
  let metres=0, maxBank=0;
  for (let i=0;i<n;i++) {
    const j=(i+1)%n,p=points[i],step=p.distanceTo(points[j]),f=frames[i];
    metres+=step;
    assert.ok(step>2 && step<3.3,id+' spacing '+i);
    assert.ok(Math.abs(p.x)+wall<bounds.x && Math.abs(p.y)+wall<bounds.z,id+' bounds '+i);
    assert.ok(Math.abs(f.curvature)*(wall+3)<1,id+' folded bend '+i);
    assert.ok(Math.abs(heights[j]-heights[i])<.21*step,id+' grade '+i);
    assert.ok(Math.abs(f.slope-frames[j].slope)<.015,id+' abrupt bank '+i);
    maxBank=Math.max(maxBank,Math.abs(f.slope));
    assert.ok(heights[i]-Math.abs(f.slope)*wall>0,id+' buried shoulder '+i);
    // Exclude neighboring stations on both sides of the start seam.
    const local=Math.ceil(2*clearance/track.step);
    for (let k=i+local;k<n && k-i<=n-local;k++) {
      if (p.distanceToSquared(points[k])<clearance**2) assert.fail(id+' overlap '+i+' and '+k);
    }
    for (const side of [-1,1]) {
      const edge=track.vertex(i,side*wall);
      const k=i*36+(side<0?0:18); // Inner face, top and outer face on each side.
      assert.ok(Math.hypot(barriers.getX(k)-edge.x,barriers.getY(k)-edge.y,
        barriers.getZ(k)-edge.z)<.001,id+' barrier mismatch '+i);
    }
    // Compare wheel heights to the actual triangle centroids on both
    // sides of the diagonal in every lane, including the shoulders.
    for (let lane=0;lane<edges.length-1;lane++) {
      for (const offset of [0,3]) {
        const k=(i*(edges.length-1)+lane)*6+offset;
        const x=(surface.getX(k)+surface.getX(k+1)+surface.getX(k+2))/3;
        const y=(surface.getY(k)+surface.getY(k+1)+surface.getY(k+2))/3;
        const z=(surface.getZ(k)+surface.getZ(k+1)+surface.getZ(k+2))/3;
        const lateral=(edges[lane]+edges[lane+1])/2;
        assert.ok(Math.abs(track.heightAt(x,z,{index:i,lateral})-y)<.001,id+' wheel height '+i);
      }
    }
  }
  assert.ok(maxBank>.005 && maxBank<=Math.tan(track.bank*Math.PI/180)+1e-8,id);
  assert.ok(metres>originalMetres[id]*1.25,id+' length');
  assert.ok(Math.abs(track.length-metres)<.01);
}

// The race clock ignores Watch AI. Feed it an independent, uniform player
// traversal and locate each trigger on the physical paint mesh.
function checkMarkers(track) {
  const {id,halfWidth,segments:n}=track;
  const paint=scene.getObjectByName('circuit-paint').geometry.attributes.position;
  function stripe(u,width) {
    const i=Math.floor(u*n),t=u*n-i;
    const a=track.points[i],b=track.points[(i+1)%n];
    const x=a.x+(b.x-a.x)*t,z=a.y+(b.y-a.y)*t;
    for (let k=0;k<paint.count;k+=6) {
      // Opposite corners of the quad's leading or trailing edge.
      for (const [l,r] of [[k,k+2],[k+1,k+5]]) {
        const dx=paint.getX(l)-paint.getX(r),dz=paint.getZ(l)-paint.getZ(r);
        if (Math.hypot(dx,dz)<width) continue;
        const cx=(paint.getX(l)+paint.getX(r))/2,cz=(paint.getZ(l)+paint.getZ(r))/2;
        if (Math.hypot(cx-x,cz-z)<.1) return;
      }
    }
    assert.fail(id+' missing stripe at '+u);
  }
  for (const i of track.ramps ?? (track.jump ? [track.jumpIndex] : [])) stripe(i/n,1.75*halfWidth);
  const session=createRaceSession({querySelector:()=>null});
  session.reset(id,'toyota','auto',track.recordVersion);
  let previous=session.snapshot(),gates=0;
  for (let i=1;i<600;i++) {
    const u=i/600;
    session.step(.1,u,true,30,0,false,false);
    const state=session.snapshot();
    if ((id==='switchyard' && state.splits.length>previous.splits.length) ||
        (id==='outback' && state.gate>previous.gate) ||
        (id==='coastal' && state.trap>previous.trap)) {
      stripe(u,1.95*halfWidth);
      gates++;
    }
    if (id==='industrial') assert.equal(state.inZone,(u>=.12 && u<=.33) || (u>=.55 && u<=.83));
    previous=state;
  }
  assert.equal(gates,({switchyard:2,outback:7,coastal:1})[id] ?? 0,id);
  session.step(.1,0,true,30,0,false,false);
  assert.ok(session.snapshot().last>0,id+' lap not recorded');
  const time=session.snapshot().best;
  session.reset(id,'toyota','auto');
  assert.equal(session.snapshot().best,Infinity,id+' mixed legacy and new lap records');
  session.reset(id,'toyota','auto',track.recordVersion);
  assert.equal(session.snapshot().best,time,id+' failed to restore new course record');
}

function checkLap(track) {
  const {id,segments:n}=track;
  const jumps=new Set();
  if (id==='dakar' || id==='outback') {
    assert.equal(track.ramps.length,id==='dakar'?4:5);
    assert.deepEqual(track.ramps,track.rampFractions.map(u=>Math.round(u*n)));
    for (const i of track.ramps) {
      assert.ok(track.heights[i]>Math.max(track.heights[i-1],track.heights[i+1]),id+' ramp '+i);
      jumps.add(i);
    }
  }
  if (id==='redstone') {
    assert.equal(track.jumpIndex,Math.round(track.jump.t*n));
    jumps.add(track.jumpIndex);
  }
  select('toyota');
  elements['.drive-ai'].handlers.click();
  const start=demo.telemetry();
  assert.equal(start.vehicle,'toyota');
  assert.equal(start.profile,'ai');
  assert.equal(start.routeSegments,n);
  let previous=start.routeIndex, ticks=0, iceEntries=0, wasIce=false;
  // Watch AI does not submit race times. Detect a forward wrap after a
  // continuous trip around the course, sampling fixed-step physics at 10 Hz.
  for (;ticks<4500;ticks++) {
    const t=frame({},10),i=t.routeIndex;
    assert.ok(Number.isFinite(t.speed) && Number.isFinite(t.height),id);
    assert.equal(t.contactCount,start.contactCount,id+' contact at '+i);
    assert.equal(t.resetCount,start.resetCount,id+' reset at '+i);
    if (t.airborne) for (const j of jumps) if (Math.abs(i-j)<5) jumps.delete(j);
    if (id==='alpine') {
      const ice=t.surface==='ice';
      if (ice && !wasIce) iceEntries++;
      if (ice) assert.ok(track.iceZones.some(([a,b])=>i/n>=a-.003 && i/n<=b+.003),'unexpected ice '+i);
      wasIce=ice;
    }
    const delta=i-previous;
    if (delta<-.95*n && ticks>0) break;
    assert.ok(Math.abs(delta)<10,id+' discontinuous progress '+i);
    previous=i;
  }
  assert.ok(ticks<4500,id+' lap timeout');
  assert.equal(jumps.size,0,id+' missed jumps '+[...jumps]);
  if (id==='alpine') assert.equal(iceEntries,2);
  elements['.drive-ai'].handlers.click();
  console.log(id,Math.round(track.length),'m, Toyota solo lap',((ticks+1)/10).toFixed(1),'s');
}

for (const id of Object.keys(originalMetres)) {
  trackButtons.find(button=>button.dataset.track===id).handlers.click();
  assert.equal(circuit?.id,id);
  checkRoad(circuit);
  checkMarkers(circuit);
  checkLap(circuit);
  // A clean AI lap alone would also pass with collision disabled.
  for (const steer of [-.25,.25]) {
    const start=select('toyota');
    let t=start;
    for (let i=0;i<600 && !t.barrierHit;i++) t=frame({throttle:1,steer});
    assert.ok(t.barrierHit>0 && t.contactCount>start.contactCount,id+' missing wall '+steer);
    assert.ok(t.courseDistance>circuit.wall-3 && t.courseDistance<circuit.wall,id+' wall placement');
  }
}
