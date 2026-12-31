# Player arcade drift validation

Historical record of the first fixed-curvature assist. It is superseded by the
balanced steering-and-tap player trial. See `experiments/balanced-live/README.md`
for current verification; the numbers below describe the earlier implementation.

Implementation record for `docs/arcade-drift-handoff.md`. This is deterministic
and automated-browser evidence, not a human feel approval.

## Files

- `src/drift-assist.js`: pure player controller (`stepDriftIntent`,
  `computeDriftAssist`) plus `DRIFT_TUNING`.
- `src/driving.js`: player-only integration, input/ownership invalidation,
  handbrake profile, telemetry, and the headless-only `test` flat sweep.
- `scripts/test-player-drift.mjs`: scripted analog-gamepad scenarios and
  assertions.
- `scripts/test-driving.mjs`: resolves the new module in its data-URL loader so
  the existing AI runner keeps its CLI, environment, JSON fields, and checks.
- `package.json`: `test:driving:player`.
- `docs/drifting-reference.md`: current controls, calibration, limitations, and
  measured results.

No policy files, training reports, meshes, track layouts, or other variants were
changed. No training, promotion, or deployment was run.

## Reproduction

```sh
npm run test:driving:player
npm run test:driving
npm run test:driving:ridge
npm run test:driving:playground
npm run test:driving:akina
npm run test:driving:fps
npm run test:driving:vectors
npm run test:driving:spin
npm run test:driving:promotion
npm run build
```

`test:driving:player` uses the real vehicle loop in Node with a stubbed DOM and
renderer, a fake standard gamepad for normalized analog input, and the
headless-only flat sweep (`options.testFixture`). The fixture is not in
`TRACK_ORDER` or the product selector. Its reference path is never used by the
controller.

## Results

Player sweep, left and right (`npm run test:driving:player`, exit 0):

- 0.2-second entry at 24.6 m/s.
- 45–65 degree samples: 92.5% of a six-second hold.
- Mean speed 22.7 m/s, 92.3% of entry; every hold sample at or above 22.2 m/s.
- Effective radius 75.8 m; 102.7 degrees of accumulated travel-heading change.
- Maximum measured slide 56.3 degrees; zero spins and zero resets.
- Left/right speed, angle, and radius within 0.2%.
- Brief 0.2-second countersteer kept at least 47 degrees and widened the measured
  arc; sustained countersteer recovered below 10 degrees.
- Lift and brake removed positive speed support immediately; braking reduced
  speed from 22.5 to 10.7 m/s.
- Linked transition changed side in about 0.65 seconds with no measured speed
  loss and no spin.
- 30/60/120 FPS runs matched within 0.5% for speed and angle.
- Pure controller checks reject low speed, reverse, airborne, and contact
  invalidation; mirrored force requests are symmetric.

AI regression checks were unchanged from the pre-change baseline:

| Track | Laps / finish | Mean speed | Max slide | Spins | Resets |
| --- | --- | --- | --- | --- | --- |
| Figure Eight | 6.3 laps | 12.29 m/s | 71.2° | 0 | 0 |
| Ridgeline Run | 5.15 laps | 15.7 m/s | 73.0° | 0 | 0 |
| Playground | 2.78 laps | 24.04 m/s | 72.2° | 0 | 0 |
| Akina | 93.2 s finish | 10.5 m/s | 72.6° | 0 | 0 |

`npm run build` passed (Vite chunk-size warning only).

## Browser probe

Headless Chrome (SwiftShader) was driven through CDP against the Vite page.
Keyboard input was dispatched to the focused driving canvas; screenshots are in
`docs/qa/arcade-drift/`.

- Playground, right-hand entry: 90 km/h before entry; after a 0.18-second
  Space+D tap and release, the gauge held 59° at 84 km/h, then 47° at 82 km/h.
  The screenshot shows the measured vectors, smoke, skid marks, speedometer,
  drift gauge, and W input indicator.
- A brief opposite tap reduced the slide to 44° without immediately collapsing
  grip. Sustained opposite input reached grip but the scripted line then left
  the painted course.
- Watching the AI: **V** and the **VECTORS** button both toggled vectors while
  the AI button stayed on `TAKE CONTROL`, confirming visualization does not
  hand control back.

Limitations: this was automated headless-browser input, not a human handling
playtest. It did not objectively verify front-wheel countersteer animation or
physical gamepad hardware, and the scripted Playground line did not complete a
clean sustained exit without leaving the road. Figure Eight, Ridge landing, and
Akina rail contact were only covered by their deterministic AI checks; no
browser interaction was performed on those tracks. No moving full-screen
capture was retained.

## Remaining tuning notes

- Speed support is limited to 12 m/s² rather than the plan's initial 6 m/s².
  At 45–55 degrees of slip, measured tyre and scrub losses exceeded a 6 m/s²
  residual, so the car could not retain its entry speed. The value remains
  bounded and is only applied with throttle and no brake.
- The normal-force residual limit is 10 m/s² and the total turn limit is
  12 m/s². A 6 m/s² residual could not widen the baseline drift arc enough to
  reach the 55–150 m radius target.
- Keyboard steering is binary, so a full-lock entry at very high speed can still
  produce a large transient angle; the player entry impulse is reduced and
  steering softens as assistance engages, but this is not a claim that every
  entry line is safe. The controller deliberately does not use route points.
- No pre-change player baseline was captured in this session, so the player
  metrics are implementation results rather than a before/after comparison.
