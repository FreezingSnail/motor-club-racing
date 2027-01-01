// Survey the two yards as tangent straights and signed circular turns.
// Heights are eased independently to keep the crests clear of braking points.
function survey(plan, levels) {
  let x=0, z=0, heading=0, distance=0;
  const samples=[];
  for (const [length,degrees=0] of plan) {
    const angle=degrees*Math.PI/180, radius=Math.sign(angle)*length;
    const run=angle ? radius*angle : length;
    const steps=Math.ceil(angle ? Math.abs(degrees)/15 : run/22);
    for (let i=0;i<steps;i++) {
      samples.push([x,z,distance]);
      const next=heading+angle/steps;
      x+=angle ? radius*(Math.sin(next)-Math.sin(heading)) : run/steps*Math.cos(heading);
      z+=angle ? radius*(Math.cos(heading)-Math.cos(next)) : run/steps*Math.sin(heading);
      heading=next;
      distance+=run/steps;
    }
  }
  return samples.map(([x,z,s])=>{
    const u=s/distance, i=levels.findIndex(([t])=>t>u);
    const [a,h]=levels[i-1], [b,k]=levels[i];
    return [x,z,h+(k-h)*(.5-.5*Math.cos(Math.PI*(u-a)/(b-a)))];
  });
}

export const courses={
  switchyard:{
    segments:1320, halfWidth:6.6, shoulder:2, bank:3,
    mapTag:'TIME ATTACK', mapStart:'DEPOT', mapFeature:'SCISSORS', featureAt:.258,
    palette:{sky:0x85bfd8,ground:0x798363,fog:0xe2daca,sun:0xffe7b5,road:0x626971,verge:0x979794,wall:0xe5dbbd,accent:0x167879,paint:0xffcf46,range:580},
    spline:survey([
      [230],[65,90],[155],[65,90],[300],[33,-180],[350],[34,180],
      [155],[60,-45],[60,90],[60,-45],[355-120*Math.SQRT2],
      [60,-90],[60,90],[90],[85,90],[124],[55,90],[185],[33,-180],
      [105],[65,90],[59],[85,90],[370]
    ],[[0,4],[.065,4],[.135,13],[.245,5],[.355,6],[.445,16],[.56,7],[.64,15],[.755,4],[.83,10],[.95,4],[1,4]]),
    scenery:depot
  },
  industrial:{
    segments:912, halfWidth:12, shoulder:4, bank:2.5,
    mapTag:'DRIFT', mapStart:'PIT', mapFeature:'CRUCIBLE', featureAt:.21,
    driftZones:[[.12,.33],[.55,.83]],
    palette:{sky:0x585283,ground:0x414359,fog:0xc08a90,sun:0xffbb83,road:0x555568,verge:0x796c80,wall:0x8fa3b3,accent:0xff713a,paint:0x9affe7,range:460},
    spline:survey([
      [270],[151,180],[145],[70,-90],[80],[68,90],[210],
      [65,180],[78],[56,-180],[110],[65,90],[133],[80,90],[240]
    ],[[0,5],[.095,5],[.21,10],[.335,5],[.435,8],[.56,5],[.68,6],[.79,5],[.89,10],[.975,5],[1,5]]),
    scenery:foundry
  }
};

const steel=0x344052, black=0x232737, ivory=0xfff2cb, amber=0xffb02b;
const world=(x,z,y=0,yaw=0)=>({x,z,y,yaw});

function marker({at,box,sign,track},u,side,text,ink=black,bg=amber,width=4){
  const p=at(u,side*(track.wall+1.6));
  box(p,0,1.6,0,.22,3.4,.22,steel);
  box(p,0,3.2,0,.22,1.8,width+.15,black);
  sign(p,-.13,3.2,0,width,1.66,text,bg,ink);
}

function skyline({random,box,shape},night){
  for(let i=0;i<68;i++){
    const a=i*Math.PI/34, r=night?680:810;
    const p=world((night?45:-110)+Math.cos(a)*r,250+Math.sin(a)*r,0,-a);
    shape('rock',p,0,-20,0,420,180+random()*240,320,night?0x645371:0x687f83);
    for(let j=0;j<3;j++){
      const h=25+random()*62;
      box(p,-155,h/2,j*29,39,h,27,night?0x514a65:0x839195);
    }
  }
}

