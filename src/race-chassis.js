// Mass-normalised chassis model for Motor Club (comfyRV-d87).
// Units are SI per unit mass: metres, seconds, m/s^2. Wheel order is
// FL FR RL RR. The four road heights are sampled at the contact points;
// only their common slope/bank is removed, leaving twist travel at each
// corner. Heave, roll and pitch are separate damped spring modes driven by
// the last delivered accelerations, so the body does not follow road grade.
// No presentation or engine imports: rules stay pure and headless.
//
// State (mutated and returned by stepChassis):
//   loads[4]       effective wheel normal loads, m/s^2, non-negative, sum =
//                  max(0, support + downforce) while grounded
//   compression[4] physical suspension compression in metres, positive up
//                  (bump direction), bounded by setup.travel
//   roll, pitch    radians relative to the road plane; +roll is right side
//                  down (negative ay), +pitch is nose up (positive ax)
//   heave          metres, body offset relative to the road plane including
//                  tune.ride; lags road steps and sags below ride under aero
//   downforce      m/s^2 total aerodynamic vertical load

const G = 9.81;
const AERO_REF_SPEED = 200 / 3.6;

const clamp = (value, low, high) => value < low ? low : value > high ? high : value;
const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
const zeros = () => [0, 0, 0, 0];

// Clamp negative entries away and restore the requested total without
// changing the relative distribution of the remaining loaded wheels.
function distribute(weights, total, fallback) {
  if (!(total > 1e-9)) return zeros();
  const positive = weights.map(weight => Math.max(0, finite(weight, 0)));
  let sum = positive.reduce((acc, weight) => acc + weight, 0);
  if (!(sum > 1e-9)) {
    const base = fallback.map(weight => Math.max(0, weight));
    sum = base.reduce((acc, weight) => acc + weight, 0) || 1;
    return base.map(weight => total * weight / sum);
  }
  return positive.map(weight => total * weight / sum);
}

export function createChassis() {
  return {
    loads: zeros(),
    compression: zeros(),
    roll: 0,
    pitch: 0,
    heave: 0,
    downforce: 0,
    heaveVel: 0,
    rollVel: 0,
    pitchVel: 0,
    _initialized: false,
    _loadInit: false,
    _prevMean: 0,
  };
}

