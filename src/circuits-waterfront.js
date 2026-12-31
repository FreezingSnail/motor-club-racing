// The quays run clockwise in plan. Open water is on the driver's left.
export const courses = {
  portside: {
    spline: [
      [0,0,5], [200,0,5], [310,0,5], [377,22,5], [412,84,5],
      [415,170,6], [447,230,7], [510,255,8], [635,260,10],
      [720,297,13], [752,373,17], [730,455,20], [652,504,21],
      [470,540,17], [368,593,12], [288,704,8], [206,745,6],
      [106,728,5], [40,654,5], [5,547,5], [-40,505,5],
      [-112,512,5], [-203,602,5], [-269,624,5], [-350,607,5],
      [-535,471,6], [-576,415,7], [-571,351,8], [-494,285,9],
      [-466,219,9], [-487,128,7], [-470,50,6], [-404,7,5], [-278,0,5],
    ],
    segments: 1368, halfWidth: 8, shoulder: 3, bank: 2,
    mapFeature: 'Dry dock', mapTag: 'Quays', mapStart: 'Marina', featureAt: .58,
    palette: {
      sky: 0x84cdf7, ground: 0x398fa2, fog: 0xc4e3eb, sun: 0xfff3cd,
      road: 0x62687a, verge: 0x9da4a3, wall: 0xe1e8de, accent: 0xee5333,
      paint: 0xfff7dc, range: 1080,
    },
    scenery: portside,
  },
  coastal: {
    spline: [
      [0,0,10], [300,0,10], [610,-28,14], [905,-157,23],
      [1200,-248,32], [1520,-262,41], [1880,-248,45], [2110,-215,44],
      [2260,-153,38], [2334,-54,32], [2330,60,28], [2250,151,25],
      [2040,229,22], [1890,340,18], [1820,523,13], [1715,681,9],
      [1540,737,8], [1280,704,10], [1080,760,14], [850,943,22],
      [523,1110,32], [245,1142,38], [2,1072,37], [-216,925,30],
      [-475,855,21], [-840,878,15], [-1060,810,12], [-1180,651,10],
      [-1175,480,9], [-1041,338,8], [-815,280,8], [-686,202,9],
      [-584,66,10], [-439,4,10], [-252,0,10],
    ],
    segments: 3096, halfWidth: 9, shoulder: 3, bank: 3,
    mapFeature: 'Beacon', mapTag: 'Cape', mapStart: 'Bayfront', featureAt: .48,
    tunnel: [.19,.244],
    palette: {
      sky: 0xbe91ba, ground: 0x576e94, fog: 0xffbe97, sun: 0xffdfac,
      road: 0x565469, verge: 0xa3939a, wall: 0xe5dccc, accent: 0x337d91,
      paint: 0xffefcf, range: 1760,
    },
    scenery: coastal,
  },
}

const ivory = 0xfff4dc, ink = 0x28374b, amber = 0xffb537, red = 0xe95537
const place = (x,z,y=0,yaw=0) => ({x,y,z,yaw})
const sides = [-1,1]

