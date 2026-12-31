// Solo racing-line guidance: fixed world-space forward chevrons and one
// consistent driving cue derived from the closest marker. Reads line/track
// supplied by the game and never mutates either.
import * as THREE from 'three';

const VIEW_DISTANCE = 160;      // metres of path shown ahead
const FADE_DISTANCE = 38;       // far-end alpha fade span
const MIN_AHEAD = 5;            // nearest readable guidance marker (m)
const NEAR_FADE = 1.2;          // near fade for arrows passing under the camera
const NEAR_FADE_START = MIN_AHEAD - NEAR_FADE;
const STRIDE = 3;               // metres between chevrons
const CHEVRON_WIDTH = 1.4;      // tail-to-tail width; outer span ~1.8 m
const CHEVRON_DEPTH = 1.2;      // forward sweep depth
const CHEVRON_THICK = 0.45;     // bright arm thickness
const CHEVRON_BORDER = 0.11;    // dark outline thickness
const BASE_LIFT = 0.045;        // metres above sampled road surface
const COLOR_LIFT = 0.012;       // bright layer above dark outline
const PREVIEW_TIME = 0.25;      // reaction preview ahead of each marker (s)
const GREEN_RATIO = 0.92;       // green below 92% of marker target
const RISE = 0.4;               // m/s confirmed rise on both sides of a minimum
const ADVICE_DISTANCE = 400;    // lookahead bound to confirm valleys (m)
const MAX_CHEVRONS = 64;
const VERTS_PER_CHEVRON = 16;
const INDICES_PER_CHEVRON = 24;

const EDGE_COLOR = [0.025, 0.035, 0.03];
// Linear-space vertex colours chosen to render saturated after sRGB output.
const LEVEL_COLORS = [
  [0.05, 0.66, 0.18],   // green
  [1.0, 0.30, 0.01],    // deep amber
  [0.88, 0.012, 0.010], // strong red
];
const ACTIONS = ['go', 'lift', 'brake'];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

function cutoffIndex(track, n) {
  if (track.closed) return n - 1;
  const finish = Number.isFinite(track.finishIndex) ? track.finishIndex : n - 1;
  return Math.max(0, Math.min(n - 1, finish) - 2);
}

// One rule for marker colour and the advice action.
function levelForLimit(minLimit, speed, vmax) {
  if (minLimit >= vmax - 1e-3) return 0; // unconstrained top cap
  const target = minLimit < vmax ? minLimit : vmax;
  if (!(target > 1e-6)) return 2;
  const ratio = speed / target;
  if (ratio < GREEN_RATIO) return 0;
  if (ratio <= 1) return 1;
  return 2;
}

// Minimum p.limit from the marker station through a short forward preview
// (inclusive of the marker itself). Relies on p.limit already containing the
// planned braking projection; no extra braking-distance subtraction here.
function previewLimit(line, closed, cutoff, n, seg, u, previewDist) {
  const p0 = line[seg];
  let next = closed ? (seg + 1) % n : seg + 1;
  if (!closed && next > cutoff) next = seg;
  if (next === seg) return p0.limit;
  const p1 = line[next];
  let minLimit = p0.limit + (p1.limit - p0.limit) * u;
  let remaining = previewDist;
  if (!(remaining > 1e-6)) return minLimit;
  let segIdx = seg;
  let frac = u;
  let steps = 0;
  // Walk each clipped segment from the current fraction, taking the minimum
  // of its interpolated limits; stop at the preview distance, open cutoff, or
  // one full closed loop.
  while (steps < n && remaining > 1e-6) {
    const cur = line[segIdx];
    if (!closed && segIdx >= cutoff) break;
    const nxt = closed ? (segIdx + 1) % n : segIdx + 1;
    if (nxt === segIdx) break;
    const len = cur.len;
    if (!(len > 0)) break;
    const avail = (1 - frac) * len;
    const take = remaining < avail ? remaining : avail;
    const endFrac = frac + take / len;
    const l = cur.limit + (line[nxt].limit - cur.limit) * endFrac;
    if (l < minLimit) minLimit = l;
    remaining -= take;
    if (take < avail - 1e-9) break;
    segIdx = nxt;
    frac = 0;
    steps++;
  }
  return minLimit;
}

function directionFor(track, p, index) {
  if (index === track.jumpIndex || (track.ramps && track.ramps.includes(index))) return 0;
  if (p.curvature > 1e-4) return 1;
  if (p.curvature < -1e-4) return -1;
  return 0;
}