export function stepChassis(state, setup, frame = {}) {
  if (!state) state = createChassis();
  if (!Array.isArray(state.loads)) state.loads = zeros();
  if (!Array.isArray(state.compression)) state.compression = zeros();

  const dt = clamp(finite(frame.dt, 1 / 120), 1e-5, 0.1);
  const P = setup?.P || setup || {};
  const tune = setup?.tune || {};
  const bars = Math.max(finite(tune.bars, 1), 1e-3);

  const frontAxle = Math.max(finite(P.frontAxle, 1.2), 0.1);
  const rearAxle = Math.max(finite(P.rearAxle, 1.4), 0.1);
  const wheelbase = frontAxle + rearAxle > 0.2 ? frontAxle + rearAxle : Math.max(finite(P.wheelbase, 2.6), 0.2);
  const baseCgHeight = Math.max(finite(P.cgHeight, 0.36), 0.05);
  const halfTrack = Math.max(finite(setup?.halfTrack, 0.72), 0.1);
  const travel = clamp(finite(setup?.travel, 0.06), 0.005, 0.5);
  const frequency = clamp(finite(setup?.frequency, 2.5), 0.5, 8);
  // setup.frequency is the roll frequency and includes sqrt(bars). The
  // vertical spring mode is independent of anti-roll bars: frequency/sqrt(bars).
  const rollOmega = 2 * Math.PI * frequency;
  const verticalOmega = rollOmega / Math.sqrt(bars);
  const rollGradient = Math.max(finite(setup?.rollGradient, 1), 0) * Math.PI / 180;
  // rollGradient is already divided by bars; restore the bar-free base for
  // pitch so anti-roll bars do not change common-mode pitch.
  const pitchGradient = rollGradient * bars * clamp(wheelbase / (4 * halfTrack), 0.5, 1.5);
  const frontShare = clamp(rearAxle / wheelbase, 0.05, 0.95);
  const shares = [frontShare / 2, frontShare / 2, (1 - frontShare) / 2, (1 - frontShare) / 2];

  const balance = clamp(finite(setup?.balance, finite(tune.balance, 0.5)), 0, 1);
  const ride = finite(tune.ride, 0);
  // Ride height offset raises the centre of gravity as well as the body.
  const cgHeight = Math.max(baseCgHeight + ride, 0.05);
  const bump = clamp(finite(tune.bump, 1), 0.2, 3);
  const rebound = clamp(finite(tune.rebound, 1), 0.2, 3);
  const frontAero = Math.max(finite(tune.frontAero, 0), 0);
  const rearAero = Math.max(finite(tune.rearAero, 0), 0);

  const heights = frame.heights || [];
  const h = [0, 1, 2, 3].map(index => finite(heights[index], 0));
  const x = [frontAxle, frontAxle, -rearAxle, -rearAxle];
  const y = [-halfTrack, halfTrack, -halfTrack, halfTrack];

  // Fit a plane through the four contacts' centroid and remove its slope
  // and bank. The remaining residual is per-corner twist travel.
  const mean = (h[0] + h[1] + h[2] + h[3]) / 4;
  const frontAvg = (h[0] + h[1]) / 2;
  const rearAvg = (h[2] + h[3]) / 2;
  const leftAvg = (h[0] + h[2]) / 2;
  const rightAvg = (h[1] + h[3]) / 2;
  const slopeX = (frontAvg - rearAvg) / wheelbase;
  const slopeY = (rightAvg - leftAvg) / (2 * halfTrack);
  const centroidX = (frontAxle - rearAxle) / 2;
  const residual = h.map((height, index) =>
    height - (mean + slopeX * (x[index] - centroidX) + slopeY * y[index]));

  const airborne = !!frame.airborne;
  const impact = clamp(finite(frame.impact, 0), 0, 12);
  const vLong = finite(frame.vLong, 0);
  const vLat = finite(frame.vLat, 0);
  const ax = finite(frame.ax, 0);
  const ay = finite(frame.ay, 0);
  const support = finite(frame.support, G);

  // Common elevation change beyond what forward/lateral travel over the
  // fitted plane explains is a road step. The body keeps its world height
  // for that instant, so relative heave drops and all four suspensions
  // momentarily compress; the spring then carries the body up to the new
  // plane. No residual flat-ground offset survives.
  const firstFrame = !state._initialized;
  if (firstFrame) {
    state._initialized = true;
    state.heave = ride;
    state.heaveVel = 0;
    state.roll = 0;
    state.pitch = 0;
    state.rollVel = 0;
    state.pitchVel = 0;
    state._loadInit = false;
  }
  let roadStep = 0;
  if (!firstFrame && !airborne) {
    const expected = (vLong * slopeX + vLat * slopeY) * dt;
    roadStep = clamp((mean - state._prevMean) - expected, -travel * 1.5, travel * 1.5);
  }
  state._prevMean = mean;

  // Aerodynamic vertical load: quadratic in forward speed only, split by
  // axle and nudged by pitch/compression. Zero at rest, reverse and sideways.
  let downforce = 0;
  let downforceFront = 0;
  let downforceRear = 0;
  if (!airborne) {
    const aeroSum = frontAero + rearAero;
    const forward = Math.max(vLong, 0);
    const q = (forward * forward) / (AERO_REF_SPEED * AERO_REF_SPEED);
    if (aeroSum > 0 && q > 0) {
      const compression = state.compression || zeros();
      const meanCompression = (compression[0] + compression[1] + compression[2] + compression[3]) / 4;
      const ratio = clamp(meanCompression / travel, 0, 1.5);
      const groundEffect = 1 + 0.1 * Math.min(ratio, 1);
      const baseShare = frontAero / aeroSum;
      const pitchShift = clamp(state.pitch / 0.035, -1, 1) * -0.12;
      const aeroFrontShare = clamp(baseShare + pitchShift, 0.05, 0.95);
      downforce = q * aeroSum * G * groundEffect;
      downforceFront = downforce * aeroFrontShare;
      downforceRear = downforce - downforceFront;
    }
  }
  state.downforce = downforce;

  // Static sag and aero squat share one reference: at rest heave is ride
  // and compression is baseSag; downforce lowers heave and adds compression
  // by the same deflection once, never twice.
  const baseSag = clamp(G / (verticalOmega * verticalOmega), 0.006, travel * 0.4);
  const aeroSquat = airborne ? 0 : Math.min(downforce * baseSag / G, travel * 0.6);
  const heaveTarget = -aeroSquat;

  // Body modes. Critical-ish damping by default, bump/rebound scale the
  // compression and extension halves. Substep at 120 Hz for deterministic
  // behaviour at lower frame rates.
  if (impact > 0 && !airborne) {
    state.heaveVel = clamp(state.heaveVel - impact * 0.8, -8, 8);
  }
  const rollTarget = airborne ? 0 : clamp(-(ay / G) * rollGradient, -0.22, 0.22);
  const pitchTarget = airborne ? 0 : clamp((ax / G) * pitchGradient, -0.16, 0.16);
  let zd = clamp(finite(state.heave - ride, 0) - roadStep, -travel * 1.6, travel * 1.6);
  let heaveVel = finite(state.heaveVel, 0);
  let roll = finite(state.roll, 0);
  let rollVel = finite(state.rollVel, 0);
  let pitch = finite(state.pitch, 0);
  let pitchVel = finite(state.pitchVel, 0);
  const substeps = Math.max(1, Math.ceil(dt / (1 / 120)));
  const sub = dt / substeps;
  for (let step = 0; step < substeps; step++) {
    const heaveZeta = clamp(0.9 * (heaveVel < 0 ? bump : rebound), 0.15, 2.2);
    const heaveAccel = verticalOmega * verticalOmega * (heaveTarget - zd) - 2 * heaveZeta * verticalOmega * heaveVel;
    heaveVel = clamp(heaveVel + heaveAccel * sub, -8, 8);
    zd += heaveVel * sub;
    if (zd < -travel * 1.6) { zd = -travel * 1.6; if (heaveVel < 0) heaveVel = 0; }
    if (zd > travel * 1.6) { zd = travel * 1.6; if (heaveVel > 0) heaveVel = 0; }

    const rollZeta = clamp(0.88 * (rollVel * roll > 0 ? bump : rebound), 0.15, 2.2);
    const rollAccel = rollOmega * rollOmega * (rollTarget - roll) - 2 * rollZeta * rollOmega * rollVel;
    rollVel = clamp(rollVel + rollAccel * sub, -12, 12);
    roll += rollVel * sub;
    if (roll > 0.25) { roll = 0.25; if (rollVel > 0) rollVel = 0; }
    if (roll < -0.25) { roll = -0.25; if (rollVel < 0) rollVel = 0; }

    const pitchZeta = clamp(0.9 * (pitchVel * pitch > 0 ? bump : rebound), 0.15, 2.2);
    const pitchAccel = verticalOmega * verticalOmega * (pitchTarget - pitch) - 2 * pitchZeta * verticalOmega * pitchVel;
    pitchVel = clamp(pitchVel + pitchAccel * sub, -12, 12);
    pitch += pitchVel * sub;
    if (pitch > 0.2) { pitch = 0.2; if (pitchVel > 0) pitchVel = 0; }
    if (pitch < -0.2) { pitch = -0.2; if (pitchVel < 0) pitchVel = 0; }
  }
  state.heave = ride + zd;
  state.heaveVel = heaveVel;
  state.roll = roll;
  state.rollVel = rollVel;
  state.pitch = pitch;
  state.pitchVel = pitchVel;

  if (airborne) {
    state.loads = zeros();
    state.downforce = 0;
    state.compression = state.compression.map(compression =>
      clamp(finite(compression, 0) - travel * 10 * dt, 0, travel));
    state._loadInit = false;
    return state;
  }

  // Conservation: support and downforce enter once. Support scales static
  // sag (crest unloading, dip loading); downforce is already carried by the
  // heave mode's aero squat, so it is not added to compression a second time.
  const total = Math.max(0, support + downforce);
  const supportScale = clamp(support / G, 0, 1.5);

  const rawCompression = residual.map((r, index) => {
    const bodyCorner = zd - roll * y[index] + pitch * x[index];
    return baseSag * supportScale + r - bodyCorner;
  });
  state.compression = rawCompression.map(compression => clamp(compression, 0, travel));

  // Static distribution plus aerodynamic split, then longitudinal and
  // lateral transfer. Positive ax moves load to the rear, positive ay to
  // the left (outside of a right-hand turn). Balance sets the front share
  // of lateral transfer; bars/spring already shape setup.rollGradient.
  const base = [
    support * shares[0] + downforceFront / 2,
    support * shares[1] + downforceFront / 2,
    support * shares[2] + downforceRear / 2,
    support * shares[3] + downforceRear / 2,
  ];
  const longitudinal = ax * cgHeight / wheelbase;
  base[0] -= longitudinal / 2;
  base[1] -= longitudinal / 2;
  base[2] += longitudinal / 2;
  base[3] += longitudinal / 2;
  const lateral = ay * cgHeight / halfTrack;
  const frontLateral = balance * lateral;
  const rearLateral = (1 - balance) * lateral;
  base[0] += frontLateral / 2;
  base[1] -= frontLateral / 2;
  base[2] += rearLateral / 2;
  base[3] -= rearLateral / 2;

  // Individual contact travel changes wheel spring load while conserving
  // total load. Clamp residual and bump-stop overflow so big hits stay bounded.
  const twist = residual.map((r, index) => {
    const extra = clamp(rawCompression[index] - travel, 0, travel);
    return rollOmega * rollOmega * shares[index] * (clamp(r, -travel, travel) + extra * 1.5);
  });
  const twistMean = (twist[0] + twist[1] + twist[2] + twist[3]) / 4;
  for (let index = 0; index < 4; index++) {
    base[index] += twist[index] - twistMean;
    if (rawCompression[index] <= 0) base[index] = 0;
  }
  const target = distribute(base, total, shares);

  // Load changes settle over a short suspension time constant instead of
  // snapping instantaneously; the total is always restored.
  if (!state._loadInit) {
    state.loads = target.slice();
    state._loadInit = true;
  } else {
    const tau = clamp(0.55 / rollOmega, 0.012, 0.06);
    const alpha = 1 - Math.exp(-dt / tau);
    const smoothed = state.loads.map((load, index) =>
      Math.max(0, finite(load, 0)) + (target[index] - Math.max(0, finite(load, 0))) * alpha);
    state.loads = distribute(smoothed, total, shares);
  }
  return state;
}
