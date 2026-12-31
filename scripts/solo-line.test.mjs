import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSoloLine } from '../src/solo-line.js';

const profile = { topSpeedKmh: 144, brakeForce: 10 };
const VMAX = 144 / 3.6;
const ACTION_BY_LEVEL = { green: 'go', amber: 'lift', red: 'brake' };

function openLine({ n = 120, spacing = 3, limit = () => 60, curvature = () => 0, decel = 8, height = () => 0, offset = 0 } = {}) {
  const line = [];
  for (let i = 0; i < n; i++) {
    const start = i * spacing;
    line.push({
      x: start, z: 0,
      fx: 1, fz: 0,
      nx: 0, nz: 1,
      offset,
      start, len: spacing, pathLen: spacing,
      curvature: curvature(i),
      height: height(i, start),
      limit: limit(i),
      decel,
    });
  }
  return line;
}

function circleLine({ n = 60, radius = 30, limit = () => 60, height = () => 0 } = {}) {
  const total = 2 * Math.PI * radius;
  const len = total / n;
  const line = [];
  for (let i = 0; i < n; i++) {
    const angle = (i / n) * Math.PI * 2;
    line.push({
      x: radius * Math.cos(angle),
      z: radius * Math.sin(angle),
      fx: -Math.sin(angle), fz: Math.cos(angle),
      nx: -Math.cos(angle), nz: -Math.sin(angle),
      offset: 0,
      start: i * len, len, pathLen: len,
      curvature: -1 / radius,
      height: height(i, i * len),
      limit: limit(i),
      decel: 8,
    });
  }
  return line;
}

function openTrack(n = 120, finishIndex = n - 1) {
  return { closed: false, finishIndex };
}

function setup() {
  const scene = new THREE.Scene();
  const solo = createSoloLine(scene);
  const mesh = scene.getObjectByName('solo-line');
  return { scene, solo, mesh };
}

function readChevrons(mesh) {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  const col = geo.getAttribute('color');
  const count = geo.drawRange.count / 24;
  const out = [];
  for (let c = 0; c < count; c++) {
    const verts = [];
    let cx = 0, cy = 0, cz = 0;
    for (let v = 0; v < 16; v++) {
      const bi = c * 16 + v;
      const p = { x: pos.getX(bi), y: pos.getY(bi), z: pos.getZ(bi) };
      verts.push(p);
      cx += p.x; cy += p.y; cz += p.z;
    }
    const bi = c * 16 + 8;
    const r = col.getX(bi), g = col.getY(bi), b = col.getZ(bi), a = col.getW(bi);
    const level = g > r ? 'green' : (g < 0.15 ? 'red' : 'amber');
    out.push({
      center: { x: cx / 16, y: cy / 16, z: cz / 16 },
      bright: verts.slice(8, 16),
      dark: verts.slice(0, 8),
      r, g, b, a, level,
    });
  }
  return out;
}

function countLevels(chevrons) {
  const counts = { green: 0, amber: 0, red: 0 };
  for (const c of chevrons) counts[c.level]++;
  return counts;
}

function cornerLimit(i) {
  if (i <= 25) return 60;
  if (i <= 40) return 40 - (i - 25) * (18 / 15); // 40 -> 22
  if (i <= 55) return 22 + (i - 40) * (38 / 15); // 22 -> 60
  return 60;
}

// Clean plateau corner at index 26 (station 78m), confirmed rise at 46.
function plateauLimit(i) {
  if (i <= 25) return 60;
  if (i <= 45) return 25;
  return 60;
}

