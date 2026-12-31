// Each waypoint supplies an intersection and a bend radius. Trim adjacent
// tangents, then sample their connecting arc. The grid begins mid-straight.
function route(nodes,levels) {
  const points=[];
  function straight(x,z){
    const last=points.at(-1);
    if(!last) return points.push([x,z,0]);
    const dx=x-last[0], dz=z-last[1], distance=Math.hypot(dx,dz);
    const n=Math.ceil(distance/24);
    for(let i=1;i<=n;i++) points.push([last[0]+dx*i/n,last[1]+dz*i/n,last[2]+distance*i/n]);
  }
  straight(0,0);
  let a=0;
  for(let i=0;i<nodes.length;i++){
    const [x,z,r]=nodes[i], [nx,nz]=nodes[i+1]||[0,0];
    const b=Math.atan2(nz-z,nx-x);
    const delta=Math.atan2(Math.sin(b-a),Math.cos(b-a)), radius=Math.sign(delta)*r;
    const cut=radius*Math.tan(delta/2);
    const tx=x-Math.cos(a)*cut, tz=z-Math.sin(a)*cut;
    straight(tx,tz);
    const steps=Math.ceil(Math.abs(delta)*r/20);
    for(let j=1;j<=steps;j++){
      const angle=a+delta*j/steps;
      straight(tx+radius*(Math.sin(angle)-Math.sin(a)),tz-radius*(Math.cos(angle)-Math.cos(a)));
    }
    a=b;
  }
  straight(0,0);
  const length=points.pop()[2];
  return points.map(([x,z,d])=>{
    const u=d/length, i=levels.findIndex(([t])=>t>u);
    const [a,h]=levels[i-1], [b,k]=levels[i];
    return [x,z,h+(k-h)*(.5-.5*Math.cos(Math.PI*(u-a)/(b-a)))];
  });
}

export const courses={
  dakar:{
    segments:1440, halfWidth:12, shoulder:14, bank:2.2,
    mapStart:'BIVOUAC',mapTag:'RALLY',mapFeature:'OASIS',featureAt:.45,
    palette:{sky:0x59b7d6,ground:0xe2ad65,fog:0xffdfab,sun:0xfff2ca,road:0xdba769,verge:0xb47b43,wall:0xc79155,accent:0x086676,paint:0xfff4d8,range:670},
    spline:route([
      [350,0,115],[535,196,115],[362,466,108],[460,770,112],
      [82,806,116],[-94,579,100],[-435,750,98],[-575,465,118],
      [-308,260,93],[-430,0,114]
      ].map(point=>point.map(value=>value*1.15)),[
      [0,6],[.07,6],[.151,21],[.211,12],[.254,12],[.324,5],[.395,16],[.436,16],
      [.483,5],[.56,20],[.62,20],[.7,7],[.762,16],[.8,16],[.86,5],[.926,12],[.987,6],[1,6]
    ]),
    rampFractions:[.224,.407,.58,.775],
    scenery:dunes
  },
  outback:{
    segments:2592, halfWidth:17, shoulder:21, bank:1.6,
    mapStart:'STATION',mapTag:'RAID',mapFeature:'WASH',featureAt:.5,
    palette:{sky:0x789fb7,ground:0xb26545,fog:0xffc49d,sun:0xffd89d,road:0xca7952,verge:0x914326,wall:0x9f5c41,accent:0xffbf40,paint:0xf7e4b5,range:910},
    spline:route([
      [435,0,200],[808,-227,170],[1170,100,185],[895,612,175],
      [1085,1130,155],[437,1420,206],[64,1022,139],[-304,1340,168],
      [-975,1098,196],[-1103,652,150],[-565,479,162],[-830,0,169]
    ],[
      [0,6],[.032,6],[.076,16],[.109,16],[.177,30],[.214,19],[.265,19],
      [.319,6],[.374,24],[.434,24],[.49,4.5],[.508,4.5],[.575,18],[.612,11],
      [.683,11],[.751,33],[.824,8],[.887,25],[.92,17],[.961,17],[.997,6],[1,6]
    ]),
    rampFractions:[.086,.23,.391,.634,.936],
    scenery:station
  }
};

const saffron=0xffbc31, white=0xfff0ca, dark=0x363537, teal=0x047983, red=0xd84a29;
function offset(p,f,r){
  return {...p,x:p.x+f*Math.cos(p.yaw)+r*Math.sin(p.yaw),z:p.z-f*Math.sin(p.yaw)+r*Math.cos(p.yaw)};
}

// Freestanding markers carry arrows high enough to read from a trough.
function board({at,box,sign,track},u,s,text,color){
  const p=at(u,s*(track.wall+3));
  for(const k of [-2.6,2.6]) box(p,0,2.3,k,.26,4.6,.26,dark);
  box(p,0,4.35,0,.31,3.45,7.8,dark);
  sign(p,-.18,4.35,0,7.54,3.2,text,color,dark);
}

