import { makeAkinaPass } from './akina-pass.js';
import { addAkinaScenery } from './akina-scenery.js';
import { circuitPack } from './circuit-pack.js';
import { createOpponents } from './opponents.js';
import { createRaceEvent, eventOptions } from './race-event.js';
import { mountRaceTouch } from './race-touch.js';
import { prepareCockpit } from './cockpit.js';
import * as THREE from 'three';
import { createDrivingDemo } from './driving.js';
import { createRoadAudio } from './race-road-audio.js';
import { mountRacePause } from './race-pause.js';
import { setupGarage } from './garage.js';
import { raceFleet } from './race-fleet.js';
import { createSoloLine } from './solo-line.js';
import './style.css';
import './race.css';
import './race-touch.css';
import './solo-line.css';
import { createRaceDynamics } from './race-dynamics.js';
import { createRaceEnvironment } from './race-environment.js';
import { createRoadVisuals } from './race-road-visuals.js';
import { createRaceMotion } from './race-motion.js';
import { mountRaceHud } from './race-tuning.js';
import { createLegendsPanel, LEGENDS_STAGES } from './959-legends.js';
import './race-tuning.css';
import './race-pause.css';

const race = document.querySelector('#race');
const trackOrder=['portside','switchyard','coastal','industrial','akina-sprint','redstone','alpine','outback','dakar'];
const preset=new URLSearchParams(location.search);
if (preset.get('vehicle')==='xtbase85') preset.set('vehicle','nsorchid');
const track=trackOrder.includes(preset.get('track')) ? preset.get('track') : trackOrder[0];
const modes=document.querySelectorAll('.event-modes button');
const weatherIds=['auto','clear','night','wet','dust'];
const initialWeather=weatherIds.includes(preset.get('weather'))?preset.get('weather'):'auto';
let selection=eventOptions(preset.get('mode'));
function syncMode() {
  for (const button of modes) button.setAttribute('aria-pressed',String(button.dataset.mode===selection.mode));
  const url=new URL(location.href);
  url.searchParams.set('mode',selection.mode);
  url.searchParams.delete('solo');
  if (url.href!==location.href) history.replaceState(history.state,'',url);
}
syncMode();
let soloLineOn=true, soloLineCueData=null, eventState='ready';
const dynamics = createRaceDynamics();
const viewer = createDrivingDemo(race, {
  makeAkinaPass, addAkinaScenery, circuitPack,
  createRaceEvent, eventMode:selection.eventMode, rivalsEnabled:selection.rivalsEnabled,
  createOpponents:make=>createOpponents({make,enabled:selection.rivalsEnabled}),
  raceOnly:true, prepareCockpit, track, trackOrder, condition:initialWeather,
  showcaseModels:raceFleet,
  createSoloLine,
  createRoadAudio,
  createRaceEnvironment,
  createRoadVisuals,
  get soloLineEnabled() { return soloLineOn; },
  soloLineCue(cue) { soloLineCueData=cue; },
  dynamics,
});
const { canvas, resolution, scene, camera, update, resize } = viewer;
const raceMotion=createRaceMotion({THREE,canvas});

const racePanel=race.querySelector('.race-panel');
const soloLineControls=document.createElement('div');
soloLineControls.className='solo-line-controls';
soloLineControls.innerHTML='<button type="button" class="solo-line-toggle" aria-pressed="true" title="Toggle racing line (L)">Racing line <kbd aria-hidden="true">L</kbd></button><span class="solo-line-legend" aria-label="Racing line legend"><span data-action="go">Accelerate</span><span data-action="lift">Ease</span><span data-action="brake">Brake</span></span>';
if (racePanel) racePanel.append(soloLineControls);
const soloLineToggle=soloLineControls.querySelector('.solo-line-toggle');
soloLineToggle.onclick=()=>{
  setSoloLine(!soloLineOn);
  canvas.focus({preventScroll:true});
};
const ghostControls=document.createElement('div');
ghostControls.className='ghost-controls';
ghostControls.innerHTML='<button type="button" class="ghost-toggle" aria-pressed="true" title="Toggle best-lap ghost (G)">Ghost <kbd aria-hidden="true">G</kbd></button>';
if (racePanel) racePanel.append(ghostControls);
const ghostToggle=ghostControls.querySelector('.ghost-toggle');
let ghostOn=true;
function setGhost(enabled) {
  ghostOn=Boolean(enabled);
  viewer.setGhostEnabled?.(ghostOn);
  ghostToggle.setAttribute('aria-pressed',String(ghostOn));
  canvas.focus({preventScroll:true});
}
ghostToggle.onclick=()=>setGhost(!ghostOn);

