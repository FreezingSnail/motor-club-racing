import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  LEGENDS_STAGES, emptyProgress, normalizeProgress, stageUnlocked, stageComplete,
  legendsResult, recordLegendsResult,
} from '../src/959-legends.js';

test('959 Legends defines five ordered Porsche stages with matching vehicles and tracks', () => {
  assert.equal(LEGENDS_STAGES.length, 5);
  assert.deepEqual(LEGENDS_STAGES.map(stage => stage.vehicle),
    ['p959stock', 'p959dakar', 'p959midnight', 'p959attack', 'p959lemans']);
  assert.deepEqual(LEGENDS_STAGES.map(stage => stage.mode),
    ['race', 'race', 'drift', 'race', 'race']);
  assert.deepEqual(LEGENDS_STAGES.map(stage => stage.track),
    ['coastal', 'dakar', 'industrial', 'switchyard', 'portside']);
  assert.equal(new Set(LEGENDS_STAGES.map(stage => stage.id)).size, 5);
  for (const stage of LEGENDS_STAGES) {
    assert.ok(stage.title && stage.goal && stage.hint && stage.chapter);
    assert.ok(stage.target && ['podium', 'drift'].includes(stage.target.type));
  }
});

test('stages unlock in order and completion is recorded once', () => {
  let progress = emptyProgress();
  assert.equal(stageUnlocked(LEGENDS_STAGES[0], progress), true);
  for (let i = 1; i < LEGENDS_STAGES.length; i++) {
    assert.equal(stageUnlocked(LEGENDS_STAGES[i], progress), false);
  }
  const first = recordLegendsResult(progress, LEGENDS_STAGES[0], { time: 112.4, place: 1, total: 4, targetMet: true, medal: 'gold' });
  assert.equal(first.newlyCompleted, true);
  progress = first.progress;
  assert.equal(stageComplete(LEGENDS_STAGES[0], progress), true);
  assert.equal(progress.best[LEGENDS_STAGES[0].id].medal, 'gold');
  assert.equal(stageUnlocked(LEGENDS_STAGES[1], progress), true);
  assert.equal(stageUnlocked(LEGENDS_STAGES[2], progress), false);
  const again = recordLegendsResult(progress, LEGENDS_STAGES[0], { time: 120.8, place: 2, total: 4, medal: 'gold' });
  assert.equal(again.newlyCompleted, false);
  assert.equal(again.progress.best[LEGENDS_STAGES[0].id].time, 112.4, 'keeps best time');
  assert.equal(again.progress.best[LEGENDS_STAGES[0].id].place, 1, 'keeps best place');
  assert.deepEqual(again.progress.completed, [LEGENDS_STAGES[0].id]);
  const worse = recordLegendsResult(progress, LEGENDS_STAGES[0], { time: 140, place: 4, total: 4, medal: 'bronze' });
  assert.equal(worse.progress.best[LEGENDS_STAGES[0].id].medal, 'gold', 'keeps best medal');
  const silver = recordLegendsResult(emptyProgress(), LEGENDS_STAGES[0], { time: 130, place: 4, total: 4, medal: 'silver' });
  assert.equal(silver.progress.best[LEGENDS_STAGES[0].id].medal, 'silver');
});

test('legends results only count matching finished events', () => {
  const raceStage = LEGENDS_STAGES[0];
  const driftStage = LEGENDS_STAGES[2];
  assert.equal(legendsResult(raceStage, null), null);
  assert.equal(legendsResult(raceStage, { phase: 'running', mode: 'race', place: 1, total: 4 }), null);
  assert.equal(legendsResult(raceStage, { phase: 'finished', mode: 'drift', place: 1, total: 1 }), null);
  assert.deepEqual(legendsResult(raceStage, { phase: 'finished', mode: 'race', place: 2, total: 4, elapsed: 95.2 }),
    { time: 95.2, place: 2, total: 4, targetMet: true, medal: 'gold' });
  const last = legendsResult(raceStage, { phase: 'finished', mode: 'race', place: 4, total: 4, elapsed: 95.2 });
  assert.equal(last.targetMet, false);
  assert.equal(last.medal, 'bronze');
  assert.equal(legendsResult(raceStage, { phase: 'finished', mode: 'race', place: 4, total: 5, elapsed: 95.2 }).medal, 'silver');
  assert.deepEqual(legendsResult(driftStage, { phase: 'finished', mode: 'drift', score: 1500, elapsed: 60 }),
    { score: 1500, time: 60, targetMet: true, medal: 'gold' });
  const driftLow = legendsResult(driftStage, { phase: 'finished', mode: 'drift', score: 400, elapsed: 60 });
  assert.equal(driftLow.targetMet, false);
  assert.equal(driftLow.medal, 'bronze');
  assert.equal(legendsResult(driftStage, { phase: 'finished', mode: 'drift', score: 900, elapsed: 60 }).medal, 'silver');
});

test('legends UI exposes medals, reset progress and next-stage toast', async () => {
  const html = await readFile(new URL('../race.html', import.meta.url), 'utf8');
  const race = await readFile(new URL('../src/race.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/race.css', import.meta.url), 'utf8');
  const legends = await readFile(new URL('../src/959-legends.js', import.meta.url), 'utf8');
  assert.match(html, /class="legends-reset"/);
  assert.match(html, /class="legends-toast"/);
  assert.match(race, /showLegendsToast\(legendsDone\.stage,legendsDone\.result\)/);
  assert.match(race, /legends\.startStage\(next\)/);
  assert.match(race, /resetButton:legendsDialog\?\.querySelector\('\.legends-reset'\)/);
  assert.match(css, /\.legends-toast/);
  assert.match(legends, /resetProgress/);
  assert.match(legends, /MEDALS = \['bronze', 'silver', 'gold'\]/);
  assert.match(legends, /medal/);
});

test('legends progress normalization sanitizes stored data', () => {
  const clean = normalizeProgress({
    completed: ['stock-coast', 'stock-coast', 'bogus', null],
    best: { 'stock-coast': { time: '100.5', place: 2, total: 4, medal: 'gold', junk: 1 }, bogus: { time: 5 } },
  });
  assert.deepEqual(clean.completed, ['stock-coast']);
  assert.deepEqual(clean.best['stock-coast'], { time: 100.5, place: 2, total: 4, medal: 'gold' });
  assert.deepEqual(Object.keys(clean.best), ['stock-coast']);
  assert.deepEqual(normalizeProgress(null), emptyProgress());
  assert.deepEqual(normalizeProgress('bad'), emptyProgress());
});