test('open straight: fixed chevrons, stronger geometry, fade, single pass, clear-straight null', () => {
  const { scene, solo, mesh } = setup();
  const line = openLine();
  const track = openTrack();
  const near = { index: 10, s: 0.0 };
  const advice = solo.update(track, line, near, 40, profile);
  assert.equal(advice, null, 'clear straight has no limiting corner');
  assert.equal(mesh.visible, true);
  assert.equal(mesh.material.depthTest, true);
  assert.equal(mesh.material.depthWrite, false);
  assert.equal(mesh.material.polygonOffset, true);
  assert.equal(mesh.material.transparent, true);
  assert.equal(mesh.material.forceSinglePass, true);
  assert.equal(scene.children.length, 1);

  const chevrons = readChevrons(mesh);
  assert.ok(chevrons.length > 40 && chevrons.length <= 64);
  assert.ok(chevrons.every(c => c.level === 'green'));
  const span = chevrons[chevrons.length - 1].center.x - chevrons[0].center.x;
  const perStep = span / (chevrons.length - 1);
  assert.ok(perStep > 2.6 && perStep < 3.4, `stride ${perStep}`);
  // First readable marker is on the 3m grid after the 5m MIN_AHEAD start: 36m.
  assert.ok(Math.abs(chevrons[0].center.x - 36) < 1e-6);
  assert.ok(chevrons[0].center.x > 30 + 5);
  assert.ok(chevrons[0].a > 0.99, 'nearest readable marker is not faded');
  assert.ok(chevrons[chevrons.length - 1].center.x <= 30 + 160 + 1e-6);

  // Fixed world placement while advancing inside the same station grid.
  const before = chevrons.map(c => ({ ...c.center }));
  solo.update(track, line, { index: 10, s: 0.05 }, 40, profile);
  const after = readChevrons(mesh).map(c => ({ ...c.center }));
  for (const p of after) {
    assert.ok(before.some(q => Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.z - p.z) < 1e-6));
  }

  // Broad bright chevron, increased thickness/depth, dark outline beneath.
  const c0 = chevrons[0];
  const brightZ = c0.bright.map(p => p.z);
  const brightX = c0.bright.map(p => p.x);
  assert.ok(Math.max(...brightZ) - Math.min(...brightZ) > 1.55 && Math.max(...brightZ) - Math.min(...brightZ) < 2.05);
  assert.ok(Math.max(...brightX) - Math.min(...brightX) > 1.35, 'depth ~1.2m with arm thickness');
  const darkZ = c0.dark.map(p => p.z);
  assert.ok(Math.max(...darkZ) - Math.min(...darkZ) > Math.max(...brightZ) - Math.min(...brightZ));
  assert.ok(c0.dark[0].y < c0.bright[0].y, 'bright layer sits above dark edge');
  assert.ok(chevrons[chevrons.length - 1].a < chevrons[0].a * 0.25);
  assert.ok(chevrons[0].a > 0.9);
  assert.ok(Math.abs(c0.bright[0].y - 0.057) < 1e-4);
  assert.ok(Math.abs(c0.dark[0].y - 0.045) < 1e-4);
  solo.hide();
  assert.equal(mesh.visible, false);
});

test('near fade smooths arrows just below the five-metre readable window', () => {
  const { solo, mesh } = setup();
  const line = openLine({ n: 80 });
  const track = openTrack(80);
  // Car at 31.3m: station 36m is 4.70m ahead (near fade), readable starts at 39m.
  assert.equal(solo.update(track, line, { index: 10, s: 1.3 / 3 }, 30, profile), null);
  let chevrons = readChevrons(mesh);
  assert.ok(chevrons.length > 40);
  assert.ok(Math.abs(chevrons[0].center.x - 39) < 1e-6, 'first readable marker starts beyond 5m');
  assert.ok(chevrons[0].a > 0.99, 'nearest guidance arrow stays fully readable');
  const faded = chevrons[chevrons.length - 1];
  assert.ok(Math.abs(faded.center.x - 36) < 1e-6);
  assert.ok(faded.a > 0.2 && faded.a < 0.95, `near fade alpha ${faded.a}`);

  // Moving closer reduces the near-fade alpha smoothly.
  const firstFade = faded.a;
  solo.update(track, line, { index: 10, s: 0.5 }, 30, profile); // station 36m is 4.5m ahead
  chevrons = readChevrons(mesh);
  const closer = chevrons[chevrons.length - 1];
  assert.ok(Math.abs(closer.center.x - 36) < 1e-6);
  assert.ok(closer.a > 0.1 && closer.a < firstFade, 'near fade deepens toward the car');
  assert.ok(chevrons[0].a > 0.99 && Math.abs(chevrons[0].center.x - 39) < 1e-6);

  // Once it passes the near-fade band the arrow is removed, leaving readable markers.
  solo.update(track, line, { index: 10, s: 0.8 }, 30, profile); // station 36m is 3.6m ahead
  chevrons = readChevrons(mesh);
  assert.ok(chevrons.every(c => c.center.x >= 39 - 1e-6));
  assert.ok(Math.abs(chevrons[0].center.x - 39) < 1e-6);
});

