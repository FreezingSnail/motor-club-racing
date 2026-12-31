// Procedural rolling-surface texture and restrained contact/landing thuds.
// Shares the driving demo's noise buffer and master (playback gate) bus.
// All voices are under the caller's smooth master; the demo owns user volume
// and pause/reset gating. No nodes are created per event (fixed 4-voice pool).
const clamp=(value,low,high)=>Math.max(low,Math.min(high,value));
const smooth=(value,low,high)=>{
  const t=clamp((value-low)/(high-low||1),0,1);
  return t*t*(3-2*t);
};

// Max continuous rolling gain and filter centre by surface. Kept quiet so the
// existing tyre voices stay dominant; asphalt is only a faint tarmac texture.
export const ROAD_SURFACE_TUNING=Object.freeze({
  asphalt:       { gain:.0030, freq:1150, q:.70 },
  snow:          { gain:.0110, freq:1500, q:.60 },
  ice:           { gain:.0050, freq:1700, q:.80 },
  'packed-dirt': { gain:.0140, freq:900,  q:.60 },
  gravel:        { gain:.0180, freq:760,  q:.55 },
  'loose-gravel':{ gain:.0230, freq:640,  q:.55 },
  'loose-sand':  { gain:.0210, freq:560,  q:.50 },
  'deep-sand':   { gain:.0140, freq:430,  q:.45 },
});

// Per-kind transient tuning: peak gain, noise filter, low sine freq, envelope
// attack/tail and minimum normalised strength accepted by the road mixer.
export const ROAD_HIT_TUNING=Object.freeze({
  curb:     { level:.075, freq:190, osc:104, q:1.10, attack:.004, tail:.09, cooldown:.12, min:.12 },
  wall:     { level:.130, freq:150, osc:72,  q:1.00, attack:.006, tail:.24, cooldown:.25, min:.18 },
  opponent: { level:.100, freq:215, osc:96,  q:1.20, attack:.005, tail:.14, cooldown:.18, min:.15 },
  landing:  { level:.085, freq:120, osc:58,  q:.90, attack:.006, tail:.18, cooldown:.15, min:.20 },
  grit:     { level:.035, freq:470, osc:155, q:1.25, attack:.002, tail:.045, cooldown:.11, min:.2 },
});

const MAX_VOICES=4;
const NOOP_OBJECT={update(){},hit(){return false;},reset(){}};

function surfaceKey(spec) {
  const raw=String(spec?.surface || spec?.surfaceKind || 'asphalt').toLowerCase();
  if (raw.includes('asphalt')) return 'asphalt';
  if (raw.includes('ice')) return 'ice';
  if (raw.includes('snow')) return 'snow';
  if (raw.includes('deep')) return 'deep-sand';
  if (raw.includes('loose-gravel') || raw.includes('loose gravel')) return 'loose-gravel';
  if (raw.includes('gravel')) return 'gravel';
  if (raw.includes('loose') || raw.includes('sand')) return 'loose-sand';
  if (raw.includes('packed') || raw.includes('dirt')) return 'packed-dirt';
  return 'asphalt';
}

