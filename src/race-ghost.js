// Best-lap ghost sampling, validation and playback. Ghosts ride in the same
// lap record as the time that set them, so a ghost never outlives a slower
// setup's best lap. Samples are kept compact: [t, x, y, z, heading, progress].
export const GHOST_VERSION = 1;
export const GHOST_HZ = 12;
export const GHOST_STRIDE = 6;
const MAX_POINTS = 7200;
const MAX_TIME = 1800;

const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const wrapHeading = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

export function createGhostRecorder(hz = GHOST_HZ) {
  const interval = 1 / Math.max(1, Number(hz) || GHOST_HZ);
  let pts = [];
  let lastT = -Infinity;
  let last = null;
  let truncated = false;

  function reset() {
    pts = [];
    lastT = -Infinity;
    last = null;
    truncated = false;
  }

  function sample(t, x, y, z, heading, progress, force = false) {
    if (truncated || !Number.isFinite(t) || t < 0) return false;
    if (![x, y, z, heading, progress].every(Number.isFinite)) return false;
    if (t < lastT) return false;
    if (!force && pts.length && t - lastT < interval - 1e-4) return false;
    if (pts.length && t - lastT < 1e-4) {
      if (force) {
        pts[pts.length - GHOST_STRIDE] = round(t, 3);
        pts[pts.length - GHOST_STRIDE + 1] = round(x, 2);
        pts[pts.length - GHOST_STRIDE + 2] = round(y, 2);
        pts[pts.length - GHOST_STRIDE + 3] = round(z, 2);
        pts[pts.length - GHOST_STRIDE + 4] = round(wrapHeading(heading), 3);
        pts[pts.length - GHOST_STRIDE + 5] = round(progress, 4);
        last = { t, x, y, z, heading, progress };
      }
      return true;
    }
    if (pts.length / GHOST_STRIDE >= MAX_POINTS || t > MAX_TIME) {
      truncated = true;
      return false;
    }
    const point = [
      round(t, 3), round(x, 2), round(y, 2), round(z, 2),
      round(wrapHeading(heading), 3), round(progress, 4),
    ];
    pts.push(...point);
    lastT = t;
    last = { t, x, y, z, heading, progress };
    return true;
  }

  function finish(time, pose) {
    if (truncated) return null;
    const t = Number.isFinite(time) ? time : last?.t;
    if (pose && Number.isFinite(t)) {
      sample(t, pose.x, pose.y, pose.z, pose.heading, pose.progress ?? last?.progress ?? 0, true);
    }
    if (pts.length / GHOST_STRIDE < 2) return null;
    return { v: GHOST_VERSION, hz, pts };
  }

  return {
    reset, sample, finish,
    get empty() { return pts.length === 0; },
    get truncated() { return truncated; },
  };
}

export function sanitizeGhost(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.pts)) return null;
  const source = raw.pts;
  const limit = Math.min(source.length, MAX_POINTS * GHOST_STRIDE);
  const pts = [];
  let lastT = -Infinity;
  for (let i = 0; i + GHOST_STRIDE <= limit; i += GHOST_STRIDE) {
    const t = Number(source[i]);
    const x = Number(source[i + 1]);
    const y = Number(source[i + 2]);
    const z = Number(source[i + 3]);
    const heading = Number(source[i + 4]);
    const progress = Number(source[i + 5]);
    if (![t, x, y, z, heading, progress].every(Number.isFinite)) return null;
    if (t < 0 || t > MAX_TIME || t <= lastT) continue;
    pts.push(round(t, 3), round(x, 2), round(y, 2), round(z, 2),
      round(wrapHeading(heading), 3), round(progress, 4));
    lastT = t;
  }
  if (pts.length / GHOST_STRIDE < 2) return null;
  const hz = Number.isFinite(raw.hz) && raw.hz > 0 ? raw.hz : GHOST_HZ;
  return { v: GHOST_VERSION, hz, pts };
}

export function ghostEndTime(ghost) {
  if (!ghost || !Array.isArray(ghost.pts) || ghost.pts.length < GHOST_STRIDE) return 0;
  return ghost.pts[ghost.pts.length - GHOST_STRIDE];
}

export function sampleGhost(ghost, time) {
  if (!ghost || !Array.isArray(ghost.pts) || !Number.isFinite(time)) return null;
  const pts = ghost.pts;
  const count = Math.floor(pts.length / GHOST_STRIDE);
  if (count < 2) return null;
  const firstT = pts[0];
  const lastT = pts[(count - 1) * GHOST_STRIDE];
  const at = index => {
    const base = index * GHOST_STRIDE;
    return {
      t: pts[base], x: pts[base + 1], y: pts[base + 2], z: pts[base + 3],
      heading: pts[base + 4], progress: pts[base + 5],
    };
  };
  if (time <= firstT) return { ...at(0), finished: false };
  if (time >= lastT) return { ...at(count - 1), finished: true };
  let lo = 0, hi = count - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid * GHOST_STRIDE] <= time) lo = mid;
    else hi = mid;
  }
  const a = at(lo), b = at(hi);
  const span = b.t - a.t;
  const alpha = span > 0 ? (time - a.t) / span : 0;
  const headingDelta = wrapHeading(b.heading - a.heading);
  return {
    t: time,
    x: a.x + (b.x - a.x) * alpha,
    y: a.y + (b.y - a.y) * alpha,
    z: a.z + (b.z - a.z) * alpha,
    heading: wrapHeading(a.heading + headingDelta * alpha),
    progress: a.progress + (b.progress - a.progress) * alpha,
    finished: false,
  };
}

export function ghostTimeAtProgress(ghost, progress) {
  if (!ghost || !Array.isArray(ghost.pts) || !Number.isFinite(progress)) return null;
  const pts = ghost.pts;
  const count = Math.floor(pts.length / GHOST_STRIDE);
  if (count < 2) return null;
  const firstP = pts[5], lastP = pts[(count - 1) * GHOST_STRIDE + 5];
  if (progress <= firstP) return pts[0];
  if (progress >= lastP) return pts[(count - 1) * GHOST_STRIDE];
  let lo = 0, hi = count - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid * GHOST_STRIDE + 5] <= progress) lo = mid;
    else hi = mid;
  }
  const aT = pts[lo * GHOST_STRIDE], bT = pts[hi * GHOST_STRIDE];
  const aP = pts[lo * GHOST_STRIDE + 5], bP = pts[hi * GHOST_STRIDE + 5];
  const alpha = bP > aP ? (progress - aP) / (bP - aP) : 0;
  return aT + (bT - aT) * alpha;
}