test('live colors use speed against marker preview target at the same section', () => {
  const { solo, mesh } = setup();
  const line = openLine({ n: 140, limit: cornerLimit });
  const track = openTrack(140);
  const near = { index: 10, s: 0.2 };

  const slow = solo.update(track, line, near, 18, profile);
  assert.ok(slow);
  const slowCounts = countLevels(readChevrons(mesh));
  assert.equal(slowCounts.amber, 0);
  assert.equal(slowCounts.red, 0);
  assert.ok(slowCounts.green > 40);

  solo.update(track, line, near, 38, profile);
  const fastCounts = countLevels(readChevrons(mesh));
  assert.ok(fastCounts.red > 0, 'over-target chevrons turn red');
  assert.ok(fastCounts.amber > 0, 'near-target chevrons turn amber');
  assert.ok(fastCounts.green > 0, 'far unconstrained chevrons stay green');
});

test('changing the plan updates target, action and live colors', () => {
  const { solo, mesh } = setup();
  const track = openTrack(140);
  const near = { index: 27, s: 0.2 }; // station 81.6m; first readable marker at 87m
  const base = openLine({ n: 140, limit: cornerLimit });
  const a = solo.update(track, base, near, 32, profile);
  assert.ok(a);
  assert.ok(Math.abs(a.targetKmh - 22 * 3.6) < 0.2);
  assert.ok(Math.abs(a.distance - (120 - 81.6)) < 1e-6);
  assert.equal(a.action, 'lift');
  const firstA = readChevrons(mesh)[0];
  assert.equal(firstA.level, 'amber');
  assert.equal(ACTION_BY_LEVEL[firstA.level], a.action);
  const redsA = countLevels(readChevrons(mesh)).red;

  // Same section, tighter plan: must brake and the first marker turns red.
  const sharper = openLine({
    n: 140,
    limit: i => (i >= 30 && i <= 50 ? 12 : 60),
  });
  const b = solo.update(track, sharper, near, 32, profile);
  assert.ok(b);
  assert.ok(Math.abs(b.targetKmh - 12 * 3.6) < 0.2);
  assert.ok(Math.abs(b.distance - (90 - 81.6)) < 1e-6);
  assert.equal(b.action, 'brake');
  assert.ok(b.targetKmh < a.targetKmh);
  const firstB = readChevrons(mesh)[0];
  assert.equal(firstB.level, 'red');
  assert.equal(ACTION_BY_LEVEL[firstB.level], b.action);
  assert.ok(countLevels(readChevrons(mesh)).red >= redsA);
});

test('first marker preview looks forward and drives both color and advice', () => {
  const { solo, mesh } = setup();
  const track = openTrack(80);
  // First marker sits at station 36; low limit starts at station 39 (inside preview).
  const line = openLine({
    n: 80,
    limit: i => {
      if (i === 11 || i === 12) return 60;
      if (i >= 13 && i <= 20) return 20;
      return i < 13 ? 60 : (i <= 35 ? 20 + (i - 20) * (40 / 15) : 60);
    },
    curvature: i => (i >= 13 && i <= 20 ? 0.02 : 0),
  });
  const advice = solo.update(track, line, { index: 10, s: 0 }, 30, profile);
  assert.ok(advice);
  assert.equal(advice.action, 'brake');
  assert.equal(advice.direction, 1);
  assert.ok(Math.abs(advice.targetKmh - 72) < 0.2);
  const first = readChevrons(mesh)[0];
  assert.equal(first.level, 'red');
  assert.equal(ACTION_BY_LEVEL[first.level], advice.action);
});

