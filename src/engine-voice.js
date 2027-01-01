const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const profiles={
  mbattack:{label:'Turbo inline-four',header:[0,180,365,548],paths:[.000,.00035,.0007,.0010],pipe:1.12,edge:1.2,bank:[1,.92,1.08,.95]},
  nsorchid:{label:'Turbo flat-six',header:[0,240,480,120,360,600],paths:[0,.00028,.00055,.00085,.00105,.0013],pipe:.88,edge:.94,bank:[1,.9,1.08,.94,1.02,.91]},
  arctic88:{label:'Turbo inline-four',header:[0,180,360,540],paths:[0,.00022,.00045,.00068],pipe:1.05,edge:1.1,bank:[1,1.08,.92,1.02]},
  lotus:{label:'Twin-turbo V8',header:[0,90,180,270,360,450,540,630],paths:[0,.00015,.0003,.00044,.00059,.00074,.00089,.00105],pipe:.72,edge:1.42,bank:[1,.94,1.07,.91,1.03,.95,1.1,.93]},
  toyota:{label:'Twin-turbo inline-six',header:[0,120,240,360,480,600],paths:[0,.00042,.00085,.00012,.00055,.00098],pipe:1.35,edge:.77,bank:[1,.92,1.08,.95,1.03,.9]},
  xtbase85:{label:'Turbo inline-four',header:[0,180,360,540],paths:[0,.0006,.0012,.0018],pipe:1,edge:1},
  // 2.85 L twin-turbo flat-six, firing 1-6-3-2-5-4 (0-based 0-5-2-1-4-3).
  p959stock:{label:'Sequential twin-turbo flat-six',header:[0,300,120,60,240,480],paths:[0,.00024,.00048,.00072,.00096,.0012],pipe:.88,edge:.92,bank:[1,.92,1.06,.94,1.02,.9]},
  p959attack:{label:'Big-turbo flat-six',header:[0,300,120,60,240,480],paths:[0,.00016,.00032,.00048,.00064,.0008],pipe:.68,edge:1.14,bank:[1,.88,1.1,.91,1.05,.87]},
  p959dakar:{label:'Works rally twin-turbo flat-six',header:[0,300,120,60,240,480],paths:[0,.0003,.0006,.0009,.0012,.0015],pipe:.95,edge:.84,bank:[1,.94,1.05,.93,1.02,.91]},
  p959midnight:{label:'Big twin-scroll flat-six',header:[0,300,120,60,240,480],paths:[0,.00014,.00028,.00042,.00056,.0007],pipe:.70,edge:1.12,bank:[1,.89,1.09,.93,1.04,.89]},
  p959lemans:{label:'Endurance twin-turbo flat-six',header:[0,300,120,60,240,480],paths:[0,.00022,.00044,.00066,.00088,.0011],pipe:.80,edge:1.0,bank:[1,.92,1.07,.93,1.03,.9]},
};
const fallback={label:'Naturally aspirated V8',header:[],paths:[],pipe:1,edge:1};
export function engineDescriptor(id){return profiles[id]||fallback;}
export function engineLabel(id){return engineDescriptor(id).label;}

const waveCache=new WeakMap();

function makePulseWave(context,e,d){
  if(!context.createPeriodicWave)return null;
  const size=2048,n=Math.max(1,Math.min(8,e.cylinders||4));
  const wave=new Float32Array(size),base=Math.max(35,(e.resonance||180)*d.pipe);
  for(let k=0;k<size;k++){
    const phase=k/size;let sample=0;
    for(let c=0;c<n;c++){
      // Header delays use a representative 4500 rpm cycle to retain timing
      // asymmetry without smearing adjacent cylinders at redline.
      const fire=((d.header[c]??c*720/n)/720 + (d.paths[c]||0)*4500/120)%1;
      const age=(phase-fire+1)%1;
      if(age<.14){
        const decay=Math.exp(-age*(21+d.edge*11));
        const ring=Math.sin(2*Math.PI*(base/Math.max(1,e.limit/120))*age);
        const click=Math.exp(-age*145);
        const wobble=1+.035*Math.sin(2*Math.PI*(c+1)*phase);
        sample+=(d.bank?.[c]||1)*wobble*(.68*click+.32*decay*ring);
      }
    }
    wave[k]=sample;
  }
  let peak=0;for(const v of wave)peak=Math.max(peak,Math.abs(v));
  if(peak>0)for(let i=0;i<size;i++)wave[i]/=peak;
  const real=new Float32Array(129),imag=new Float32Array(129);
  for(let h=1;h<129;h++){
    let re=0,im=0;
    for(let k=0;k<size;k++){
      const a=2*Math.PI*h*k/size;re+=wave[k]*Math.cos(a);im+=wave[k]*Math.sin(a);
    }
    const resonant=1+.42*Math.exp(-Math.pow((h*e.limit/120-base)/Math.max(80,base*.42),2));
    real[h]=re/size*resonant;imag[h]=im/size*resonant;
  }
  try{return context.createPeriodicWave(real,imag,{disableNormalization:false});}catch{return null;}
}

function cachedPulseWave(context,e,d){
  let cache=waveCache.get(context);if(!cache){cache=new Map();waveCache.set(context,cache);}
  const key=[e.id,e.cylinders,e.limit,e.resonance].join(':');
  if(!cache.has(key))cache.set(key,makePulseWave(context,e,d));
  return cache.get(key);
}