// Ground-only deposits and tire prints. A separate seed keeps the route
// furniture and terrain stable as gravel density changes.
function looseSurface({track,band},raid){
  const {length,halfWidth:w,shoulder}=track;
  let state=raid?817:231;
  const noise=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  const rim=raid?0xe6935c:0xffd28d, grit=raid?0x973f29:0xb47842;
  const dust=raid?0xb15f37:0xd99b55, rut=raid?0x723927:0x946034;
  for(const s of [-1,1]){
    for(let m=noise()*8;m<length;m+=9+noise()*16){
      const u=m/length;
      if(raid&&u>.483&&u<.51) continue;
      const reach=.7+noise()*2.7;
      // Scalloped windrows of displaced fines along the grip boundary.
      for(let j=0;j<3;j++){
        const d=s*(w+.34+j*reach*.33), width=.32+reach*.19;
        band(u+(j*.87)/length,u+(8-j*1.6)/length,d-width,d+width,.028+j*.005,j?dust:rim);
      }
      for(let j=0;j<10;j++){
        const start=u+noise()*13/length;
        const d=s*(w-4+noise()*(shoulder*.82+4)),r=.065+noise()*.26;
        const tint=Math.abs(d)<w?grit:noise()<.48?dust:rut;
        band(start,start+(.54+noise()*1.46)/length,d-r,d+r,.046,tint);
      }
    }
    // A pair of tracks fans out toward the softer line, then rejoins it.
    for(let m=s>0?19:109;m<length;m+=161+noise()*103){
      if(raid&&m/length<.51&&(m+110)/length>.483) continue;
      const span=68+noise()*41;
      for(let j=0;j<48;j++){
        const d=s*(w*.52+(w*.56+noise()*.09)*Math.sin(Math.PI*j/48));
        for(const k of [-1,1]){
          const a=(m+span*j/48)/length;
          band(a,a+span/48/length,d+k-.215,d+k+.215,.038,Math.abs(d+k)<w?grit:rut);
        }
      }
    }
  }
}

function navigation(kit,corners,count,raid){
  const {track,at,box,band,random}=kit;
  looseSurface(kit,raid);
  for(const [u,s] of corners){
    for(const k of [-.009,.007]) board(kit,u+k,-s,s>0?'>>>':'<<<',raid?saffron:white);
  }
  const w=track.halfWidth;
  for(let i=0;i<count;i++){
    const u=(i+.3)/count;
    for(const s of [-1,1]){
      const p=at(u,s*(track.wall+1.5));
      box(p,0,1.55,0,.27,3.1,.27,dark);
      box(p,0,2.78,0,.35,.85,.35,white);
      box(p,0,1.92,0,.36,.74,.36,raid?red:teal);
      if(i%4===0){
        box(p,0,4.2,0,.19,3.1,.19,dark);
        box(p,0,5.1,s*1.36,.14,1.28,2.75,raid?saffron:teal);
        box(p,0,5.1,s*1.36,.16,.24,2.78,white);
      }
      // Tire channels on the race line, with bypass ruts on the wide apron.
      const r=s*(.96+Math.sin(i*.5)*.31);
      band(u,u+.88/count,r-.2,r+.2,.036,raid?0xb96745:0xd7a15e);
      if(i%7<5){
        const side=s*(w+track.shoulder*.42);
        for(const k of [-1,1]) band(u,u+(.55+random()*.41)/count,side+k-.31,side+k+.31,.039,raid?0x743523:0x925d30);
      }
    }
  }
}

function truck({box,shape},p,color){
  box(p,0,1.18,0,8,.72,3,dark);
  box(p,-2.72,2.7,0,2.84,2.6,3.34,color);
  box(p,-2.72,3.24,0,2.93,.95,3.4,0x283940);
  box(p,1.64,3,0,5.42,3.12,3.43,white);
  box(p,1.64,3,0,5.48,.74,3.48,color);
  for(const s of [-1,1]){
    box(p,-4.2,1.92,s,.15,.35,.58,white,0,0,0,true);
    for(const j of [-2.86,1.33,3.02]){
      shape('cylinder',p,j,.83,s*1.53,1.68,.69,1.68,dark,0,Math.PI/2);
      shape('cylinder',p,j,.83,s*1.9,.85,.1,.85,0xb6aaa0,0,Math.PI/2);
    }
  }
}

