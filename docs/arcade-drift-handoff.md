# Player arcade drifting: implementation handoff

## Objective and scope

Implement the agreed combination of gentler physical tuning and an assisted
powerslide in the Roadliner driving prototype. The player should be able to
initiate, sustain, correct, link, and exit long, fast, high-angle slides using a
keyboard or standard gamepad.

This document is an implementation plan, not evidence that the behavior exists.
Suggested calibration numbers below are starting points to playtest, not measured
results or constants that must be preserved at the expense of the control contract.

Primary target: a controllable 45–65 degree slide at 80–110 km/h through a broad
sweeper for 5–10 seconds. The first automated fixture targets six seconds at
45–65 degrees and at least 80 km/h. Tight Akina hairpins need lower speeds; the
speed target does not apply to every corner.

Keep real world-space momentum, tyre forces, collision response, fixed physics
steps, and measured slip. Add explicit bounded acceleration and yaw assistance.
Do not reduce the change to lower rear grip, greater engine power, camera motion,
or a larger instantaneous maximum-angle measurement.

## Baseline, coordination, and ownership

- Workspace: `$CODE/comfyRV`; no Git metadata was available
  during planning. Preserve unrelated and concurrent edits.
- Read `AGENTS.md`, `skills/terra-3d-modeling/SKILL.md`, its project brief, and
  `skills/terra-3d-review/SKILL.md`. No model geometry or material changes are needed.
- A separate DeepSeek session is fixing five review items:
  `ses_e4431e18dffeGTQI6g8zdP89qY`, request
  `comfyrv-driving-review-fixes-20261108-01`. It was still reported running when
  this plan was prepared. Finish/reconcile that work before modifying overlapping
  files. Never restore an earlier copy of a file over its fixes.
- Preserve those fixes: validation before policy promotion, bounded low-FPS
  catch-up, V preserving AI, explicit spin rejection, and accurate reference docs.
- Existing AI checks passed before that session. Indicative baseline: Figure
  Eight 6.3 laps/90 s, Ridge 5.15 laps/60 s, Playground 2.78 laps/90 s, Akina
  finish about 93.2 s. Rerun for the actual implementation baseline.

Ownership for this task:

| File | Responsibility |
| --- | --- |
| `src/driving.js` | Integration, physical force ordering, player tuning, reset/input/telemetry, concise control copy |
| `src/drift-assist.js` (new) | Small deterministic assist controller and calibration |
| `scripts/driving-harness.mjs` (new, if useful) | Shared headless setup extracted from the existing test script |
| `scripts/test-player-drift.mjs` (new) | Player-input scenarios and assertions |
| `scripts/test-driving.mjs` | Minimal harness reuse; preserve existing AI metrics and checks |
| `package.json` | Add `test:driving:player` |
| `docs/drifting-reference.md` | Final implemented controls, tuning, limitations, measured results |
| `docs/arcade-drift-validation.md` (new) | Reproduction commands, before/after evidence, remaining tuning issues |

Do not edit Sol/Astra/Luna, vehicle meshes, track layouts, saved policies, or
training reports. Do not retrain, promote, deploy, or add dependencies. Changes to
the training objective or promotion machinery belong to the earlier task.

## Deliberate player/AI boundary

For this first pass, player driving receives the new controller and drift-specific
tuning. Existing AI and offline training keep their existing calibration and input
semantics. This is a deliberate new handling difference; document it plainly.
Do not claim AI laps verify the new player handling or that player and AI now have
identical complete handling. Existing policy files must remain usable.

Use an explicit profile choice in `createDrivingDemo`, based on control owner,
instead of scattering AI exceptions across individual constants. Both profiles
still share the base bicycle model. Keep this design small: one base calibration,
one player assist calibration, and one integration branch. No generic vehicle
framework or new UI mode selector.

Clear new controller state on reset, track change, AI toggle, and control transfer.
When taking control of a moving AI car, preserve position and velocity; initialize
from actual slip without an entry kick or inherited target speed. Require a fresh
player entry gesture before enabling sustained assistance. On focus loss, clear
keyboard input and smoothly relinquish assistance unless an active gamepad is
actually supplying player input.