export function createRoadAudio(context,noise,master) {
  if (!context || !noise || !master ||
      typeof context.createGain!=='function' ||
      typeof context.createBiquadFilter!=='function' ||
      typeof context.createOscillator!=='function') return NOOP_OBJECT;
  let rollFilter,rollGain;
  const voices=[],lastHit={};
  try {
    rollFilter=context.createBiquadFilter();
    rollFilter.type='bandpass';
    rollFilter.frequency.value=760;
    rollFilter.Q.value=.55;
    rollGain=context.createGain();
    rollGain.gain.value=0;
    noise.connect(rollFilter);
    rollFilter.connect(rollGain);
    rollGain.connect(master);
    for (let i=0;i<MAX_VOICES;i++) {
      const gain=context.createGain();
      gain.gain.value=0;
      gain.connect(master);
      const filter=context.createBiquadFilter();
      filter.type='bandpass';
      filter.frequency.value=190;
      filter.Q.value=1;
      noise.connect(filter);
      filter.connect(gain);
      const osc=context.createOscillator();
      osc.type='sine';
      osc.frequency.value=90;
      osc.connect(gain);
      if (typeof osc.start==='function') osc.start();
      voices.push({gain,filter,osc,availableAt:0});
    }
  } catch {
    return NOOP_OBJECT;
  }
  const time=()=>Number.isFinite(context.currentTime) ? context.currentTime : 0;
  function update(spec={}) {
    const t=time();
    const speed=Math.max(0,Number(spec.speed)||0);
    const active=spec.active!==false && !spec.airborne;
    let tuning=ROAD_SURFACE_TUNING[surfaceKey(spec)] || ROAD_SURFACE_TUNING.asphalt;
    if(spec.weights && typeof spec.weights==='object') {
      let total=0,gain=0,freq=0,q=0;
      for(const [raw,weight] of Object.entries(spec.weights)) {
        const key=surfaceKey({surface:raw}),part=ROAD_SURFACE_TUNING[key],w=clamp(Number(weight)||0,0,1);
        if(part && w>0) {total+=w;gain+=part.gain*w;freq+=part.freq*w;q+=part.q*w;}
      }
      if(total>0) tuning={gain:gain/total,freq:freq/total,q:q/total};
    }
    const moving=smooth(speed,1.5,30);
    const target=active ? tuning.gain*moving : 0;
    const g=rollGain.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(target,t,.07);
    // Release automatically if the demo stops updating (tab hidden, etc.).
    if (target>0) g.setTargetAtTime(0,t+.35,.12);
    const frequency=clamp(tuning.freq*(.72+.48*moving+.0015*Math.max(0,speed-20)),260,2600);
    const f=rollFilter.frequency;
    f.cancelScheduledValues(t);
    f.setTargetAtTime(frequency,t,.09);
    const key=surfaceKey(spec);
    const gritInterval=.105+.019*(Math.floor(t*5)%3);
    if(active && (key==='gravel' || key==='loose-gravel') && speed>15 && t-(lastHit.grit??-Infinity)>gritInterval) {
      const roughness=clamp((speed-11)/34,0,1)*(key==='loose-gravel'?1:.68)*(.9+.1*Math.sin(t*17));
      if(roughness>.2) hit('grit',roughness);
    }
  }
  function hit(kind,strength=1) {
    const tuning=ROAD_HIT_TUNING[kind];
    if (!tuning) return false;
    const t=time();
    const s=clamp(Number(strength)||0,0,1);
    if (s<tuning.min) return false;
    const last=lastHit[kind] ?? -Infinity;
    if (t-last<tuning.cooldown) return false;
    lastHit[kind]=t;
    const level=clamp(tuning.level*(.35+.65*s),0,tuning.level);
    let voice=voices.find(candidate=>candidate.availableAt<=t);
    if (!voice) voice=voices.reduce((oldest,candidate)=>candidate.availableAt<=oldest.availableAt?candidate:oldest);
    const duration=tuning.attack+tuning.tail;
    const filter=voice.filter.frequency;
    filter.cancelScheduledValues(t);
    filter.setTargetAtTime(tuning.freq*(.9+.2*s),t,.008);
    voice.filter.Q.value=tuning.q;
    const osc=voice.osc.frequency;
    osc.cancelScheduledValues(t);
    osc.setValueAtTime(tuning.osc*(.9+.25*s),t);
    osc.exponentialRampToValueAtTime(Math.max(20,tuning.osc*.55),t+duration);
    const g=voice.gain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(0,t);
    g.linearRampToValueAtTime(level,t+tuning.attack);
    g.exponentialRampToValueAtTime(.0001,t+duration);
    g.setValueAtTime(0,t+duration+.002);
    voice.availableAt=t+duration+.01;
    return true;
  }
  function reset() {
    const t=time();
    rollGain.gain.cancelScheduledValues(t);
    rollGain.gain.setValueAtTime(0,t);
    for (const voice of voices) {
      voice.gain.gain.cancelScheduledValues(t);
      voice.gain.gain.setValueAtTime(0,t);
      voice.availableAt=0;
    }
    for (const kind of Object.keys(lastHit)) lastHit[kind]=-Infinity;
  }
  return {update,hit,reset};
}