function camp(kit,u,s,raid){
  const {box,shape,at,track,clear}=kit;
  const p=at(u,s*(track.wall+37));
  if(!clear(p,33)) return;
  const h=p.y;
  p.y=0;
  box(p,0,h*.5,0,54,h,35,raid?0xaf6745:0xdba965);
  p.y=h;
  for(let i=-1;i<=1;i++){
    const x=i*17,c=i===0?white:raid?red:teal;
    for(const j of [-6,6]) for(const k of [-5,5]) box(p,x+j,3,s*6+k,.19,6,.19,dark);
    shape('cone',p,x,7.9,s*6,20,4,17,c);
    box(p,x,5.87,s*6,14,.48,13,c);
    truck(kit,offset(p,x,-s*9),i===0?red:raid?saffron:teal);
    box(p,x,1.3,s*7,6,2.6,4,0x916245);
  }
  box(p,-24,10,0,.34,20,.34,dark);
  for(let i=0;i<5;i++) shape('cylinder',p,-24+i*1.1,20-i*.17,0,2-i*.25,1.15,2-i*.25,i%2?white:red,0,0,Math.PI/2-.15);
}

function palm({shape,box,random},p){
  const h=9+random()*11;
  shape('cylinder',p,0,h/2,0,.82,h,.82,0x845331);
  for(let i=0;i<9;i++){
    const a=i*Math.PI*2/9;
    box(p,3*Math.cos(a),h,-3*Math.sin(a),7,.43,1.54,i%2?0x3b7755:0x809445,a,0,i%2?.28:-.34);
  }
}

function dunes(kit){
  const {at,box,shape,random,clear,track}=kit;
  navigation(kit,[[.106,1],[.184,1],[.275,-1],[.359,1],[.46,1],[.54,-1],[.648,1],[.732,1],[.826,-1],[.89,1]],114,false);
  const reserves=[];
  for(const [u,s] of [[.013,-1],[.165,1],[.342,-1],[.56,-1],[.802,1],[.983,1]]){
    camp(kit,u,s,false);
    reserves.push([at(u,s*(track.wall+37)),35]);
  }
  for(const [u,s] of [[.453,1],[.724,1]]){
    const p=at(u,s*97);
    if(!clear(p,56)) continue;
    reserves.push([p,64]);
    p.y=0;
    for(const [d,h,c] of [[107,1,0xa7a745],[94,1.2,0x79c4ad],[82,1.35,0x198d9c]])
      shape('cylinder',p,0,h/2,0,d,h,d*.79,c);
    for(let i=0;i<25;i++){
      const a=i*2.4,r=49+random()*14;
      palm(kit,offset(p,r*Math.cos(a),r*.81*Math.sin(a)));
    }
  }
  // Long windward ridges and smaller, paler slip faces.
  for(let i=0;i<1150;i++){
    const side=i%2?1:-1,u=random(),r=12+random()**2*110;
    const p=at(u,side*(track.wall+r+random()*r*3.7+3));
    if(!clear(p,r)||reserves.some(([q,d])=>Math.hypot(p.x-q.x,p.z-q.z)<r+d)) continue;
    const h=r*(.26+random()*.55);
    p.y=0;
    shape('rock',p,0,-h*.17,0,r*1.95,h*2,r*1.41,i%3?0xe6aa59:0xce8842,.26);
    shape('rock',p,0,-h*.15,-side*r*.23,r*1.58,h*1.84,r,0xf4c47b,.35);
  }
  for(let i=0;i<86;i++){
    const a=i*Math.PI/43;
    const p={x:Math.cos(a)*1020,z:460+Math.sin(a)*968,y:0,yaw:-a};
    shape('rock',p,0,-42,0,450,240+random()*190,408,0xb67854);
  }
  for(const [u,s] of [[.08,1],[.29,-1],[.61,-1],[.925,1]]){
    const p=at(u,s*115);
    const h=73+random()*40;
    box(p,0,h-22,0,5,4,5,0x765334);
    for(const k of [-2,2]) box(p,0,h-16,k,.17,9,.17,dark);
    for(let j=0;j<=10;j++){
      const d=32*Math.sqrt(1-((j-5)/5.65)**2);
      shape('cylinder',p,0,h+(j-5)*3,0,d,3.1,d,j===5?white:j%3?teal:saffron);
    }
  }
}

function gum({box,shape,random},p){
  const h=7+random()*14;
  shape('cylinder',p,0,h*.37,0,1.1,h*.75,1.1,0xe1c599);
  for(const s of [-1,1]){
    box(p,s*h*.14,h*.74,0,.68,h*.48,.65,0xd8be99,0,0,-s*.68);
    shape('rock',p,s*h*.26,h*.92,s*1.7,h*.79,h*.44,h*.7,s>0?0x65764d:0x506857);
  }
}

