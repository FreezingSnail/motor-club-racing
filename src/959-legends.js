// Porsche 959 Legends campaign: five themed stages that unlock in order.
// Progress and best results persist in localStorage; a stage completes when
// its event finishes (podium target and drift target are shown as goals).
export const LEGENDS_STORAGE_KEY = 'motor-club.legends.v1';

export const LEGENDS_STAGES = Object.freeze([
  Object.freeze({
    id: 'stock-coast', chapter: '01', title: 'Komfort Cruise',
    vehicle: 'p959stock', track: 'coastal', mode: 'race',
    goal: 'Podium at Coastal Expressway',
    hint: 'Proof the stock 959 is still a 300 km/h grand tourer.',
    target: Object.freeze({ type: 'podium', place: 3 }),
  }),
  Object.freeze({
    id: 'dakar-186', chapter: '02', title: 'Desert 186',
    vehicle: 'p959dakar', track: 'dakar', mode: 'race',
    goal: 'Podium at Dakar Desert',
    hint: 'Long-travel rally 959 on gravel and sand.',
    target: Object.freeze({ type: 'podium', place: 3 }),
  }),
  Object.freeze({
    id: 'midnight-drift', chapter: '03', title: 'Midnight Special',
    vehicle: 'p959midnight', track: 'industrial', mode: 'drift',
    goal: 'Link a clean drift run',
    hint: 'Big twin-scroll RWD 959 built for the industrial park.',
    target: Object.freeze({ type: 'drift', score: 1200 }),
  }),
  Object.freeze({
    id: 'attack-switchyard', chapter: '04', title: 'Hairpin Attack',
    vehicle: 'p959attack', track: 'switchyard', mode: 'race',
    goal: 'Podium at Switchyard Time Attack',
    hint: 'Downforce and brakes for technical hairpins.',
    target: Object.freeze({ type: 'podium', place: 3 }),
  }),
  Object.freeze({
    id: 'lemans-portside', chapter: '05', title: 'Longtail Sprint',
    vehicle: 'p959lemans', track: 'portside', mode: 'race',
    goal: 'Podium at Portside Circuit',
    hint: 'Low-drag Le Mans build chasing top speed.',
    target: Object.freeze({ type: 'podium', place: 3 }),
  }),
]);

const MEDALS = ['bronze', 'silver', 'gold'];
const MEDAL_RANK = { bronze: 1, silver: 2, gold: 3 };

export function emptyProgress() {
  return { completed: [], best: {} };
}

export function normalizeProgress(raw) {
  const out = emptyProgress();
  if (!raw || typeof raw !== 'object') return out;
  const ids = new Set(LEGENDS_STAGES.map(stage => stage.id));
  for (const id of Array.isArray(raw.completed) ? raw.completed : []) {
    if (ids.has(id) && !out.completed.includes(id)) out.completed.push(id);
  }
  if (raw.best && typeof raw.best === 'object') {
    for (const stage of LEGENDS_STAGES) {
      const entry = raw.best[stage.id];
      if (!entry || typeof entry !== 'object') continue;
      const clean = {};
      for (const key of ['time', 'score', 'place', 'total']) {
        if (Number.isFinite(Number(entry[key]))) clean[key] = Number(entry[key]);
      }
      if (MEDALS.includes(entry.medal)) clean.medal = entry.medal;
      if (Object.keys(clean).length) out.best[stage.id] = clean;
    }
  }
  return out;
}

export function loadLegendsProgress() {
  try {
    const raw = globalThis.localStorage?.getItem(LEGENDS_STORAGE_KEY);
    return normalizeProgress(raw ? JSON.parse(raw) : null);
  } catch { return emptyProgress(); }
}

export function saveLegendsProgress(progress) {
  const clean = normalizeProgress(progress);
  try { globalThis.localStorage?.setItem(LEGENDS_STORAGE_KEY, JSON.stringify(clean)); }
  catch { /* Session progress still works without browser storage. */ }
  return clean;
}