## Player control contract

| Situation | Required behavior |
| --- | --- |
| W / RT plus steering | Ordinary grip driving until entry is requested |
| Space / gamepad drift button plus steering above entry speed | Predictable rear swing toward the steering side |
| Brake plus steering at speed | Smaller entry; braking still reduces speed |
| Release Space, keep throttle | Maintain an established physical slide without continuous handbrake drag |
| Steer into the slide | Tighten the travel arc and deepen the angle toward the upper target |
| Neutral steering during a slide | Sustain a broad arc and an angle near the nominal target |
| Brief countersteer | Arrest excessive rotation and widen the line while preserving a slide |
| Sustained countersteer | Reduce angle progressively and recover grip |
| Lift throttle | Remove speed support, progressively reduce angle support, recover grip |
| Brake while sliding | Slow down; never receive positive speed support |
| Fresh drift-button press plus opposite steering | Request a smooth transition to the other side |

Throttle release alone must never initiate a transition. Holding the drift button
while countersteering must never repeatedly flip drift direction. A repeated
keydown event is not a fresh press. Actual slip, speed, and grounded state govern
eligibility; assistance must not keep a stationary or straight car in a slide.

Keep raw Space/button indicators truthful. Show actual input, not assist activity.
The drift gauge and debug vectors must continue to report measured motion, never
the controller target. Analog steering and throttle remain analog through the
controller; do not quantize the gamepad into keyboard inputs.

## Controller structure and conventions

Prefer a small pure module with these responsibilities (names may vary):

1. `createDriftAssistState()` constructs transient state.
2. `resetDriftAssist(state)` clears it.
3. `stepDriftIntent(state, snapshot, input, dt, tuning)` advances state once per
   fixed step and returns phase, targets, engagement, and physical tuning blend.
4. `computeDriftAssist(intent, snapshot, baselineForces, tuning)` calculates
   residual assist requests without advancing state. It never mutates the scene
   or world velocity. This split lets physical tuning precede baseline force
   calculation without advancing the controller twice.

Snapshot includes physical speed, forward speed, heading, velocity direction,
signed slip, yaw rate, and grounded/off-course/contact state. Baseline forces
include planar acceleration and yaw acceleration, in mass-normalized units.
Input includes normalized throttle, brake, steer, and drift-button edge/hold.
Return travel-normal acceleration, travel-tangent acceleration, yaw acceleration,
blend weight, target angle/curvature/speed, and phase.

Use the current coordinate conventions explicitly:

- Forward is `(cos(heading), -sin(heading))` in world X/Z.
- Positive steering/heading turns left toward negative Z when facing +X.
- `travelHeading = atan2(-velocity.z, velocity.x)`.
- `beta = wrap(heading - travelHeading)`; positive beta means nose left of travel.
- For unit travel `t=(tx,tz)`, left normal is `n=(tz,-tx)`.
- Positive curvature produces left turning. Acceleration `n * speed^2 * curvature`
  turns travel left without directly changing speed.
- If using baseline acceleration `a`, baseline travel yaw rate is
  `(velocity.z*a.x - velocity.x*a.z) / speed^2`. Guard low-speed division.

Test left/right symmetry. Do not infer the normal sign from a variable named
`right`; verify against a +X forward vector.

Track transient phases: grip, entry, hold, transition, exit. These describe assist
engagement, not a replacement for the existing measured `drifting` flag. Keep
state for side, engagement, entry speed, target slip, countersteer dwell, button
edge, and contact suppression. Avoid redundant timers or a second simulation.

## Eligibility and physical tuning

Suggested starting gates:

| Parameter | Initial value |
| --- | --- |
| Minimum deliberate entry speed | 14 m/s |
| Assist disengagement speed | 9 m/s, with smooth fade above it |
| Forward motion requirement | Positive forward speed; no reverse drift entry |
| Entry steering magnitude | At least 0.25 |
| Established slide | At least 18 degrees measured slip |
| Exit-to-grip threshold | Below 10 degrees for roughly 0.15 s |
| Nominal hold angle | 52–55 degrees |
| Maximum commanded hold angle | 65 degrees |
| Protective recovery begins | Around 70 degrees |
| Extreme-angle recovery | Strong by 80–85 degrees |