for (const button of modes) button.onclick=()=>{
  if (selection.mode!==button.dataset.mode) {
    selection=eventOptions(button.dataset.mode);
    viewer.setEventMode(selection.eventMode,selection.rivalsEnabled);
    syncMode();
    syncSoloUi();
  }
  canvas.focus({preventScroll:true});
};

const cue=document.querySelector('.event-cue');
race.querySelector('.driving-stage').append(cue);
const label=cue.querySelector('small');
const headline=cue.querySelector('strong');
const detail=cue.querySelector('span');
const retry=cue.querySelector('button');
const comboPop=document.createElement('div');
comboPop.className='drift-combo';
comboPop.hidden=true;
comboPop.innerHTML='<strong></strong><span></span>';
race.querySelector('.driving-stage').append(comboPop);
const comboPopTitle=comboPop.querySelector('strong');
const comboPopDetail=comboPop.querySelector('span');
let lastComboEvent=null, comboPopUntil=0;
function renderDriftCombo(snapshot) {
  const now=performance.now();
  const event=snapshot.comboEvent;
  if (selection.mode==='drift' && event && event!==lastComboEvent) {
    lastComboEvent=event;
    comboPopTitle.textContent='LINK ×'+event.combo;
    comboPopDetail.textContent='+'+event.bonus.toLocaleString()+' pts'+(event.zone ? ' · DOUBLE ZONE ×2' : '');
    comboPop.dataset.zone=event.zone ? 'true' : 'false';
    comboPop.hidden=false;
    comboPop.classList.remove('pop');
    void comboPop.offsetWidth;
    comboPop.classList.add('pop');
    comboPopUntil=now+1600;
  }
  if (!comboPop.hidden && now>=comboPopUntil) comboPop.hidden=true;
}
const reset=race.querySelector('.drive-reset');
retry.onclick=()=>reset.click();
reset.addEventListener('click',()=>{
  canvas.focus({preventScroll:true});
  syncSoloUi();
});

const soloCue=document.createElement('div');
soloCue.className='solo-line-cue';
soloCue.hidden=true;
soloCue.innerHTML='<span class="solo-line-target"><small class="solo-line-label">Target</small><b>0</b><small class="solo-line-unit">km/h</small></span><span class="solo-line-detail"><span class="solo-line-action-row"><small class="solo-line-label">Now</small><strong class="solo-line-action">Ease</strong></span><span class="solo-line-corner"><i class="solo-line-dir"></i><span class="solo-line-distance"></span></span></span>';
race.querySelector('.driving-stage').append(soloCue);
const soloCueSpeed=soloCue.querySelector('.solo-line-target b');
const soloCueAction=soloCue.querySelector('.solo-line-action');
const soloCueDir=soloCue.querySelector('.solo-line-dir');
const soloCueDistance=soloCue.querySelector('.solo-line-distance');
let soloCueKey='';
function formatSoloDistance(metres) {
  return metres>=1000 ? (metres/1000).toFixed(1)+' km' : Math.max(0,Math.round(metres))+' m';
}
function renderSoloCue() {
  const cue=soloLineCueData;
  const visible=selection.mode==='solo' && soloLineOn && eventState==='running' &&
    cue && Number.isFinite(cue.targetKmh) && Number.isFinite(cue.distance);
  if (!visible) {
    if (!soloCue.hidden) soloCue.hidden=true;
    if (soloCueKey) soloCueKey='';
    return;
  }
  const action=cue.action==='go' ? 'go' : cue.action==='brake' ? 'brake' : 'lift';
  const label=action==='go' ? 'Accelerate' : action==='brake' ? 'Brake' : 'Ease';
  const dir=cue.direction<0 ? -1 : cue.direction>0 ? 1 : 0;
  const speed=Math.round(cue.targetKmh), distance=formatSoloDistance(cue.distance);
  if (soloCue.hidden) soloCue.hidden=false;
  const key=[speed,distance,action,dir].join('|');
  if (key===soloCueKey) return;
  soloCueKey=key;
  soloCue.dataset.action=action;
  soloCue.dataset.direction=String(dir);
  soloCueSpeed.textContent=speed;
  soloCueAction.textContent=label;
  soloCueDir.textContent=dir<0 ? '◀' : dir>0 ? '▶' : '';
  soloCueDistance.textContent=distance;
  const corner=dir<0 ? 'Left turn' : dir>0 ? 'Right turn' : 'Corner';
  soloCue.setAttribute('aria-label',label+' now. '+corner+' in '+distance+'. Target '+speed+' km/h.');
}
function syncSoloUi() {
  const solo=selection.mode==='solo';
  if (soloLineControls.hidden===solo) soloLineControls.hidden=!solo;
  const pressed=String(soloLineOn);
  if (soloLineToggle.getAttribute('aria-pressed')!==pressed) soloLineToggle.setAttribute('aria-pressed',pressed);
  if (solo && racePanel && racePanel.hidden) racePanel.hidden=false;
  renderSoloCue();
}
function setSoloLine(enabled) {
  soloLineOn=Boolean(enabled);
  if (!soloLineOn) soloLineCueData=null;
  syncSoloUi();
}
syncSoloUi();