const paramSet=(p,v,t)=>{if(p?.setTargetAtTime)p.setTargetAtTime(v,t,.025);else if(p)p.value=v;};
const autoRelease=(p,t)=>p?.setTargetAtTime?.(0,t+.22,.08);
const setAndRelease=(p,v,t)=>{p.cancelScheduledValues?.(t);paramSet(p,v,t);autoRelease(p,t);};
// Fixed oscillator and filter pool. Each waveform sums a full 720-degree
// firing cycle with per-cylinder header timing and resonant pulse shaping.
export function createEngineVoice(context,noise,output) {
  const makeGain=()=>context.createGain();
  const makeFilter=(type,f,q=1)=>{const n=context.createBiquadFilter(); n.type=type; n.frequency.value=f; n.Q.value=q; return n;};
  const exhaust=makeGain(), intake=makeGain(), mech=makeGain(), whine=makeGain();
  exhaust.gain.value=0; intake.gain.value=0; mech.gain.value=0; whine.gain.value=0;
  const exhaustTone=context.createOscillator(); exhaustTone.type='triangle';
  const flutter=context.createOscillator(),flutterGain=makeGain();
  flutter.type='sine';flutter.frequency.value=4.2;flutterGain.gain.value=0;
  flutter.connect(flutterGain).connect(exhaustTone.frequency);flutter.start(context.currentTime);
  const muffler=makeFilter('lowpass',500,.7); exhaustTone.connect(muffler).connect(exhaust).connect(output); exhaustTone.start(context.currentTime);
  const intakeFilter=makeFilter('bandpass',900,1.1);
  if(noise?.connect)noise.connect(intakeFilter).connect(intake).connect(output);
  const mech1=context.createOscillator(),mech2=context.createOscillator();
  mech1.type='triangle';mech2.type='sine';mech1.connect(mech).connect(output);mech2.connect(mech).connect(output);
  mech1.start(context.currentTime);mech2.start(context.currentTime);
  const gearOsc=context.createOscillator(); gearOsc.type='sine';gearOsc.connect(whine).connect(output);gearOsc.start(context.currentTime);
  let current=null,previousGear=1,shiftUntil=0,blipUntil=0;
  function setMotor(e){
    current=e; const d=engineDescriptor(e.id);previousGear=e.gear||1;shiftUntil=0;blipUntil=0;
    const wave=cachedPulseWave(context,e,d);if(wave)exhaustTone.setPeriodicWave?.(wave);
  }
  function silence(t){for(const n of [exhaust,intake,mech,whine,flutterGain]){n.gain.cancelScheduledValues?.(t);paramSet(n.gain,0,t);}
    current=null;shiftUntil=blipUntil=0;
  }
  function update(e,t,{interior=false}={}){
    if(e!==current)setMotor(e);
    const rpm=clamp(Number(e.rpm)||0,0,12000),rev=clamp(rpm/(e.limit||8000),0,1.2);
    const gas=clamp(Number(e.load)||0,0,1), cut=(e.shift||0)>.16 || (e.limiter||0)>.052;
    flutterGain.gain.setTargetAtTime?.(.28*clamp((1800-rpm)/1800,0,1),t,.18);
    const power=cut ? .15 : gas;
    setAndRelease(exhaust.gain,(.025+.032*power+.009*rev)*(interior?.68:1)*(e.limiter>.052?.35:1),t);
    setAndRelease(intake.gain,(.004+.021*gas)*(.55+.45*rev)*(interior?1.65:.58),t);
    setAndRelease(mech.gain,(.003+.008*rev)*(interior?1.5:.65),t);
    setAndRelease(whine.gain,(e.gear<0?.005:.001+.0015*rev)*(interior?1.25:.7),t);
    exhaustTone.frequency.setTargetAtTime?.(Math.max(.1,rpm/120),t,.02);
    const firingHz=rpm*(e.cylinders||4)/120;
    const tunedPipe=220+(e.brightness||1800)*(.25*rev+.75*gas);
    muffler.frequency.setTargetAtTime?.(Math.max(tunedPipe,firingHz*3.8+600)*(interior?.82:1)*(cut?.88:1),t,.035);
    intakeFilter.frequency.setTargetAtTime?.(650+gas*1300+rev*450,t,.04);
    mech1.frequency.setTargetAtTime?.(Math.max(30,rpm/60*1.7),t,.04);
    mech2.frequency.setTargetAtTime?.(Math.max(24,rpm/60*2.6),t,.04);
    if(e.gear!==previousGear){
      const up=e.gear>previousGear; previousGear=e.gear;shiftUntil=t+.12;
      if(!up)blipUntil=t+.16;
    }
    const shift=(t<shiftUntil),blip=t<blipUntil;
    gearOsc.frequency.setTargetAtTime?.(Math.max(40,(e.gear<0?220:120+e.gear*55)*(0.8+rev*.5)),t,.04);
    // Cut has a perceptible short interruption, while a downshift blip nudges
    // the shared engine pitch without creating a one-shot oscillator.
    if(shift) paramSet(exhaust.gain,.006,t);
    if(blip) exhaustTone.frequency.setTargetAtTime?.(Math.max(.1,rpm/120*1.12),t,.012);
  }
  function reset(t,motor){silence(t);if(motor)previousGear=motor.gear||1;}
  return {update,reset,silence};
}
