# Three.js racing demo • cornering and Close Follow

Design proposal for [the standalone racer](../../race.html) at `fcdc221`. Planning record `comfyRV-fhs`. Implementation epic `comfyRV-axw`. The measurements below come from the headless player loop and temporary experiments in memory. The proposed settings have not shipped. Comfort needs a human playtest.

**First playable milestone** — drive the Mighty Boy Voltage through Switchyard with the camera centered, feel the line tighten through the last third of the stick, and accelerate away without having to pulse the throttle to make the car turn. Preserve the need to brake for a hairpin. Keep Chase for comparison.

## 1. Decisions and sequence

| Order | Bead | Deliverable | Depends on |
|---|---|---|---|
| 1 | axw.1 | Repeatable driver inputs, camera traces, trajectory and tire measurements | Current build |
| 2A | axw.2 | Centered Close Follow, tested on unchanged driving traces | 1 |
| 2B | axw.3 | Opt-in front-wheel force correction for Voltage, tested with unchanged controls | 1 |
| 3 | axw.4 | Playable Voltage tune, control response and Switchyard comparison | 2A and 2B |
| 4 | axw.5 | Distinct handling for the other five race vehicles, including drift and loose surfaces | 3 |
| 5 | axw.6 | Watch AI calibration and rival pace review | 4 |
| 6 | axw.7 | Integrated driving, comfort and regression evidence | 5 |

Run 2A and 2B in parallel. Keep camera math isolated from simulation. One integration owner merges the small hooks in `src/driving.js`. Test the two changes separately and together. A successful camera fix can ship independently if handling needs another pass. After the first playable milestone, split drift and rally evaluation across separate test fixtures with one owner for shared profile edits.

**Boundaries.** Keep the 120 Hz simulation, tire model scale, available vehicles, controls, assist menu, courses, collisions, speed caps, circuit timing, garage and audio intact. No track widening, new HUD, forced yaw, lap-time handicap or changes to the Godot game. Leave stock showcase vehicles and the wider RV viewer on their existing physics until explicitly included. Apply changes by vehicle capability and camera mode, never by named corner. No runtime flags in the player UI are needed.

## 2. Establish evidence before tuning

Use the setup in [test-fleet-handling.mjs](../../scripts/test-fleet-handling.mjs) through the selection and frame helpers. Use its enlarged flat Figure fixture, no opponents or AI, Sport Auto, real `mbattack` handling, simulated analog input, fixed 60 FPS rendering for the turn runs. Accelerate straight with full throttle until the first frame at or above the entry speed. Apply the specified input for 60 frames. Repeat both ways. Start each comparison from the same initial state. Record speed, gear, RPM and time at command onset so a gear change cannot masquerade as a handling improvement.

Measure the car's heading and its **direction of travel** separately. Integrate wrapped heading and velocity-angle changes. At forward speed the travel angle is heading minus signed sideslip. Divide distance traveled (trapezoidal speed integral) by absolute travel-angle change in radians for an effective radius. This is a one-second average over a changing speed. For reversals, evaluate each half turn separately.

| Entry km/h | Throttle | Steer | Body turn | Travel turn | Radius | Exit km/h | Final front slip |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 80 | 100% | 40% | 31.9° | 28.8° | 51.1 m | 103.0 | 7.5° |
| 80 | 100% | 60% | 39.7° | 36.3° | 40.4 m | 102.3 | 10.5° |
| 80 | 100% | 80% | 40.6° | 37.2° | 39.4 m | 102.3 | 13.2° |
| 80 | 100% | 100% | 39.5° | 36.2° | 40.5 m | 102.6 | 15.8° |
| 80 | 50% | 100% | 54.5° | 50.6° | 26.4 m | 86.6 | 15.7° |
| 80 | 0% | 100% | 65.7° | 62.6° | 19.1 m | 68.8 | 15.1° |
| 120 | 100% | 60% | 33.0° | 28.5° | 71.3 m | 134.2 | 11.9° |
| 120 | 100% | 100% | 32.0° | 27.7° | 73.6 m | 134.7 | 17.1° |

Full steering at 80 spends 58 of 60 sampled frames beyond the front tire's 8.3° force peak. The nose turns quickly at first. The front tires then slide, and the last 40% of steering adds almost no curvature. Full throttle puts an average of about 52% of the load on the front axle, down from 63% at rest, while asking it to deliver all propulsion. Lifting works partly because speed falls dramatically. Comparing yaw alone would reward spinning or artificially slowing the car.

