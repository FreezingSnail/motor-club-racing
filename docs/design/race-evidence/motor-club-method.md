# Motor Club measurement notes

[Driving review](../motor-club-driving-review.md) · 29 December 2026

The starting point was the standalone [bbcb700 distribution](https://github.com/FreezingSnail/motor-club-racing/tree/bbcb700). A local build matched its JavaScript bundle by SHA-256. The updated distribution is [f8e7add](https://github.com/FreezingSnail/motor-club-racing/tree/f8e7add). Timing uses simulated seconds and 120 physics steps per second. These measurements are deterministic diagnostics, not a survey of players.

## Original build

- [Controls](motor-club-controls.csv) compares a left key tap with and without full service brake at 100 km/h. Record steering at release and the direction of travel another half second later. The shaped variant retains the grip steering map under braking.
- [XT timing](motor-club-xt.csv) applies 30% brake for 300 ms, moves to half lock after 0–40 ticks, coasts and measures peak absolute sideslip through one second. The temporary trial lets the combined maneuver trigger both the physical and assisted entry.
- [Car tests](motor-club-cars.csv) start on a level surface, accelerate to 100 km/h and record speed at 30 seconds. Brake separately from 100 to 0.55 m/s. For the one-second powered and coasting turns from 80 km/h, effective radius is path distance divided by heading change of the velocity vector in radians.
- The 900-case stress test uses four non-XT cars, five surfaces, 60/100/140 km/h, 35/65/100% steering and 15/35/60/80/100% brake. Release brake at 0.5 s, straighten at 0.9 s and use half power to 1.5 s. Count peak absolute slip over 30° while faster than 18 km/h. The damping experiment opposed growing sideslip at gains of 3 or 6, capped at 5 rad/s². It faded in over 0.075–0.26 radians and 6–12 m/s.
- [Original geometry](motor-club-routes.csv) measures plan distance, grade between neighboring points and approximate radius from nearby chords. [Original runs](motor-club-laps.csv) separate Watch AI from the three rivals. [Jump traces](motor-club-air.csv) use the Toyota. Clearance is relative to the road below the car center. The camera comparison samples vertical viewing angle each frame, skipping the initial half second.

## Updated build

- [Roads](motor-club-local-routes.csv) sum horizontal chords and 3D chords separately. Grade uses adjacent samples. Radius uses the change in heading across four samples each side. Peak bank is the largest absolute arctangent of cross slope. The Akina centerline includes 5 m beyond timing. Radius estimates depend on sampling.
- [Single runs](motor-club-local-runs.csv) compare five Watch AI cars across nine courses, first alone and then with three moving opponents. Each trial ends after one lap or at the pass gate. Contact time counts physics ticks with a rival collision, including intermittent touches. The last column is the earlier spacing policy.
- [Full events](motor-club-events.csv) use the release lap counts and a standing grid. Select each car, enter Race, start Watch AI, update at 10 Hz with internal 120 Hz steps and stop at the result. Peak speed is sampled at 10 Hz. Contact onsets include all distinct starts of contact, which can happen repeatedly during one encounter. Times exclude the countdown. Names in the files are the internal vehicle and track IDs accepted in the play URL.
- The strongest automated evidence covers launch, ordered gates, complete races, touch equivalence, cancellation, record eligibility, road contacts and landings. Chrome with device emulation covers layout, real page inputs and WebGL rendering. Physical phones, gamepads, driver comfort and subjective audio quality still need hands-on checks.

From the local source checkout, run the following commands to reproduce the regression checks. The public repository contains the production build. The CSV files retain historical experiments whose temporary changes are outside the production code.

```sh
cd poc
node --test scripts/{akina-pass,circuits,circuit-rivals,race-session,race-event,race-mode,opponent-finish,race-touch,race-touch-driving}.test.mjs
npm run test:race:feel
npm run test:driving:surface
```