function finishTime(seconds) {
  const ms=Math.round(seconds*1000);
  return Math.floor(ms/60000)+':'+((ms%60000)/1000).toFixed(3).padStart(6,'0');
}

let lastCue;
function renderEvent(snapshot) {
  if (touch) touch.render(snapshot);
  const {phase,go,countdown,practice,mode,place,total,elapsed,score,bestScore}=snapshot;
  const state=phase==='running' && go ? 'go' : phase;
  eventState=state;
  renderSoloCue();
  renderDriftCombo(snapshot);
  race.classList.toggle('drift-zone',selection.mode==='drift' && phase==='running' && Boolean(snapshot.inZone));
  const key=state==='countdown' ? countdown : state==='ready'
    ? [mode,total,snapshot.laps,courseSelect.value].join('/') : state;
  if (key===lastCue) return;
  lastCue=key;
  cue.hidden=state==='running';
  cue.dataset.state=state;
  retry.hidden=state!=='finished';
  if (cue.hidden) return;
  label.textContent='';
  detail.textContent='';
  if (state==='finished') {
    const drift=mode==='drift';
    const ai=snapshot.aiPractice || (practice && (drift || total>1));
    label.textContent=ai ? 'AI practice complete' : practice ? 'Solo practice complete'
      : drift ? 'Drift complete' : 'Race complete';
    headline.textContent=drift ? Math.round(score).toLocaleString()+' pts'
      : total>1 ? 'Place '+place+' / '+total : 'Solo finish';
    detail.textContent=drift ? 'Best · '+Math.round(bestScore).toLocaleString()+' pts'
      : 'Time · '+finishTime(elapsed);
  } else {
    if (state==='ready' && (touch || total>1)) {
      const distance=courseSelect.value==='akina-sprint' ? 'Downhill' : snapshot.laps===1 ? '1 lap' : snapshot.laps+' laps';
      label.textContent=(mode==='drift' ? 'Drift' : total>1 ? (total-1)+' rivals' : 'Solo')+' · '+distance;
    }
    headline.textContent=state==='ready' ? (touch ? 'Hold gas to start' : 'W / ↑ / RT to start')
      : state==='go' ? 'Go!' : countdown;
  }
}

// Standalone race page: drop the gallery-style intro copy.
for (const element of race.querySelectorAll(':scope > .eyebrow, :scope > .player-intro, :scope > h2')) {
  element.remove();
}

const vehicleSelect = race.querySelector('.drive-vehicle');
if (Array.from(vehicleSelect.options).some(option=>option.value===preset.get('vehicle')))
  vehicleSelect.value=preset.get('vehicle');
vehicleSelect.dispatchEvent(new Event('change'));
syncSoloUi();
canvas.focus({preventScroll:true});

// Replace the wall of track buttons with one course picker. The original
// buttons stay in the DOM (hidden) as the single source of truth so T, the
// select, and the demo's own track state always agree.
const actions = race.querySelector('.drive-actions');
const trackButtons = trackOrder.map(id=>race.querySelector('[data-track="'+id+'"]'));
const courseLabel = document.createElement('label');
courseLabel.className = 'drive-vehicle-label';
courseLabel.innerHTML = 'COURSE <select class="drive-course" aria-label="Racing course"></select>';
const courseSelect = courseLabel.querySelector('.drive-course');
const courseOptions = new Map();
for (const button of trackButtons) {
  const id = button.dataset?.track;
  if (id === 'akina-sprint') button.textContent = 'AKINA DOWNHILL';
  if (id && !courseOptions.has(id)) {
    const option = new Option(button.textContent.trim(), id);
    courseOptions.set(id, option);
    courseSelect.append(option);
  }
  button.hidden = true;
}
if (trackButtons[0]?.parentElement) trackButtons[0].before(courseLabel);
else actions?.append(courseLabel);
const conditionLabel=document.createElement('label');
conditionLabel.className='drive-vehicle-label';
conditionLabel.innerHTML='CONDITIONS <select class="drive-condition" aria-label="Race conditions"></select>';
const conditionSelect=conditionLabel.querySelector('.drive-condition');
for(const [value,text] of [['auto','Auto · Track'],['clear','Clear day'],['night','Night'],['wet','Wet · Rain'],['dust','Dust storm']])
  conditionSelect.append(new Option(text,value));
