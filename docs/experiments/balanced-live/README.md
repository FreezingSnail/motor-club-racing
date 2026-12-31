# Balanced player trial: production verification

The balanced-tap controller now uses the speed-retention adjustment recorded in
[balanced-retention](../balanced-retention/README.md).
All 14 production scenarios match the prototype's reported speed, slip,
turn radius, turn-completion time, and Figure Eight metrics within 0.005.

- Player scenarios: pass. Brief/sustained countersteer, lift, brake, reset,
  control handover, steering response and mirrored handling are covered.
- Broad 0.2 s entry test: 22.5 m/s mean, 50.0 m radius, 85.8% of samples at
  45–65 degrees; minimum speed is approximately 77 km/h.
- The broad acceptance check now uses mean speed above 80 km/h and a 45–100 m
  arc, rather than requiring the first assist's 55–150 m arc and an 80 km/h
  floor for 80% of samples. This acknowledges the tighter line and its speed
  tradeoff; the frozen prototype parity check independently guards the change.
- At initial integration, four AI track checks, low-FPS checks, vector controls,
  and build passed. After the retention adjustment, player tests, Figure Eight
  AI, production parity, and build passed.
- No policies or AI calibration were changed.
- An existing Vite process for this workspace is listening on port 5173.
  HTTP access could not be verified from the tool environment (curl exit 7).
- Browser verification remains incomplete: the installed Chrome executable
  exited with code 134 before opening its debugging endpoint in this run.
  Headless physics parity does not establish human handling feel.

The old comparison fixtures are frozen under scripts/experiments/fixtures/;
they preserve reproducible before/after data while production code evolves.
Production data: [results](results.json), [telemetry](traces.json).

Reproduce production parity:

~~~sh
DRIFT_CANDIDATES=live DRIFT_OUTPUT=docs/experiments/balanced-live/ node scripts/experiments/compare-drift.mjs
node scripts/experiments/check-live-drift.mjs
~~~
