// A valley village, the climb past the snow sheds, and a frozen lakeshore.
const alpineRoute = [
  [0,0,12],[155,0,13],[291,29,18],[391,102,27],[500,108,35],
  [605,43,42],[760,23,52],[905,80,66],[956,158,73],[928,224,78],
  [787,256,89],[687,231,98],[596,268,104],[580,326,108],[630,366,112],
  [804,378,125],[951,332,135],[1060,356,142],[1128,449,148],[1110,541,151],
  [1033,596,149],[919,573,143],[828,501,136],[746,500,130],[674,582,122],
  [551,645,111],[515,712,106],[541,774,101],[665,819,94],[744,902,86],
  [726,995,79],[582,1057,69],[368,1045,55],[237,990,43],[135,1010,36],
  [-27,1115,24],[-203,1107,17],[-329,1024,12],[-350,897,10],[-291,784,9],
  [-165,727,9],[-94,641,10],[-129,560,13],[-264,512,18],[-376,413,26],
  [-387,293,28],[-293,196,24],[-270,72,17],[-174,4,13],
]

// Leave the ore yard, thread the cuts, then sprint over the dry wash.
const redstoneRoute = [
  [0,0,9],[156,0,9],[282,-28,12],[329,-120,19],[405,-194,24],
  [531,-186,30],[632,-86,36],[761,-96,41],[831,-216,48],[812,-351,56],
  [717,-382,62],[602,-325,68],[500,-352,73],[500,-422,76],[619,-459,80],
  [751,-564,87],[731,-658,89],[658,-681,85],[551,-627,78],[441,-559,72],
  [341,-566,66],[266,-669,58],[115,-743,48],[12,-724,42],[-39,-632,36],
  [-167,-583,29],[-378,-582,20],[-490,-582,24],[-554,-582,30],[-632,-582,19],
  [-765,-580,9],[-881,-506,8],[-864,-403,11],[-763,-330,17],[-615,-369,22],
  [-518,-318,29],[-493,-228,33],[-569,-146,29],[-545,-63,22],[-441,-20,17],
  [-287,-70,12],[-162,-6,10],
]
export const courses = {
  alpine: {
    spline: alpineRoute, segments: 2112, halfWidth: 7, shoulder: 3.5, bank: 3,
    mapFeature: 'Glacier', mapTag: 'Ice', mapStart: 'Lodge', featureAt: .369,
    iceZones: [[.267,.306],[.758,.804]],
    palette: {sky:0x83c3ef,ground:0xb4d5ed,fog:0xd1e5f7,sun:0xfff4df,road:0xadcbe8,verge:0x829ebd,wall:0xa9c7de,accent:0xe54834,paint:0x466581,range:1650},
    scenery: alpineScenery,
  },
  redstone: {
    spline: redstoneRoute, segments: 1824, halfWidth: 7.5, shoulder: 4, bank: 3,
    mapFeature: 'Dry Wash', mapTag: 'Jump', mapStart: 'Ore Yard', featureAt: .666,
    jump: { t: .666, launch: 3.2, minSpeed: 10 },
    palette: {sky:0x61bde4,ground:0xd39362,fog:0xf5cd9e,sun:0xffe4b6,road:0xe4ac75,verge:0xc08154,wall:0xa85e41,accent:0xffbe49,paint:0xfff2cf,range:1700},
    scenery: redstoneScenery,
  },
}
const world = (x,z,y=0) => ({x,z,y,yaw:0})
const sides = [-1,1]
const snow = 0xc3e2ff

// Signed apex stations indicate which way the driver turns.
function markers({at,box,track,sign},turns,background,ink) {
  for (const turn of turns) {
    const direction = Math.sign(turn)
    for (const shift of [-.005,-.0025,0,.0025]) {
      const p = at(Math.abs(turn)+shift,-direction*(track.wall+1))
      box(p,0,1.3,0,.16,3,.16,0x495362)
      box(p,0,2.6,0,.2,1.9,2.1,background)
      for (const d of sides) box(p,-.13,2.6+d*.32,0,.06,.38,1.25,ink,0,direction*d*.64,0,true)
    }
  }
  return (u,label,bg=background,fg=ink) => {
    for (const d of sides) {
      const p = at(u,d*(track.wall+3.2))
      box(p,0,1.8,0,.21,4,.21,0x515562)
      sign(p,0,3.7,0,6,2.3,label,bg,fg)
    }
  }
}