function furniture(kit, freeway, turns) {
  const {at,track,band,box,sign,clear} = kit
  const {halfWidth:w,wall,tunnel} = track
  const dashes = freeway ? 508 : 302
  for (let i=1; i<dashes; i++) {
    for (const offset of freeway ? [-3,3] : [0]) {
      band(i/dashes,(i+.38)/dashes,offset-.105,offset+.105,.035,ivory)
    }
  }
  // The open side of each turn carries arrows. Inside rumble strips mark the apex.
  for (const [u,d,brake] of turns) {
    const span = freeway ? .009 : .011
    for (let i=-8; i<8; i++) {
      const a = u+span*i/8
      band(a,a+span/8,d*w-.55,d*w+.55,.045,i%2 ? ivory : red)
    }
    for (let i=-2; i<=2; i++) {
      const p = at(u+i*span*.55,-d*(wall+2.3))
      box(p,0,1.7,0,.25,3.6,.25,ink)
      box(p,0,3,0,.24,2.6,3.3,ink)
      for (const s of sides) box(p,-.15,3+s*.51,0,.09,.48,1.8,amber,0,s*d*.69,0,true)
    }
    if (brake) {
      for (const m of [150,100,50]) {
        const p = at(brake-m/(freeway ? 8207 : 3630),-d*(wall+1.5))
        box(p,0,1.6,0,.2,3.3,.2,ink)
        sign(p,-.12,3,0,2.9,1.65,String(m),ivory,ink)
      }
    }
  }
  const lamps = freeway ? 166 : 93
  for (let i=0; i<lamps; i++) {
    const u=(i+.5)/lamps
    if (tunnel && u>tunnel[0]-.002 && u<tunnel[1]+.002) continue
    const d = i%2 ? -1 : 1
    const p = at(u,d*(wall+.95))
    box(p,0,(10-p.y)/2,0,.24,10+p.y,.24,ink)
    box(p,0,10,-d*1.8,.25,.25,4,ink)
    box(p,0,9.85,-d*3.35,.6,.22,1.8,ivory,0,0,0,true)
  }
  // Thin broken reflections give scale to the water between islands.
  for (let i=0; i<1150; i++) {
    const p=at(kit.random(),-26-kit.random()*(freeway ? 580 : 245))
    if (clear(p,8)) box({...p,y:0,yaw:.15},0,.075,0,4+kit.random()*12,.06,.25,
      freeway ? (i%3 ? 0x8486a1 : 0xffc394) : 0x80cdcf)
  }
}

function skyline({box,random},x,z,cols,rows,night) {
  const glass = night ? [0x5c5876,0x414669,0x696287,0x9d7c86] : [0x527995,0x779db0,0xbdc5c4,0x739094]
  box(place(x,z),0,1,0,cols*56,3,rows*54,0x66737c)
  for (let i=0; i<cols; i++) for (let j=0; j<rows; j++) {
    const p = place(x+(i-(cols-1)/2)*56,z+(j-(rows-1)/2)*54)
    const h=24+random()**2*(night ? 163 : 87), l=25+random()*21, w=22+random()*19
    box(p,0,h/2,0,l,h,w,glass[Math.floor(random()*4)])
    box(p,0,h+2,0,l*.65,5,w*.64,ink)
    if (h>96) {
      box(p,0,h+12,0,.7,20,.7,ink)
      box(p,0,h+22,0,1.8,1.8,1.8,red,0,0,0,true)
    }
    for (let y=10; y<h-2; y+=8) {
      const lit=night && random()>.48
      box(p,0,y,0,l+.35,lit ? 1.25 : 2,w+.35,lit ? 0xffcf98 : ink,0,0,0,lit)
    }
  }
}

function boat({box,shape},p,sail,color) {
  box(p,0,1,0,19,2.4,5.6,color)
  box(p,0,2.35,0,18,.5,5.9,ivory)
  box(p,-2,3,0,8,1.5,4,ivory)
  box(p,-2,3.65,0,7,.6,4.1,ink)
  if (sail) {
    box(p,1,11,0,.24,21,.24,ink)
    for (let i=0; i<9; i++) {
      const w=9-i
      box(p,1-w/2,5+i*1.8,0,w,1.83,.18,i===2 ? color : ivory)
    }
  } else {
    shape('cylinder',p,-4,5,0,1.2,3,1.2,red)
    box(p,-2,4.3,0,8,.35,4.6,ivory)
  }
}

function crane({box},p) {
  for (const f of sides) for (const r of sides) {
    box(p,8*f,17,9*r,2.4,34,2.4,red)
    box(p,8*f,41,5*r,1.6,27,1.6,red,0,-r*.31)
    box(p,8*f,32,-8,2,2.6,70,red)
    box(p,8*f,43,-20,.55,.6,46,ink,0,-.49)
  }
  box(p,0,54,0,19,2,3,red)
  box(p,0,33,22,17,6,8,ivory)
  box(p,0,29,-26,11,4,5,amber)
  for (const f of sides) box(p,f*4,24,-26,.18,10,.18,ink)
  box(p,0,18,-26,12,2.7,2.7,0x31929b)
}