test('speed sweep: color and action share one rule, monotonic with amber bridge', () => {
  const { solo, mesh } = setup();
  const track = openTrack(100);
  const line = openLine({
    n: 100,
    limit: plateauLimit,
    curvature: i => (i >= 24 && i <= 30 ? -0.02 : 0),
  });
  const near = { index: 25, s: 0 };
  // First readable marker at station 81 sits on the 25 m/s plateau (preview max 10m).
  const levels = [];
  const seen = new Set();
  for (let speed = 0; speed <= 40 + 1e-9; speed += 0.25) {
    const advice = solo.update(track, line, near, speed, profile);
    assert.ok(advice);
    assert.ok(Math.abs(advice.targetKmh - 90) < 0.2);
    assert.equal(advice.direction, -1);
    assert.ok(Math.abs(advice.distance - 3) < 1e-6);
    const first = readChevrons(mesh)[0];
    assert.ok(Math.abs(first.center.x - 81) < 1e-6, 'first marker is the 5m+ readable grid station');
    assert.ok(first.a > 0.99, 'first marker is fully visible');
    assert.equal(advice.action, ACTION_BY_LEVEL[first.level], `speed ${speed}`);
    levels.push(first.level);
    seen.add(first.level);
    if (first.level === 'red') {
      assert.ok(first.g < 0.05 && first.b < 0.05 && first.r > 0.8, 'saturated strong red');
    }
    if (first.level === 'amber') {
      assert.ok(first.g > 0.2 && first.g < 0.4 && first.b < 0.05, 'deep amber');
    }
  }
  assert.deepEqual([...seen].sort(), ['amber', 'green', 'red']);
  const order = { green: 0, amber: 1, red: 2 };
  for (let i = 1; i < levels.length; i++) {
    assert.ok(order[levels[i]] >= order[levels[i - 1]], 'ascending speed does not flash back');
  }
  // Descending sweep (braking): red -> amber -> green, never direct red->green.
  let previous = null;
  for (let speed = 40; speed >= -1e-9; speed -= 0.25) {
    const advice = solo.update(track, line, near, speed, profile);
    const level = readChevrons(mesh)[0].level;
    assert.equal(advice.action, ACTION_BY_LEVEL[level]);
    if (previous !== null) {
      assert.ok(order[level] <= order[previous]);
      assert.ok(!(previous === 'red' && level === 'green'), 'amber bridges red and green');
    }
    previous = level;
  }
  // Explicit action states at the same section.
  assert.equal(solo.update(track, line, near, 10, profile).action, 'go');
  assert.equal(solo.update(track, line, near, 24.5, profile).action, 'lift');
  assert.equal(solo.update(track, line, near, 30, profile).action, 'brake');
});

test('direction: left/right turns and 0 for jump/ramp minima', () => {
  const { solo } = setup();
  const track = openTrack(100);
  const near = { index: 25, s: 0 };
  const make = curv => openLine({ n: 100, limit: plateauLimit, curvature: curv });
  assert.equal(solo.update(track, make(i => (i === 26 ? -0.02 : 0)), near, 20, profile).direction, -1);
  assert.equal(solo.update(track, make(i => (i === 26 ? 0.02 : 0)), near, 20, profile).direction, 1);
  assert.equal(solo.update(track, make(() => 0), near, 20, profile).direction, 0);
  const curved = make(i => (i === 26 ? -0.02 : 0));
  assert.equal(solo.update({ ...track, jumpIndex: 26 }, curved, near, 20, profile).direction, 0);
  assert.equal(solo.update({ ...track, ramps: [26] }, curved, near, 20, profile).direction, 0);
});

test('no phantom horizon target; real valley beyond rendered horizon still found', () => {
  const { solo, mesh } = setup();
  const track = openTrack(160);
  const near = { index: 5, s: 0 };
  // Continuously descending to the end of the scan: no confirmed rise.
  const falling = openLine({
    n: 160,
    limit: i => Math.max(10, 50 - i * 0.08),
  });
  const phantom = solo.update(track, falling, near, 40, profile);
  assert.equal(phantom, null, 'end of lookahead is never a target');
  assert.equal(mesh.visible, true);

  // Real valley at station 225m (210m ahead), beyond the 160m render bound.
  const realValley = openLine({
    n: 160,
    limit: i => {
      if (i <= 40) return 60;
      if (i <= 75) return 40 - (i - 40) * (18 / 35); // 40 -> 22 at station 225m
      if (i <= 110) return 22 + (i - 75) * (38 / 35);
      return 60;
    },
    curvature: i => (i === 75 ? -0.02 : 0),
  });
  const advice = solo.update(track, realValley, near, 40, profile);
  assert.ok(advice);
  assert.ok(Math.abs(advice.targetKmh - 79.2) < 0.2);
  assert.ok(Math.abs(advice.distance - 210) < 1e-6);
  assert.equal(advice.direction, -1);
  const first = readChevrons(mesh)[0];
  assert.equal(advice.action, ACTION_BY_LEVEL[first.level]);
  const renderedMax = Math.max(...readChevrons(mesh).map(c => c.center.x));
  assert.ok(renderedMax <= 15 + 160 + 1e-6);
});

