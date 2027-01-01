# Porsche 959 family · import and performance profiles

Source: `../lowpoly-modler/Showcase-Exports/Porsche 959.lowpoly` (composed project, format 51, five top-level placements). Regenerate with `node scripts/import-porsche-959.mjs` after editing the Modler project; output is five self-contained modules plus four atlas PNGs under `src/models/showcase/`.

## Model assembly

Each variant is flattened from its page hierarchy, baked into one root frame, and split into four hub-centred spin groups so the shared race wheel animation (steering front axle, rolling all four) works identically to the rest of the showcase fleet. Hub centres come from the Modler wheel groups. The Time Attack placement `TAFinal59 → rolling959` (the finished black carbon widebody) is imported alone; the `TAStudy` prototype comparison car is excluded. On the Midnight Special, the extended hub knuckles stay with the chassis rather than spinning with the tyres, and the radial tyre profiles are normalised so all four wheels are round and grounded with no turn-time wobble. Its sail-panel anime decals (`MSStickerL/R` dark backing plus `NKLeft/NKRight` Night Kids girl art) sit only 0.6–5 mm off the body/glass and ~1 mm off each other in the source project; the importer lifts the backing 14 mm and the art 22 mm along their outward normals so neither layer z-fights in perspective.

| ID | Modler root | Facets (tris) | Palette | Length × width × height (m) |
|---|---|---:|---:|---|
| `p959stock` | `stock959` | 48,915 | 83 | 4.09 × 1.95 × 1.21 |
| `p959attack` | `TAFinal59 → rolling959` | 92,175 | 52 | 4.95 × 2.34 × 1.55 |
| `p959dakar` | `Dakar186` | 97,314 | 111 | 4.49 × 1.95 × 1.33 |
| `p959midnight` | `Midnight` | 121,937 | 100 | 4.37 × 2.16 × 1.18 |
| `p959lemans` | `LM59` | 37,761 | 32 | 5.15 × 2.15 × 1.27 |

All five share the 2.28 m wheelbase of the real 959 (2,272 mm) and keep four steered/rolling wheels grounded at y = 0.

## Performance calibration basis

Stock 959 reference (Porsche factory / Road & Track / Car and Driver): 2,849 cc twin-turbo flat-six, 450 PS at 6,500 rpm, 500 N·m, 6-speed, PSK all-wheel drive, 1,450 kg, 317 km/h claimed top, 3.6–3.9 s 0–100 km/h, ~0.87 g skidpad, 70–0 mph in 166 ft (~51 m). The four competition variants are custom builds depicted in the model, so their output is estimated from their build (power level, tyre compound, aero and mass) relative to the verified stock baseline, then calibrated through the real 120 Hz driving fixture.

`pavedReference` values are measured on the flat dry pad with factory tune and Sport (auto) assists using `scripts/race-reference.test.mjs`: 30 s full-throttle speed in km/h, 0–100 km/h in seconds, and 100–2 km/h braking in metres.

Garage ratings are Grip / Drift / Off-road, matched to each build's physics:

| ID | Build / drivetrain | Tyres | 30 s top | 0–100 | 100–2 brake | Ratings | Chassis role |
|---|---|---|---:|---:|---:|---|---|
| `p959stock` | Komfort, 450 PS, AWD (25% front) | road | 311 km/h | 4.3 s | 36 m | 4 / 2 / 2 | balanced AWD grand tourer |
| `p959attack` | Unlimited Time Attack, ~900 PS, AWD (32% front), big-downforce carbon aero | slick | 315 km/h | 3.1 s | 25 m | 5 / 1 / 1 | technical hairpins: fastest launch/braking, sharpest turn-in, aero drag caps straight-line speed |
| `p959dakar` | 186 Works Dakar, ~500 PS, AWD (40% front), long travel | gravel | 244 km/h | 4.2 s | 40 m | 3 / 2 / 5 | loose-surface traction, softest suspension |
| `p959midnight` | 09-59 Midnight, big twin-scroll RWD, widebody | road | 332 km/h | 3.3 s | 35 m | 2 / 5 / 1 | drift specialist: loose dry grip, low slide plateau, poor dirt traction |
| `p959lemans` | 59 Le Mans Longtail, endurance RWD, low-drag longtail aero | slick | 344 km/h | 2.9 s | 30 m | 5 / 1 / 1 | top speed: lowest drag, long gearing, high-speed stability over hairpin agility |

All five keep the 2.85 L twin-turbo flat-six (95 × 67 mm, firing 1-6-3-2-5-4) but differ in turbo size, boost and exhaust, so each sounds distinct: the Stock car has small sequential twins and factory muffling (7.3 krpm, low ALS), Dakar runs rally sequential twins with strong induction and mid anti-lag (7.0 krpm), Le Mans uses high-boost endurance twins with a high-pitched spool through Inconel (7.6 krpm), while Time Attack and Midnight carry extra-large big-frame / twin-scroll turbos with deep slow spool, loud wastegate hiss and heavy anti-lag barks (7.6–7.7 krpm). Each race-fleet model anchors twin additive flame jets and a central backfire pop to its exported exhaust tips, scaled by turbo size.

Garage presents a collapsible **Porsche 959** group with the five builds nested under it; the vehicle dropdown keeps full model names. Each 959 also has a **Livery** selector in the Garage overview (factory plus four painted finishes; vertex paint is recoloured luminance-preserving and textured carbon is tinted through the material). The Setup tab adds a **Turbo size** tune (0.6×–1.4×) that scales peak torque, rev limit, spool inertia and the worklet's turbo whine/hiss/anti-lag pitch and loudness; 1× preserves the calibrated factory performance. The turbo boost simulation (`engine-effects.js`) tracks spool, vacuum-to-boost manifold pressure (`boostPsi` / `maxBoostPsi`, scaled by family and turbo size), anti-lag hold and blow-off, driving the engine audio and a HUD boost gauge (PSI bar, vacuum/zero marker, SPOOLING / FULL BOOST / BLOW-OFF / ANTI-LAG / VACUUM state) plus a Boost row in the telemetry panel. Boost is physical on the dynamics path: off-boost torque is 72% of calibrated output and reaches 100% at full spool, so turbo lag lengthens sprints and big turbos hit harder once spooled; `pavedReference` numbers above are measured with this model (Garage Rev and preview apply the saved tune and show live boost pressure).

**959 Legends** campaign (header button) chains five stages: Stock at Coastal, Dakar at Dakar Desert, Midnight drift at Industrial, Time Attack at Switchyard, and Le Mans at Portside. Stages unlock in order, progress and best time/place/score persist in `localStorage`, and Porsche variants now appear in rival grids on the matching courses.

All five 959s carry Hood, Bumper, Interior and Close Follow camera mounts; Interior hides the `glass959-*` panes for a clear cockpit sightline. Chase camera look-target smoothing is applied in car-relative space so the view does not lag, zoom or pitch down at 300 km/h.

Best-lap ghosts are recorded at 12 Hz alongside each lap record (closed circuits and open sprint stages), stored in the same `localStorage` record, restored per car/assist/setup revision and replayed as a translucent car with a live Ghost delta readout. Toggle with **G** or the Ghost button in the race panel.

Verification: `node --test scripts/porsche959.test.mjs scripts/showcase.test.mjs scripts/race-reference.test.mjs`, `npm run test:race:dynamics`, `npm run build`.