export function stageUnlocked(stage, progress) {
  const index = LEGENDS_STAGES.findIndex(candidate => candidate.id === stage.id);
  if (index <= 0) return true;
  return Boolean(progress?.completed?.includes(LEGENDS_STAGES[index - 1].id));
}

export function stageComplete(stage, progress) {
  return Boolean(progress?.completed?.includes(stage.id));
}

// Evaluate a finished event snapshot for a stage. Returns null until the
// event finishes; podium and drift targets are recorded separately from
// completion so the ladder never blocks on a hard score/time threshold.
export function legendsResult(stage, snapshot) {
  if (!stage || !snapshot || snapshot.phase !== 'finished') return null;
  if (snapshot.mode !== stage.mode) return null;
  if (stage.mode === 'drift') {
    const score = Math.max(0, Number(snapshot.score) || 0);
    const target = stage.target?.score ?? 0;
    const targetMet = score >= target;
    const medal = targetMet ? 'gold' : score >= target * .6 ? 'silver' : 'bronze';
    return { score, time: Number(snapshot.elapsed) || 0, targetMet, medal };
  }
  const place = Math.max(1, Number(snapshot.place) || 1);
  const total = Math.max(place, Number(snapshot.total) || 1);
  const targetMet = place <= (stage.target?.place ?? 3);
  const medal = targetMet ? 'gold' : place < total ? 'silver' : 'bronze';
  return { time: Number(snapshot.elapsed) || 0, place, total, targetMet, medal };
}

export function recordLegendsResult(progress, stage, result) {
  const next = normalizeProgress(progress);
  if (!next.best[stage.id]) next.best[stage.id] = {};
  const best = next.best[stage.id];
  if (Number.isFinite(result.time) && result.time > 0) {
    if (!(best.time > 0) || result.time < best.time) best.time = result.time;
  }
  if (Number.isFinite(result.score) && result.score > 0) {
    if (!(best.score > 0) || result.score > best.score) best.score = result.score;
  }
  if (Number.isFinite(result.place)) {
    if (!(best.place > 0) || result.place < best.place) best.place = result.place;
    if (Number.isFinite(result.total)) best.total = result.total;
  }
  if (MEDALS.includes(result.medal) && (MEDAL_RANK[result.medal] > (MEDAL_RANK[best.medal] || 0))) {
    best.medal = result.medal;
  }
  const newlyCompleted = !next.completed.includes(stage.id);
  if (newlyCompleted) next.completed.push(stage.id);
  return { progress: next, newlyCompleted };
}

const clock = seconds => {
  if (!(seconds > 0)) return '';
  const ms = Math.round(seconds * 1000);
  return Math.floor(ms / 60000) + ':' + ((ms % 60000) / 1000).toFixed(2).padStart(5, '0');
};

function bestLabel(stage, best) {
  if (!best) return '';
  const parts = [];
  if (MEDALS.includes(best.medal)) parts.push(best.medal.toUpperCase());
  if (stage.mode === 'drift') {
    if (best.score) parts.push(Math.round(best.score).toLocaleString() + ' pts');
  } else {
    if (best.time > 0) parts.push(clock(best.time));
    if (best.place > 0) parts.push('P' + best.place + (best.total ? '/' + best.total : ''));
  }
  return parts.join(' · ');
}