test('alternating linked corners keep first direction/target until reached', () => {
  const { solo } = setup();
  const track = openTrack(120);
  const limit = i => {
    if (i <= 20) return 60;
    if (i <= 32) return 40 - ((i - 20) / 12) * 10; // valley 30 at index 32
    if (i <= 36) return 30 + ((i - 32) / 4) * 3;   // rise to 33
    if (i <= 48) return 33 + ((i - 36) / 12) * (20 - 33); // valley 20 at index 48
    if (i <= 62) return 20 + ((i - 48) / 14) * 40;
    return 60;
  };
  const line = openLine({
    n: 120,
    limit,
    curvature: i => (i >= 30 && i <= 34 ? 0.02 : (i >= 46 && i <= 50 ? -0.03 : 0)),
  });
  // Approaching first corner: target and direction stay tied to the first.
  const before = solo.update(track, line, { index: 5, s: 0 }, 25, profile);
  assert.ok(before);
  assert.ok(Math.abs(before.targetKmh - 108) < 0.2);
  assert.equal(before.direction, 1);
  assert.ok(Math.abs(before.distance - (96 - 15)) < 1e-6);
  const closer = solo.update(track, line, { index: 31, s: 0.9 }, 25, profile);
  assert.ok(closer);
  assert.ok(Math.abs(closer.targetKmh - 108) < 0.2);
  assert.equal(closer.direction, 1);
  assert.ok(closer.distance > 0 && closer.distance < 1);
  // Once the first apex is reached, advice moves to the second corner.
  const after = solo.update(track, line, { index: 32, s: 0 }, 25, profile);
  assert.ok(after);
  assert.ok(Math.abs(after.targetKmh - 72) < 0.2);
  assert.equal(after.direction, -1);
  assert.ok(Math.abs(after.distance - 48) < 1e-6);
});

test('ripple minima do not steal the first corner or flip to a distant opposite turn', () => {
  const { solo } = setup();
  const track = openTrack(80);
  const ripple = [
    30.0, 30.97, 31.828, 32.166, 32.155, 32.071, 31.978, 31.945,
    32.006, 32.103, 32.168, 32.147, 32.059, 31.970, 31.949,
  ];
  const valley = 20;
  const rippleEnd = valley + ripple.length - 1;
  const limit = i => {
    if (i < valley) return 60 - i * 1.5; // descends to 31.5 at i=19
    if (i <= rippleEnd) return ripple[i - valley]; // starts at 30.0 at i=20
    if (i <= rippleEnd + 3) return Math.min(60, 33.5 + (i - rippleEnd - 1) * 12);
    if (i <= 48) return 60;
    if (i <= 56) return 60 - (i - 48) * 5; // distant opposite valley 20 at i=56
    if (i <= 66) return 20 + (i - 56) * 4;
    return 60;
  };
  const line = openLine({
    n: 80,
    limit,
    curvature: i => (i >= valley - 1 && i <= valley + 1 ? -0.02 : (i >= 55 && i <= 57 ? 0.03 : 0)),
  });
  let previous = null;
  for (let index = 2; index <= valley - 1; index++) {
    const advice = solo.update(track, line, { index, s: 0.4 }, 25, profile);
    assert.ok(advice, `advice at station ${index}`);
    assert.ok(Math.abs(advice.targetKmh - 108) < 0.2, `first corner kept at station ${index}`);
    assert.equal(advice.direction, -1, `left direction kept at station ${index}`);
    if (previous) {
      assert.ok(previous.distance > 3 - 1e-6, 'adjacent sweep keeps the corner ahead');
      assert.ok(Math.abs(previous.distance - advice.distance - 3) < 1e-6);
    } else {
      assert.ok(Math.abs(advice.distance - 52.8) < 1e-6);
    }
    previous = advice;
  }
  const afterValley = solo.update(track, line, { index: valley, s: 0 }, 25, profile);
  assert.ok(afterValley);
  assert.ok(Math.abs(afterValley.targetKmh - 72) < 0.2);
  assert.equal(afterValley.direction, 1);
  assert.ok(Math.abs(afterValley.distance - 108) < 1e-6);
});