function portside(kit) {
  const {box,at,sign,random,clear} = kit
  furniture(kit,false,[
    [.109,1,.094],[.164,-1],[.27,1,.245],[.39,-1],[.476,1,.45],
    [.574,-1,.558],[.647,1],[.754,1,.735],[.815,-1],[.87,1,.856],
  ])
  skyline(kit,-60,225,10,4,false)
  skyline(kit,-885,328,7,12,false)
  skyline(kit,78,-483,17,3,false)
  // Floating pontoons and the glazed yacht club along the grid.
  for (let i=0; i<10; i++) {
    const x=-257+i*58
    box(place(x,-51),0,.8,0,4,1.8,82,0xad8864)
    for (const d of sides) for (let j=0; j<3; j++) {
      boat(kit,place(x+d*9,-29-j*25,0,Math.PI/2),j===2 && i%2===0,i%2 ? ink : red)
    }
    const p=place(x,39)
    box(p,0,2,0,58,6,60,0x929897)
    box(p,0,10,0,53,11,29,ivory)
    box(p,0,18,0,54,6,31,0x31526c)
    box(p,0,21.5,0,57,1.3,39,ivory)
    for (let f=-24; f<=24; f+=8) {
      box(p,f,9,-14.6,6,7,.4,ink)
      box(p,f,18,-15.6,.4,6,.4,ivory)
      box(p,f,13,-16,7,.5,4,i%2 ? red : 0x31a3ac)
    }
  }
  // The cranes reach seaward over moored freighters.
  for (const u of [.216,.325,.433,.497,.675,.711]) {
    const p=at(u,-39)
    p.y=0
    box(p,0,1.85,0,79,4,61,0x778492)
    crane(kit,p)
    box(p,0,3,-42,74,7,17,ink)
    box(p,25,11,-42,12,10,15,ivory)
    box(p,25,14,-42,13,2,16,0x416075)
    for (let i=0;i<4;i++) for (let j=0;j<4;j++) {
      box(p,-29+i*13,9,-48+j*4,12,5,3.7,[red,amber,0x208597,ivory][(i+j)%4])
    }
  }
  for (let i=0; i<107; i++) {
    const u=.115+i*.0052
    if (u>.36 && u<.415) continue
    const p=at(u,25)
    if (!clear(p,11)) continue
    box(p,0,(3-p.y)/2,0,22,p.y+3,23,0x919495)
    for (let j=0;j<4;j++) {
      const count=1+Math.floor(random()*4)
      for (let k=0;k<count;k++) {
        const r=-6+j*3
        box(p,0,4.4+k*2.9,r,12,2.8,2.75,[red,0x347c97,amber,0x328e83,ivory][Math.floor(random()*5)])
        if (!j) for (let f=-5; f<=5; f+=2) box(p,f,4.4+k*2.9,r-1.39,.13,2.6,.11,ink)
      }
    }
  }
  // Sawtooth roofs distinguish the warehouse braking sector.
  for (const u of [.681,.702,.725,.752,.776,.841,.866,.891]) {
    const p=at(u,51)
    if (!clear(p,37)) continue
    box(p,0,(16-p.y)/2,0,53,16+p.y,45,0xb4775a)
    for (let i=-2; i<=2; i++) {
      box(p,i*10,17,0,10.8,.7,46,ink,0,0,.22)
      box(p,i*10,16,0,10,2,45,0x578196)
      box(p,i*10,5,-22.6,8,10,.4,ink)
      box(p,i*10,11,-23,9,.45,3,amber)
      box(p,i*10,13,-22.6,8,2,.5,0xb4d6d9)
    }
  }
  for (const [u,name] of [[.18,'CONTAINER TERMINAL'],[.534,'DRY DOCK'],[.692,'WAREHOUSE  07'],[.904,'YACHT CLUB']]) {
    const p=at(u)
    for (const d of sides) box(p,0,4,d*12,.55,8,.55,ink)
    box(p,0,8,0,.65,.7,25,ink)
    sign(p,-.4,8,0,16,2.5,name,0x15586c,ivory)
  }
}

