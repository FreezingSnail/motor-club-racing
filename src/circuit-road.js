// Standalone courses use a continuous, banked strip. The same sampled frame
// positions the tires, scenery, event markings, paint and collision wall.
export function makeCircuit(THREE, base, spec) {
  const {segments:n, halfWidth, shoulder} = spec;
  const wall=halfWidth+shoulder;
  const curve=new THREE.CatmullRomCurve3(
    spec.spline.map(([x,z,y])=>new THREE.Vector3(x,y,z)),true,'centripetal');
  curve.arcLengthDivisions=2*n;
  const samples=curve.getSpacedPoints(n);
  samples.pop();
  const points=samples.map(p=>new THREE.Vector2(p.x,p.z));
  const heights=samples.map(p=>p.y);
  const ix=i=>(i+n)%n;
  const length=points.reduce((sum,p,i)=>sum+p.distanceTo(points[ix(i+1)]),0);
  const step=length/n;
  const frames=points.map((p,i)=>{
    const prev=points[ix(i-1)], next=points[ix(i+1)];
    const dx=next.x-prev.x, dz=next.y-prev.y, chord=Math.hypot(dx,dz);
    const turn=(p.x-prev.x)*(next.y-p.y)-(p.y-prev.y)*(next.x-p.x);
    const curvature=2*turn/(chord*p.distanceTo(prev)*p.distanceTo(next));
    return {nx:-dz/chord,nz:dx/chord,curvature};
  });
  // Ease crossfall through transitions. Banking follows bend direction,
  // never the car's heading. A positive slope lowers the right edge.
  const span=Math.max(3,Math.round(39/step));
  const maximum=Math.tan(spec.bank*Math.PI/180);
  const scale=base.id==='coastal' ? 160 : 58;
  for (let i=0;i<n;i++) {
    let sum=0,weights=0;
    for(let j=-span;j<=span;j++) {
      const weight=1+Math.cos(Math.PI*j/span);
      sum+=weight*THREE.MathUtils.clamp(frames[ix(i+j)].curvature*scale,-1,1);
      weights+=weight;
    }
    frames[i].slope=maximum*sum/weights;
  }
  const ramps=spec.rampFractions?.map((u,j)=>{
    const index=Math.round(n*u), rise=j%2 ? 1.65 : 2.15;
    for (let k=-Math.ceil(31/step);k<=Math.ceil(36/step);k++) {
      const t=Math.max(0,1-Math.abs(k*step)/(k<0 ? 31 : 36));
      heights[ix(index+k)]+=rise*t*t;
    }
    return index;
  });
  const jump=spec.jump ?? null;
  const jumpIndex=jump ? Math.round(jump.t*n) : null;
  const verticalSpan=Math.round(16/step);
  for (let i=0;i<n;i++) {
    const f=frames[i];
    f.grade=(heights[ix(i+1)]-heights[ix(i-1)])/(2*step);
    f.bendY=(heights[ix(i+verticalSpan)]+heights[ix(i-verticalSpan)]-2*heights[i])/(verticalSpan*step)**2;
  }
  const box=new THREE.Box2().setFromPoints(points);
  const bounds={x:Math.max(-box.min.x,box.max.x)+wall+40,z:Math.max(-box.min.y,box.max.y)+wall+40};
  const spawn=points[0].clone(),spawnHeading=Math.atan2(frames[0].nx,frames[0].nz);
  const track={...base,...spec,closed:true,elevated:true,map:true,mapTitle:base.mapTitle ?? 'DAKAR',
    points,heights,frames,wall,step,length,bounds,spawn,spawnHeading,ramps,jump,jumpIndex,
    finishIndex:null,recordVersion:'c1'};
  // Each strip face is two triangles, split from its right start to its
  // left end. Use the same diagonal for constant-cost height queries.
  // The same subdivisions are used by the road renderer.
  const lanes=Math.ceil(halfWidth/3),edges=[];
  for (let i=-lanes;i<=lanes;i++) edges.push(i*halfWidth/lanes);
  edges.unshift(-wall); edges.push(wall);
  track.edges=edges;
  track.vertex=(i,d)=>{
    const p=points[i],f=frames[i];
    return {x:p.x+f.nx*d,y:heights[i]-d*f.slope,z:p.y+f.nz*d};
  };
  // Evaluate the small cell around the nearest centerline projection.
  // Lines of constant station are not generally normal to a chord.
  track.heightAt=(x,z,near)=>{
    let i=near.index;
    const side=k=>(x-points[k].x)*frames[k].nz-(z-points[k].y)*frames[k].nx;
    if(side(i)<0)i=ix(i-1);
    else if(side(ix(i+1))>0)i=ix(i+1);
    const j=ix(i+1),f=frames[i],g=frames[j];
    const lateral=near.lateral;
    const lane=THREE.MathUtils.clamp(Math.floor(lateral*lanes/halfWidth)+lanes+1,0,edges.length-2);
    const left=edges[lane],right=edges[lane+1];
    const ax=points[i].x+f.nx*right,az=points[i].y+f.nz*right;
    const bx=points[j].x+g.nx*left,bz=points[j].y+g.nz*left;
    const dx=bx-ax,dz=bz-az;
    const cross=dx*(z-az)-dz*(x-ax);
    // At the first triangle, the third vertex shares the start normal.
    const normal=cross<=0 ? f : g;
    const det=dx*normal.nz-dz*normal.nx;
    const t=((x-ax)*normal.nz-(z-az)*normal.nx)/det;
    const h=heights[i]-f.slope*right;
    return h+t*(heights[j]-g.slope*left-h)-normal.slope*cross/det;
  };
  return track;
}