test('top-speed unconstrained limits do not create targets; target is capped', () => {
  const { solo } = setup();
  const track = openTrack(120);
  const fastLine = openLine({ n: 120, limit: () => 60 });
  assert.equal(solo.update(track, fastLine, { index: 5, s: 0 }, VMAX, profile), null);
  assert.equal(solo.update(track, fastLine, { index: 5, s: 0 }, 10, profile), null);

  const valleyLine = openLine({
    n: 140,
    limit: i => (i >= 30 && i <= 50 ? 12 : 60),
  });
  const lowCap = { topSpeedKmh: 75, brakeForce: 10 }; // 20.83 m/s
  const capped = solo.update(track, valleyLine, { index: 10, s: 0 }, 18, lowCap);
  assert.ok(capped);
  assert.ok(capped.targetKmh <= lowCap.topSpeedKmh);
  assert.ok(Math.abs(capped.targetKmh - 43.2) < 0.2);

  // A valley whose limit is above the car's cap is not a limiting target.
  const aboveCap = openLine({ n: 140, limit: i => (i >= 30 && i <= 50 ? 30 : 60) });
  assert.equal(solo.update(track, aboveCap, { index: 10, s: 0 }, 18, lowCap), null);
});

test('open track cuts off geometry and advice at finishIndex-2', () => {
  const { solo, mesh } = setup();
  const n = 100;
  const finishIndex = 99;
  const cutoffX = (finishIndex - 2) * 3;
  const track = openTrack(n, finishIndex);
  const line = openLine({ n, limit: () => 60 });

  assert.equal(solo.update(track, line, { index: 85, s: 0 }, 30, profile), null);
  const chevrons = readChevrons(mesh);
  assert.ok(chevrons.length > 0);
  const maxX = Math.max(...chevrons.map(c => c.center.x));
  assert.ok(maxX <= cutoffX + 1e-6);
  assert.ok(chevrons.some(c => Math.abs(c.center.x - cutoffX) < 1e-6));
  assert.ok(!chevrons.some(c => c.center.x > cutoffX + 1e-6));

  solo.update(track, line, { index: 97, s: 0.5 }, 30, profile);
  assert.equal(mesh.visible, false);
  assert.equal(mesh.geometry.drawRange.count, 0);
  assert.equal(solo.update(track, line, { index: 98, s: 0 }, 30, profile), null);

  const shortFinish = 40;
  solo.update(openTrack(n, shortFinish), line, { index: 30, s: 0 }, 30, profile);
  const shortCutoff = (shortFinish - 2) * 3;
  const shortChevrons = readChevrons(mesh);
  assert.ok(shortChevrons.length > 0);
  assert.ok(Math.max(...shortChevrons.map(c => c.center.x)) <= shortCutoff + 1e-6);

  // A descending limit cut off by the open course end is not a target.
  const falling = openLine({ n, limit: i => Math.max(10, 50 - i * 0.4) });
  assert.equal(solo.update(openTrack(n, finishIndex), falling, { index: 80, s: 0 }, 30, profile), null);
});

test('closed track wraps the seam seamlessly with a stable fixed grid', () => {
  const { solo, mesh } = setup();
  const line = circleLine({ n: 60, radius: 30 });
  const track = { closed: true };
  const total = 2 * Math.PI * 30;
  const K = Math.round(total / 3);
  const spacing = total / K;

  assert.equal(solo.update(track, line, { index: 59, s: 0.2 }, 30, profile), null);
  const chevrons = readChevrons(mesh);
  assert.ok(chevrons.length > 40);
  // Five-metre start skips the wrap station at ~2.5m; first readable is the
  // next fixed station at arc spacing (wrapped seam) about 5.5m ahead.
  const firstAngle = spacing / 30;
  assert.ok(Math.abs(chevrons[0].center.x - 30 * Math.cos(firstAngle)) < 0.05);
  assert.ok(Math.abs(chevrons[0].center.z - 30 * Math.sin(firstAngle)) < 0.05);
  assert.ok(chevrons[0].a > 0.99);
  for (let i = 1; i < chevrons.length; i++) {
    const a = chevrons[i - 1].center, b = chevrons[i].center;
    const chord = Math.hypot(b.x - a.x, b.z - a.z);
    assert.ok(chord > spacing * 0.85 && chord <= spacing + 1e-3, `seam spacing ${chord}`);
  }
  for (const c of chevrons) {
    assert.ok(Math.abs(Math.hypot(c.center.x, c.center.z) - 30) < 0.06);
  }
  const startPositions = chevrons.map(c => c.center);
  solo.update(track, line, { index: 0, s: 0.1 }, 30, profile);
  const nextPositions = readChevrons(mesh).map(c => c.center);
  assert.ok(nextPositions.length > 40);
  for (const p of nextPositions.slice(0, 40)) {
    assert.ok(startPositions.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 1e-3));
  }
});