function tunnelBore({track,at,box,shape,sign,random,clear}) {
  const [a,b] = track.tunnel
  const count=75
  for (let i=0;i<count;i++) {
    const u=a+(b-a)*(i+.5)/count
    const p=at(u)
    const slope=Math.atan((at(u+.00036).y-at(u-.00036).y)/5.91)
    box(p,0,10.5,0,6.45,2,32,ink,0,0,slope)
    for (const d of sides) {
      box(p,0,4.5,d*14.48,6.45,13,3.5,0x51556a,0,0,slope)
      box(p,0,8.4,d*11.5,6.45,4,1.1,0x393f53,0,-d*.72,slope)
      box(p,0,2,d*12.66,6.45,.36,.22,0xff9952,0,0,slope,true)
      if (i%2===0) box(p,0,9.38,d*6,4,.25,.54,ivory,0,0,slope,true)
      if (i%6===0) box(p,0,4.6,d*12.60,.6,5,.32,0x70d9cf,0,0,0,true)
    }
    // The roof supports a ridge, with stepped rock buttresses either side.
    if (i%3===1) {
      const h=20+Math.sin((u-a)/(b-a)*Math.PI)*75+random()*17
      box(p,0,16,0,20,10,39,0x67546a)
      shape('rock',p,0,16+h*.5,0,62,h+8,73,0x765d6d)
      for (const d of sides) {
        box(p,0,(17-p.y)/2,d*24,21,p.y+17,18,0x665668)
        for (let j=0;j<3;j++) {
          const q=at(u,d*(47+j*55))
          q.y=0
          if (!clear(q,39)) continue
          const size=60+random()*16
          shape('rock',q,0,12,0,size,125+random()*95,size,j===0 ? 0x705768 : 0x554d67)
        }
      }
    }
  }
  for (const u of [a,b]) {
    const p=at(u)
    for (const d of sides) {
      box(p,0,5,d*16,4,17,7,0xaaa1a2)
      box(p,0,5,d*12.55,4.3,12,.6,amber,0,0,0,true)
    }
    box(p,0,12,0,4,5,39,0xccc3ad)
    if (u===a) sign(p,-2.1,11.9,0,17,3,'CAPE TUNNEL',ink,ivory)
  }
}

function lighthouse({shape,box,random}) {
  const p=place(1290,803)
  shape('cylinder',p,0,9,0,80,19,80,0x6d7358)
  for (let i=0;i<24;i++) {
    const a=i*Math.PI/12
    shape('rock',p,41*Math.cos(a),3,41*Math.sin(a),24,20+random()*13,24,0x665566)
  }
  for (let i=0;i<6;i++) {
    const w=20-i*1.9
    shape('cylinder',p,0,22+i*7,0,w,7.1,w,i%2 ? red : ivory)
    box(p,0,22+i*7,-w/2,1.8,3,.3,ink)
  }
  shape('cylinder',p,0,61,0,17,2,17,ink)
  shape('cylinder',p,0,66,0,11,8,11,0xffdf82,0,0,0,true)
  for (let i=0;i<8;i++) shape('cylinder',p,5.5*Math.cos(i*.785),66,5.5*Math.sin(i*.785),.5,9,.5,ink)
  shape('cone',p,0,73,0,16,7,16,red)
  box(p,0,78,0,.5,7,.5,ink)
  box(p,21,22,0,14,8,19,ivory)
  for (const d of sides) box(p,21+d*4,27,0,9,.8,21,red,0,0,-d*.34)
}

