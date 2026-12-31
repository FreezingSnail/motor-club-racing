// Four-wheel tire, wheel-speed and driver-aid model for Motor Club
// (comfyRV-d87). Pure mass-normalised SI math: metres, seconds, m/s^2.
// Wheel order is FL FR RL RR (z - + - +), local +X forward and +z right.
// Positive steer and yaw are left; positive lateral force is right.
// No presentation, DOM, Three, imports or module-level mutable state.

const G = 9.81;
const DEG = Math.PI / 180;
const REF_LOAD = G * 0.25;
const LOW_SPEED = 3.0;          // slip-ratio and slip-angle speed floor (m/s)
const KAPPA_PEAK = 0.12;        // longitudinal slip at peak friction
const WHEEL_INERTIA = 0.017;   // mass-normalised rotational inertia per wheel
const WHEEL_SPEED_MAX = 100;    // m/s circumferential safety bound
const LSD_GAIN = 4.0;           // speed-difference coupling per lock fraction
const LSD_DT_STABILITY = 0.25;  // limits coupling so a 120 Hz step cannot alternate
const CAMBER_THRUST_SLIP = 0.6; // bounded camber-thrust slip offset per rad
const TC_SLIP_START = 0.08;
const TC_SLIP_END = 0.24;
const TC_GRIP = 0.90;
const ABS_SLIP_START = 0.105;
const ABS_SLIP_END = 0.18;
const ABS_GRIP = 1.05;

const clamp = (value, low, high) => value < low ? low : value > high ? high : value;
const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
const sign = value => value < 0 ? -1 : value > 0 ? 1 : 0;
const zeros = () => [0, 0, 0, 0];

export function createTires() {
  return {
    forward: 0,
    right: 0,
    yaw: 0,
    frontDrive: 0,
    rearDrive: 0,
    alphaFront: 0,
    alphaRear: 0,
    rearCapacity: 0,
    slips: zeros(),
    speeds: zeros(),
    usage: zeros(),
    absActive: false,
    tcActive: false,
  };
}

// Lateral/drive force curve in combined-slip space. Linear to the peak at
// q=1, then a smooth fall to the sliding plateau at q=3. Sign is applied by
// the caller from the combined slip direction.
function slipCurve(q, slideRatio) {
  if (q <= 1) return q;
  if (q >= 3) return slideRatio;
  const t = (q - 1) / 2;
  const smooth = t * t * (3 - 2 * t);
  return 1 - (1 - slideRatio) * smooth;
}

// A loaded tire gains less than an unloaded partner loses.
function loadSensitivity(load) {
  return clamp(1.08 - 0.08 * (load / REF_LOAD), 0.82, 1.12);
}

// Open differential is an even split. Lock transfers torque from the wheel
// spinning faster along the drive direction to the slower one, bounded so a
// wheel never reverses torque sign and the axle total is conserved. Wheel
// loads limit each tire's reaction, so a lightly loaded wheel starts to spin
// and the lock feeds its torque back to the loaded side.
function axleDrive(axlePower, left, right, lock, speeds, gain) {
  const base = axlePower / 2;
  if (!(Math.abs(axlePower) > 1e-9) || !(lock > 0)) return [base, base];
  const direction = Math.sign(axlePower);
  const difference = direction * (speeds[left] - speeds[right]);
  const limit = Math.abs(base);
  const transfer = clamp(lock * gain * difference, -limit, limit);
  return [base - direction * transfer, base + direction * transfer];
}

// Coast/engine-brake torque magnitudes on an axle. Lock shifts braking to
// the wheel turning faster along travel so speeds recouple instead of one
// wheel locking early.
function axleCoast(demand, left, right, lock, speeds, direction, gain) {
  const base = demand / 2;
  if (!(demand > 1e-9) || !(lock > 0)) return [base, base];
  const difference = direction * (speeds[left] - speeds[right]);
  const offset = clamp(lock * gain * difference, -base, base);
  return [base + offset, base - offset];
}