conditionSelect.value=initialWeather;
courseLabel.after(conditionLabel);
conditionSelect.addEventListener('change',()=>{
  viewer.setCondition?.(conditionSelect.value);
  const url=new URL(location.href);
  if(conditionSelect.value==='auto') url.searchParams.delete('weather');
  else url.searchParams.set('weather',conditionSelect.value);
  if(url.href!==location.href) history.replaceState(history.state,'',url);
  syncSoloUi();
  canvas.focus({preventScroll:true});
});

function syncCourseFromTracks() {
  const active = trackButtons.find(button => button.getAttribute('aria-pressed') === 'true');
  const id = active?.dataset?.track;
  if (id && courseOptions.has(id) && courseSelect.value !== id) courseSelect.value = id;
}
syncCourseFromTracks();

const trackObserver = new MutationObserver(syncCourseFromTracks);
if (actions) {
  trackObserver.observe(actions, { attributes: true, attributeFilter: ['aria-pressed'], subtree: true });
}

courseSelect.addEventListener('change', () => {
  const button = trackButtons.find(candidate => candidate.dataset?.track === courseSelect.value);
  if (button) button.click();
  else syncCourseFromTracks();
  syncSoloUi();
});

const garage=setupGarage(viewer,vehicleSelect,courseSelect,{dynamics});
const legendsDialog=document.querySelector('#legends');
const legendsToast=document.querySelector('.legends-toast');
const legendsToastTitle=legendsToast?.querySelector('strong');
const legendsToastDetail=legendsToast?.querySelector('span');
const legendsToastNext=legendsToast?.querySelector('button');
let legendsToastTimer=0;
function hideLegendsToast() {
  if (legendsToastTimer) { clearTimeout(legendsToastTimer); legendsToastTimer=0; }
  if (legendsToast) legendsToast.hidden=true;
}
function showLegendsToast(stage,result) {
  if (!legendsToast) return;
  const index=LEGENDS_STAGES.findIndex(candidate=>candidate.id===stage.id);
  const next=LEGENDS_STAGES[index+1]??null;
  if (legendsToastTitle) legendsToastTitle.textContent=`Stage complete · ${(result.medal||'bronze').toUpperCase()}`;
  if (legendsToastDetail) legendsToastDetail.textContent=next
    ? `${stage.title} cleared — ${next.title} unlocked`
    : `${stage.title} cleared — 959 Legends complete`;
  if (legendsToastNext) {
    legendsToastNext.hidden=!next;
    legendsToastNext.textContent=next?`Next: ${next.title}`:'';
    legendsToastNext.onclick=next?()=>{ hideLegendsToast(); legends.startStage(next); }:{};
  }
  legendsToast.hidden=false;
  if (legendsToastTimer) clearTimeout(legendsToastTimer);
  legendsToastTimer=setTimeout(hideLegendsToast,9000);
}
reset.addEventListener('click',()=>hideLegendsToast());
const legends=createLegendsPanel({
  dialog:legendsDialog,
  trigger:document.querySelector('#open-legends'),
  list:legendsDialog?.querySelector('.legends-list'),
  closeButton:legendsDialog?.querySelector('.legends-close'),
  status:legendsDialog?.querySelector('.legends-status'),
  resetButton:legendsDialog?.querySelector('.legends-reset'),
  vehicleNames:Object.fromEntries(Array.from(vehicleSelect.options).map(option=>[option.value,option.textContent])),
  trackNames:Object.fromEntries(Array.from(courseSelect.options).map(option=>[option.value,option.textContent])),
  onOpen:()=>viewer.pauseAudio(true),
  onClose:()=>viewer.pauseAudio(false),
  onStart:stage=>{
    const modeButton=Array.from(modes).find(button=>button.dataset.mode===stage.mode);
    modeButton?.click();
    vehicleSelect.value=stage.vehicle;
    vehicleSelect.dispatchEvent(new Event('change'));
    if(courseSelect.value!==stage.track){
      courseSelect.value=stage.track;
      courseSelect.dispatchEvent(new Event('change'));
    }
    reset.click();
    canvas.focus({preventScroll:true});
  },
});
const cameraButton=document.querySelector('#cycle-camera');
const requestedView=preset.get('camera');
const initialView=requestedView==='close' ? 'Close Follow'
  : requestedView==='interior' ? 'Interior' : 'Chase';
