import * as THREE from 'three';
import { handlingProfile } from './driving.js';
import { createEngineAudio, engineLabel, engineState, stepEngine } from './engine-audio.js';
import { pavedReference } from './race-reference.js';
import { createGarageTuning } from './race-tuning.js';

// Featured pairings and relative player-facing ratings (grip, drift, off-road).
const entries = {
  lotus: ['Gulf Raid','coastal',4,4,4],
  nsorchid: ['Open Boost','industrial',4,5,2],
  mbattack: ['Against the Clock','switchyard',5,2,1],
  arctic88: ['Frozen Apex','alpine',4,3,5],
  toyota: ['Desert Express','redstone',3,3,5],
};
const engines={triple:'Inline 3',four:'Inline 4',turbo4:'Turbo 4',turbo6:'Turbo 6',turbo8:'V8',v8:'V8',diesel:'Turbo diesel'};
const namedEngineCars=new Set(['lotus','nsorchid','mbattack','arctic88','toyota']);

export function setupGarage(viewer, vehicles, courses, options={}) {
  const open=document.querySelector('#open-garage');
  const dialog=document.querySelector('#garage');
  const preview=dialog.querySelector('canvas');
  const list=dialog.querySelector('.garage-list');
  const title=dialog.querySelector('h2');
  const ids=Array.from(vehicles.options,option=>option.value);
  dialog.querySelector('.garage-head small').textContent=ids.length+' vehicles';
  const tuning=options.dynamics ? createGarageTuning({
    dialog, dynamics:options.dynamics, vehicles,
    onApply:()=>choose(false),
  }) : null;
  let selected, renderer, model, rotation, last, paused;
  let previewAudio=null,previewMotor=null,revStarted=0,revGeneration=0;
  const scene=new THREE.Scene();
  const stage=preview.parentElement;
  const revButton=document.createElement('button');
  revButton.type='button';revButton.className='garage-rev';revButton.textContent='Rev';
  revButton.setAttribute('aria-label','Rev engine preview');
  const revStatus=document.createElement('span');
  revStatus.className='garage-rev-status';revStatus.setAttribute('role','status');revStatus.setAttribute('aria-live','off');revStatus.textContent='Engine ready';
  stage.append(revButton,revStatus);
  const camera=new THREE.OrthographicCamera(-4,4,3,-3,.01,100);
  camera.position.set(0,4.8,12);
  camera.lookAt(0,.8,0);
  const sun=new THREE.DirectionalLight(0xffefda,2.35);
  sun.position.set(5,9,4);
  const rim=new THREE.DirectionalLight(0xc3eeff,2);
  rim.position.set(-3,2,-6);
  const turntable=new THREE.Group();
  scene.add(turntable,sun,rim,new THREE.HemisphereLight(0xfffaff,0xb2c2bd,1.8));
  const platform=new THREE.Mesh(new THREE.CylinderGeometry(3.45,3.5,.14,80),
    new THREE.MeshStandardMaterial({color:0x354842,roughness:.82}));
  platform.position.y=-.09;
  scene.add(platform);
  const ring=new THREE.Mesh(new THREE.RingGeometry(3.25,3.28,80),
    new THREE.MeshBasicMaterial({color:0xfac46a}));
  ring.rotation.x=-Math.PI/2;
  ring.position.y=-.012;
  scene.add(ring);
  const shadow=new THREE.Mesh(new THREE.CircleGeometry(1,48),
    new THREE.MeshBasicMaterial({color:0x07120f,transparent:true,opacity:.65}));
  shadow.rotation.x=-Math.PI/2;
  shadow.position.y=-.004;
  turntable.add(shadow);

  function clearModel() {
    if (!model) return;
    turntable.remove(model);
    model.traverse(node=>{
      node.geometry?.dispose();
      // Texture atlases are shared with the race viewer.
      for (const material of [node.material].flat()) material?.dispose();
    });
    model=null;
  }
  function stopRev({close=false}={}) {
    revGeneration++;revStarted=0;
    if(previewAudio){
      try{previewAudio.update.reset(previewMotor);}catch{}
      try{previewAudio.master.gain.setTargetAtTime(0,previewAudio.context.currentTime,.02);}catch{}
      if(close){
        try{previewAudio.noise.stop();}catch{}
        try{previewAudio.context.close();}catch{}
        previewAudio=null;previewMotor=null;
      }
    }
    revButton.disabled=false;revStatus.textContent='Engine ready';
  }
  function ensurePreviewAudio(){
    if(previewAudio)return previewAudio;
    const AudioCtor=window.AudioContext||window.webkitAudioContext;
    if(!AudioCtor)return null;
    let context;
    try{context=new AudioCtor();}catch{return null;}
    try{
      const master=context.createGain();master.gain.value=0;master.connect(context.destination);
      const buffer=context.createBuffer(1,context.sampleRate,context.sampleRate);
      const data=buffer.getChannelData(0);for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1;
      const noise=context.createBufferSource();noise.buffer=buffer;noise.loop=true;
      const update=createEngineAudio(context,noise,master);
      noise.start();
      previewAudio={context,master,noise,update};
      return previewAudio;
    }catch{
      try{context.close();}catch{}
      return null;
    }
  }
  revButton.onclick=async()=>{
    const generation=++revGeneration,car=selected;
    const audio=ensurePreviewAudio();
    if(!audio){revStatus.textContent='Audio unavailable';return;}
    try{await audio.context.resume();}catch{}
    if(generation!==revGeneration||car!==selected||!dialog.open)return;
    const prefs=viewer.getFeedbackSettings?.()||{};
    const master=Number.isFinite(Number(prefs.master))?Math.max(0,Math.min(1,Number(prefs.master))):1;
    const engine=Number.isFinite(Number(prefs.engine))?Math.max(0,Math.min(1,Number(prefs.engine))):1;
    const gain=master*engine;
    audio.master.gain.setTargetAtTime(gain,audio.context.currentTime,.025);
    previewMotor=engineState(selected);previewMotor.gear=1;revStarted=performance.now();
    revStatus.textContent='Revving';revButton.disabled=true;
  };
  function show(id) {
    selected=id;
    stopRev({close:true});
    const [feature,track,...ratings]=entries[id]||['Touring specification',courses.value||courses.options[0]?.value||'',3,3,3];
    const p=handlingProfile(id);
    tuning?.selectVehicle(id,p.frontPower!==undefined);
    const engine=engineState(id);
    const name=vehicles.querySelector('option[value="'+id+'"]').textContent;
    const drive=p.frontPower===1?'FWD':p.frontPower>0?'AWD':'RWD';
    const reference=pavedReference?.[id];
    const hasReference=Boolean(reference && Number.isFinite(reference.top) && Number.isFinite(reference.sprint) && Number.isFinite(reference.braking));
    title.textContent=name;
    const engineText=namedEngineCars.has(id)?engineLabel(id):(engines[engine.family]||'Vehicle engine');
    dialog.querySelector('.garage-type').textContent=[drive,engineText,p.discipline || 'Touring'].join('  /  ')+(hasReference?'  ·  Factory · dry asphalt':'');
    dialog.querySelector('.garage-feature').textContent=feature;
    dialog.querySelector('.garage-drive').textContent='Drive · '+courses.querySelector('option[value="'+track+'"]').textContent;
    dialog.querySelector('.garage-specs').innerHTML=(hasReference ? [
      ['30 s speed',Math.round(reference.top)+' km/h'],['0–100 km/h',reference.sprint.toFixed(1)+' s'],['100–2 km/h',Math.round(reference.braking)+' m'],
    ] : [
      ['Max speed',p.topSpeedKmh+' km/h'],['Acceleration',p.engineForce.toFixed(1)+' m/s²'],['Braking',p.brakeForce.toFixed(1)+' m/s²'],
    ]).map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
    dialog.querySelector('.garage-ratings').innerHTML=ratings.map((n,i)=>
      `<label>${['Grip','Drift','Off-road'][i]}<meter min="0" max="5" value="${n}">${n}/5</meter></label>`).join('');
    for(const button of list.children) button.setAttribute('aria-pressed',String(button.value===id));
    const item=list.querySelector('[aria-pressed=true]');
    item.scrollIntoView({block:'nearest',inline:'nearest'});
    clearModel();
    model=viewer.previewModel(id);
    const box=new THREE.Box3().setFromObject(model,true);
    const size=box.getSize(new THREE.Vector3());
    const center=box.getCenter(new THREE.Vector3());
    const scale=5.7/Math.max(size.x,size.z,size.y*1.6);
    model.scale.multiplyScalar(scale);
    model.position.sub(new THREE.Vector3(center.x,box.min.y,center.z).multiplyScalar(scale));
    shadow.scale.set(size.x*scale*.59,size.z*scale*.59,1);
    turntable.add(model);
    rotation=-.76;
    paused=matchMedia('(prefers-reduced-motion: reduce)').matches;
    syncSpin();
  }
  const spin=dialog.querySelector('.garage-spin');
  const syncSpin=()=>{ spin.textContent=paused?'Rotate':'Pause rotation'; };
  spin.onclick=()=>{ paused=!paused; syncSpin(); };
  let pointer;
  preview.onpointerdown=e=>{pointer=e.clientX; preview.setPointerCapture(e.pointerId);};
  preview.onpointermove=e=>{
    if(pointer===undefined) return;
    paused=true;
    syncSpin();
    rotation+=(e.clientX-pointer)*.013;
    pointer=e.clientX;
  };
  preview.onlostpointercapture=()=>{pointer=undefined;};
  function draw(now) {
    if (!dialog.open) return;
    const w=preview.clientWidth, h=preview.clientHeight;
    if (w && h) {
      const extent=Math.max(2.35,3.85*h/w);
      camera.top=extent; camera.bottom=-extent;
      camera.left=-extent*w/h; camera.right=-camera.left;
      camera.updateProjectionMatrix();
      if (!paused) rotation+=Math.min(.1,(now-last)/1000)*.36;
      turntable.rotation.y=rotation;
      const pixelRatio=Math.min(devicePixelRatio,2);
      if(preview.width!==Math.round(w*pixelRatio)||preview.height!==Math.round(h*pixelRatio))
        renderer.setSize(Math.round(w*pixelRatio),Math.round(h*pixelRatio),false);
      renderer.render(scene,camera);
    }
    if(revStarted&&previewAudio&&previewMotor){
      const age=(now-revStarted)/1000,dt=Math.max(.001,Math.min(.05,(now-(previewMotor.previewLast||now-16))/1000));
      previewMotor.previewLast=now;
      const ease=u=>{const x=Math.max(0,Math.min(1,u));return x*x*(3-2*x);};
      let envelope,gas,speedRatio;
      if(age<.9){envelope=ease(age/.9);gas=.12+.88*envelope;speedRatio=.1+.76*envelope;}
      else if(age<1.3){envelope=1;gas=1;speedRatio=.86;}
      else {envelope=1-ease((age-1.3)/.8);gas=.05+.95*envelope;speedRatio=.1+.76*envelope;}
      const speed=previewMotor.gearing[0]*speedRatio;
      stepEngine(previewMotor,dt,speed,gas,0,false,false,false,{automatic:false});
      previewAudio.update(previewMotor,{interior:false});
      if(now-(previewMotor.lastStatusAt||0)>100){
        revStatus.textContent='RPM · '+Math.round(previewMotor.rpm);previewMotor.lastStatusAt=now;
      }
      if(age>2.1){
        stopRev();
      }
    }
    last=now;
    requestAnimationFrame(draw);
  }
  for (const [index,id] of ids.entries()) {
    const button=document.createElement('button');
    button.value=id;
    button.innerHTML='<span>'+String(index+1).padStart(2,'0')+'</span>'+vehicles.querySelector('option[value="'+id+'"]').textContent;
    button.onclick=()=>show(id);
    list.append(button);
  }
  open.onclick=()=>{
    dialog.showModal();
    viewer.pauseAudio(true);
    renderer??=new THREE.WebGLRenderer({canvas:preview,alpha:true,antialias:true});
    show(vehicles.value);
    last=performance.now();
    requestAnimationFrame(draw);
  };
  dialog.onclose=()=>{
    stopRev({close:true});
    tuning?.close();
    clearModel();
    viewer.pauseAudio(false);
    viewer.canvas.focus({preventScroll:true});
  };
  dialog.querySelector('.garage-close').onclick=()=>dialog.close();
  const onGarageSectionActivation=event=>{
    if(event.target?.closest?.('[role="tab"]'))stopRev({close:true});
  };
  dialog.addEventListener('click',onGarageSectionActivation);
  dialog.addEventListener('keydown',event=>{
    if(event.target?.closest?.('[role="tab"]')&&['ArrowRight','ArrowLeft','ArrowUp','ArrowDown','Home','End','Enter',' '].includes(event.key))
      stopRev({close:true});
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stopRev({close:true});});
  window.addEventListener('blur',()=>stopRev({close:true}));
  function choose(recommended) {
    vehicles.value=selected;
    vehicles.dispatchEvent(new Event('change'));
    if (recommended) {
      courses.value=entries[selected][1];
      courses.dispatchEvent(new Event('change'));
    }
    dialog.close();
  }
  dialog.querySelector('.garage-drive').onclick=()=>choose(true);
  dialog.querySelector('.garage-keep').onclick=()=>choose(false);
  return dialog;
}