function windpump({box,shape},p){
  for(const s of [-1,1]) for(const j of [-1,1])
    box(p,s*2.1,10,j*2.1,.42,21,.42,dark,0,-j*.14,s*.14);
  for(let i=0;i<5;i++) box(p,0,4*i,0,7-i,.28,7-i,0x885837);
  shape('cylinder',p,0,21,0,2,4,2,red,0,0,Math.PI/2);
  for(let i=0;i<16;i++){
    const a=i*Math.PI/8;
    box(p,-2,21+3.7*Math.cos(a),3.7*Math.sin(a),.45,6,.23,dark,0,a);
    box(p,-2.4,21+5*Math.cos(a),5*Math.sin(a),.26,3.6,1.35,i%4?0xe3d8ad:red,0,a,.2);
  }
  shape('cylinder',p,12,4,0,13,8,13,0x959c91);
  shape('cone',p,12,9,0,14,2,14,0xe7dabe);
  for(let j=1;j<=3;j++) shape('cylinder',p,12,j*2,0,13.2,.3,13.2,dark);
}

function station(kit){
  const {at,box,shape,random,clear,band,track}=kit;
  navigation(kit,[[.065,-1],[.127,1],[.194,1],[.277,-1],[.355,1],[.454,1],[.528,-1],[.596,1],[.7,1],[.764,1],[.835,-1],[.893,1]],163,true);
  const reserves=[];
  for(const [u,s] of [[.008,-1],[.249,1],[.372,-1],[.622,1],[.748,1],[.87,-1]]){
    camp(kit,u,s,true);
    reserves.push([at(u,s*(track.wall+37)),35]);
  }
  for(let i=0;i<8;i++){
    const p=at(i/8+.003,i%2?-66:66);
    p.y=0;
    reserves.push([p,20]);
    windpump(kit,p);
  }

  // Braided creek bed below the low causeway. Pale gravel fans extend
  // across both shoulders and darken towards the wet wheel tracks.
  for(const [a,b,c] of [[.487,.491,0xbf906e],[.491,.494,0xad8a6a],[.494,.498,0x907865],[.498,.501,0x947863],[.501,.506,0xb58f72],[.506,.509,0xc69468]]){
    band(a,b,-track.wall,track.wall,.024,c);
  }
  for(const s of [-1,1]){
    board(kit,.479,s,'FORD',saffron);
    for(let j=0;j<10;j++){
      const p=at(.497+.003*Math.sin(j),s*(71+42*j));
      if(!clear(p,32)) continue;
      p.y=0;
      shape('rock',p,0,-1,0,59,4,62,0xb49371);
      shape('cylinder',p,0,.43,0,38,1.1,61,0x68958b);
      for(let k=0;k<5;k++){
        const q=offset(p,(k%2?1:-1)*(22+random()*8),random()*26-13);
        if(k%2) gum(kit,q);
        else shape('rock',q,0,.7,0,6,4,5,0x845942);
      }
    }
  }
  // Ironstone mesas, flat caps and eroded satellite columns.
  for(let i=0;i<450;i++){
    const u=random();
    if(Math.abs(u-.497)<.044) continue;
    const r=21+random()*129;
    const p=at(u,(i%2?1:-1)*(track.wall+r*1.32+60+random()*520));
    if(!clear(p,r*1.2)||reserves.some(([q,d])=>Math.hypot(p.x-q.x,p.z-q.z)<r*1.2+d)) continue;
    const h=r*(.5+random()*.8);
    p.y=0;
    for(const [y,d,w,c] of [[.19,.42,2,0x92452f],[.49,.25,1.68,0xb85232],[.68,.14,1.59,0x89392e],[.83,.19,1.52,0xb75d39],[.94,.075,1.57,0xe48e52],[1,.06,1.46,0x944832]]){
      shape('cylinder',p,0,h*y,0,r*w,h*d,r*w*.71,c);
    }
    shape('cylinder',p,r*.94,h*.34,0,r*.33,h*.7,r*.37,0x984731);
    shape('cylinder',p,r*.94,h*.71,0,r*.4,h*.069,r*.41,0xd57643);
  }
  for(let i=0;i<1260;i++){
    const u=random(), s=i%2?1:-1;
    const p=at(u,s*(track.wall+12+random()**2*154));
    if(!clear(p,11)||reserves.some(([q,d])=>Math.hypot(p.x-q.x,p.z-q.z)<11+d)) continue;
    p.y=0;
    if(i%9===0) gum(kit,p);
    else if(i%5===0){
      const h=4+random()*7;
      shape('cone',p,0,h*.44,0,4,h,4,0x954b30);
      shape('cone',p,1,h*.25,1,3,h*.6,3,0x9c5736);
    }else{
      shape('rock',p,0,1,0,4+random()*6,3+random()*4,5,0x97492e);
      for(let j=0;j<4;j++) shape('rock',p,random()*12-6,.8,random()*10-5,3.4,2.5,3.1,j%2?0x918046:0x777b37);
    }
  }
}