for(let i=0;i<5 && viewer.cameraName()!==initialView;i++) viewer.cycleCamera();
function updateCameraLabel() {
  cameraButton.textContent=viewer.cameraName()+(document.body.classList.contains('race-touch') ? '' : ' · C');
}
vehicleSelect.addEventListener('change',()=>{
  updateCameraLabel();
  syncSoloUi();
});
function cycleCamera() {
  viewer.cycleCamera();
  updateCameraLabel();
  canvas.focus({preventScroll:true});
}
cameraButton.onclick=cycleCamera;
canvas.addEventListener('keydown',event=>{
  const key=event.key.toLowerCase();
  if(key==='c' && !event.repeat) cycleCamera();
  else if(key==='g' && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    setGhost(!ghostOn);
  }
  else if(key==='l' && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && selection.mode==='solo') {
    event.preventDefault();
    setSoloLine(!soloLineOn);
  }
});

const touchHooks={};
const touch=mountRaceTouch({viewer,root:race,hooks:touchHooks});
const hud=mountRaceHud({viewer,race,dynamics,vehicleSelect,touch});
const pause=mountRacePause({viewer,root:race,touch,touchMenu:touch?.menu,garage,resetButton:reset});
if (touch) {
  touchHooks.open=()=>pause.touchOpened();
  touchHooks.close=()=>pause.touchClosed();
}
updateCameraLabel();
if (touch) retry.textContent='Retry';

// Single WebGL viewer for the demo, sized and coloured like main.js.
let renderer = null;
let sceneDirty = true;
let lastDraw = null;
const markSceneDirty = () => { sceneDirty = true; };
window.addEventListener('resize', markSceneDirty);
window.addEventListener('orientationchange', markSceneDirty);
document.addEventListener('visibilitychange', markSceneDirty);
canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  renderer = null;
  lastDraw = null;
});
canvas.addEventListener('webglcontextrestored', markSceneDirty);

function createRenderer() {
  const created = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  created.setPixelRatio(1);
  created.outputColorSpace = THREE.SRGBColorSpace;
  raceMotion.attach(created);
  return created;
}

function animate() {
  const now = performance.now();
  pause?.pollGamepad();
  const paused = Boolean(pause?.paused);
  if (!document.hidden && !garage.open && !legends.isOpen) {
    if (!paused) {
      update(now);
      const snapshot=viewer.eventSnapshot();
      renderEvent(snapshot);
      const legendsDone=legends.update(snapshot);
      if(legendsDone?.newlyCompleted) showLegendsToast(legendsDone.stage,legendsDone.result);
      hud.update(now);
      sceneDirty = true;
    }
    const { clientWidth: w, clientHeight: h } = canvas;
    if (w && h) {
      const scale = Math.min(1.5, 720 / w, 360 / h);
      const width = Math.max(1, Math.round(w * scale));
      const height = Math.max(1, Math.round(h * scale));
      const resized = canvas.width !== width || canvas.height !== height;
      if (resized) resolution.set(width, height);
      if (!renderer) {
        renderer = createRenderer();
        sceneDirty = true;
      }
      if (resized) renderer.setSize(width, height, false);
      if (resize) resize(w, h);
      else if (camera.aspect !== w / h) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        sceneDirty = true;
      }
      // Paused frames only redraw when layout, resize, visibility or the
      // WebGL context changed; live playback still renders every frame.
      const unchangedPaused = paused && !sceneDirty && lastDraw &&
        lastDraw.width === width && lastDraw.height === height &&
        lastDraw.cssWidth === w && lastDraw.cssHeight === h;
      if (!unchangedPaused) {
        if (raceMotion.render(scene,camera,viewer.getMotionState?.(),viewer.getFeedbackSettings?.().motion ?? 1)) {
          // raceMotion owns the scene draw while its lightweight pass is active.
        } else renderer.render(scene, camera);
        lastDraw = { width, height, cssWidth: w, cssHeight: h };
        sceneDirty = false;
      }
    }
  }
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