**Second check at roughly matched speed.** Drive a three-second arc. Each frame set throttle to `clamp(0.3 + 0.7 × (target m/s − speed m/s), 0, 1)`. Discard the first second. At nominal 80 km/h the baseline holds 79.7–79.9 and radius worsens from 20.9 m at 60% steer to 21.9 m at full. At nominal 120 it holds 118.5–118.8 and radius worsens from 49.1 to 51.7 m. Match mean speed within 1 km/h between builds by adjusting the test controller if needed. Report actual speed and throttle. Reject unmatched comparisons.

**Measurement deliverable.** Add a reusable headless runner and separate tests for the camera and handling. Log per-step input, requested and actual wheel angle, signed front/rear slip, axle load and requested/delivered drive, remaining lateral capacity, yaw, velocity, distance, contacts and airborne state. At render cadence record camera pose, FOV, car screen coordinates and elapsed time. Keep debug capture out of production frames by default. Replay at 30, 60, 120 Hz plus irregular intervals and a 100 ms hitch. Compare matched initial states with tolerances of 1° travel turn, 1 km/h exit and 3% effective radius on the reference build. Investigate drift outside that range before tuning.

## 3. Close Follow comfort

[Camera design and validation protocol](race-camera-validation.md) · [current rig](../../src/driving.js#L4276) · [shared effects](../../src/drift-assist.js#L656)

The rig already filters its direction. It then moves the aim sideways by up to 2.4 m from instantaneous yaw rate and speed. Close Follow applies the resulting position and aim immediately. At a 5.7 m base following distance that lateral change is prominent. Reverse steering can move the aim across the car before its trajectory changes.

| 100 km/h slalom, 60 FPS | Peak camera yaw rate | Total absolute pan over 4 s |
|---|---:|---:|
| Chase | 44.0°/s | 86.9° |
| Close Follow | 123.6°/s | 147.7° |
| Remove sway only | 125.0°/s | 146.8° |
| Remove lateral turn lead only | 39.5°/s | 98.8° |
| Remove both | 39.1°/s | 93.1° |

A separate 120 FPS sweep peaked at 125.1°/s. Reusing the fixture and clock across six runs reproducibly reached 245.5°/s on a frame that advanced two physics steps. Test both cases. Direct use of the latest yaw rate exposes the view to those step changes. Keep simulation timing intact.

1. Start with zero lateral lead, zero lateral sway, zero roll and no procedural shake in Close Follow. Keep the other four modes unchanged. Retain the current short distance and tall-vehicle clearances initially.
2. Track the interpolated car anchor each render. Derive camera position and aim from one continuous orientation. A spring on absolute world position would trail farther at speed and can swing across the car when braking. Dampen relative orientation, heave and lens changes instead.
3. Start with the existing direction filtering. Only add more smoothing if tests show residual oscillation. Blend toward travel in established slides, avoid abrupt velocity-direction changes at low speed and preserve the last valid orientation through a spin. Test a fixed 64° lens against a narrow speed-based range. Choose by framing and readability.
4. Clear state on cuts and resets. Check garage return, keyboard focus, tunnel transitions, contact, jump landing, pause and vehicle changes. Close Follow should show an exit during a sustained turn without a second corrective swing. Reintroduce a small delayed look into a corner only if centered tests consistently hide exits.

**First gate.** On the reference slalom aim near 40–55°/s, peak at most 75°/s, total pan at most 110°, body anchor within 5% of screen width from center. Check the same trace at each cadence and report any spike separately. The ceiling applies to the slalom. Use exit visibility and settling for actual hairpins. Human feedback can veto passing numbers.

## 4. Correct front force direction first

[Wheel force contract and validation](race-force-validation.md) · [profiles](../../src/driving.js#L71) · [axle budgets](../../src/driving.js#L3816)

The simulation measures front slip with steering, but applies drive along the body and lateral force across the body. A driven front wheel also pulls the vehicle into the turn. Resolve the front axle's longitudinal and lateral forces together into body coordinates before computing yaw and acceleration. Preserve the existing axle budget. Apply each force once. Use the same result for tire reactions, drift force inputs and telemetry.

Voltage uses 2.15 m wheelbase, 63% static front load, 0.28 m CG height and 100% front drive. The final drivetrain table supplies 9.6 m/s² acceleration, 12.2 m/s² braking and a 215 km/h speed target, overriding the earlier sport defaults. Its high-speed steering limit is 0.24 rad at and above 72 km/h. It reaches that lock in roughly 52 ms. Increasing steering rate or lock alone is unlikely to solve sustained push.

**Temporary ablation results.** One-second full-steer, full-throttle 80 km/h entry in the same harness. These are sensitivity probes, not recommended production constants. Temporary rotation used the existing front slip estimate. Temporary torque relief multiplied propulsion by `1 − trim × steer²`. The experimental lock was a simple ceiling for this test.

| Probe | Travel turn | Radius | Exit km/h |
|---|---:|---:|---:|
| Current | 36.2° | 40.5 m | 102.6 |
| Limit lock to 0.16 rad | 37.0° | 39.7 m | 102.5 |
| 20% torque trim alone | 42.3° | 33.5 m | 96.5 |
| Wheel force rotation alone | 42.5° | 32.9 m | 94.0 |
| Rotation and 0.16 rad ceiling | 41.1° | 34.6 m | 96.7 |
| Rotation, 0.18 rad ceiling and 8% trim | 44.5° | 31.2 m | 93.1 |
| Rotation, 0.16 rad ceiling and 20% trim | 46.9° | 29.1 m | 89.8 |

Start with rotation alone and check matched-speed arcs. A large torque cut buys a tighter path partly by sacrificing exit speed. Keep the smallest intervention meeting the gates. Test force rotation separately from any change to the slip formula, front load estimator or controls. The existing model has one contact per axle. A true limited-slip differential would require independent left/right wheel loads and speeds. Defer it unless the simpler correction fails a specific traction test.

## 5. Make the steering range useful

**Control contract.** Retain driver intent separately from actual wheel angle. The vehicle profile supplies a speed-dependent mechanical limit and steering rate. A player input map shapes demand within those limits. Keep the AI's steering command normalized against the mechanical limit, bypassing player input filtering. Use the same limit helper in both paths. Keep trigger braking, keyboard reverse, steering sign, drift taps and gamepad priority unchanged.

- **Analog.** Start with the existing 0.08 dead zone, rescaled continuously to full range. Sweep wheel angle in 10% steps at 30, 50, 80, 120 and 160 km/h. Preserve low-speed maneuverability. Fit a smooth high-speed curve from measured curvature. First compare 0.16, 0.18 and 0.20 rad around 80 km/h. Make 60–100% useful without making the first 20% twitchy. Do not equate rack angle with tire slip.
- **Keyboard.** In grip driving, try an immediate 25–35% request and a short progression to full demand over 90–140 ms. Let the rack rate handle centering. On reversal cross zero promptly, then ease in the opposite request. Avoid stacking this with the existing drift-hold ramp. Compare taps of 50, 100 and 200 ms, held input and alternating A/D against the original. Preserve raw countersteer and retap timing.
- **Power.** If rotation and steering still miss, test 4%, then 8%, maximum front propulsion relief in Sport Auto only. Base relief on sustained combined front demand and excessive slip with hysteresis. Blend it out as steering unwinds. Keep it off at launch, in reverse, while braking, airborne, countersteering, or under active drift assist. Preserve engine sound and pedal intent. Avoid an on/off oscillation as grip returns.
- **Brake and lift.** Compare coast, 15% and 30% trail braking at matched entry speed. Check yaw and rear grip as the pedal releases. If rear breakaway is sudden, inspect load transfer based on requested versus delivered acceleration first. Change damping or brake bias only with a measured failure. Avoid extra rotation impulses.
- **Assist boundaries.** Expert retains mechanical physics and direct analog control. Sport Auto adds optional grip help. Arcade and the automatic Industrial drift mode retain the drift entry, sustain and recovery contract. Avoid two competing steering or torque controllers. Sunliner follows its own RV path.

| Voltage acceptance drill | Proposed gate |
|---|---|
| 80 km/h full power, 1 s | At least 41° travel turn, radius at most 35 m, exit at least 93 km/h, at least 5.5° travel turn by 200 ms |
| 120 km/h full power, 1 s | At least 30° travel turn, radius at most 66 m, exit at least 123 km/h |
| Analog sweep at 80 and 120 | Full steer adds at least 10% curvature over 60% steer at 80. No step above 60% loses more than 2% curvature at either speed |
| Matched-speed arcs | Full steer radius no worse than the old best 60–100% radius at matched speed. No gain bought solely by slowing down |
| Control and layout | Mirrored turn radii within 2%. No rear propulsion, no steering-induced acceleration when coasting, no new reverse oscillation. Preserve existing top-speed test and straight launch/braking within 2% |
| Recovery | Release after a one-second turn. No uncommanded spin, persistent yaw or second steering correction on flat asphalt. Record settling time and compare with baseline |

Treat these as development targets. If they conflict, prioritize predictable response and the matched-speed result, then compare actual corner exits. Report any tradeoff before relaxing a test.

**Switchyard test drive.** Use [Voltage on Switchyard, solo](http://127.0.0.1:5197/race.html?vehicle=mbattack&track=switchyard&solo=1). The sampled course is about 2,010 m long and 12.8 m wide. The current planner's tight bends near 386 m and 563 m test braking and exit drive. The opposite turn at 805 m tests steering reversal. The bends at 998 m and 1,241 m test whether the car can accelerate between corners. Distances are approximate centerline distances, not percentages of the spline index. Record apex error, speed 30 m after the apex, wall contacts, throttle lifts, correction count and sector times. Use at least three clean timed laps per candidate after familiarization. Compare medians, not personal bests. Do not tune the car to take a roughly 13 m bend flat at 80 km/h.

## 6. Six vehicles, nine courses

Use the six choices supplied by [race.js](../../src/race.js). The standalone page replaces the original viewer's menu. Retain the drive layouts, speed rankings and garage ratings. Tune on the most revealing surface first and repeat on asphalt to detect side effects.

| Vehicle and intended feel | First tuning decision | Primary drill and evidence |
|---|---|---|
| Mighty Boy Voltage • 215 km/h, FWD | Sharp turn-in, progressive steering, rapid unwind | Switchyard sectors 1–2, then Coastal. Measure curvature, speed recovered after the apex and small corrections at speed. Apply section 5. |
| Subaru XT Orchid • 220 km/h, RWD | Preserve extra lock and throttle control. Protect countersteer before tuning damping. | Link two marked bends at Industrial both ways, once by lifting and once with a fresh handbrake tap. Record time in drift, side switches, retained speed, recovery and the interior head turn. |
| Esprit Gulf Raid • 230 km/h, RWD | Keep rear weight bias and exit traction. Check lift-off rotation before increasing front response. | Portside around 59–67% distance, then Akina Sprint. Compare steady throttle, lift and brake release. Record yaw overshoot, minimum speed, downhill stopping distance and exit line. |
| EXA Arctic Works • 205 km/h, AWD | Keep differential redistribution. Tune recovery when grip returns. | Cross Alpine's ice zones with a small steering step and release. Log both axle forces, lateral deviation and settling time. Preserve the need for a lower entry speed on ice. |
| Toyota Desert Express • 165 km/h, AWD | Favor predictable landings while retaining suspension travel and the tall body. | Redstone crest and Dakar's four ramps. Compare centered launches with small angle errors. Check for zero airborne tire forces, grounded recovery and a clear view over the roof before braking. |
| Dakar Sunliner • 155 km/h, RV physics | Retain slower rotation, momentum and deep-sand capability. Keep the separate RV force path. | Outback's five ramps and a controlled packed-to-deep-sand excursion on Dakar. Compare speed loss, dig, rejoin time, roof clearance and dust occlusion. |

For every car run 50 and 80 km/h dry arcs, lift, brake, reversal and straight-line tests before editing its profile. Keep launch, braking distance and low-speed radius within 5% of baseline unless a specific improvement is documented. Require clean recovery left and right. Preserve existing drift checks, with no unintended side switch or more than 10% loss in exit speed or successful hold duration at matched entry speed. Record rally landing yaw and lateral deviation after 0.5 and 1 s. Investigate increases exceeding 10% or any new spin, wall contact or reset.

Use Coastal's tunnel for clearance and small high-speed corrections, and Akina Sprint for downhill visibility. Run solo first, then reproduce a pass, side contact and rear impact. Check view recovery after a spin, reverse, garage return, vehicle swap and entering or leaving Interior. Sunliner must still skip Interior.

## 7. AI and records

- **Watch AI Drive** runs through the shared tire model. Its steering normalization duplicates the physical lock schedule. Give both the same mechanical limit helper and apply surface scaling once. Skip player input aids. Run the existing routes before changing pace. If it misses an apex, compare predicted grip, braking demand and actual trajectory. Adjust braking reserve, preview or steering feedforward individually. Preserve jump protections.
- **Three rivals** in [opponents.js](../../src/opponents.js) use a guided line with separate speeds and passing logic. They do not inherit tire changes. Repeat isolated standing starts, then traffic. With Lotus selected, previous fastest times were about 72.9 s on Switchyard and 101.3 s on Coastal. Investigate a pace shift above 5%, persistent blocking, new pack contacts or squeezing through apexes. Avoid automatic catch-up or global speed changes based on one car.
- **Lap records** remain keyed by course, vehicle and assist. Compare candidates in isolated storage. Preserve personal bests and gate logic. If the change materially affects competitive comparisons, propose a versioned namespace separately. Leave circuit format unchanged.

## 8. Implementation and release checks

| Area | Ownership and integration |
|---|---|
| Replay | Add steering and camera tests under `scripts/` using fleet fixture helpers. Existing headless scripts import rewritten data URLs. Update affected resolvers if introducing runtime imports. |
| Camera | Change only Close Follow state, reset, cycle and updateVisuals hooks in `driving.js`. Isolate any new pure math beside `cameraTargets` in `drift-assist.js`. |
| Handling | Own sport profiles, axle calculations, input selection and force integration in `driving.js`. Extract testable pure helpers with clear units. Reuse scratch vectors outside the 120 Hz loop. Keep profile overrides scoped. |
| Calibration | Review `prepareDriver`, `driveAI`, and only if warranted the rival pace model. Keep the garage's displayed performance consistent. Avoid generated model or course edits. |

Run the corresponding checks from the repository root at each milestone, alongside the proposed replay tests.

```sh
npm run test:driving:presentation
npm run test:driving:fleet
npm run test:driving:player
npm run test:driving:surface
npm run test:driving:collision
npm run test:driving:visuals
npm run test:driving:fps
node scripts/test-ai-showcase.mjs
node --test scripts/opponents.test.mjs scripts/race-session.test.mjs scripts/engine-audio.test.mjs scripts/showcase.test.mjs
npm run build
```

The existing 75 AI cases cover nine vehicles over seven circuits plus the six active vehicles on Dakar and Akina Sprint. Keep deadlines, contact, reset and stall criteria, landing and wall checks. If shared simulation changes, also run the default driver, Ridge, Playground, Akina and Endless checks. Run timing-sensitive Endless alone. Record revision, commands, failures and retries.

### Playable evaluation

1. Compare baseline, camera only, handling only and combined. Use recorded poses for camera isolation, identical inputs for physics and live driving for comfort. Replaying the same controls on a new tire model changes the path.
2. Play Switchyard, Industrial and Dakar in short sessions. Alternate the order, use keyboard and a physical controller where available, and stop on discomfort. Skip the original exposure if it already causes discomfort. Rate steadiness, exit visibility, predictability and ease of correction from 1 to 5 with 5 best. Aim for at least 4 on each, no new discomfort and fewer involuntary corrections.
3. Capture a matched 16:9 clip and a narrow viewport clip. Record car, route, mode, assist, frame pacing and input device. Confirm no roof clipping, hidden exits, HUD in Interior or regressions in rank, reset and camera controls.
4. Report headless metrics, browser observations and actual driver feedback separately. Mark untested devices or comfort checks as unverified. A headless pass cannot establish that nausea is resolved.

### Decision rules

- If the centered camera hides the exit, first adjust sustained heading response or forward look distance. Avoid instantaneous lateral aim.
- If cornering improves only through a large speed loss, remove torque relief and inspect projection, slip and steering at matched speed. If the force trial corrupts brake balance or steering signs, disable it independently of the camera.
- If AI regresses, isolate the route and reproduce it with the same tire rules as the player. Revisit controller calibration before changing shared physics. Preserve the existing lap gates.
- Keep each accepted step independently reviewable. The first playable checkpoint is Close Follow and Voltage on Switchyard. Expand the tuning only after that combination is convincing.