export function createLegendsPanel({
  dialog, trigger, list, closeButton, status, resetButton,
  vehicleNames = {}, trackNames = {},
  onStart = () => {},
  onProgress = () => {},
  onOpen = () => {},
  onClose = () => {},
} = {}) {
  let progress = loadLegendsProgress();
  let active = null;
  function activeStage() { return active; }
  function setActiveStage(stage) { active = stage; }
  function startStage(stage) {
    if (!stageUnlocked(stage, progress)) return;
    setActiveStage(stage);
    close();
    onStart(stage);
  }

  function render() {
    if (!list) return;
    list.textContent = '';
    for (const stage of LEGENDS_STAGES) {
      const unlocked = stageUnlocked(stage, progress);
      const complete = stageComplete(stage, progress);
      const item = document.createElement('li');
      item.className = 'legends-stage' + (unlocked ? '' : ' is-locked') + (complete ? ' is-complete' : '');
      item.dataset.stage = stage.id;
      const title = document.createElement('div');
      title.className = 'legends-stage-title';
      const chapter = document.createElement('span');
      chapter.textContent = stage.chapter;
      const name = document.createElement('b');
      name.textContent = stage.title;
      title.append(chapter, name);
      if (complete) {
        const badge = document.createElement('em');
        const medal = progress.best[stage.id]?.medal;
        badge.textContent = MEDALS.includes(medal)
          ? `${medal.toUpperCase()} · COMPLETE` : 'COMPLETE';
        title.append(badge);
      }

      const meta = document.createElement('p');
      meta.className = 'legends-stage-meta';
      const vehicle = vehicleNames[stage.vehicle] || stage.vehicle;
      const track = trackNames[stage.track] || stage.track;
      meta.textContent = `${vehicle} · ${track} · ${stage.mode === 'drift' ? 'Drift' : 'Race'}`;

      const detail = document.createElement('p');
      detail.className = 'legends-stage-detail';
      detail.textContent = stage.hint + ' · Goal: ' + stage.goal;

      const best = document.createElement('p');
      best.className = 'legends-stage-best';
      best.textContent = bestLabel(stage, progress.best[stage.id]);

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'legends-start';
      button.disabled = !unlocked;
      button.textContent = !unlocked ? 'Locked' : complete ? 'Race again' : 'Start';
      button.addEventListener('click', () => startStage(stage));

      item.append(title, meta, detail, best, button);
      list.append(item);
    }
    if (status) {
      const done = progress.completed.length;
      status.textContent = done === LEGENDS_STAGES.length
        ? 'All five 959 Legends stages complete.'
        : `${done}/${LEGENDS_STAGES.length} stages complete.`;
    }
    if (trigger) {
      const done = progress.completed.length;
      trigger.textContent = done ? `959 Legends · ${done}/${LEGENDS_STAGES.length}` : '959 Legends';
    }
    onProgress(progress);
  }

  let isOpen = false;
  function open() {
    render();
    isOpen = true;
    onOpen();
    try { dialog?.showModal?.(); } catch { dialog?.setAttribute?.('open', ''); }
  }
  function close() {
    if (!isOpen && !dialog?.open) return;
    isOpen = false;
    onClose();
    try { dialog?.close?.(); } catch { dialog?.removeAttribute?.('open'); }
  }

  function resetProgress() {
    progress = saveLegendsProgress(emptyProgress());
    setActiveStage(null);
    render();
    return progress;
  }

  trigger?.addEventListener?.('click', open);
  closeButton?.addEventListener?.('click', close);
  resetButton?.addEventListener?.('click', () => {
    if (typeof globalThis.confirm === 'function' && !globalThis.confirm('Reset 959 Legends progress and medals?')) return;
    resetProgress();
  });
  dialog?.addEventListener?.('click', event => {
    if (event.target === dialog) close();
  });
  dialog?.addEventListener?.('cancel', () => { isOpen = false; onClose(); });
  dialog?.addEventListener?.('close', () => {
    if (isOpen) { isOpen = false; onClose(); }
  });

  function update(snapshot) {
    const stage = activeStage();
    if (!stage) return null;
    const result = legendsResult(stage, snapshot);
    if (!result) return null;
    const { progress: next, newlyCompleted } = recordLegendsResult(progress, stage, result);
    progress = saveLegendsProgress(next);
    setActiveStage(null);
    render();
    return { stage, result, newlyCompleted };
  }

  render();
  return {
    open, close, render, update, startStage, activeStage, setActiveStage, resetProgress,
    get isOpen() { return isOpen; },
    get progress() { return progress; },
    reload() { progress = loadLegendsProgress(); render(); },
  };
}