function alpineScenery(kit) {
  const {at,box,shape,track,clear,random,band} = kit
  const blue = 0x124679
  const warn = markers(kit,[-.087,.172,.185,-.225,-.252,.385,-.423,-.437,-.49,-.501,.541,.557,.786,-.827,-.842,.91,-.931,.952],blue,snow)
  warn(.231,'HAIRPIN')
  warn(.347,'SUMMIT')
  warn(.717,'LAC BLEU')
  warn(.963,'VILLAGE')
  for (const [a,b] of track.iceZones) {
    warn(a-.017,'ICE 100 m',0xffc32b,0x262039)
    warn(a-.002,'ICE',blue,snow)
    for (const d of sides) {
      band(a,b,d*7-.18,d*7+.18,.045,0x46a1df)
      for (let u=a;u<b;u+=.003) {
        const p=at(u,d*11)
        box(p,0,2,0,.18,4,.18,blue)
        box(p,0,3.5,0,.22,.32,.22,snow)
      }
    }
  }

  // Glacial cirque with asymmetric satellite spires.
  function peak(p,r,h) {
    const stone=random()<.5?0x718ba4:0x8c9db1
    shape('cone',p,0,h*.47,0,2*r,h*1.08,2*r,stone)
    shape('cone',p,0,h*.785,0,r*.97,h*.5,r*.97,snow)
    shape('cone',p,.37*r,h*.31,0,r*1.21,h*.73,r*1.12,0xb9cede)
    shape('cone',p,.37*r,h*.55,0,r*.54,h*.29,r*.51,snow)
  }
  for (let i=0;i<54;i++) {
    const a=i*Math.PI/27
    peak(world(356+1460*Math.cos(a),542+1260*Math.sin(a)),258+random()*110,340+random()*530)
  }
  for (const [x,z,r,h] of [[312,413,199,455],[126,253,138,274],[919,872,129,350],[-111,321,145,238],[523,972,55,167]]) {
    const p=world(x,z)
    if(clear(p,r)) peak(p,r,h)
  }

  // Keep the white shoreline open to the view from the western bend.
  const lake=world(-46,894,5.1)
  shape('cylinder',lake,0,1,0,482,4,253,0x639fc9)
  shape('cylinder',lake,0,2,0,455,2.2,229,0x338fb9)
  for(let i=0;i<43;i++) {
    const a=random()*Math.PI*2,r=Math.sqrt(random())*.88
    shape('cylinder',lake,213*r*Math.cos(a),3.11,107*r*Math.sin(a),6+random()*23,.1,2+random()*4,0xb5e5f6,random()*.2)
  }
  // Scalloped ice floes follow the shoreline up to the snow berm.
  for(let u=.737;u<.812;u+=.002) {
    const p=at(u,70)
    if(!clear(p,55)) continue
    const level=8.08+random()*.06
    shape('cylinder',p,0,level/2-p.y,0,110,level,110,0x448fb5)
    shape('cylinder',p,0,level-p.y+.08,-36,15,.16,3,0x92d7ed)
  }
  const lakeView=(u,d)=>d===1 && u>.718 && u<.823
  const inLake=({x,z})=>((x+46)/242)**2+((z-894)/128)**2<1.1

  function chalet(p,d) {
    const wood=random()<.5?0x8a4937:0x694135
    box(p,0,-p.y/2,0,18,p.y+1,12,0x8ba5bd)
    shape('rock',p,0,-p.y,-2*d,29,2*p.y+1,23,0xaccae5)
    box(p,0,.15,-6*d,19,.65,4,snow)
    box(p,0,2,0,17,4,11,0xf1dfc4)
    box(p,0,6,0,17.5,4.2,11.5,wood)
    for(const s of sides) {
      box(p,0,9,s*3.43,20,.62,8.1,wood,0,s*.49)
      box(p,0,9.57,s*3.43,20.2,.65,8.1,snow,0,s*.49)
    }
    box(p,5,10,1.5,1.3,4.2,1.4,0x805042)
    box(p,5,12.2,1.5,1.6,.3,1.7,snow)
    for(const x of [-6,-2,2,6]) {
      for(const y of [2,6]) {
        box(p,x,y,-5.76*d,2.2,2.25,.25,0x463a39)
        box(p,x,y,-5.94*d,1.8,1.85,.16,0xffdb8c,0,0,0,true)
        box(p,x,y,-6.04*d,.12,1.85,.1,wood)
      }
      box(p,x,4.63,-7.3*d,.2,1.3,.2,wood)
    }
    box(p,0,4,-6.5*d,18,.35,2.2,wood)
    box(p,0,5.25,-7.3*d,18,.22,.24,wood)
  }
  for (const d of sides) for(const u of [.975,.98,.985,.99,.995,.005,.01,.015,.02,.025,.354,.36,.366,.7,.706]) {
    const p=at(u,d*(25+random()*6))
    if(clear(p,15)&&!inLake(p)) chalet(p,d)
  }

  // Outcrops meet the high embankment, leaving gaps for valley views.
  for(let i=0;i<480;i++) {
    const u=.037+random()*.918,d=Math.sin(32*u)>0?1:-1
    const r=12+random()*48,p=at(u,d*(r+14+random()*25))
    if(lakeView(u,d)||!clear(p,r)||inLake(p)) continue
    const h=p.y+r*(.3+random())
    shape('rock',p,0,-p.y,0,2*r,h*2,2*r,0x8699ac)
    shape('rock',p,0,-p.y+h*.34,0,1.79*r,h*1.38,1.79*r,snow)
  }
  for (const d of sides) {
    for(let i=0;i<815;i++) {
      const p=at(i/815,d*(15+random()))
      if(!lakeView(i/815,d)&&clear(p,3.3)) shape('rock',p,0,-.8,0,9.6,3.2+random()*2,6.6,snow)
      if(i%5===0) {
        const pole=at(i/815,d*11)
        box(pole,0,1.5,0,.15,3,.15,0xe94122)
        box(pole,0,2.54,0,.19,.3,.19,snow)
      }
    }
    for(let i=0;i<705;i++) {
      const u=.031+random()*.937,p=at(u,d*(20+random()**2*159))
      if(lakeView(u,d)||!clear(p,5)||inLake(p)) continue
      const h=7+random()*12
      const level=p.y*(.82+random()*.19)
      const foot=clear(p,16)?16:5
      shape('rock',p,0,-p.y,0,2*foot,2*level,2*foot,0xdbe8f5)
      box(p,0,level-p.y,0,.85,5,.85,0x604438)
      for(let j=0;j<3;j++) {
        const r=h*(.51-j*.089),y=level-p.y+h*(.31+j*.21)
        shape('cone',p,0,y,0,r,h*.51,r,0x245364)
        shape('cone',p,0,y+.09*h,0,r*.91,h*.44,r*.91,snow)
      }
    }
  }
}