// Parallel sidings with sleepers and a two-tone diesel hauling either
// ribbed boxcars or strapped pressure tanks. Rails sit on a raised ballast bed.
function siding({box,shape},p,count,tanks){
  const length=count*19+28;
  box(p,0,p.y/-2,0,length,p.y,5.6,0x827c70);
  for(let i=-length/2;i<length/2;i+=1.6) box(p,i,.06,0,.32,.14,3.7,0x584e45);
  for(const side of [-1,1]) box(p,0,.22,side*1.05,length,.21,.18,steel);
  for(let i=0;i<count;i++){
    const x=(i-(count-1)/2)*19;
    box(p,x,1.32,0,18.9,.48,3.4,black);
    for(const s of [-1,1]) for(const w of [-1,1]){
      box(p,x+s*6,.81,w*1.28,3.65,.88,.54,steel);
      for(const j of [-1,1]) shape('cylinder',p,x+s*6+j,.82,w*1.57,1,.22,1,black,0,Math.PI/2);
    }
    if(!i){
      box(p,x,2.86,0,17,2.7,3.55,0xe3682a);
      box(p,x-4,4.38,0,5.3,1.5,3.75,amber);
      box(p,x-4,4.51,0,5.44,.85,3.83,0x213844);
      box(p,x-4,5.27,0,5.7,.31,4,ivory);
      box(p,x+2,4.36,0,6,.57,2.9,steel);
      box(p,x,2.48,0,17.1,.35,3.65,ivory);
      for(const s of [-1,1]){
        box(p,x-8.56,3.3,s,.18,.49,.6,ivory,0,0,0,true);
        for(let j=0;j<9;j++) box(p,x+j*.65,3.4,s*1.8,.36,1.05,.09,steel);
      }
    }else if(tanks){
      shape('cylinder',p,x,3.36,0,3.65,16.9,3.65,0xe3d8b6,0,0,Math.PI/2);
      for(const j of [-6,-2,2,6]) shape('cylinder',p,x+j,3.36,0,3.8,.42,3.8,steel,0,0,Math.PI/2);
      shape('cylinder',p,x,5.2,0,1.45,.5,1.45,black);
    }else{
      const color=[0x187b80,0xa54735,0xe29e37,0x456389][i%4];
      box(p,x,3.55,0,17.7,4,3.65,color);
      box(p,x,5.6,0,17.9,.22,3.85,0xabada3);
      for(let j=-8;j<=8;j+=2) box(p,x+j,3.54,0,.19,3.93,3.85,color);
      box(p,x,3.55,0,4.3,3.79,3.95,steel);
      box(p,x,4,0,2,.48,4,ivory);
    }
  }
}

function hall({box},p,bays,night){
  const length=bays*14;
  box(p,0,9,0,length,18,30,night?0x5b475b:0x9c6450);
  box(p,0,15,0,length+.2,3,30.2,night?0xff9e4c:0x33505d,0,0,0,night);
  for(let i=0;i<bays;i++){
    const x=(i+.5)*14-length/2;
    box(p,x-6.6,9,0,.84,18,31,steel);
    box(p,x,6,0,9,12,30.4,black);
    box(p,x,6,0,8.2,11.55,30.6,night?0xb85233:0x678387);
    box(p,x,12.4,0,10,.6,33,steel);
    box(p,x,20,0,15,.65,32,steel,0,0,.32);
    box(p,x+6.5,20,0,.6,4,30,night?0xffcc72:0x486778,0,0,0,night);
  }
}