export function stepTires(state, setup, frame = {}) {
  const previous = state || createTires();
  const previousSpeeds = Array.isArray(previous.speeds) ? previous.speeds : zeros();
  const speeds = [0, 1, 2, 3].map(index =>
    finite(previousSpeeds[index], 0));
  const out = createTires();
  out.speeds = speeds;

  const dt = clamp(finite(frame.dt, 1 / 120), 0, 0.05);
  if (!(dt > 0)) {
    out.slips = Array.isArray(previous.slips) ? previous.slips.slice() : zeros();
    return out;
  }
  if (frame.airborne) {
    // No contact patch, no tire force or yaw moment. Keep wheel speed state
    // so a landing recouples from whatever the wheels were doing.
    return out;
  }

  const P = setup?.P || setup || {};
  const tune = setup?.tune || {};
  const aids = setup?.aids || {};

  const vLong = finite(frame.vLong, 0);
  const vLat = finite(frame.vLat, 0);
  const yawRate = finite(frame.yawRate, 0);
  const rack = finite(frame.steer, 0);
  const scalarGrip = Math.max(0, finite(frame.grip, 1));
  const wheelGrip = [0, 1, 2, 3].map(index => {
    const raw = Array.isArray(frame.wheelGrip) ? frame.wheelGrip[index] : undefined;
    return Math.max(0, finite(raw, scalarGrip));
  });
  const power = finite(frame.power, 0);
  const brakeInput = clamp(finite(frame.brake, 0), 0, 1);
  const handbrakeInput = clamp(finite(frame.handbrake, 0), 0, 1);
  const engineBrake = Math.max(0, finite(frame.engineBrake, 0));
  const drifting = !!frame.drifting;

  const frontAxle = Math.max(finite(P.frontAxle, 1.2), 0.1);
  const rearAxle = Math.max(finite(P.rearAxle, 1.4), 0.1);
  const halfTrack = Math.max(finite(setup?.halfTrack, 0.72), 0.1);
  const yawInertia = Math.max(finite(P.yawInertia, 2.2), 0.1);
  const frontPower = clamp(finite(P.frontPower, 0.5), 0, 1);
  const peakFront = Math.max(finite(P.peakFront, 0.15), 0.02);
  const peakRear = Math.max(finite(P.peakRear, 0.18), 0.02);
  const slideRatio = clamp(finite(P.slideRatio, 0.85), 0, 1);
  const muFront = Math.max(0, finite(setup?.muFront, 1.1));
  const muRear = Math.max(0, finite(setup?.muRear, 1.0));
  const braking = Math.max(0, finite(setup?.braking, 10));
  const diffLock = clamp(finite(tune.diff, 0), 0, 1);
  const coastLock = clamp(finite(tune.coast, 0), 0, 1);
  const brakeBias = clamp(finite(tune.brakeBias, 0.65), 0, 1);

  // Bounded toe and camber. Toe-in points each wheel toward the centreline
  // (+ offset right side, - offset left side). Negative camber adds a small
  // camber-thrust slip offset toward the lean and a bounded grip adjustment.
  const toeRad = clamp(finite(tune.toe, 0), -2, 2) * DEG;
  const camberRad = clamp(finite(tune.camber, 0), -5, 5) * DEG;
  const camberGain = clamp(-finite(tune.camber, 0) / 4, -1, 1);
  const camberCapacity = 1 + 0.04 * camberGain;

  const rawLoads = Array.isArray(frame.loads) ? frame.loads : [];
  const loads = [0, 1, 2, 3].map(index =>
    Math.max(0, finite(rawLoads[index], 0)));

  const x = [frontAxle, frontAxle, -rearAxle, -rearAxle];
  const z = [-halfTrack, halfTrack, -halfTrack, halfTrack];
  const isFront = [true, true, false, false];
  const steer = [0, 1, 2, 3].map(index =>
    (isFront[index] ? rack : 0) + Math.sign(z[index]) * toeRad);
  const camberOffset = [0, 1, 2, 3].map(index =>
    Math.sign(z[index]) * camberRad * CAMBER_THRUST_SLIP);
  const cosSteer = steer.map(value => Math.cos(value));
  const sinSteer = steer.map(value => Math.sin(value));

  // Contact-frame velocity at each wheel for this frame.
  const uWheel = [0, 1, 2, 3].map(index => vLong + yawRate * z[index]);
  const wWheel = [0, 1, 2, 3].map(index => vLat - yawRate * x[index]);
  const uLocal = [0, 1, 2, 3].map(index =>
    cosSteer[index] * uWheel[index] - sinSteer[index] * wWheel[index]);
  const wLocal = [0, 1, 2, 3].map(index =>
    sinSteer[index] * uWheel[index] + cosSteer[index] * wWheel[index]);

  const alpha = [0, 1, 2, 3].map(index =>
    Math.atan2(wLocal[index], Math.max(Math.abs(uLocal[index]), LOW_SPEED)));
  const peakAlpha = [peakFront, peakFront, peakRear, peakRear];
  const camberAlpha = (index, wheelSpeed) => {
    const travel = Math.max(Math.abs(uLocal[index]), Math.abs(wheelSpeed));
    const weight = clamp(travel / LOW_SPEED, 0, 1);
    return alpha[index] - camberOffset[index] * weight;
  };
  const alphaEffective = [0, 1, 2, 3].map(index => camberAlpha(index, speeds[index]));

  // Evaluate forces for a wheel at a candidate circumferential speed.
  function evaluate(index, wheelSpeed) {
    const load = loads[index];
    if (!(load > 0)) {
      return { long: 0, lat: 0, forward: 0, right: 0, capacity: 0, usage: 0, kappa: 0 };
    }
    const mu = (isFront[index] ? muFront : muRear) * wheelGrip[index]
      * loadSensitivity(load) * camberCapacity;
    const capacity = Math.max(0, mu * load);
    if (!(capacity > 0)) {
      return { long: 0, lat: 0, forward: 0, right: 0, capacity: 0, usage: 0, kappa: 0 };
    }
    const kappa = clamp((wheelSpeed - uLocal[index])
      / Math.max(Math.abs(uLocal[index]), LOW_SPEED), -2, 2);
    const sx = kappa / KAPPA_PEAK;
    const sy = camberAlpha(index, wheelSpeed) / peakAlpha[index];
    const q = Math.hypot(sx, sy);
    const curve = slipCurve(q, slideRatio);
    const magnitude = capacity * curve;
    const long = q > 1e-9 ? magnitude * (sx / q) : 0;
    const lat = q > 1e-9 ? -magnitude * (sy / q) : 0;
    const c = cosSteer[index];
    const s = sinSteer[index];
    return {
      long,
      lat,
      forward: c * long + s * lat,
      right: c * lat - s * long,
      capacity,
      usage: clamp(curve, 0, 1),
      kappa,
    };
  }

  // Driver demands. Power is split by the profile's fixed axle share; FWD
  // (1), RWD (0) and AWD (between) are preserved. Brake pressure uses the
  // tuned front fraction. The rear handbrake is a separate torque.
  // Difference feedback is capped per timestep so a locked diff with low
  // wheel inertia cannot alternate torque between wheels every 120 Hz frame.
  const lsdGain = Math.min(LSD_GAIN, LSD_DT_STABILITY * WHEEL_INERTIA / Math.max(dt, 1e-6));
  const frontDriveRequest = power * frontPower;
  const rearDriveRequest = power * (1 - frontPower);
  const frontDriveTorques = axleDrive(frontDriveRequest, 0, 1, diffLock, speeds, lsdGain);
  const rearDriveTorques = axleDrive(rearDriveRequest, 2, 3, diffLock, speeds, lsdGain);
  const requestedDrive = [
    frontDriveTorques[0], frontDriveTorques[1],
    rearDriveTorques[0], rearDriveTorques[1],
  ];

  const serviceTotal = brakeInput * braking;
  const serviceFront = serviceTotal * brakeBias / 2;
  const serviceRear = serviceTotal * (1 - brakeBias) / 2;
  const serviceRequest = [serviceFront, serviceFront, serviceRear, serviceRear];

  const travelSign = sign(vLong)
    || sign((speeds[0] + speeds[1] + speeds[2] + speeds[3]) / 4) || 1;
  const coastFrontShare = engineBrake * frontPower;
  const coastRearShare = engineBrake * (1 - frontPower);
  const coastFront = axleCoast(coastFrontShare, 0, 1, coastLock, speeds, travelSign, lsdGain);
  const coastRear = axleCoast(coastRearShare, 2, 3, coastLock, speeds, travelSign, lsdGain);
  const engineBrakeMagnitude = [coastFront[0], coastFront[1], coastRear[0], coastRear[1]];

  const handbrakeStrength = Math.max(0, finite(setup?.handbrake, braking * 0.85));
  const handbrakeMagnitude = [
    0, 0, handbrakeInput * handbrakeStrength, handbrakeInput * handbrakeStrength,
  ];

  const tcEnabled = !!aids.traction && !drifting;
  const absEnabled = !!aids.abs;

  const evaluated = [0, 1, 2, 3].map(index => evaluate(index, speeds[index]));
  const driveTorque = [0, 0, 0, 0];
  const brakeTorque = [0, 0, 0, 0];
  let tcActive = false;
  let absActive = false;

  for (let index = 0; index < 4; index++) {
    const ev = evaluated[index];
    const load = loads[index];
    const hasContact = load > 0 && ev.capacity > 0;
    const lateralUse = hasContact
      ? clamp(Math.max(Math.abs(alphaEffective[index]) / peakAlpha[index],
        Math.abs(ev.lat) / ev.capacity), 0, 0.95)
      : 0;
    const reserve = Math.sqrt(Math.max(0.25, 1 - lateralUse * lateralUse));

    let drive = requestedDrive[index];
    if (tcEnabled && Math.abs(drive) > 1e-9) {
      const direction = Math.sign(drive);
      const driveSlip = Math.max(0, ev.kappa * direction);
      const slipFactor = driveSlip <= TC_SLIP_START ? 1
        : clamp(1 - (driveSlip - TC_SLIP_START) / (TC_SLIP_END - TC_SLIP_START), 0, 1);
      const allowed = Math.min(Math.abs(drive),
        ev.capacity * reserve * TC_GRIP * slipFactor);
      if (allowed < Math.abs(drive) - 1e-9) {
        drive = direction * allowed;
        tcActive = true;
      }
    }
    driveTorque[index] = drive;

    let service = serviceRequest[index];
    if (absEnabled && service > 1e-9 && Math.abs(uLocal[index]) > 0.2) {
      const direction = sign(uLocal[index]) || 1;
      const brakeSlip = Math.max(0, -ev.kappa * direction);
      const slipFactor = brakeSlip <= ABS_SLIP_START ? 1
        : clamp(1 - (brakeSlip - ABS_SLIP_START) / (ABS_SLIP_END - ABS_SLIP_START), 0, 1);
      const allowed = Math.min(service,
        ev.capacity * reserve * ABS_GRIP * slipFactor);
      if (allowed < service - 1e-9) {
        service = allowed;
        absActive = true;
      }
    }
    brakeTorque[index] = service + handbrakeMagnitude[index] + engineBrakeMagnitude[index];
  }

  // Wheel rotational dynamics. The tire longitudinal force is linearised in
  // wheel speed so the 120 Hz step stays stable through the stiff low-speed
  // slip region. Braking torque opposes rotation and clamps at zero lock.
  for (let index = 0; index < 4; index++) {
    const ev = evaluated[index];
    const h = 0.01;
    const plus = evaluate(index, speeds[index] + h);
    let stiffness = (plus.long - ev.long) / h;
    if (!Number.isFinite(stiffness) || stiffness < 0) stiffness = 0;
    stiffness = Math.min(stiffness, 500);
    const denominator = WHEEL_INERTIA + dt * stiffness;
    let speed = speeds[index]
      + dt * (driveTorque[index] - ev.long) / denominator;
    const brakeStep = dt * brakeTorque[index] / denominator;
    if (speed > 0) speed = Math.max(0, speed - brakeStep);
    else if (speed < 0) speed = Math.min(0, speed + brakeStep);
    speeds[index] = clamp(speed, -WHEEL_SPEED_MAX, WHEEL_SPEED_MAX);
  }

  let forward = 0;
  let right = 0;
  let yawMoment = 0;
  let frontDrive = 0;
  let rearDrive = 0;
  let rearCapacity = 0;
  for (let index = 0; index < 4; index++) {
    // Report the tire force at the updated wheel speed, not the pre-step
    // force. With the low wheel inertia this keeps drive torque from being
    // counted as extra vehicle mass during acceleration and braking.
    const ev = evaluate(index, speeds[index]);
    forward += ev.forward;
    right += ev.right;
    yawMoment += z[index] * ev.forward - x[index] * ev.right;
    if (isFront[index]) frontDrive += ev.long;
    else {
      rearDrive += ev.long;
      rearCapacity += ev.capacity;
    }
    out.usage[index] = ev.usage;
    out.slips[index] = (speeds[index] - uLocal[index])
      / Math.max(Math.abs(uLocal[index]), LOW_SPEED);
  }

  out.forward = forward;
  out.right = right;
  out.yaw = yawMoment / yawInertia;
  out.frontDrive = frontDrive;
  out.rearDrive = rearDrive;
  out.alphaFront = (alpha[0] + alpha[1]) / 2;
  out.alphaRear = (alpha[2] + alpha[3]) / 2;
  out.rearCapacity = rearCapacity;
  out.absActive = absActive;
  out.tcActive = tcActive;
  return out;
}