export function createSoloLine(scene) {
  const capacity = MAX_CHEVRONS;
  const positions = new Float32Array(capacity * VERTS_PER_CHEVRON * 3);
  const colors = new Float32Array(capacity * VERTS_PER_CHEVRON * 4);
  const indices = new Uint16Array(capacity * INDICES_PER_CHEVRON);
  for (let c = 0; c < capacity; c++) {
    for (let q = 0; q < 4; q++) {
      const base = c * VERTS_PER_CHEVRON + q * 4;
      const o = c * INDICES_PER_CHEVRON + q * 6;
      indices[o] = base; indices[o + 1] = base + 1; indices[o + 2] = base + 2;
      indices[o + 3] = base + 2; indices[o + 4] = base + 1; indices[o + 5] = base + 3;
    }
  }

  const geometry = new THREE.BufferGeometry();
  const positionAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const colorAttr = new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('color', colorAttr);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setDrawRange(0, 0);

  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  material.forceSinglePass = true;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'solo-line';
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.visible = false;
  if (scene?.add) scene.add(mesh);

  // Reused scratch for marker sampling and height queries.
  const sample = {
    x: 0, z: 0, fx: 1, fz: 0, rx: 0, rz: 1,
    offset: 0, height: 0, slope: 0, seg: 0, u: 0,
  };
  const heightQuery = { index: 0, lateral: 0 };
  let heightEnabled = false;

  function sampleLine(line, closed, total, start) {
    const n = line.length;
    let s = closed ? ((start % total) + total) % total : clamp(start, 0, total);
    let lo = 0, hi = n - 1, i = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (line[mid].start <= s + 1e-9) { i = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    const p = line[i];
    const j = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
    const q = line[j];
    const len = p.len;
    const u = len > 0 ? clamp((s - p.start) / len, 0, 1) : 0;

    let fx = p.fx + (q.fx - p.fx) * u;
    let fz = p.fz + (q.fz - p.fz) * u;
    const fl = Math.hypot(fx, fz) || 1;
    fx /= fl; fz /= fl;
    const hp = p.height;

    sample.x = p.x + (q.x - p.x) * u;
    sample.z = p.z + (q.z - p.z) * u;
    sample.fx = fx; sample.fz = fz;
    sample.rx = -fz; sample.rz = fx;
    sample.offset = p.offset + (q.offset - p.offset) * u;
    sample.height = hp + (q.height - hp) * u;
    sample.slope = len > 0 ? (q.height - hp) / len : 0;
    sample.seg = i; sample.u = u;
  }

  function writeVertex(index, track, lx, lf, r, g, b, alpha, lift) {
    const wx = sample.x + sample.rx * lx + sample.fx * lf;
    const wz = sample.z + sample.rz * lx + sample.fz * lf;
    let wy;
    if (heightEnabled) {
      heightQuery.index = sample.seg;
      heightQuery.lateral = sample.offset + lx;
      const h = track.heightAt(wx, wz, heightQuery);
      wy = Number.isFinite(h) ? h : sample.height + sample.slope * lf;
    } else {
      wy = sample.height + sample.slope * lf;
    }
    const pi = index * 3;
    positions[pi] = wx;
    positions[pi + 1] = wy + lift;
    positions[pi + 2] = wz;
    const ci = index * 4;
    colors[ci] = r;
    colors[ci + 1] = g;
    colors[ci + 2] = b;
    colors[ci + 3] = alpha;
  }

  function writeQuad(chev, quad, track, aLat, aFwd, bLat, bFwd, halfT, color, alpha, lift) {
    const vBase = chev * VERTS_PER_CHEVRON + quad * 4;
    const dl = bLat - aLat, df = bFwd - aFwd;
    const len = Math.hypot(dl, df) || 1;
    const pl = (-df / len) * halfT, pf = (dl / len) * halfT;
    const r = color[0], g = color[1], b = color[2];
    writeVertex(vBase, track, aLat + pl, aFwd + pf, r, g, b, alpha, lift);
    writeVertex(vBase + 1, track, aLat - pl, aFwd - pf, r, g, b, alpha, lift);
    writeVertex(vBase + 2, track, bLat + pl, bFwd + pf, r, g, b, alpha, lift);
    writeVertex(vBase + 3, track, bLat - pl, bFwd - pf, r, g, b, alpha, lift);
  }

  function drawChevron(chev, track, d, level, nearAlpha) {
    const fade = smooth((VIEW_DISTANCE - d) / FADE_DISTANCE) * nearAlpha;
    const edgeAlpha = fade * 0.82;
    const brightAlpha = fade;
    const armHalf = CHEVRON_THICK * 0.5;
    const darkHalf = armHalf + CHEVRON_BORDER;
    const apexF = CHEVRON_DEPTH * 0.5;
    const tailF = -CHEVRON_DEPTH * 0.5;
    const color = LEVEL_COLORS[level];
    for (let arm = 0; arm < 2; arm++) {
      const side = arm === 0 ? -1 : 1;
      const aLat = 0, aFwd = apexF;
      const bLat = side * CHEVRON_WIDTH * 0.5, bFwd = tailF;
      const dl = bLat - aLat, df = bFwd - aFwd;
      const len = Math.hypot(dl, df) || 1;
      const xl = (dl / len) * CHEVRON_BORDER, xf = (df / len) * CHEVRON_BORDER;
      writeQuad(chev, arm, track,
        aLat - xl, aFwd - xf, bLat + xl, bFwd + xf,
        darkHalf, EDGE_COLOR, edgeAlpha, BASE_LIFT);
      writeQuad(chev, arm + 2, track,
        aLat, aFwd, bLat, bFwd,
        armHalf, color, brightAlpha, BASE_LIFT + COLOR_LIFT);
    }
  }

  function analyzeAhead(track, line, near, profile, vmax, firstLevel) {
    if (firstLevel < 0) return null;
    const n = line.length;
    const closed = !!track.closed;
    const cutoff = cutoffIndex(track, n);
    const i0 = closed ? ((Math.floor(near.index) % n) + n) % n
      : clamp(Math.floor(near.index), 0, n - 1);
    if (!closed && i0 > cutoff) return null;
    const sNear = clamp(near.s, 0, 1);

    // A real landmark is a fixed local minimum of the raw plan with at least
    // a RISE of higher raw limits on both sides before meeting a lower value.
    // Qualification looks only at line indices, never at the search origin.
    const isLandmark = (idx, value) => {
      if (value >= vmax - 1e-6) return false;
      const prevIdx = closed ? (idx - 1 + n) % n : idx - 1;
      const nextIdx = closed ? (idx + 1) % n : idx + 1;
      if (!closed && (idx <= 0 || idx >= cutoff)) return false;
      if (!(value < line[prevIdx].limit)) return false;
      if (!(value <= line[nextIdx].limit)) return false;
      let k = prevIdx, steps = 0, confirmed = false;
      while (steps < n) {
        const raw = line[k].limit;
        if (raw >= value + RISE - 1e-9) { confirmed = true; break; }
        if (raw < value - 1e-9) break;
        if (!closed && k === 0) break;
        k = closed ? (k - 1 + n) % n : k - 1;
        steps++;
      }
      if (!confirmed) return false;
      k = nextIdx; steps = 0; confirmed = false;
      while (steps < n) {
        const raw = line[k].limit;
        if (raw >= value + RISE - 1e-9) { confirmed = true; break; }
        if (raw < value - 1e-9) break;
        if (!closed && k === cutoff) break;
        k = closed ? (k + 1) % n : k + 1;
        steps++;
      }
      return confirmed;
    };

    let dist = (1 - sNear) * (line[i0].pathLen > 0 ? line[i0].pathLen : line[i0].len);
    const maxSteps = closed ? n - 1 : Math.max(0, cutoff - i0);
    let idx = i0;
    for (let step = 1; step <= maxSteps; step++) {
      if (dist > ADVICE_DISTANCE + 1e-6) break;
      idx = closed ? (i0 + step) % n : i0 + step;
      const p = line[idx];
      const value = p.limit;
      if (isLandmark(idx, value)) {
        const topKmh = profile.topSpeedKmh;
        const targetKmh = Math.min(topKmh, Math.round(Math.min(value, vmax) * 3.6 * 10) / 10);
        return {
          targetKmh,
          distance: dist,
          action: ACTIONS[firstLevel],
          direction: directionFor(track, p, idx),
        };
      }
      dist += p.pathLen > 0 ? p.pathLen : p.len;
    }
    return null;
  }

  function hide() {
    geometry.setDrawRange(0, 0);
    mesh.visible = false;
  }

  function update(track, line, near, speed, profile) {
    if (!track || !line || !line.length || !near) {
      hide();
      return null;
    }
    const n = line.length;
    const closed = !!track.closed;
    const vmax = profile.topSpeedKmh / 3.6;
    const speedMps = speed > 0 ? speed : 0;
    const cutoff = cutoffIndex(track, n);
    const i0 = closed ? ((Math.floor(near.index) % n) + n) % n
      : clamp(Math.floor(near.index), 0, n - 1);
    const sNear = clamp(near.s, 0, 1);
    const last = line[n - 1];
    const total = last.start + last.len;
    const sCurRaw = line[i0].start + sNear * line[i0].len;
    const sCur = closed && total > 0 ? ((sCurRaw % total) + total) % total : sCurRaw;
    const previewDist = speedMps * PREVIEW_TIME;
    heightEnabled = typeof track.heightAt === 'function';

    let count = 0;
    let firstLevel = -1;

    function placeStation(stationS, d, nearAlpha, readable) {
      if (count >= capacity) return;
      sampleLine(line, closed, total, stationS);
      const minLimit = previewLimit(line, closed, cutoff, n, sample.seg, sample.u, previewDist);
      const level = levelForLimit(minLimit, speedMps, vmax);
      if (readable && firstLevel < 0) firstLevel = level;
      drawChevron(count, track, d, level, nearAlpha);
      count++;
    }

    if (closed && total > 0) {
      const K = Math.max(1, Math.round(total / STRIDE));
      const spacing = total / K;
      const horizon = Math.min(VIEW_DISTANCE, Math.max(0, total - spacing * 0.5));
      let k = Math.floor(sCur / spacing) + 1;
      let d = k * spacing - sCur;
      let skipped = 0;
      while (d <= MIN_AHEAD + 1e-9 && skipped < K) {
        k++; d = k * spacing - sCur; skipped++;
      }
      const kRead = k;
      let steps = 0;
      while (count < capacity && steps < K && d <= horizon + 1e-6) {
        if (d > MIN_AHEAD + 1e-9) placeStation(k * spacing, d, 1, true);
        k++; d = k * spacing - sCur; steps++;
      }
      // Arrows just below the readable window fade out instead of popping.
      let kNear = kRead - 1;
      let dNear = kNear * spacing - sCur;
      let fadeSteps = 0;
      while (count < capacity && fadeSteps < K && dNear > NEAR_FADE_START) {
        if (dNear <= MIN_AHEAD + 1e-9 && dNear <= horizon + 1e-6) {
          const nearAlpha = smooth((dNear - NEAR_FADE_START) / NEAR_FADE);
          placeStation(kNear * spacing, dNear, nearAlpha, false);
        }
        kNear--; dNear = kNear * spacing - sCur; fadeSteps++;
      }
    } else if (!closed && i0 <= cutoff) {
      const cutoffStation = line[cutoff].start;
      const horizon = Math.min(VIEW_DISTANCE, Math.max(0, cutoffStation - sCur));
      let k = Math.floor((sCur + MIN_AHEAD) / STRIDE);
      if (k * STRIDE <= sCur + MIN_AHEAD) k++;
      if (k < 0) k = 0;
      const kRead = k;
      while (count < capacity) {
        const stationS = k * STRIDE;
        if (stationS > cutoffStation + 1e-6) break;
        const d = stationS - sCur;
        if (d > horizon + 1e-6 || d > VIEW_DISTANCE + 1e-6) break;
        if (d > MIN_AHEAD) placeStation(stationS, d, 1, true);
        k++;
      }
      // Arrows just below the readable window fade out instead of popping.
      let kNear = kRead - 1;
      while (count < capacity && kNear >= 0) {
        const stationS = kNear * STRIDE;
        const d = stationS - sCur;
        if (d <= NEAR_FADE_START) break;
        if (d <= MIN_AHEAD + 1e-9 && stationS <= cutoffStation + 1e-6 && d <= horizon + 1e-6) {
          const nearAlpha = smooth((d - NEAR_FADE_START) / NEAR_FADE);
          placeStation(stationS, d, nearAlpha, false);
        }
        kNear--;
      }
    }

    if (count > 0) {
      positionAttr.needsUpdate = true;
      colorAttr.needsUpdate = true;
      geometry.setDrawRange(0, count * INDICES_PER_CHEVRON);
      mesh.visible = true;
    } else {
      geometry.setDrawRange(0, 0);
      mesh.visible = false;
    }

    return analyzeAhead(track, line, near, profile, vmax, firstLevel);
  }

  return { hide, update };
}
