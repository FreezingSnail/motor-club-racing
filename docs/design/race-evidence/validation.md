# Race handling and Close Follow results

Implementation through `16ae600`. Reference physics at `fcdc221`. See [the plan](../race-handling-and-close-follow.md), [baseline arcs](voltage-baseline.csv) and [baseline slaloms](camera-baseline.csv). Measurements are from gameplay simulation. Human comfort remains unverified.

## Mighty Boy Voltage

Each powered turn starts straight, then applies full throttle and full steering for one second. Radius uses travel direction and distance. A smaller radius means a tighter path. Baseline and candidate use the same sweep order.

| Entry | Effective radius before → after | Change in travel direction | Exit speed |
|---|---|---|---|
| 80 km/h | 40.4 → 31.8 m | 36.3° → 44.5° | 102.5 → 95.6 km/h |
| 120 km/h | 74.2 → 58.5 m | 27.5° → 33.7° | 134.6 → 126.7 km/h |

The front axle now resolves both tire forces along the turned wheel axes. The associated drag costs exit speed. No extra torque cut was added. With speed held within 0.4 km/h of the reference mean, the full-lock radii improved from 21.87 to 20.57 m near 80 and from 51.74 to 48.37 m near 120. The gamepad test increases the constant throttle bias from 0.30 to 0.51 to match speeds. Compare these runs separately from the full-power sweep. The steering sweep retained useful response beyond 60% stick travel.

The six-car player test measured full-power 80 km/h radii of 31.9 m Voltage, 42.7 m Orchid, 55.0 m Esprit, 47.5 m Arctic, 52.8 m Toyota and 34.9 m Sunliner. Minor differences between suites reflect the first frame above the speed threshold. The braking test stops measuring at 0.55 m/s to exclude coasting after the service brake cuts out. All six stayed within 5% of baseline. Both directions of the XT drift link regained hold and retained at least 90% of speed.

## Close Follow

| Peak view rotation in the four-second slalom | Before | Camera only | Combined |
|---|---:|---:|---:|
| Fresh 60 FPS | 122.8°/s | 39.2°/s | 44.7°/s |
| Reused fixture, last 120 FPS run | 245.5°/s | ~39°/s | 44.8°/s |
| Mixed 30/60/120 FPS | 120.2°/s | 39.6°/s | 45.2°/s |

The camera-only build is `35780c1`. With both changes, 60 FPS total pan fell from 147.2° to 86.6°. A stationary half-turn test left 8.53° of error after 1.1 s at all three cadences. The 75°/s test budget applies to steering reversals. A full spin can rotate the camera faster.

## Verification

- From the repository root, run `npm run test:race:feel` to check wheel force math, player cornering, keyboard taps, camera transforms, six-car braking and reversals, and drift links. `node scripts/test-voltage.mjs --trace` prints per-frame CSV. For comparison with the old driving source use `--baseline` for the old matched-speed controller and `node scripts/test-close-follow.mjs --report` for the original rig.
- The 75 cases in `node scripts/test-ai-showcase.mjs` finished without contacts or resets. Voltage completed Switchyard in 66.1 s. The guided opponent benchmark stayed at 72.9 s on Switchyard and 101.3 s on Coastal for the fastest of three rivals with Lotus selected. No rival speed adjustment was warranted.
- A separate automated steering controller used the player input path with the planned line on Switchyard. Three clean laps, including the standing start, took 82.78, 80.22 and 80.20 s versus 82.38, 79.88 and 79.88 s originally. This conservative speed-controlled check validates recovery and clearance. It did not establish a faster lap.
- Presentation, fleet, player drift, surface, collision, visuals, frame rate, default AI, Ridge, Playground, Akina, engine, race-session, showcase, opponent and production build checks passed. Endless passed on an isolated retry after a timing-only failure under concurrent load. Vite still warns about large chunks.
- Headless Chrome showed a centered car and visible road in the Switchyard comparison at the same course position, at the exit and in a narrow viewport. Checked Toyota takeoff and landing on Dakar and Sunliner roof clearance in the Coastal tunnel. The live race page opened in Close Follow via `camera=close`, received synthetic W/A/D commands and updated position from fourth to third.
- The browser checks were automated. No physical gamepad, subjective nausea score or human timed laps were available. The original and updated clips use the simulated driver and have slightly different speeds. Do not interpret the headless results as a comfort guarantee. Test the current view directly and stop if uncomfortable.
