// Metres along the course, metres to the right. Keep unwrapped distance for
// standings even when the visible car crosses the start line.
import { surfaceForTrack } from './drift-assist.js';
import { buildSetup, defaultAids, defaultTune } from './race-setup.js';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const masses={mbattack:.74,lotus:1.1,toyota:1.5,sunliner:2.4,
  p959stock:1.05,p959attack:1,p959dakar:1.12,p959midnight:1.04,p959lemans:1};
function body(id,bounds) {
  // Use authored extents, excluding animated meshes and particle effects.
  const length=bounds ? (bounds.max[0]-bounds.min[0])/2 : 2.25;
  const width=bounds ? (bounds.max[2]-bounds.min[2])/2 : 1;
  return {length,width,mass:masses[id] ?? 1};
}

// Oriented box separation and a mildly inelastic impulse along the shallowest
// contact axis. Tangential velocity is preserved for glancing sideswipes.
export function collide(a,b) {
  const dx=b.x-a.x,dz=b.z-a.z;
  if (Math.abs(a.y-b.y)>1.45 || dx*dx+dz*dz>64) return false;
  let depth=Infinity,nx,nz;
  for (const [x,z] of [[a.fx,a.fz],[-a.fz,a.fx],[b.fx,b.fz],[-b.fz,b.fx]]) {
    const radius=c=>c.length*Math.abs(c.fx*x+c.fz*z)+c.width*Math.abs(c.fx*z-c.fz*x);
    const gap=dx*x+dz*z, overlap=radius(a)+radius(b)-Math.abs(gap);
    if (overlap<=0) return false;
    if (overlap<depth) {
      depth=overlap;
      nx=gap<0?-x:x;
      nz=gap<0?-z:z;
    }
  }
  const closing=Math.max(0,(a.vx-b.vx)*nx+(a.vz-b.vz)*nz);
  for (const c of [a,b]) {
    const share=(c===a?-b.mass:a.mass)/(a.mass+b.mass);
    c.x+=nx*share*(depth+.003);
    c.z+=nz*share*(depth+.003);
    c.vx+=nx*share*closing*1.2;
    c.vz+=nz*share*closing*1.2;
  }
  return true;
}

// Project progressively shorter chords onto the usable strip. Long chords
// straighten linked bends, shorter ones round off entries and exits. All
// distances used for standings stay in the original centreline coordinates.
export function planRaceLine(track) {
  const {points,closed}=track;
  const n=points.length;
  const wrap=i=>closed?(i%n+n)%n:clamp(i,0,n-1);
  let total=0;
  const line=points.map((p,i)=>{
    const prev=points[wrap(i-1)], next=points[wrap(i+1)];
    const dx=next.x-prev.x, dz=next.y-prev.y, length=Math.hypot(dx,dz)||1;
    const len=Math.hypot(next.x-p.x,next.y-p.y);
    const s={x:p.x,z:p.y,nx:-dz/length,nz:dx/length,len,start:total,offset:0};
    total+=len;
    return s;
  });
  const stride=metres=>Math.max(1,Math.round(metres*n/total));
  const at=i=>line[wrap(i)];
  const room=Math.max(0,Math.min(6,track.halfWidth-2.4));
  const shifts=new Float64Array(n);
  for(const metres of [34,21,13,8,5,3]) {
    const span=stride(metres);
    for(let pass=0;pass<6;pass++) {
      for(let i=0;i<n;i++) {
        const a=at(i-span), b=at(i+span), p=line[i];
        const correction=((a.x+b.x-2*p.x)*p.nx+(a.z+b.z-2*p.z)*p.nz)*.5;
        const margin=closed?room:Math.min(room,p.start*.12,(total-p.start)*.12);
        shifts[i]=clamp(p.offset+.48*correction,-margin,margin);
      }
      for(let i=0;i<n;i++) {
        const p=line[i];
        p.offset=shifts[i];
        p.x=points[i].x+p.nx*p.offset;
        p.z=points[i].y+p.nz*p.offset;
      }
    }
  }
  const loose=['dakar','outback','redstone','alpine'].includes(track.id);
  const grip=loose?9.1:13, brake=loose?8:10.5;
  const span=stride(7);
  for(let i=0;i<n;i++) {
    const a=at(i-span), b=at(i+span), p=line[i], next=at(i+1);
    const dx=b.x-a.x, dz=b.z-a.z, length=Math.hypot(dx,dz)||1;
    const ax=p.x-a.x, az=p.z-a.z, bx=b.x-p.x, bz=b.z-p.z;
    p.fx=dx/length;
    p.fz=dz/length;
    p.curvature=2*(ax*bz-az*bx)/(Math.hypot(ax,az)*Math.hypot(bx,bz)*length||1);
    p.pathLen=Math.hypot(next.x-p.x,next.z-p.z);
    p.speed=clamp(Math.sqrt(grip/Math.max(.0001,Math.abs(p.curvature))),10,loose?55:64);
    if(track.frames && track.iceZones?.some(([start,end])=>i/n>=start && i/n<=end))
      p.speed=Math.min(29,p.speed*.76);
    p.height=track.heights?.[i]??0;
  }
  // Work backwards from each apex, including braking across the lap seam.
  for(let i=(closed?2*n:n)-2;i>=0;i--) {
    const p=at(i);
    p.speed=Math.min(p.speed,Math.sqrt(at(i+1).speed**2+2*brake*p.pathLen));
  }
  return line;
}