function depot(kit){
  const {at,band,box,shape,random,clear,track}=kit;
  skyline(kit,false);
  for(const [x,z,h,yaw,n,tanks] of [
    [-55,-20,3,0,31,false],[42,22,3,Math.PI,16,true],
    [94,308,4,0,13,true],[87,391,6,Math.PI,18,false],
    [-150,211,3,-Math.PI/2,17,false],[-378,245,3,Math.PI,6,false],
    [-550,320,4,-Math.PI/2,24,true],[-265,559,4,0,25,false]
  ]) siding(kit,world(x,z,h,yaw),n,tanks);
  for(const [x,z,n,yaw=0] of [[-60,-66,25],[188,255,9],[120,70,14],[-309,163,12],[-1,577,11],[358,165,18,Math.PI/2],[-480,408,11,Math.PI/2]])
    hall(kit,world(x,z,0,yaw),n,false);

  // Yard control towers, clerestory glazing and radio aerials.
  for(const [x,z] of [[250,235],[-125,318],[328,318],[-220,230],[-405,60],[-380,503]]){
    const p=world(x,z);
    box(p,0,10,0,9,20,9,0xc5ad8d);
    for(const [y,h,w,c] of [[18,1,16,steel],[20,3,14,0x233f52],[22,.8,16,0x177377],[26,8,.34,steel],[30,.7,.7,0xff4636]])
      box(p,0,y,0,w,h,w,c,0,0,0,y===30);
    for(const s of [-6,-2,2,6]) box(p,s,20,0,.23,3,14.2,ivory);
  }
  for(let i=0;i<270;i++){
    const p=at(random(),(i%2?1:-1)*(60+random()*160));
    if(!clear(p,12)||p.z<585&&p.z>-88&&p.x>-570&&p.x<390) continue;
    const h=10+random()*21;
    box(p,0,h*.27,0,1.3,h*.54,1.3,0x584c39);
    shape('cone',p,0,h*.68,0,10,h*.85,10,i%2?0x486951:0x5c7954);
  }
  for(let i=0;i<250;i++) band(i/250,(i+.34)/250,-.075,.075,.035,ivory);
  for(const [u,s] of [[.076,1],[.15,1],[.258,-1],[.382,1],[.443,-1],[.462,1],[.481,-1],[.555,-1],[.58,1],[.635,1],[.7,1],[.776,-1],[.836,1],[.88,1]]){
    for(let i=-11;i<=11;i++) band(u+i*.0009,u+(i+1)*.0009,s*6.6-.73,s*6.6+.73,.04,i%2?ivory:0xe95525);
    marker(kit,u,-s,s>0?'▶ ▶ ▶':'◀ ◀ ◀');
  }
  for(const u of [.063,.244,.367,.762]){
    for(const d of [100,50]) marker(kit,u-d/3660,u===.244||u===.762?1:-1,String(d),ivory,0x15444b,2.8);
  }
  for(let i=0;i<48;i++){
    const p=at((i+.4)/48,(i%2?1:-1)*(track.wall+2.3));
    box(p,0,3,0,.28,6,.28,steel);
    box(p,0,5.8,0,.57,3.1,1.22,black);
    for(let j=0;j<3;j++) {
      shape('cylinder',p,-.31,4.87+j*.89,0,.67,.13,.67,i%3===0&&j===1?amber:i%3!==0&&j===0?0x55ffaf:0x382f2e,0,0,Math.PI/2,true);
      box(p,-.5,5.26+j*.89,0,.58,.1,.8,black);
    }
  }
}

const ember=0xff7639, mint=0x70ffda, oxide=0x99503f;
function stove({box,shape},p,h){
  const drum=(y,height,d,c,lit=false)=>shape('cylinder',p,0,y,0,d,height,d,c,0,0,0,lit);
  drum(h*.5,h,21,oxide);
  drum(h*.91,h*.38,14,steel);
  drum(h*1.12,2,15,ember,true);
  for(let i=1;i<=4;i++){
    drum(i*h*.18,1.4,24,black);
    drum(i*h*.18+1.1,.66,22,amber,true);
  }
  for(const s of [-1,1]){
    shape('cylinder',p,0,h*.41,s*13,4,h*.82,4,steel);
    shape('cylinder',p,0,h*.81,s*8,4,11,4,steel,0,Math.PI/2);
    box(p,s*11,h*.5,0,1.3,h,1.3,black);
    for(let j=0;j<5;j++) box(p,s*11,j*h/5,0,1,2,1.1,ember,0,0,0,true);
  }
}

function stack({shape},p,height){
  shape('cylinder',p,0,height/2,0,8,height,8,0x744a50);
  for(let j=0;j<3;j++) shape('cylinder',p,0,height-6-j*10,0,8.25,5,8.25,0xcda89a);
  shape('cylinder',p,0,height,0,8.9,1.1,8.9,ember,0,0,0,true);
}

