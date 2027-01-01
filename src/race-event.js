// The selected event owns the grid. An older ?solo=1 link must never
// disable opponents in Race or leak a solo setting across mode changes.
export function eventOptions(mode) {
  if (mode==='drift') return {mode,eventMode:'drift',rivalsEnabled:false};
  if (mode==='solo') return {mode,eventMode:'race',rivalsEnabled:false};
  return {mode:'race',eventMode:'race',rivalsEnabled:true};
}

// Fixed-step event state. The driving loop owns physics and the start grid.
export function createRaceEvent() {
  const records = new Map();
  let state, track, key, gates, nextGate, start, previous, turns, frontier;
  let remaining, points, chain, grace, length, rejectedLaps;
  let combo, comboSide, comboAt, comboSeq, bestCombo, comboBonus;

  function breakCombo() {
    combo = comboSide = comboAt = 0;
  }

  function reset({ mode, track: course, vehicle, assist, rivals }) {
    track = course;
    // The pass is sampled at equal intervals and has no length property.
    length = track.length ?? (track.points
      ? track.points[0].distanceTo(track.points[1]) * track.segments : Infinity);
    const race = mode === 'race';
    const grid = race && rivals ? 4 : 1;
    state = {
      mode, phase:'ready', countdown:0, go:false, lap:1,
      laps:race && !track.pass && length < 4000 ? 2 : 1,
      elapsed:0, place:grid, total:grid, score:0, multiplier:1,
      bestScore:0, inZone:false, practice:race && !rivals, aiPractice:false,
      missedGate:false, combo:0, bestCombo:0, comboBonus:0, comboEvent:null,
    };
    gates = track.id === 'outback' ? 8 : 16;
    nextGate = 1;
    rejectedLaps = start = previous = turns = frontier = remaining = points = chain = grace = 0;
    breakCombo();
    comboSeq = bestCombo = comboBonus = 0;
    if (!race) {
      key = ['comfyrv.drift.v1',track.id,vehicle,assist,track.recordVersion].join('.');
      state.bestScore = records.get(key) ?? 0;
      try {
        const best = Number(globalThis.localStorage?.getItem(key));
        if (Number.isSafeInteger(best) && best > state.bestScore) state.bestScore = best;
      } catch { /* Session records still work without browser storage. */ }
    }
  }

  function stage(dt, requestStart, ai = false) {
    if (state.phase === 'finished') return false;
    if (ai) state.aiPractice = state.practice = true;
    if (state.phase === 'ready') {
      if (!requestStart && !ai) return false;
      remaining = state.total > 1 ? 3 : 0;
      state.phase = 'countdown';
    }
    if (state.phase === 'countdown') {
      remaining = Math.max(0, remaining - dt);
      state.countdown = Math.ceil(remaining - 1e-9) || 0;
      if (state.countdown) return false;
      state.phase = 'running';
      state.go = true;
    }
    return true;
  }

  function drift({ dt, progress, speed, forwardSpeed, slide, signedSlide, onRoad, contact, airborne }, distance, travel) {
    state.inZone = track.id === 'industrial' &&
      track.driftZones.some(([a,b]) => progress >= a && progress < b);
    // Consume route distance even while driving straight. Replaying a turn
    // after reversing cannot add points or extend the chain.
    const fresh = Math.max(0, Math.min(distance, 1) - frontier);
    frontier += fresh;
    if (contact || !onRoad || airborne || forwardSpeed <= 0 || travel < 0 || slide > 1.3) {
      grace = 0;
      breakCombo();
    } else if (fresh > 0 && travel < .025 && speed > 6 && slide > .2) {
      // Limit credit to the new stretch of road, even on a near-stationary spin.
      const seconds = Math.min(dt * fresh / travel, fresh * length / speed);
      chain += seconds;
      grace = .8;
      const side = Number.isFinite(signedSlide) && Math.abs(signedSlide) > .22
        ? Math.sign(signedSlide) : 0;
      let transition = false;
      if (side && !comboSide) {
        comboSide = side;
        comboAt = chain;
      } else if (side && side !== comboSide && chain - comboAt >= .4) {
        combo = Math.min(9, combo + 1);
        comboSide = side;
        comboAt = chain;
        transition = true;
      }
      // Side transitions bank a multiplier kick and a bonus on the new stretch.
      state.multiplier = Math.min(5, 1 + Math.floor(chain / 2) + Math.min(2, Math.floor(combo / 2)));
      points += seconds * speed * slide * state.multiplier * (state.inZone ? 2 : 1);
      if (transition) {
        const bonus = Math.round((100 + combo * 50) * state.multiplier * (state.inZone ? 2 : 1));
        points += bonus;
        comboBonus += bonus;
        bestCombo = Math.max(bestCombo, combo);
        state.combo = combo;
        state.bestCombo = bestCombo;
        state.comboBonus = comboBonus;
        state.comboEvent = {
          id: ++comboSeq, combo, bonus, multiplier: state.multiplier,
          zone: state.inZone, side: side > 0 ? 'L' : 'R',
        };
      }
      state.score = Math.floor(points);
    } else grace -= dt;
    if (grace <= 0) {
      chain = 0;
      state.multiplier = 1;
      state.combo = 0;
      breakCombo();
    }
  }

  function step(frame) {
    if (state.phase !== 'running') return;
    const { dt, progress, onRoad, ai, finished } = frame;
    state.elapsed += dt;
    state.go = state.elapsed < 1;
    if (ai) state.aiPractice = state.practice = true;

    // Keep signed turns so reversing over the line and returning to the
    // start is still zero distance, even after an already completed lap.
    const from = turns + previous;
    if (track.closed) turns -= Math.round(progress - previous);
    previous = progress;
    const distance = turns + progress;
    const travel = distance - from;
    if (state.mode === 'drift') drift(frame, distance - start, travel);

    // Outback's timing gates are narrower than its drivable corridor.
    // Progress across the line decides the finish even if a car slides
    // sideways across it. Reverse gear still earns no drift credit.
    const forward = travel > 0 && travel < .025 &&
      (track.id !== 'outback' || onRoad);
    const gate = start + nextGate / gates;
    if (nextGate < gates && from < gate && distance >= gate && forward) nextGate++;
    state.missedGate = nextGate < gates && distance >= start + nextGate / gates;
    const crossed = track.pass ? finished && distance > .95 : from < start + 1 && distance >= start + 1;
    const complete = forward && nextGate === gates;
    if (track.closed && crossed && !complete) rejectedLaps++;
    if (state.total > 1) {
      // Rank the car after validating the crossing, including this very tick.
      const {place,total} = frame.standings?.(rejectedLaps) ?? frame;
      state.place = place;
      state.total = total;
    }
    if (!crossed) return;
    if (track.closed) {
      start++;
      nextGate = 1;
    }
    if (!complete) {
      state.missedGate = true;
      if (track.closed && state.mode === 'drift') {
        frontier = points = chain = grace = state.score = 0;
        state.multiplier = 1;
        breakCombo();
        bestCombo = comboBonus = 0;
        state.combo = state.bestCombo = state.comboBonus = 0;
        state.comboEvent = null;
      }
      return;
    }
    if (state.lap < state.laps) {
      state.lap++;
      return;
    }
    state.phase = 'finished';
    state.go = false;
    if (!state.practice && state.score > state.bestScore) {
      state.bestScore = state.score;
      records.set(key, state.score);
      try { globalThis.localStorage?.setItem(key, String(state.score)); }
      catch { /* Keep the session record. */ }
    }
    return true;
  }

  return { reset, stage, step, snapshot:() => ({ ...state, nextGate }) };
}