function redstoneScenery(kit) {
  const {at,box,shape,clear,random}=kit
  const coal=0x372c32, gold=0xffbd39, steel=0x52525a, rust=0xac4b2a
  const warn=markers(kit,[-.055,.121,-.147,-.228,-.248,.272,.293,.308,-.365,-.384,.467,-.546,.565,-.734,-.78,.809,.85,-.871,-.911,.941],gold,coal)
  warn(.032,'RED CUT')
  warn(.267,'SWITCHBACK')
  warn(.439,'HIGH MINE')
  warn(.619,'DRY WASH')
  warn(.646,'JUMP 100 m')
  warn(.661,'JUMP')
  warn(.824,'S BENDS')
  warn(.96,'ORE YARD')

  function mesa(p,r,h) {
    // Thick sandstone beds separated by narrow, recessed shale layers.
    const layers=[
      [.42,1,0x9c4936],[.18,.88,0xc56840],[.055,.83,0xe49a61],
      [.17,.79,0xa64e36],[.035,.72,0x77382d],[.105,.75,0xc86b42],[.035,.76,0xefaa6d],
    ]
    let y=-p.y
    const a=random()*.8,aspect=.65+random()*.35
    for(const [ratio,width,color] of layers) {
      const diameter=2*r*width
      shape('cylinder',p,0,y+h*ratio/2,0,diameter,h*ratio+.04,diameter*aspect,color,a)
      y+=h*ratio
    }
  }
  for(let i=0;i<34;i++) {
    const a=i*Math.PI/17
    mesa(world(1470*Math.cos(a),-332+1080*Math.sin(a)),100+random()*140,55+random()**2*195)
  }
  for(let i=0;i<136;i++) {
    const p=world(random()*1900-970,random()*1020-864),r=25+random()*90
    if(p.x>-410 && p.z>-515 && p.z<-75 && clear(p,r+39)) mesa(p,r,30+random()*92)
  }
  // Narrow cuts then long open views on the approach to the crest.
  for(const [a,b,d] of [[.048,.102,1],[.076,.152,-1],[.176,.252,1],[.238,.334,-1],[.357,.381,1],[.51,.546,1],[.763,.8,-1],[.818,.896,1],[.855,.952,-1]]) {
    for(let u=a;u<b;u+=.003) {
      const r=12+random()*33,p=at(u,d*(r+14+random()*5))
      if(clear(p,r)) mesa(p,r,p.y+6+random()**2*51)
    }
  }

  // Steel headframes, winding wheels, and corrugated ore bunkers.
  function mine(p) {
    box(p,0,-p.y/2,0,27,p.y+2,21,0x8a5a47)
    for(const d of sides) {
      for(const k of sides) {
        box(p,5*d,14,k*4,.72,28,.72,steel)
        for(let j=0;j<3;j++) box(p,0,5+8*j,k*4,12.8,.42,.46,steel,0,0,d*.67)
      }
      for(let j=0;j<4;j++) box(p,0,1+8*j,d*4,11,.6,.7,rust)
      shape('cylinder',p,0,29,d*2,6,.85,6,coal,0,Math.PI/2)
      shape('cylinder',p,0,29,d*2,4.9,.95,4.9,rust,0,Math.PI/2)
      shape('cylinder',p,0,29,d*2,1,1.2,1,gold,0,Math.PI/2)
    }
    box(p,0,25,0,13,.8,11,steel)
    box(p,0,33,0,14,.75,10,rust)
    for(const d of sides) {
      box(p,0,23,4.5*d,11,3,.4,gold)
      for(let i=-4;i<=4;i+=2) box(p,i,23,4.5*d,.8,3,.5,coal,0,0,.42)
    }
    for(const d of sides) {
      box(p,d*10,5,0,6,9,15,0xcc8955)
      box(p,d*10,9.7,0,7,.54,16,steel)
      for(let i=-2;i<=2;i++) box(p,d*13,5,i*3,.38,8,.35,0xdca269)
    }
  }
  for(const [u,d] of [[.008,1],[.023,-1],[.452,1],[.47,-1],[.604,1],[.979,1]]) {
    const p=at(u,34*d)
    if(clear(p,18)) mine(p)
  }
  for(const d of sides) {
    for(let i=0;i<8;i++) {
      const p=at(.986+i*.002,d*19)
      box(p,0,-p.y/2,0,11,p.y+1,7,0x9b694c)
      for(let j=0;j<2;j++) {
        const c=[0xa24534,0xedb054,0x446f77][(i+j)%3]
        box(p,0,2+3*j,0,9.6,2.98,4,c)
        for(let k=-4;k<=4;k++) box(p,k,2+3*j,-2*d,.16,2.7,.22,steel)
      }
    }
    // Graduated marker posts frame the takeoff and landing.
    for(let i=0;i<22;i++) {
      const p=at(.649+i*.0014,d*13)
      const h=2+Math.max(0,5-Math.abs(i-12))
      box(p,0,h/2,0,.28,h,.28,coal)
      box(p,0,h-.63,0,.32,1.28,.32,gold)
      if(i===12) box(p,0,h-1,d*1.4,.16,2,2.8,rust)
    }
    for(let i=0;i<1220;i++) {
      const u=random(),r=1+random()**2*11,p=at(u,d*(r+13+random()**2*40))
      if(!clear(p,r)) continue
      const h=p.y+r*(random()*(u>.39&&u<.76?.14:.72)+.06)
      shape('rock',p,0,-p.y,0,2*r,2*h,2*r,random()<.5?0xae5938:0xcf7948)
    }
    for(let i=0;i<490;i++) {
      const u=.04+random()*.91,p=at(u,d*(19+random()*42))
      if(!clear(p,5)) continue
      shape('rock',p,0,-p.y,0,10,p.y*2,10,0xbe7246)
      if(random()<.36) {
        const h=3+random()*4
        shape('cylinder',p,0,h/2,0,.65,h+.8,.65,0x496743)
        for(const k of sides) {
          const y=h*(.25+random()*.27)
          box(p,0,y,k*.58,.46,.5,1.2,0x547849)
          shape('cylinder',p,0,y+.65,k*1.13,.51,1.8,.51,0x547849)
        }
      } else {
        for(const k of [-1,0,1]) shape('cone',p,0,.52,k*.35,.65,1.8,.68,0xa69c51,0,-k*.72)
      }
    }
  }
}