Use hysteresis so entry/exit thresholds do not chatter. Blend assistance over
roughly 0.2–0.35 s on entry and 0.5–0.8 s on ordinary exit. If the rear fails to
break loose within a bounded entry window (about 0.8 s), expire the request; do
not leave latent drift assistance waiting to activate later.

Keep the current sharp entry rear-grip reduction as a starting point, but recover
to more rear capacity during hold (try an equivalent handbrake grip multiplier
around 0.32–0.40 rather than holding 0.22 indefinitely). The objective is enough
lateral bite to follow the arc. Release real handbrake drag after initiation;
held Space can request deeper angle without applying continuous full drag once
the assisted slide is established. Preserve actual braking during brake entry.

Initially keep base front grip, engine force, and grip-mode steering unchanged.
Only soften them within the player assist blend if measured countersteer behavior
requires it. Avoid simultaneous global tuning that obscures what helped.

## Three coordinated assists

### A. Angle and yaw

Use a smoothed signed slip target. Into-slide input may raise its magnitude from
about 53 toward 65 degrees. A short countersteer should lower it modestly (for
example toward 45 degrees) and catch excessive yaw, rather than commanding zero.

After approximately 0.6 s of sustained countersteer, progressively ramp the target
toward zero at about 25–35 degrees/s. This makes a long countersteer an intentional
exit. Scale dwell/ramp by analog input magnitude. Lifting also requests exit.
Releasing countersteer before exit should smoothly return to the hold target.

Couple yaw to the travel arc: constant slip requires the body and travel direction
to turn at the same rate. A controller that simply damps body yaw to zero cannot
hold a steady-angle corner. A suitable target is:

`desiredYawRate = desiredTravelYawRate + Kangle * wrap(betaTarget - beta)`

Use damped tracking of that target, with bounded residual yaw acceleration. Start
with angle response around 2–3 /s, yaw response around 4–6 /s, and an assist yaw
acceleration limit around 4–6 rad/s^2. Verify stability across fixed steps; tune
against overshoot rather than chasing the largest possible angle.

Keep base tyre yaw forces. During player assistance, blend out the old
handbrake-only angle-building term and overlapping slide/countersteer damping,
then blend in the new controller. Do not stack both full controllers. Preserve
the AI path exactly. Keep protective recovery beyond the commanded range and
the existing finite yaw-rate limit. All blending must be continuous.
When lateral assistance saturates, use the achievable travel yaw rate for angle
tracking rather than forcing the body to follow an unattainable turn. Do not
accumulate integral error against a saturated force or yaw limit.

### B. Travel arc and line control

Provide bounded lateral assistance so a high-angle vehicle can actually follow
a corner. This is deliberate arcade behavior, not a claim of tyre realism.

Use player input and established slide side, never nearest route points, AI
lookahead, track progress, or hidden road-following. Initially use a broad
curvature range: neutral roughly 1/90 m, into-slide roughly 1/55 m, countersteer
roughly 1/220 m. Blend into that intent; avoid a curvature discontinuity at entry.
Clamp requested turn rate/lateral acceleration with speed, and allow the physical
car to miss an impossible corner.

An implementable initial mapping is
`kappa = side * clamp(1/90 + (steer * side)*0.007, 1/220, 1/55)`.
It deliberately keeps a shallow arc during brief countersteer. Fade this mapping
out during exit so normal steering can straighten or turn the opposite way.

Compute desired travel-normal acceleration, subtract the already present normal
acceleration, then clamp the residual assist. Start with a residual limit around
6 m/s^2 and a requested total turn acceleration limit around 10–12 m/s^2.
Do not interpret that target limit as proof that all physical forces are capped.
If entry geometry needs a gentler arc, initialize from bounded actual curvature
and interpolate to the mapping. A normal force can steer travel but must not
directly add speed.