test('road heights follow heightAt on banked circuits and interpolate on passes', () => {
  {
    const { solo, mesh } = setup();
    const line = openLine({ n: 80, offset: 1.5, height: () => 0 });
    const calls = [];
    const track = openTrack(80);
    track.heightAt = (x, z, near) => {
      calls.push({ x, z, index: near.index, lateral: near.lateral });
      return 7 + x * 0.02 + z * 0.03;
    };
    solo.update(track, line, { index: 10, s: 0 }, 25, profile);
    const pos = mesh.geometry.getAttribute('position');
    const count = mesh.geometry.drawRange.count / 24;
    assert.ok(count > 0);
    assert.equal(calls.length, count * 16);
    for (const call of calls) {
      assert.ok(Number.isInteger(call.index) && call.index >= 0);
      assert.ok(call.lateral > 0.4 && call.lateral < 2.6, `lateral ${call.lateral}`);
    }
    for (let c = 0; c < count; c++) {
      for (let v = 0; v < 16; v++) {
        const bi = c * 16 + v;
        const x = pos.getX(bi), y = pos.getY(bi), z = pos.getZ(bi);
        const lift = v < 8 ? 0.045 : 0.057;
        assert.ok(Math.abs(y - (7 + x * 0.02 + z * 0.03 + lift)) < 1e-4);
      }
    }
  }
  {
    const { solo, mesh } = setup();
    const flat = openLine({ n: 80, height: () => 50 });
    const track = openTrack(80);
    solo.update(track, flat, { index: 10, s: 0 }, 25, profile);
    const pos = mesh.geometry.getAttribute('position');
    for (let v = 0; v < 16; v++) {
      const expected = 50 + (v < 8 ? 0.045 : 0.057);
      assert.ok(Math.abs(pos.getY(v) - expected) < 1e-4);
    }
    const sloped = openLine({ n: 80, height: (i, start) => 0.1 * start });
    solo.update(track, sloped, { index: 10, s: 0 }, 25, profile);
    const chevrons = readChevrons(mesh);
    const dy = chevrons[1].center.y - chevrons[0].center.y;
    assert.ok(dy > 0.25 && dy < 0.35, `pass slope ${dy}`);
  }
});

test('hide/reuse, track switches, single mesh, and no input mutation', () => {
  const { scene, solo, mesh } = setup();
  const line = openLine({ n: 80, limit: () => 60 });
  const track = openTrack(80);
  const beforeLine = JSON.stringify(line);
  const beforeTrack = JSON.stringify(track);
  const geometry = mesh.geometry;

  solo.update(track, line, { index: 5, s: 0 }, 30, profile);
  assert.equal(mesh.visible, true);
  solo.hide();
  assert.equal(mesh.visible, false);
  assert.equal(geometry.drawRange.count, 0);
  assert.equal(scene.children.length, 1);

  solo.update(track, line, { index: 5, s: 0 }, 30, profile);
  assert.equal(mesh.visible, true);
  assert.ok(geometry.drawRange.count > 0);
  assert.equal(scene.children.length, 1);
  assert.equal(mesh.geometry, geometry);

  const closed = circleLine({ n: 60, radius: 30 });
  solo.update({ closed: true }, closed, { index: 0, s: 0 }, 30, profile);
  assert.equal(mesh.visible, true);
  solo.update(track, line, { index: 5, s: 0 }, 30, profile);
  assert.equal(mesh.visible, true);
  assert.equal(mesh.geometry, geometry);
  assert.equal(scene.children.length, 1);

  solo.update(openTrack(80, 40), line, { index: 39, s: 0.5 }, 30, profile);
  assert.equal(mesh.visible, false);
  solo.update(track, line, { index: 5, s: 0 }, 30, profile);
  assert.equal(mesh.visible, true);

  assert.equal(JSON.stringify(line), beforeLine, 'line entries are not mutated');
  assert.equal(JSON.stringify(track), beforeTrack, 'track is not mutated');
});