function foundry(kit){
  const {at,band,box,shape,track,random}=kit;
  skyline(kit,true);
  for(const [x,z,n,yaw=0] of [[52,-57,32],[206,252,10],[-235,139,9,Math.PI/2],[-22,583,32],[473,160,21,Math.PI/2],[-411,381,25,Math.PI/2],[140,410,11,Math.PI/2]])
    hall(kit,world(x,z,0,yaw),n,true);

  // Stove batteries connected by paired insulated gas mains and service walks.
  for(const [x,z,n,yaw] of [[183,144,4,0],[-217,458,3,0],[-179,70,4,0],[-370,58,5,-Math.PI/2],[137,359,4,0]]){
    const p=world(x,z,0,yaw);
    for(let i=0;i<n;i++){
      const q=world(x+i*44*Math.cos(yaw),z-i*44*Math.sin(yaw));
      stove(kit,q,35+random()*18);
      if(i%2===0) stack(kit,world(q.x-24*Math.sin(yaw),q.z-24*Math.cos(yaw)),70+random()*42);
      box(p,i*44,11,24,2,22,8,steel);
      box(p,i*44,22,19,2,2,18,steel);
    }
    const run=44*(n-1);
    for(const side of [22,26]){
      shape('cylinder',p,run/2,24,side,3.3,run+5,3.3,0xa59692,0,0,Math.PI/2);
      for(let i=0;i<=run;i+=11) shape('cylinder',p,i,24,side,3.6,.6,3.6,steel,0,0,Math.PI/2);
    }
    box(p,run/2,20,28,run,1,3,steel);
    box(p,run/2,21,29,run,.22,.22,amber,0,0,0,true);
  }
  // Slag ladles with incandescent lips, deep in the bowl and the return pin.
  for(const [x,z] of [[367,149],[-150,335],[-252,453],[4,254]]){
    const p=world(x,z);
    shape('cylinder',p,0,5,0,25,10,25,black);
    shape('cylinder',p,0,10,0,26,2,26,oxide);
    shape('cylinder',p,0,11.1,0,23,.4,23,amber,0,0,0,true);
    for(let i=0;i<60;i++){
      const h=random()*20;
      box(p,(random()-.5)*18,11+h,(random()-.5)*18,.16,.28+random()*.76,.16,i%2?ember:amber,0,0,-.25,true);
    }
  }

  for(let i=0;i<76;i++){
    const s=i%2?1:-1,p=at((i+.5)/76,s*(track.wall+2.5));
    box(p,0,6.9,0,.38,13.8,.38,steel);
    box(p,0,13.6,-s*2.4,.44,.44,5.2,steel);
    box(p,0,13.3,-s*4.8,2.85,.54,1.6,black);
    box(p,0,13,-s*4.8,2.71,.18,1.48,ivory,0,0,0,true);
    for(let j=0;j<3;j++) box(p,0,1.6+j*.62,0,.47,.31,.47,amber,0,0,0,true);
  }

  for(const [start,end] of track.driftZones){
    for(const side of [-1,1]){
      marker(kit,start,side,'SLIDE',black,mint);
      marker(kit,end,side,'EXIT',black,amber);
      for(let i=start;i<end-.003;i+=.006) band(i,i+.003,side*12-.18,side*12+.18,.035,mint);
      for(let i=start+.008;i<end-.004;i+=.022){
        const p=at(i,side*(track.wall+.9));
        box(p,0,1.25,0,.32,2.5,.32,mint,0,0,0,true);
        box(p,0,2.62,0,.46,.34,1.35,amber,0,0,0,true);
      }
    }
  }
  // Outside initiation boxes followed by inside clips and a wide exit.
  for(const [u,s] of [[.127,-1],[.192,1],[.265,1],[.31,-1],[.555,-1],[.586,1],[.635,-1],[.689,-1],[.735,1],[.791,1],[.818,-1]]){
    const color=s===1?ember:mint;
    marker(kit,u,s,'CLIP',black,color,3.5);
    for(let i=-6;i<6;i++){
      band(u+i*.0014,u+(i+1)*.0014,s*12-1.8,s*12+1.8,.058,i%2?black:color);
      if(i%2===0){
        const p=at(u+i*.0014,s*(track.wall+.65));
        box(p,0,1.48,0,.46,2.96,.46,black);
        box(p,0,2.27,0,.5,1.45,.5,color,0,0,0,true);
      }
    }
  }
}