Never rotate world velocity by a per-frame angle or overwrite it with a heading
vector. The old documented 2.4 rad/s hidden velocity-rotation assist is not the
solution to restore. This assist is explicit, bounded, reported in telemetry,
and tested at equal speed against grip turning.

### C. Speed retention

Capture entry speed before the yaw kick; aim to retain approximately 90–100% of
it while throttle is held and the slide is controlled. Do not raise every entry
to 110 km/h. Cap the target at the ordinary flat-ground top end measured in the
baseline (roughly 31 m/s), and retain the existing hard maximum speed.

Apply support along actual travel. Calculate the acceleration required to
approach retained speed, account for baseline acceleration along travel, and
clamp the positive residual (initial maximum around 6 m/s^2). Fade with throttle
and engagement. It must not counteract commanded braking.

Blend out the existing generic powered-slide retention while this controller is
active; avoid applying both speed bonuses. Disable the existing exit boost for
the assisted player path initially so slide/release cycles cannot farm speed.
Leave the AI path unchanged.

## Transitions, contacts, and integration order

For a fresh opposite-direction entry gesture during a slide, smoothly sweep the
angle target through zero toward the other side over roughly 0.6–1.0 s. Blend
curvature through zero as well. Do not flip the target sign in one step, invert
velocity, or repeatedly add the original entry impulse. Allow the transition to
finish despite briefly crossing the normal grip threshold, but bound it to about
1.2 s; abort if speed/grounding/contact conditions fail. A requested transition
is the only exception to the normal measured-angle engagement threshold.

Disable added forces in the air, at very low speed, in reverse, and after finish.
Fade assistance near the road edge and remove it off the asphalt; Playground's
concrete runoff remains driveable, but is not an assist-powered scoring surface.
Use direct physical boundary distance before integration to avoid a stale
`offCourse` flag. Fade over the last roughly 2 m inside the painted road edge.

On guardrail/lot-boundary contact, clear speed retention eligibility and angle
hold, enter exit/recovery, and require a new entry gesture. Do not refill speed
after an impact from an old entry-speed target. During airborne motion clear
entry eligibility; landing alone must not reactivate the slide controller.

Within each 120 Hz step:

1. Resolve control owner and normalized input; sample current physical state.
2. Derive player phase, weight, tuning, and target intent.
3. Calculate baseline forces with player drift tuning blended as appropriate.
4. Compute residual assists against those baseline forces.
5. Integrate physical and assist accelerations once, retaining world velocity.
6. Resolve world bounds, rails, height, and landing using existing behavior.
7. Notify controller of contacts/invalidations for the next step.
8. Recompute measured slip/drifting and record telemetry from resulting motion.

Do not change fixed-step accumulation or render interpolation as part of tuning.
All new state advances in physics time, independent of rendering.

Add diagnostic telemetry for profile, phase, blend, signed measured beta, target
beta, entry/retained speed, desired curvature, and the three applied assist
components. Add reset/contact event counts if needed by tests. Avoid using
interpolated render displacement to validate player physics or detect resets.
No developer telemetry panels need to appear in the product UI.

## Verification and acceptance

First capture baseline player scenarios before tuning. Existing `tap`, `hold`,
and `drift` scripts are useful observations, but their generic AI-oriented
checks are not a player acceptance test.

Build a reusable headless harness with real vehicle simulation and scripted
normalized player input. Preserve the existing AI runner's CLI, environment
variables, JSON fields, and check behavior. A new pure helper module imported by
`driving.js` must also work in the harness: its current data-URL source loading
cannot resolve a new relative import. Resolve/rewrite that import to a file URL
or replace source loading cleanly; do not fork the vehicle physics for tests.

Use a small headless-only open flat fixture, passed through an explicit test
option, for long sweeper measurement. It should have sufficient asphalt, a broad
reference arc, no track-following forces, and no product track-selector entry.
Its reference path is for measuring distance, never for steering assistance.
Record the exact setup and script. Use physical telemetry for metrics.

Required player scenarios:

| Scenario | Acceptance |
| --- | --- |
| Grip straight / steering | No drift assist without an entry gesture; ordinary acceleration remains consistent with baseline |
| Entry at ~25 m/s | A 0.15–0.25 s button tap plus steering establishes >35 degrees within ~1 s without a spin |
| Broad sweeper hold | After entry, six consecutive seconds with at least 80% of samples at 45–65 degrees and speed >=22.2 m/s; no collisions/resets; demonstrably curved travel |
| Radius measurement | Six-second hold travels on a broad arc, approximately 55–150 m effective radius, with >=60 degrees accumulated travel-heading change; rotating on a straight line fails |
| Entry-speed retention | Typical hold speed stays within roughly 85–110% of entry speed; no unexplained acceleration toward the hard limit |
| Line correction | Brief countersteer widens measured radius, into-slide input tightens it; compare equal-speed windows and retain slide during the correction |
| Short countersteer | A 0.2 s opposite input catches yaw without collapsing below 30 degrees in the next 0.5 s |
| Sustained countersteer | At least 1.5–2.5 s opposite input produces progressive recovery below 10 degrees; no heading snap or oscillatory reversal |
| Lift / brake | Positive speed assist is zero immediately on braking; lifting fades support and exits; measured speed falls under braking |
| Linked slide | One deliberate opposite press changes slip sign smoothly, settles into the other slide, and loses <25% speed during the transition |
| Low speed / reverse / air | No sustained assist, accidental entry, or automatic re-entry on landing |
| Barrier / bounds | Impact scrubs speed; old retained-speed target cannot restore it without fresh entry |
| Left / right | Mirrored flat-fixture scenarios have comparable speed/angle/radius, within about 5% after numeric tolerances |
| Frame rates | At 30/60/120 Hz rendering, same physics-time inputs produce nearly identical physical results; 10 Hz runs consume accepted time without backlog |
| Reset / track / AI toggle | No stale targets, timer, entry kick, speed support, or phase after ownership/track changes |
| Gamepad | Partial steering yields intermediate arc/angle response; trigger braking overrides retention |

No ordinary hold scenario may reach the existing 75 degree spin threshold, and
no scenario may exceed the 80 degree maximum slide check. Do not weaken those
checks to accommodate overshoot. Mark interrupted transition/recovery windows
explicitly instead of counting them as successful long holds.

Run existing AI checks unchanged:

```sh
npm run test:driving
npm run test:driving:ridge
npm run test:driving:playground
npm run test:driving:akina
npm run test:driving:player
npm run build
```

Because AI keeps the existing profile, meaningful AI regressions indicate an
integration defect. Fix the defect; do not adjust its policy or loosen checks.

Browser playtest is required to claim handling feels better. Discover installed
browser/capture capabilities first. Play the complete entry/hold/correction/
transition/exit sequence on Playground, then check Figure Eight, Ridge landing,
and Akina rail contact. Verify wheel countersteer, actual slide vectors, smoke,
skids, speed gauge, V during AI driving, and keyboard/gamepad input display.
Keep camera settings unchanged in the initial physics pass so presentation does
not mask handling. If browser verification is unavailable, report that exact
limitation and deliver the deterministic evidence without claiming feel approval.

## Execution sequence and deliverable

1. Reconcile the earlier fix session; record current AI/player baselines and
   relevant source hashes. Preserve its fixes.
2. Introduce the small assist module and headless harness plumbing; verify the
   disabled assist path leaves existing behavior intact.
3. Implement player entry/hold/exit and grip recovery, then bounded angle/arc/
   speed support together. Verify signs, units, and force budgets first.
4. Tune the broad-sweeper hold, then brief and sustained countersteer. Add
   transitions only after a single-side slide is stable.
5. Add contact/air/low-speed/ownership invalidation, analog behavior, and the
   full regression scenarios. Run existing AI checks.
6. Browser playtest and adjust within the documented bounds. Record evidence;
   update the reference's current behavior and historical claims accurately.

Deliver implemented files, exact verification commands and results, reproducible
input scripts, final tuning values with units, and any remaining feel limitation.
Include sustained angle/speed/radius/time metrics, not just maximum angle or an AI
lap. Keep the final report clear about player-vs-AI calibration and rendered vs
headless verification. No policy promotion or deployment is part of this task.
