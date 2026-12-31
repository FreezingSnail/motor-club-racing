# Close Follow validation plan

Companion to [race handling and Close Follow](race-handling-and-close-follow.md). These are proposed checks. The exploratory measurements below are headless and cannot establish player comfort.

## What to isolate

In `src/driving.js`, Close Follow applies position and look target immediately. Its horizontal sightline relative to the filtered direction has angle `atan2(turnLead - 0.45 * lateralOffset, distance + lead)`. Rapid yaw-rate reversals therefore swing the view even with a smooth boom. The short boom magnifies this effect.

| Exploratory variant at 60 fps | Peak absolute view yaw rate (°/s) |
| --- | ---: |
| Current | 123.6 |
| Remove sway only | 125.0 |
| Remove turn lead only | 39.5 |
| Remove both | 39.1 |

Start with the existing facing/travel filter. For Close Follow alone, put the eye and aim on the same horizontal axis through the rendered vehicle anchor, keep longitudinal look-ahead and use world up with zero applied camera roll. Keep other modes' offsets and vehicle suspension intact. Hold height, speed zoom and FOV behavior constant for this comparison. If vertical bounce or zoom remains uncomfortable, measure pitch rate, vertical anchor travel and FOV rate separately before tuning those channels.

## Repeatable regression

The current `scripts/test-driving-presentation.mjs` bounds on sway, roll and FOV miss optical yaw. Add a dedicated case with real camera transforms. Run existing presentation checks alongside it.

Use the fixture setup in `scripts/test-fleet-handling.mjs` through the line before `const results`, including the enlarged flat Figure, testFixture enabled, default 1:1 aspect and mocked gamepad. Start a fresh instance per variant and cadence. Call `select("mbattack")` (Sport Auto, default 60 fps reset).

- Cycle until `cameraName()` equals `Close Follow` (Interior availability varies). Call `frame({throttle:1},fps)` until telemetry speed × 3.6 reaches 100 km/h. For frame i starting at zero, apply half throttle, no brake or drift and steer +1 for even `floor(2*i/fps)`, −1 for odd. Use the same frame helper. Collect four seconds at each of 30, 60 and 120 fps with fresh state. Record revision, inputs, frame times and contact/reset counters. Reject contaminated runs with unexpected cuts or collisions.
- After each update read `camera.getWorldDirection(d)`. Compute `yaw = atan2(d.x,d.z)`, then `rate = atan2(sin(Δyaw),cos(Δyaw)) / Δseconds` in radians/s and convert to degrees/s. Reject nonfinite poses or a near-vertical sightline. Start differences at the second steering sample. Exclude only intentional cuts and zero-time samples from derivatives, checking their poses separately. Report peak and p95 absolute rate, peak angular acceleration and the frame of each peak.
- Require **≤75°/s peak on the alternating-steer case**. This is a regression budget for that input. Log other scenarios separately. Verify absolute horizontal cross-track error between the eye-to-anchor vector and normalized ground-plane sightline below 1 mm and absolute world Y of the unit camera right vector below 1e−5. Use renderX/renderZ, since simulation coordinates can be a step ahead. Compare identical inputs across modes at each cadence for unchanged physics and race progress. Repeat the original and candidate cameras on the same handling revision to isolate camera changes.

Also run a mixed cadence repeating 1/30, 1/60 and 1/120 s with steering keyed to elapsed time. Stress repeated resets in one instance separately. The reused fixture reproduces a second issue. Keep one demo and clock, running Chase at 30, 60, 120 fps followed by Close Follow at 30, 60, 120 fps. Reset before each run with the helper above. The last run reached 245.5°/s on steering frame 377 (zero-based), versus about 125°/s on a separate sweep. Across that one render interval, telemetry elapsed time advanced two simulation ticks and car yaw rate rose from 12.25 to 27.97°/s. The camera consumes the latest yaw rate even though car position is interpolated.

Keep this sequence as a regression case. Log elapsed time, accumulator remainder, tick count, rendered heading and raw yaw rate around each peak. Eliminate direct yaw-rate aim first. Use interpolated orientation if the double-step artifact persists. Do not change physics stepping merely to hide a visual artifact.

## Direction and recovery

If the existing normalized vector blend stalls near opposite directions, test a Close Follow angle filter. Use the existing normalized 55% facing / 45% travel target with facing alone at speed ≤2 m/s or non-forward travel. For positive presentation dt in seconds, wrap target minus current yaw to the shortest arc and advance by `error * (1 - exp(-3*dt))`. Rebuild the axis as `(cos(yaw), -sin(yaw))`. This gives a ~0.33 s time constant and ~1 s to remove 95% of a stationary target error. At exactly opposite headings retain the previous turn sign, falling back to a deterministic sign. Hold the last valid axis on invalid input, initialize from spawn heading, and reseed on reset, teleport or mode entry. Test ±π crossings, a 180° spin, stop/reverse, pause/resume, a long frame and switching from a rolled drift. Verify no stale roll, single-frame Chase pose, oscillation or invalid projection.

A constant 90°/s bend can leave roughly 30° of lag at this gain. A global 75°/s clamp would accumulate further error. Replay both directions of a tight hairpin and a sustained slide. Plot wrapped travel-to-view error during forward motion, time to recover after straightening and projected lane center ahead. For a held straight target require ≥95% error decay within 1.1 s. Flag sustained loss of the exit or a newly obscured apex against baseline. If needed, raise gain smoothly for sustained large errors and re-run the reversal case. Avoid introducing instantaneous steering offsets.

## Rendered and human checks

Use the race demo's C control and confirm the mode label. Compare matched baseline/candidate clips at the same resolution, aspect, car, route and speed, including a short car and a tall vehicle. Check left/right corrections, hairpin entry through exit, countersteer, crest, rough ground and restart for horizon tilt, clipping, lane visibility, zoom pulses and visible recentering. Include Chase as a control and smoke-test each available mounted view.

Separately record actual display, frame pacing, input device, run order and driver feedback. Alternate order across willing testers. Ask about discomfort, ease of predicting the exit and missed corrections. Stop on discomfort and record incomplete trials. Report headless metrics, rendered observations and hands-on feedback separately, marking unrun checks explicitly.
