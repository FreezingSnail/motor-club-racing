# Sustained-slide speed adjustment

Player feedback: cornering improved, but sustained slides lost too much speed.
Two speed-support parameters changed; steering, tyre calibration, yaw control,
Space-tap impulse and cooldown remain as in the balanced prototype.

| Parameter | Before | Applied |
| --- | ---: | ---: |
| Full into-slide target-speed reduction | 25% | 18% |
| Full into-slide speed-support reduction | 70% | 60% |

The support acceleration cap remains 10 m/s². A trial raising that cap to 12
without adjusting the steering reductions had little benefit during a gentle
slide. The selected change retains more speed when steering into the slide.

Same six-second 25 m/s entry and full-steering script:

| Measurement | Before | Applied |
| --- | ---: | ---: |
| Mean speed | 63.1 km/h | 67.0 km/h |
| Final speed | 47.0 km/h | 54.9 km/h |
| Effective turn radius | 16.1 m | 18.5 m |
| Mean slip angle | 51.7° | 51.8° |

The 14 m/s hairpin reaches 180° of travel-heading change in 2.75 s with either
calibration. The retap version reaches it in 2.68 s. No spins occurred in these
scenarios. Faster sustained turning does widen its arc slightly; these are
headless response measurements, not proof of human feel or corner-exit clearance.

The production player suite, Figure Eight AI check and build pass. All 14 live
comparison scenarios match this adjusted candidate at reported precision.

Reproduce the candidate:

```sh
DRIFT_CANDIDATES=balanced-tap DRIFT_OVERRIDES='{"cornerSpeedCut":0.18,"cornerSupportCut":0.6}' DRIFT_OUTPUT=docs/experiments/balanced-retention/ node scripts/experiments/compare-drift.mjs
```

[Metrics](results.json) · [Physical telemetry](traces.json) · [Production verification](../balanced-live/README.md)
