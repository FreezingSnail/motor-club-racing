# Mighty Boy force validation

Engineering appendix to [race handling and close follow](race-handling-and-close-follow.md). Proposed experiments in `src/driving.js`. Start with `mbattack`. Use the stock front-drive `mbstock` as an unchanged control. The `sports` branch also serves other layouts and AI. Keep a baseline replay for every path before widening scope.

## What to isolate

Today the front slip numerator includes steering, but the entire longitudinal effort acts along the body in unassisted driving. Front propulsion contributes no direct turning moment and front lateral force costs no explicit forward component. Meanwhile power unloads the nose and consumes front lateral capacity. Steering beyond peak also reduces force. Log these contributions separately before changing grip.

A preliminary in-memory rotation-only trial at 80 km/h tightened radius from 40.5 to 32.9 m while exit speed fell from 102.6 to 94.0 km/h. Reproduce the trace with the original slip estimate first. Compare baseline, rotation alone, exact slip plus rotation, then steering shaping and torque limiting separately and together. Compare curvature at matched speed as well as exit speed at matched distance. A slower car can trace a tighter circle even with unchanged grip.

## One wheel frame per axle

Use mass-normalized forces in m/s². Body axes point forward and right. Positive steering and yaw turn left. For front distance a, rear distance b, yaw rate r, actual steer δ, c = cos δ and s = sin δ, use

```text
u = vLong                           w = vLat - a*r
uf = c*u - s*w                      wf = s*u + c*w
αf = atan2(wf, max(1, abs(uf)))     αr = atan2(vLat + b*r, max(1, abs(u)))
Yf = -tyreCurve(αf, front.lateral, peakFront, slideRatio)
Yr = -tyreCurve(αr, rear.lateral,  peakRear,  slideRatio)
Xf = front.longitudinal             Xr = rear.longitudinal
Fforward = c*Xf + s*Yf              Fright = -s*Xf + c*Yf
ax = Fforward + Xr                  ay = Fright + Yr
yawAccel = (-a*Fright + b*Yr) / yawInertia
```

The old front slip numerator is wf/c. Replace it when switching to wheel velocities. The 1 m/s floor regularizes low speed and the absolute denominator keeps reverse near zero slip when aligned. Apply the same body components once to baseline acceleration, integration and yaw, before separate aids. Preserve wheel-axis telemetry `frontDrive` and `rearDrive`. Expose body acceleration separately and use delivered longitudinal acceleration for pitch and camera surge. Zero contact contributions in air. Keep drift travel blending outside this trial.

Preserve `axleBudget` after surface and load scaling. With transfer t, limit L = capacity × (1 − 0.14t²), X is clamped to ±0.95L and lateral headroom is √max(0, L² − X²). Apply the curve to that headroom once. Retain 65/35 service braking and rear handbrake. For future AWD trials finish any redistribution before rotating. Keep the existing load estimate for the first comparison. If propulsion is later reduced, feed the reduced demand into the load estimate too. Use a provisional budget followed by one recomputation to avoid circular feedback.

## Driver controls

- Preserve A/left positive, D/right negative, inverted pad X with its existing dead zone, input lag and raw drift intent. Trial player steering shaping at target selection before the existing rate limiter. For forward travel above the floor, neutral front slip occurs near δ₀ = −atan2(w,u). Soften only the portion of requested lock pushing farther beyond peak in the requested direction. Preserve zero input, sign, release and countersteer. Never add lock. Fade out near rest, in reverse and during recovery. Measure actual wheel angle and time to opposite lock.
- Trial automatic torque reduction only on positive forward propulsion with sustained front saturation and rising turn demand. Estimate the lateral reserve needed from requested slip capped at peak. For chosen reserve R in [0,L], cap drive at √max(0,L² − R²) with bounded intervention and smooth release. Log the requested and delivered amounts. Avoid chasing full reserve at peak, which cuts drive to zero. Retain only if the measured tradeoff improves. Keep engine input, gear logic and driver telemetry intact.
- Bypass optional aids for AI, minimal mode, drift, handbrake, service braking, reverse and airborne states. Clear stored intervention on reset or control changes. Lift removes positive demand immediately after existing input lag. Preserve keyboard S reverse eligibility at vLong ≤ 0.5 with no throttle and the trigger-only brake rule.

## Checks before tuning

1. At zero lock recover baseline axle forces. At positive lock and straight forward travel expect positive front slip, negative Yf and positive initial yaw under coast. Pure positive Xf turns left and pure braking Xf contributes opposite yaw. Reverse straight travel flips the slip sign. Mirror steering, lateral velocity and yaw together. Forward force stays equal while lateral force and yaw negate.
2. Sweep both signs through zero, peak and three times peak. Check continuity, plateau and finite outputs at zero capacity. Require X² + Y² ≤ L² and preservation of squared magnitude through rotation within floating point tolerance. Check Fforward·u + Fright·w = Xf·uf + Yf·wf and Yf·wf ≤ 0 before assists. These catch wrong signs and duplicated scrub.
3. Replay full power, lift, trail brake, simultaneous pedals, handbrake release, direction reversal and landing. Trace front load share, headroom, slip/peak, wheel forces, body forces, yaw and speed across transitions. Check for no residual throttle on lift, no brake redistribution, no rest creep from steering alone and no yaw spike at the reverse threshold.
4. Use fixed simulation steps and identical initial state, surface and commands in both directions. Measure path curvature from unwrapped velocity heading per metre above walking speed. Body yaw rate alone misses changing sideslip. Record time to turn, peak sideslip, unwind overshoot, distance and exit speed. Reject contact-contaminated runs. Check straight acceleration and stopping distance for regressions. Verify keyboard and analog traces separately, then confirm feel with a physical controller. Automated input alone cannot establish controller feel.
