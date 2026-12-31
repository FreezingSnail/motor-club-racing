import { engineState } from './engine-audio.js';

const clamp=(n,a,b)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:0));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
const noop={update(){},reset(){}};

// Directional trackside pass-bys, nearby rival engines and a short tunnel
// reflection. The fixed graph is allocated once when audio unlocks.
export function createRaceEnvironment(context,buses={}) {
    if(!context || typeof context.createOscillator!=='function' || typeof context.createGain!=='function' || typeof context.createBiquadFilter!=='function') return noop;
  const effectsOutput=buses.effectsBus ?? buses.effects ?? buses.master;
  const engineOutput=buses.engineBus ?? effectsOutput;
  if(!effectsOutput || !engineOutput) return noop;
  try {
    const voices=[];
    let reflection=null;
    if(context.createDelay && context.createBiquadFilter && (buses.engineBus ?? engineOutput)!==effectsOutput) {
      const delay=context.createDelay(.35), filter=context.createBiquadFilter(), gain=context.createGain();
      delay.delayTime.value=.105;filter.type='lowpass';filter.frequency.value=1150;gain.gain.value=0;
      const send=buses.engineBus ?? engineOutput;
      send.connect(delay).connect(filter).connect(gain).connect(effectsOutput);reflection=gain;
    }
    const makeVoice=(base,level,kind='engine')=>{
      const passTone=kind==='pass';
      const osc=passTone?null:context.createOscillator(),harmonic=passTone?null:context.createOscillator(),gain=context.createGain();
      const filter=context.createBiquadFilter?.() ?? null,panner=context.createStereoPanner?.() ?? null;
      if(osc) {osc.type='sawtooth';osc.frequency.value=base;harmonic.type='sine';harmonic.frequency.value=base*2.01;}
      gain.gain.value=0;
      if(filter) {filter.type=passTone?'bandpass':'lowpass';filter.frequency.value=passTone?850:950;filter.Q.value=passTone ? .65 : .55;if(osc) {osc.connect(filter);harmonic.connect(filter);}}
      const from=filter||osc;
      if(panner) {from.connect(panner);panner.connect(gain);} else from.connect(gain);
      const destination=kind==='pass'?effectsOutput:engineOutput;
      gain.connect(destination);
      if(osc) {osc.start();harmonic.start();}
      const voice={osc,harmonic,gain,filter,panner,base,level};voices.push(voice);return voice;
    };
    const rivals=[makeVoice(62,.011),makeVoice(76,.010),makeVoice(91,.009)];
    const pass=makeVoice(128,.026,'pass');
    if(buses.noise && context.createBiquadFilter) {
      buses.noise.connect(pass.filter);
    }
    let lastPassSide=0,lastPassTime=-10,lastCueStrength=0,lastPassLevel=0;
    const engineProfiles=new Map();
    function set(voice,level,pitch,pan,tunnel,now) {
      const g=voice.gain.gain;
      g.cancelScheduledValues?.(now);g.setTargetAtTime?.(clamp(level,0,.075),now,.075);
      voice.osc?.frequency.setTargetAtTime?.(clamp(pitch,38,260),now,.09);
      voice.harmonic?.frequency.setTargetAtTime?.(clamp(pitch*2.01,76,520),now,.09);
      if(voice.panner?.pan) voice.panner.pan.setTargetAtTime?.(clamp(pan,-1,1),now,.08);
      if(voice.filter?.frequency) voice.filter.frequency.setTargetAtTime?.(Math.max(340,1250-780*tunnel),now,.12);
      // A quiet release protects against a lost render loop; the next frame
      // cancels it and schedules the current level again.
      g.setTargetAtTime?.(0,now+.42,.13);
    }
    function update({player,cars=[],passingCue=null,tunnelBlend=0,interior=false,active=true}={}) {
      const now=context.currentTime||0,inside=clamp(tunnelBlend,0,1);
      if(reflection?.gain) reflection.gain.setTargetAtTime?.(.105*inside,now,.1);
      if(!active || !player) {reset();return;}
      const px=Number(player.x)||0,pz=Number(player.z)||0,fx=Number(player.vx)||0,fz=Number(player.vz)||0;
      for(let i=0;i<rivals.length;i++) {
        const voice=rivals[i],c=cars[i];
        if(!c || c.done) {set(voice,0,voice.base,0,inside,now);continue;}
        const dx=(Number(c.x)||0)-px,dz=(Number(c.z)||0)-pz,d=Math.hypot(dx,dz);
        const ux=dx/(d||1),uz=dz/(d||1);
        const heading=Number(player.heading)||0;
        const side=(dx*Math.sin(heading)+dz*Math.cos(heading))/23;
        const rel=((Number(c.vx)||0)-fx)*ux+((Number(c.vz)||0)-fz)*uz;
        const attenuation=1/(1+(d/23)**2),near=smooth(76,3,d),doppler=clamp(343/(343+rel),.82,1.2);
        const speed=Math.max(0,Number(c.speed)||0),engine=clamp(speed/53,.1,1);
        let profile=engineProfiles.get(c.id);
        if(!profile) {profile=engineState(c.id);engineProfiles.set(c.id,profile);}
        let gear=1;
        while(gear<profile.gearing.length && speed>profile.gearing[gear-1]*.82) gear++;
        const redline=profile.gearing[gear-1]||profile.gearing[0]||50;
        const rpm=profile.idle+clamp(speed/redline,0,1)*(profile.limit-profile.idle);
        const fireRate=clamp(rpm*profile.cylinders/120,38,240);
        set(voice,voice.level*attenuation*near*(.38+.62*engine)*(interior?.34:1),fireRate*doppler,side,inside,now);
      }
      const strength=passingCue ? clamp(Number(passingCue.strength),0,1) : 0;
      if(strength>.01) {
        const side=Number(passingCue.side)<0?-1:1;
        // Cue can span multiple render frames; only refresh on onset or after
        // its strength has fallen so the transient keeps a finite release.
        if(lastCueStrength<=.01 || side!==lastPassSide) {
          lastPassSide=side;lastPassTime=now;
          lastPassLevel=pass.level*strength;
          set(pass,lastPassLevel,pass.base*(side<0?.96:1.04),side,inside,now);
        }
      } else {
        const age=now-lastPassTime;
        set(pass,age<.65?lastPassLevel*Math.exp(-Math.max(0,age)/.24):0,pass.base,lastPassSide*.88,inside,now);
      }
      lastCueStrength=strength;
    }
    function reset() {
      const now=context.currentTime||0;
      for(const v of voices) {v.gain.gain.cancelScheduledValues?.(now);v.gain.gain.setValueAtTime?.(0,now);}
      if(reflection?.gain) {reflection.gain.cancelScheduledValues?.(now);reflection.gain.setValueAtTime?.(0,now);}
      lastPassSide=0;lastPassTime=-10;lastCueStrength=0;lastPassLevel=0;
    }
    return {update,reset};
  } catch {return noop;}
}