function coastal(kit) {
  const {at,box,shape,random,clear,sign} = kit
  furniture(kit,true,[
    [.116,1],[.302,1,.28],[.379,-1],[.436,1,.417],[.508,-1],
    [.616,1],[.69,-1],[.82,1,.791],[.904,-1],[.932,1,.92],
  ])
  tunnelBore(kit)
  lighthouse(kit)
  skyline(kit,-340,570,13,5,true)
  skyline(kit,-1610,645,9,15,true)
  skyline(kit,-610,-462,16,5,true)
  skyline(kit,177,227,8,4,true)
  // An outer chain of sea stacks frames the horizon. Foothills hug the inside.
  for (let i=0;i<135;i++) {
    const a=i*Math.PI*2/135
    const p=place(540+Math.cos(a)*(2350+random()*260),460+Math.sin(a)*(1430+random()*220))
    if (p.x<-1100 || (p.z>1400 && p.x<1200)) continue
    shape('rock',p,0,0,0,350+random()*305,210+random()*565,370,0x796482)
  }
  for (let i=0;i<190;i++) {
    const u=.063+i*.0034
    if ((u>.178 && u<.25) || (u>.51 && u<.665)) continue
    const w=32+random()*79
    const p=at(u,21+w*.56+random()*60)
    if (!clear(p,w*.55)) continue
    p.y=0
    const h=38+random()*105
    shape('rock',p,0,0,0,w,h,w,0x795e68)
    shape('rock',p,0,h*.21,0,w*.88,h*.62,w*.85,0x545c57)
    for (let j=-1; j<=1; j++) {
      const height=11+random()*13
      shape('cone',p,j*6,h*.48+height*.31,0,8,height,8,0x314647)
    }
  }
  // Cable-stayed spans crest the long crossing. Stays are paired in the local
  // road frame, anchored on the actual bend so they stay outside the barriers.
  for (const u of [.55,.577,.604,.631,.658]) {
    const p=at(u)
    for (const d of sides) {
      box(p,0,(66-p.y)/2,d*16,6,p.y+66,5,ivory)
      box(p,0,64,d*16,6.4,5,5.4,red)
      for (const s of sides) for (let i=1;i<=8;i++) {
        const q=at(u+s*i*.00145,d*17)
        const top=at(u,d*16)
        const dx=q.x-top.x, dz=q.z-top.z
        const run=Math.hypot(dx,dz), y=p.y+39+i*2.9
        const mid=place((q.x+top.x)/2,(q.z+top.z)/2,(q.y+y)/2,Math.atan2(-dz,dx))
        box(mid,0,0,0,Math.hypot(run,q.y-y),.42,.42,ivory,0,0,Math.atan2(q.y-y,run))
      }
    }
    box(p,0,31,0,5,4,33,ivory)
    box(p,0,56,0,5,4,33,ivory)
  }
  // Overlapping deck segments and piers of the neighboring commuter viaduct.
  for (let i=0;i<154;i++) {
    const p=at(.725+i*.0015,58)
    const y=20+Math.sin(i*.07)*6
    p.y=0
    box(p,0,y,0,14,3,16,0x79798c)
    for (const d of sides) box(p,0,y+2,d*7.5,14,1.3,.8,ivory)
    if (i%4===0) {
      box(p,0,y*.5,0,5,y,6,0xbdaaa2)
      box(p,0,y-3,0,6,3,15,0xbdaaa2)
    }
    if (i%5===0) {
      box(p,0,y+2.3,3,6,1.5,2.8,i%2 ? red : ink)
      box(p,0,y+3.4,3,3,.9,2.6,0x9d9cae)
    }
  }
  for (const [u,label] of [[.077,'A2  /  CAPE ROAD'],[.256,'REDUCE SPEED'],[.397,'BEACON POINT'],[.522,'WEST CHANNEL'],[.753,'CITY CENTRE'],[.953,'PIER DISTRICT']]) {
    const p=at(u)
    for (const d of sides) box(p,0,5,d*13,.5,10,.5,ink)
    box(p,0,9,0,.6,1,27,ink)
    sign(p,-.4,9,0,18,3,u===.256 ? label+'   ››' : label,u===.256 ? red : 0x186772,ivory)
  }
  for (let i=0;i<44;i++) {
    const p=at(random(),-100-random()*320)
    if (!clear(p,21)) continue
    p.y=0
    boat(kit,p,i%3===0,i%2 ? ivory : red)
  }
}