// Each driver has a different launch, top speed, and cornering confidence.
// The quickest starter begins at the back of the grid.
const drivers=[
  {accel:10.1,vmax:61,grip:1},
  {accel:8.9,vmax:56,grip:.91},
  {accel:9.5,vmax:59,grip:.96},
];

// Grid order follows the three driver profiles, independent of player choice.
const grids={
  portside:['nsorchid','p959attack','mbattack'],
  switchyard:['p959attack','mbattack','p959midnight'],
  coastal:['lotus','nsorchid','mbattack'],
  industrial:['p959midnight','nsorchid','p959midnight'],
  'akina-sprint':['p959attack','mbattack','nsorchid'],
  redstone:['p959dakar','toyota','p959stock'],
  alpine:['p959dakar','arctic88','p959dakar'],
  outback:['p959dakar','toyota','p959midnight'],
  dakar:['p959dakar','p959dakar','toyota'],
};

export function createOpponents({make,enabled=true,onPosition=()=>{}}) {
  const models=new Map();
  let cars=[],line,track,total,finishDistance,racing,edge,player,progress,last,rank;
  const gap=delta=>track.closed?delta-Math.round(delta/total)*total:delta;
  const next=i=>line[(i+1)%line.length];

  // Rival pace comes from each opponent's own factory setup and the actual
  // track surface, never the player's saved tune. The optional fifth reset
  // argument supplies {dynamics, handlingProfile}; without it the original
  // planRaceLine speeds and driver constants stay untouched.
  const RIVAL_PACE_SCALE=.93;
  function factoryPace(key,line,track,pace) {
    if (!pace || !pace.dynamics || typeof pace.handlingProfile!=='function') return null;
    try {
      const P=pace.handlingProfile(key);
      const setup=buildSetup(key,P,defaultTune(key),defaultAids());
      const weather=pace.weather??{grip:1,traction:1,brake:1,pace:1};
      const n=line.length;
      const speeds=new Float64Array(n), decels=new Float64Array(n);
      const accels=new Float64Array(n), tops=new Float64Array(n);
      const frontShare=P.rearAxle/P.wheelbase, rearShare=P.frontAxle/P.wheelbase;
      const muFront=Number.isFinite(setup.muFront) ? setup.muFront : P.muFront;
      const muRear=Number.isFinite(setup.muRear) ? setup.muRear : P.muRear;
      const driveGrip=P.frontPower*muFront*frontShare+(1-P.frontPower)*muRear*rearShare;
      const drag=Math.max(1e-5,Number.isFinite(setup.drag) ? setup.drag : P.drag);
      const baseRolling=Math.max(0,Number.isFinite(P.rolling) ? P.rolling : .03);
      const drivePeak=Math.max(1,P.engineForce*.72);
      const baseTop=P.topSpeedKmh/3.6;
      for (let i=0;i<n;i++) {
        const p=line[i];
        const surface=surfaceForTrack(track,Math.abs(p.offset),i/n);
        const envelope=pace.dynamics.envelope(setup,surface,p.curvature);
        const factors=pace.dynamics.surfaceFactors
          ? (pace.dynamics.surfaceFactors(setup,surface) ?? {grip:surface?.grip ?? 1,rolling:1})
          : {grip:surface?.grip ?? 1,rolling:1};
        const surfaceGrip=Number.isFinite(factors.grip) ? factors.grip : (surface?.grip ?? 1);
        const rolling=baseRolling+(Number.isFinite(surface?.rolling) ? surface.rolling : 0)*(Number.isFinite(factors.rolling) ? factors.rolling : 1);
        const top=Math.min(baseTop,(-rolling+Math.sqrt(rolling*rolling+4*drag*drivePeak))/(2*drag));
        tops[i]=Math.max(6,Number.isFinite(top) ? top : baseTop);
        const limit=Number.isFinite(envelope?.limit) ? envelope.limit : baseTop;
        const decel=Number.isFinite(envelope?.decel) ? envelope.decel : P.brakeForce*.75;
        speeds[i]=Math.max(6,Math.min(limit*RIVAL_PACE_SCALE*weather.pace,tops[i]));
        decels[i]=Math.max(1,decel*weather.brake);
        const traction=9.81*surfaceGrip*driveGrip*weather.grip;
        accels[i]=Math.max(1,Math.min(P.engineForce*weather.traction,traction));
      }
      // Keep the Watch AI jump protections so rivals slow before a launch.
      if (track.id==='dakar' && Array.isArray(track.ramps)) {
        for (const i of track.ramps) if (i>=0 && i<n) speeds[i]=Math.min(speeds[i],21);
      }
      if (Number.isInteger(track.jumpIndex) && track.jumpIndex>=0 && track.jumpIndex<n && track.jump) {
        const flight=2*track.jump.launch/9.81;
        const p=line[track.jumpIndex];
        speeds[track.jumpIndex]=Math.min(speeds[track.jumpIndex],
          Math.max(track.jump.minSpeed+2,Math.sqrt(track.halfWidth/Math.max(.001,Math.abs(p.curvature)))/flight));
      }
      // Work backwards from every apex, including the lap seam and grade.
      for (let i=(track.closed ? 2*n : n)-2;i>=0;i--) {
        const idx=track.closed ? ((i%n)+n)%n : i;
        const nextIdx=track.closed ? ((i+1)%n+n)%n : i+1;
        const p=line[idx], after=line[nextIdx];
        const braking=decels[idx]*p.pathLen+9.81*(after.height-p.height)*.8;
        speeds[idx]=Math.min(speeds[idx],Math.sqrt(speeds[nextIdx]**2+2*Math.max(0,braking)));
      }
      return {
        speeds,decels,accels,tops,
        accel:Math.max(1,Math.min(P.engineForce*weather.traction,9.81*driveGrip*weather.grip)),
        braking:Math.max(1,decels[0]??P.brakeForce),
        vmax:baseTop,
      };
    } catch {
      return null;
    }
  }

  // Interpolate the road frame so a pass does not cause a sideways jump
  // whenever the car crosses a segment boundary.
  function place(c,dt=0,previousDistance=c.distance) {
    const previousIndex=c.index;
    const d=track.closed?((c.distance%total)+total)%total:clamp(c.distance,0,total);
    while(c.index>0 && d<line[c.index].start) c.index--;
    while(c.index+1<line.length && d>=line[c.index+1].start) c.index++;
    const a=line[c.index], b=next(c.index), t=(d-a.start)/(a.len||1);
    const nx=a.nx+(b.nx-a.nx)*t, nz=a.nz+(b.nz-a.nz)*t;
    const base=a.offset+(b.offset-a.offset)*t;
    c.shift=clamp(c.shift,-edge-base,edge-base);
    c.offset=base+c.shift;
    c.x=a.x+(b.x-a.x)*t+nx*c.shift;
    c.z=a.z+(b.z-a.z)*t+nz*c.shift;

    const angle=Math.atan2(a.fz+(b.fz-a.fz)*t,a.fx+(b.fx-a.fx)*t);
    c.fx=Math.cos(angle); c.fz=Math.sin(angle);
    c.vx=c.speed*c.fx-c.side*c.fz;
    c.vz=c.speed*c.fz+c.side*c.fx;
    let pitch=Math.atan2(b.height-a.height,a.pathLen), bank=0;
    const yaw=angle+Math.atan2(c.side,Math.max(6,c.speed));
    if(track.frames) {
      const near={index:c.index,lateral:c.offset};
      const height=(dx,dz)=>track.heightAt(c.x+dx,c.z+dz,near);
      const ground=height(0,0);
      const fx=Math.cos(yaw),fz=Math.sin(yaw);
      pitch=Math.atan2(height(fx*1.1,fz*1.1)-height(-fx*1.1,-fz*1.1),2.2);
      bank=Math.atan2(height(fz*.85,-fx*.85)-height(-fz*.85,fx*.85),1.7);

      // Integrate only the portion of the step beyond the lip. Starting
      // from the lip vertex avoids snapping down onto the reverse slope.
      let flight=dt;
      if(!c.airborne && previousIndex!==c.index && c.distance>previousDistance) {
        const along=c.vx*a.nz-c.vz*a.nx;
        const launch=track.ramps?.includes(c.index) && along>10 ? Math.min(7.7,along*.235)
          : track.jump && c.index===track.jumpIndex && c.speed>track.jump.minSpeed ? track.jump.launch : 0;
        if(launch) {
          flight*=clamp((d-a.start)/(c.distance-previousDistance),0,1);
          c.airborne=true;
          c.verticalVelocity=launch;
          c.y=a.height-track.frames[c.index].slope*c.offset;
        }
      }
      if(c.airborne) {
        c.y+=(c.verticalVelocity-4.905*flight)*flight;
        c.verticalVelocity-=9.81*flight;
        if(c.y<=ground && flight>0) c.airborne=false;
        const blend=clamp((c.y-ground)/.65,0,1);
        pitch+=(Math.atan2(c.verticalVelocity,Math.max(10,c.speed))-pitch)*blend;
        bank*=1-blend;
      }
      if(!c.airborne) c.y=ground;
    } else c.y=a.height+(b.height-a.height)*t;
    c.model.position.set(c.x,c.y,c.z);
    c.model.rotation.set(bank,-yaw,pitch,'YXZ');
  }

  function reset(course,id,bounds,eventLaps,pace=null) {
    for(const model of models.values()) model.visible=false;
    cars=[];
    if(!enabled || course.endless) {
      onPosition(0,0);
      return;
    }
    track=course;
    line=planRaceLine(track);
    if (pace?.weather) {
      for (const sample of line) sample.speed*=pace.weather.pace;
    }
    total=line.at(-1).start+line.at(-1).len;
    // The pass has two samples of runoff beyond the painted finish.
    // Only placement wraps at the start line. Race distance never wraps.
    racing=Boolean(eventLaps);
    finishDistance=track.closed ? (eventLaps ? eventLaps*total : Infinity)
      : eventLaps && track.pass ? line[track.finishIndex-2].start : total-track.halfWidth-.8;
    edge=track.halfWidth-1.55;
    progress=last=0;
    const paceCache=new Map();
    player={...body(id,bounds),distance:0,index:0};
    const ids=grids[track.id] ?? grids.portside;
    cars=ids.map((key,i)=>{
      // Repeated entries need independent transforms, wheels and exhaust.
      const slot=ids.indexOf(key)===i ? key : key+'-second';
      if(!models.has(slot)) models.set(slot,make(key));
      const model=models.get(slot), wheels=[], jets=[];
      model.visible=true;
      model.traverse(part=>{
        if(part.userData.jet) { part.visible=false; jets.push(part); }
        if(part.userData.spinWheel) {
          wheels.push(part);
          part.rotation.z=0;
        }
      });
      const distance=7+i*6, index=line.findLastIndex(s=>s.start<=distance);
      const shift=[-1.6,1.7,-.45][i]-line[index].offset;
      const c={...body(key,model.userData.bounds),...drivers[i],model,wheels,jets,burst:0,braking:false,
        id:key,shift,index,distance,speed:0,side:0,passing:null};
      if (pace) {
        let factory=paceCache.get(key);
        if (factory===undefined) { factory=factoryPace(key,line,track,pace); paceCache.set(key,factory); }
        if (factory) {
          const confidence=1-(1-(drivers[i]?.grip ?? 1))*.5;
          Object.assign(c,{
            accel:factory.accel*clamp(confidence,.85,1.05),
            accelScale:clamp(confidence,.85,1.05),
            grip:confidence,
            vmax:factory.vmax,braking:factory.braking,
            speeds:factory.speeds,decels:factory.decels,
            accels:factory.accels,tops:factory.tops,
          });
        }
      }
      place(c);
      c.previousPosition=model.position.clone();
      c.previousRotation=model.quaternion.clone();
      c.rotation=model.quaternion.clone();
      return c;
    });
    rank=cars.length+1;
    onPosition(rank,rank);
  }

  function finish(c) {
    if(c.distance<finishDistance) return false;
    c.done=true;
    c.model.visible=false;
    return true;
  }

  function drive(c,dt) {
    const p=line[c.index], b=next(c.index), nextIndex=(c.index+1)%line.length;
    const t=clamp(gap(c.distance-p.start)/(p.len||1),0,1);
    const pSpeed=c.speeds ? c.speeds[c.index] : p.speed;
    const bSpeed=c.speeds ? c.speeds[nextIndex] : b.speed;
    let target=Math.min(c.vmax,(pSpeed+(bSpeed-pSpeed)*t)*c.grip);
    // Commit to one side through the entire overlap. Rejoining before the
    // rear clears the other car causes repeated door-to-door contacts.
    if(c.passing && (c.passing.done || gap(c.passing.distance-c.distance)<-9 ||
      gap(c.passing.distance-c.distance)>45)) c.passing=null;
    let nearest=Infinity, ahead;
    for(const other of [...cars,player]) {
      if(other===c || other.done || Math.abs(other.offset)>edge+2) continue;
      const lead=gap(other.distance-c.distance);
      if(lead>0 && lead<nearest && other.passing!==c) {
        nearest=lead;
        ahead=other;
      }
    }
    // A slow player can be hidden behind a rival on approach. Give the
    // stationary obstacle priority and split the pack around it early.
    const toPlayer=gap(player.distance-c.distance);
    if(c.passing!==player && Math.abs(player.offset)<edge+1 &&
        toPlayer>0 && toPlayer<Math.max(18,(c.speed-player.speed)*1.65)) {
      c.passing=player;
      c.passSide=Math.abs(player.offset)>1 ? -Math.sign(player.offset) : c.grip===1?-1:1;
    }
    if(!c.passing && ahead && (ahead===player || c.grip>ahead.grip || c.speed>ahead.speed+5) && nearest<Math.min(42,13+1.1*c.speed) &&
        (c.speed>ahead.speed+.7 || target>ahead.speed+2 && nearest<11)) {
      c.passing=ahead;
      const relative=c.offset-ahead.offset;
      c.passSide=Math.abs(relative)>1 && Math.abs(ahead.offset+Math.sign(relative)*3.2)<edge
        ? Math.sign(relative) : ahead.offset>0?-1:1;
    }
    let aim=0;
    // Leave an escape lane when the apex switches sides during a pass.
    // Reserve this space before turn-in rather than squeezing a car at the kerb.
    for(const car of cars) {
      if(car.passing!==c || car.done) continue;
      const margin=car.width+c.width+1.5;
      const preview=c.index+Math.round(Math.max(0,c.speed)*.6*line.length/total);
      const future=line[track.closed?preview%line.length:Math.min(preview,line.length-1)];
      const extreme=car.passSide>0?Math.max(p.offset,future.offset):Math.min(p.offset,future.offset);
      aim=-car.passSide*Math.max(0,margin-edge+car.passSide*extreme);
    }
    if(c.passing) {
      const other=c.passing;
      const clearance=c.width+other.width+1.15;
      aim=other.shift+c.passSide*clearance;
      // Reserve space through the apex even if the other car is on the inside.
      if(Math.abs(p.offset+aim)>edge && gap(other.distance-c.distance)>12 && other===player) {
        c.passSide=other.offset>0?-1:1;
        aim=other.shift+c.passSide*clearance;
      }
    }
    if(ahead && nearest<30 && Math.abs(c.offset-ahead.offset)<c.width+ahead.width+.45) {
      const room=nearest-ahead.length-c.length-2;
      const safeSpeed=Math.sqrt(Math.max(0,Math.max(0,ahead.speed)**2+18*room));
      target=Math.min(target,Math.max(0,safeSpeed+Math.min(0,room)));
    }
    // Rivals have no simulated gearbox. Use the lift into a fast corner.
    const braking=target<c.speed-1;
    c.burst=braking && !c.braking && c.speed>18 ? .2 : Math.max(0,c.burst-dt);
    c.braking=braking;
    for(const jet of c.jets) {
      jet.visible=c.burst>0;
      if(jet.visible) jet.scale.setScalar(Math.min(1,c.burst*12)*(.95+.25*Math.sin(82*c.burst)));
    }
    const pointAccel=(c.accels ? c.accels[c.index] : c.accel)*(c.accelScale ?? 1);
    const pointTop=c.tops ? c.tops[c.index] : c.vmax;
    const throttle=pointAccel*(1-.72*Math.min(1.5,(c.speed/Math.max(1,pointTop))**2));
    c.brakeLights=!c.airborne && c.speed>6 && target<c.speed-1;
    const brakeRate=c.decels
      ? c.decels[c.index]+(c.decels[nextIndex]-c.decels[c.index])*t : 13;
    if (!c.airborne || !c.accels) {
      c.speed+=clamp(target-c.speed,-brakeRate*dt,Math.max(c.accels ? 0 : .5,throttle)*dt);
    }
    const desired=clamp(aim,-edge-p.offset,edge-p.offset);
    c.side+=clamp((desired-c.shift)*18-8*c.side,-10,10)*dt;
    c.shift+=c.side*dt;
    // Path distance differs from centreline distance through a cut apex.
    const ratio=clamp(p.pathLen/(p.len||1)*(1-p.curvature*c.shift),.72,1.32);
    const previousDistance=c.distance;
    c.distance+=c.speed*dt/ratio;
    for(const wheel of c.wheels) wheel.rotation.z-=c.speed*dt/wheel.userData.spinWheel;
    if(finish(c)) return;
    place(c,dt,previousDistance);
  }

  function step(dt,position,velocity,heading,airborne=false) {
    if(!cars.length) return false;
    const p=line[player.index];
    const shift=(position.x-p.x)*p.nx+(position.z-p.z)*p.nz;
    Object.assign(player,{x:position.x,y:position.y,z:position.z,vx:velocity.x,vz:velocity.y,
      fx:Math.cos(heading),fz:-Math.sin(heading),shift,offset:p.offset+shift,
      speed:velocity.x*p.fx+velocity.y*p.fz,distance:progress});
    for(const c of cars) {
      if(c.done) continue;
      // Read simulation coordinates, never the previous interpolated frame.
      c.previousPosition.set(c.x,c.y,c.z);
      c.previousRotation.copy(c.rotation);
      drive(c,dt);
      c.rotation.copy(c.model.quaternion);
    }
    let hit=false;
    for(let i=0;i<cars.length;i++) {
      const c=cars[i];
      if(c.done) continue;
      if(c.airborne) continue;
      if(!(track.frames && airborne) && collide(player,c)) hit=true;
      for(let j=i+1;j<cars.length;j++) if(!cars[j].done && !cars[j].airborne) collide(c,cars[j]);
      const dx=c.x-c.model.position.x, dz=c.z-c.model.position.z;
      c.distance+=dx*c.fx+dz*c.fz;
      if(racing && (dx || dz) && finish(c)) continue;
      c.shift+=dz*c.fx-dx*c.fz;
      c.speed=c.vx*c.fx+c.vz*c.fz;
      c.side=c.vz*c.fx-c.vx*c.fz;
      if(track.frames && (dx || dz)) {
        place(c);
        c.rotation.copy(c.model.quaternion);
      } else c.model.position.set(c.x,c.y,c.z);
    }
    if(hit) {
      position.x=player.x; position.z=player.z;
      velocity.x=player.vx; velocity.y=player.vz;
    }
    return hit;
  }

  function interpolate(alpha) {
    for(const c of cars) {
      if(c.done) continue;
      c.model.position.lerpVectors(c.previousPosition,c,alpha);
      c.model.quaternion.slerpQuaternions(c.previousRotation,c.rotation,alpha);
    }
  }

  function updateRank(index,s,rejectedLaps=0) {
    if(!cars.length) return;
    player.index=index;
    const segment=line[index];
    const d=segment.start+segment.len*s;
    progress+=gap(d-last);
    last=d;
    // Traffic uses physical distance. Only standings discard missed laps.
    const credited=progress-rejectedLaps*total;
    const nextRank=1+cars.filter(c=>c.done || c.distance>credited).length;
    if(nextRank!==rank) onPosition(rank=nextRank,cars.length+1);
  }
  function trafficLimit() {
    if(!cars.length || !Number.isFinite(player.shift)) return Infinity;
    let limit=Infinity;
    for(const c of cars) {
      const lead=gap(c.distance-progress);
      if(c.done || c.airborne || lead<=0 || lead>45) continue;
      if(c.accels) {
        // Keep the limit active when either the line-relative shift or the
        // absolute lateral offset still overlaps; a bend changes the line
        // offset between two cars and can hide a close leader in one frame.
        const lateralMargin=player.width+c.width+.4;
        if(Math.abs(c.shift-player.shift)>lateralMargin &&
          Math.abs(c.offset-player.offset)>lateralMargin) continue;
        const room=lead-player.length-c.length-3.5;
        limit=Math.min(limit,Math.max(0,c.speed+1.4*room));
      } else {
        // Legacy path: compare shifts along the racing line with the
        // original two-metre following gap.
        if(Math.abs(c.shift-player.shift)>player.width+c.width) continue;
        const room=lead-player.length-c.length-2;
        limit=Math.min(limit,Math.max(0,c.speed+1.4*room));
      }
    }
    return limit;
  }
  function trafficInfo() {
    if(!cars.length || !Number.isFinite(player.shift)) return null;
    const nearby=[];
    for(let slot=0;slot<cars.length;slot++) {
      const c=cars[slot];
      if(c.done) continue;
      const lead=gap(c.distance-progress);
      if(lead<-25 || lead>60) continue;
      nearby.push({slot,lead,shift:c.shift,offset:c.offset,width:c.width,length:c.length,
        speed:c.speed,airborne:Boolean(c.airborne)});
    }
    return {shift:player.shift,offset:player.offset,width:player.width,length:player.length,
      speed:player.speed,distance:progress,edge,cars:nearby};
  }
  function standings() {
    return {place:cars.length ? rank : 1,total:cars.length+1};
  }
  function soundCars() {
    return cars.filter(c=>!c.done).map(c=>({
      id:c.id ?? c.model?.name ?? 'rival',
      model:c.model,x:c.x,y:c.y,z:c.z,vx:c.vx,vz:c.vz,speed:c.speed,
      braking:Boolean(c.brakeLights),airborne:Boolean(c.airborne),done:Boolean(c.done),
    }));
  }
  return {reset,step,updateRank,interpolate,trafficLimit,trafficInfo,standings,soundCars,setEnabled(value){enabled=value;}};
}
