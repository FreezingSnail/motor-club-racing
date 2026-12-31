# Motor Club Racing · driving and track review

29 December 2026 · Design review · [Play the reviewed build](https://freezingsnail.github.io/motor-club-racing/) · [Measurement notes and data](race-evidence/motor-club-method.md)

30 December follow-up · [Keyboard and phone controls, with paired driving results](motor-club-inputs.md)

**The next version should make a corner worth learning.** The driver ought to feel the nose settle under braking, know when the front tires are asking for less steering, and recognize which part of a bend will support an early return to power. Keep the immediate controls, generous grip, easy countersteer and quick retries. Put the realism into how those things change with speed, surface, load and line.

The [earlier demo](https://github.com/FreezingSnail/motor-club-racing/tree/bbcb700) had five cars and 25.1 km of road. Sections 1–3 document that baseline, including isolated experiments. The [December update](https://github.com/FreezingSnail/motor-club-racing/tree/f8e7add) keeps those cars, expands the roads to 46.48 km, and adds finite races, scored drifting, solo practice and phone input. Sections 4–6 explain what changed and what to tackle next.

**My next tuning pass would start with steering under braking and a single decision for drift entry.** Those two changes give a player a fair chance to repeat a line. Tune axle balance after that. The new courses expose the consequences of a mistake for much longer than the earlier short loops.

The times below come from scripted runs. No human lap records or physical phone tests are implied. The diagnostic steering, braking and damping variants remain experiments.

## 1 · Make driver inputs predictable

### A small correction should stay small under braking

At 100 km/h I tapped left for 50 ms from straight travel. The values are simulated angles at the front wheels.

| Car | Coasting | Braking | Change |
|---|---:|---:|---:|
| Mighty Boy Voltage | 5.18° | 13.18° | 2.54× |
| Subaru XT Orchid | 7.29° | 13.18° | 1.81× |
| Esprit Gulf Raid | 5.83° | 13.18° | 2.26× |
| EXA Arctic Works | 6.15° | 13.18° | 2.14× |
| Toyota Desert Express | 6.15° | 13.18° | 2.14× |

[The grip steering condition](../../src/driving.js) drops the keyboard ramp, analog shaping and vehicle-specific high-speed lock as soon as the brake registers. On the XT at half stick, moving the trigger from 4.9% to 5.1% changed the wheel angle from 6.78° to 10.31°. Both pressures are near the pad dead zone.

In a temporary Voltage test, keeping the steering map active gave 5.18° in both cases. The actual path still turned more under braking, 3.26° versus 2.99° after the tap and half a second of release. The original braking case turned 7.36°. That smaller difference is the kind of weight transfer a player can learn.

**Change** — Keep one continuous steering map through coast, throttle and service braking. Maintain separate keyboard rise, release and reversal rates. Blend toward extra countersteer only after a slide starts. Maintain direct control for recovery. Preserve the fine center of a stick and reserve useful adjustment in the last quarter. A brief handbrake tap should not suspend normal steering for more than a second while an invisible brake blend decays.

### The XT can miss a drift by one physics tick

At 100 km/h in Sport Auto, apply 30% brake for 300 ms, hold half-left from the chosen instant and keep the accelerator released. Measure the first second.

| Steering begins after braking | Peak sideslip | Speed after 1 s | State sequence |
|---|---:|---:|---|
| 100.0 ms | 14.5° | 80.8 km/h | Grip → entry → hold → exit |
| 108.3 ms | 63.0° | 66.8 km/h | Grip throughout |

The [physical handbrake impulse](../../src/driving.js) fires in both tests. The [drift controller](../../src/drift-assist.js) sees a fresh brake edge or a 100 ms buffer. Just outside that window, the driver gets the rear grip loss and yaw kick without the intended catch. A diagnostic using the start of the combined maneuver as the common edge gave **14.5° in both runs**. Merely suppressing the late kick still left about 42° in the second run.

Make one owner decide whether an entry was accepted and how strongly. Then feed that decision to the kick, rear grip, yaw assist, sound and indicator. Keep actual service-brake pressure available to the tires and exit logic throughout. The diagnostic changed what the assist saw, so it needs a proper separation of gesture and physical pressure before production.

- **Sport Auto** should make ordinary trail braking predictable. Keep an easy deliberate drift gesture on the XT and at Industrial. A held brake followed by a small line correction should be safe. Test a short overlap window with a soft fade, release hysteresis and a direct handbrake override.
- **Arcade** can accept a more generous brake-and-turn gesture, quicker transitions and more help preserving momentum. Give a lift a clear route back to grip.
- **Expert** should keep the same understandable input calibration with less help catching rotation. Expose what is still active. The present mode still has strong high-angle damping and a yaw ceiling.

Keep the good part of the XT. After the same 80 km/h entry and release of steering, 33%, 66% and full throttle produced about 28°, 35° and 52° of slide at two seconds. The middle throttle exited fastest at 82 km/h. That gives the player a meaningful choice between speed and showmanship. Preserve it through linked left/right turns.

### Fix low-speed recovery

On Switchyard from rest, holding only S for five seconds turned the Lotus about **341°**, with zero contacts. At negative forward speed, straight reverse looks like a 180° slide to [the forward recovery logic](../../src/driving.js). Even the other cars accumulated small alternating corrections. A held controller brake also left all five rolling at 1.2–1.4 km/h ten seconds after braking from 100.

Use a travel direction appropriate to the current gear for stability and slip feedback. Preserve actual world velocity for collisions, route direction and motion. Fade forward drift helpers and scoring out in reverse. Add a settled stop with a hill hold, a deliberate way to reverse on a pad and an immediate way to drive out of it. Verify straight reverse, reversing turns, brake-to-reverse, a downhill rest and backing off a rail.

## 2 · Tune how grip is lost and regained

### Braking and power currently share a loose-surface bonus

These are controlled, level tests. Braking distances run from 100 to about 2 km/h. The ice test starts at 100 even if that car cannot reach it on continuous ice under its own power.

| Car | Asphalt 0–100 | Asphalt brake | Packed dirt | Gravel | Snow | Ice |
|---|---:|---:|---:|---:|---:|---:|
| Voltage | 3.49 s | 28.9 m | 37.1 m | 35.9 m | 46.5 m | 69.0 m |
| XT | 3.25 s | 30.7 m | 44.0 m | 42.5 m | 54.8 m | 80.1 m |
| Esprit | 3.36 s | 31.4 m | 28.6 m | 28.8 m | 36.9 m | 57.0 m |
| Arctic | 3.78 s | 32.5 m | 25.9 m | 25.8 m | 32.2 m | 49.9 m |
| Toyota | 4.34 s | 36.7 m | 30.7 m | 30.0 m | 34.4 m | 49.9 m |

The Arctic stops roughly 20% shorter on gravel than on pavement. The Toyota accelerates to 100 in 3.01 s on packed dirt, and reaches 194 km/h after 30 seconds there. The garage advertises 175 km/h. That value is the tarmac equilibrium target. The emergency ceiling is 112% of it, and [surface traction scales power and service brakes together](../../src/driving.js). Rolling resistance and axle saturation also contribute.

Separate four things in the tuning data.

1. Engine output and gearing set the available wheel torque. Tire grip limits how much reaches the ground. AWD helps distribute it.
2. Brakes ask for deceleration independently of the powered axles. Keep front bias, give a loaded axle useful work and reserve lateral capacity for trail braking. The handbrake remains a distinct rear demand.
3. The surface determines friction, rolling resistance and sink. Tire choice changes those responses. Make a loose road an advantage for a rally car *relative to a street car*. A large straight-line braking advantage over its own dry-asphalt performance should be deliberate and explained.
4. Calculate initial loads, clip actual forces, then recompute load transfer once from delivered acceleration. The Toyota's first full-brake dirt tick requested about 14 m/s², predicted 93% front load, and delivered only 11.1 m/s² through its axles before drag. Requested force alone exaggerates the unload.

Keep the current speed targets for the first pass. Display measured dry 0–100 and 100–2 or a genuinely measured 100–0 after fixing rest. Label the speed as a paved reference. The garage currently presents internal force parameters as though they were measured performance.

### Catch excessive rotation while leaving the line to the driver

On a flat pad I ran 900 brake-and-turn cases across four non-drift cars, five surfaces, three speeds, three steering settings and five brake pressures. This deliberately stresses the controls. A count is not an estimate of how often players will spin.

| Temporary experiment | Runs over 30° of sideslip |
|---|---:|
| Shipped | 211 |
| Continuous steering during braking | 206 |
| Load-aware brake split alone | 177 |
| Continuous steering plus gentle damping of growing sideslip | 71 |
| Continuous steering plus stronger damping | 39 |

The steering change fixes predictability but barely changes how often the body gets away from the path. The gentler experiment opposed only rotation that was increasing the disagreement between body heading and travel. It left the wheels and velocity direction under driver control. In the Arctic at 100 km/h, full steering and half a second of full brake, peak slide fell from 50° to 36° while the path turned 31° instead of 29° at 0.9 seconds.

**Tradeoff** — In the 211 originally high-slip cases, average speed at 1.5 seconds increased from about 62 to 76 km/h with the gentler variant. Less scrub can make an assisted driver too fast. Test equal-speed arcs, recovery and sector times before choosing a gain. Keep deliberate drift, handbrake rotation, Expert, reverse and flight outside this intervention. Let rally cars take a larger initial set than the Voltage. Do not use a global yaw clamp to solve one car's problem.

### Give each car one clear reason to choose it

| Vehicle | Preserve | Next tuning target | Best test |
|---|---|---|---|
| Mighty Boy Voltage | Sharp front drive, short wheelbase, late braking | Tighter line on lift, progressive push on excess power and a front scrub cue before the rear moves | Switchyard first braking zone and right hairpin |
| Subaru XT Orchid | Rear drive, throttle-controlled angle and quick links | One drift-entry decision, a clean catch and predictable rear traction. It still uses the legacy front-force path, so compare wheel-frame forces separately | Industrial links and Akina downhill |
| Esprit Gulf Raid | Fastest high-speed road car, rear-drive rotation | Better low-speed recovery, manageable rear movement on loose exits, visible squat under power | Coastal tunnel exit and Redstone |
| EXA Arctic Works | Accurate AWD direction changes | Less abrupt snow-to-ice response and an advantage from throttle placement on exit | Alpine's two ice bands |
| Toyota Desert Express | Tall, heavy, planted under rough conditions | More suspension travel, controlled landing and an advantage over the Arctic on rough lines, with a cost in quick direction changes | Outback wash and Dakar landings |

In the original run the simulated Arctic won all four loose-surface courses. The Toyota is within 0.6 s on Dakar and about 1.3 s on Outback. Give it an advantage from the terrain it can carry speed over before giving it another engine boost.

## 3 · Build a road that the driver can feel

### What elevation currently does

[Track construction](../../src/driving.js) produces plan points and one height per point. [Road strips](../../src/driving.js) use that same height on both sides. Every one of the nine race surfaces has zero authored crossfall. The vehicle samples elevation near its center and pitch 1.1 m ahead and behind. About 80% of the uphill or downhill gravity component affects forward speed. The springs animate body lean and pitch, but [do not feed normal load back into grip](../../src/driving.js).

This means a long descent can make you faster, yet two equally steep places can feel almost identical even if one goes over a crest and the other compresses into a dip. A slide across a slope also needs gravity in the downhill direction independent of which way the nose is pointing.

### Repair the verges first

Several [shoulders](../../src/driving.js) are straight triangles to world height zero. [Physics](../../src/driving.js) often uses a smooth curve over that same distance. A vertical ray against the actual triangles confirmed these discrepancies at car-center positions.

| Location | Surface query | Rendered mesh | Difference |
|---|---:|---:|---:|
| Alpine sample 746, 11.7 m left | 21.89 m | 19.59 m | +2.30 m |
| Outback sample 698, 23.9 m left | 21.45 m | 19.10 m | +2.35 m |
| Dakar sample 108, 23 m right | 0.28 m | 0.50 m | −0.23 m |
| Redstone sample 224, 14.5 m right | 15.63 m | 15.63 m | <1 mm |

Redstone illustrates the second issue. The mesh and physics agree there, but 3.5 m beyond the road edge the surface has already fallen about 6.4 m. Extend a driveable verge to the barrier and start the terrain cut or fill beyond it.

Inside a tight bend, a wide offset can double back. The geometry check found 22 reversed wall segments on Outback and three on Portside. An Outback wall nominally at 42 m can project within about 39 m. Trim or join inner edges before meshing and derive collision from those same rail segments. Check local edge direction, nonlocal intersection, rail height and gate clearance.

### A lightweight implementation for the web

Keep the current two-axle handling solver. Add four inexpensive road contacts. Full rigid-body wheel simulation can wait.

1. **Measure along the route.** Cache cumulative plan distance in metres, tangent, right vector, elevation, grade, signed curvature, width, bank, surface, kerbs, walls and event markers. Convert authored percentages once. Migrate gate, map, finish and jump definitions with the same mapping. Sample spacing varies by up to 2× in the current Akina cut. Changing tessellation should never move an ice boundary or timing line.
2. **Generate one continuous strip.** Positive lateral distance points right. Define positive bank as right edge lower. For a simple bank use `height = centerHeight(s) − lateral × tan(bank(s))`. Add a gentle crown or a kerb shape only where authored. Use smooth ramps into and out of bank. Carry the frame through lane paint, roadside props, timing strips, barriers, shadows, skids, rivals and the camera.
3. **Drive on the triangles that are drawn.** Store left edge, center, right edge and verge rows. Subdivide where the road twists or turns sharply. Interpolate the appropriate triangle for contact height and smooth its normal for dynamics. Check the terrain below a lowered inside edge. Avoid a full-scene raycast per wheel.
4. **Use the actual tire positions.** The five models already expose four wheel centers. Their origins are near the axle midpoint. The physics axle arms are measured from the center of gravity. The Voltage's model front axle is about 1.075 m ahead of origin, its physics arm about 0.796 m. Account for the 28 cm difference. Cache bind positions before steering or body lean. Evaluate them at the fixed simulation pose. The presentation springs must not feed back into the contact positions.
5. **Resolve force in the road plane.** Project gravity into the local surface, then into the car axes. Apply it once, replacing the old pitch subtraction. Calculate support along travel, transfer it front to rear from delivered acceleration and side to side from tire demand. Combine wheel budgets into the two existing axles. Keep enough per-side information for split grip and kerbs. A tire on ice must not change all four tires in one tick.
6. **Keep the queries cheap.** Today's nearest-segment search scans a full course for each query. On Coastal, four added full scans would mean 960,000 extra segment candidates per simulated second before rivals. Cache the previous road cell, search a short neighborhood, then fall back to a spatial index for teleports, crossings and free roaming. Use height and route continuity to reject an adjacent hairpin. Profile frame times on target devices.

### Banking, crests and compression

Road camber here means the road's cross slope, separate from wheel alignment. A 4° inward bank across 12.8 m changes edge height by about 0.90 m. Its downhill gravity component is about 0.68 m/s². At 60 km/h in a 19 m bend the horizontal acceleration demand is about 14.6 m/s². The gravity component already changes the balance. A separate grip bonus could easily double-count it. See [OpenStax on banked turns](https://openstax.org/books/college-physics/pages/6-3-centripetal-force).

Near level, a first approximation to support per unit mass is `g × cos(gradeAngle) + speed² × verticalCurvature`, positive curvature in a dip and negative over a crest. At 100 km/h a 400 m vertical radius changes the load by roughly 20% of static weight. The same hill at half speed gives one quarter of that change. Use curvature along the traveled path, include the road normal's contribution on banked turns, and avoid adding the same effect again through the springs. Filter geometric noise before differentiation. See [the hill-crest force balance](https://physics.wooster.edu/wp-content/uploads/2024/01/LindnerMechanics.pdf#page=75) and [NVIDIA's vehicle simulation guide on suspension load and tire force](https://github.com/NVIDIAGameWorks/PhysX-3.4/blob/master/PhysX_3.4/Documentation/PhysXGuide/_sources/Manual/Vehicles.txt).

Start with a restrained grip response to load on ordinary roads. Let actual support reach zero for takeoff. Avoid giving every spline joint a launch impulse. If compression supplies unlimited extra grip it will become the only fast line. Give the driver an audible and visible cue when the chassis loads or unloads.

## 4 · How the new courses drive

The eight circuits have banked surfaces. The [road builder](../../src/circuit-road.js) generates a continuous strip out to the wall, splits it into triangles and uses the same diagonals for height queries. On those circuits, gravity acts along the grade at 80% strength and across the bank at full strength while moving. The axle model applies 38% of the vertical curvature term, limited to −1.5 and +1.1 m/s². This makes a fast crest lighten the car without launching it at every crest. It still uses a shared support estimate for both axles. Individual tire contacts and split grip remain future work.

| Course | Length | Peak bank | Best use and remaining weakness |
|---|---:|---:|---|
| Portside | 3.63 km | 1.69° | Learn braking beside the container stacks. Check whether sight lines leave a usable inside pass. |
| Switchyard | 3.66 km | 3.00° | Voltage turns and three timed sectors. The tightest measured radius grew from about 19 to 32 m. Preserve one distinctly slow entry if the wider rhythm feels too easy. |
| Coastal | 8.21 km | 2.98° | The Esprit can open up through the expressway and tunnel. Measure closing speed at the trap before raising the cap. |
| Industrial | 2.56 km | 2.50° | Two marked double-score sections. Test both directions of a transition while modulating throttle. |
| Akina | 6.58 km | 0° | The descent drops 414 m with five linked hairpins. Its next test is a gentle bank through one pair, keeping the next pair level for comparison. |
| Redstone | 5.21 km | 2.81° | One jump and a steep wash. Check the 18% peak grade under braking and verify landing clearance off the centerline. |
| Alpine | 6.17 km | 2.88° | About 158 m of cumulative climb and two ice bands. Rivals now brake ahead of ice. Give the front and rear tires separate transitions. |
| Outback | 6.69 km | 0.67° | A 34 m wide road, eight gates and five launches. Give the Toyota an advantage over rough lines. |
| Dakar | 3.79 km | 1.20° | Four dune jumps per lap. The 14 m sand shoulder allows recovery before the outer barrier. |

Akina is an original, compressed mountain route inspired by [the Route 33 descent](https://kitakan-snap.net/192) and [roadside photographs](https://jomokrtphoto.blog.fc2.com/blog-entry-825.html). The 255 m approach leads to four reversing traverses and a fifth fictional hairpin. The timing line sits 5 m before the end of the sampled centerline. The hotel forecourt lets the car roll out after finishing.

The [one-lap trials](race-evidence/motor-club-local-runs.csv) give each car a useful reference. Voltage led Switchyard at 100.30 s, the Esprit led Coastal at 147.12 s and the Arctic led Alpine at 188.14 s. The largest mismatch is Outback. The Esprit ran 131.63 s against the Toyota's 148.46 s. Try making suspension travel and landing stability matter there before adding more Toyota power.

## 5 · Feedback, visibility and landings

- **Jumps.** In the original Redstone run, the Toyota intersected rising ground by 34 cm and snapped up 36 cm in one tick. The updated circuits resolve touchdown when the surface catches the car, even if the car is still rising in world space. Rolling drag switches off in flight. Authored lift still controls the jumps. Next, compare vertical speed against the slope of the landing at the front and rear axles, and let hard impacts cost time through suspension recovery.
- **Camera.** On the former Outback layout an 80 ms pitch filter reduced the peak cockpit rotation rate from 169 to 42°/s at 60 Hz. Dakar went from 85 to 35°/s. The updated cockpit and hood use that filter on the revised roads. Keep the unfiltered bumper as a diagnostic. Test reversing, transitions, blind crests and a full descent with a human driver before judging comfort.
- **Sound.** Separate front scrub, rear slip and loose-surface spray. Use a short, quiet rise in front scrub when more lock stops improving the path. Let sustained rear slip settle to a lower level. Keep the engine audible through a linked slide. Compare with the same input replay and fixed output level.
- **Phone.** Sliding a thumb toward the gap gives partial lock. The touch controls feed the existing controller curve. Keep a landscape run and a portrait run in every test, including cancellation, opening Garage mid-run and changing orientation. The cockpit hides live instruments while retaining driving controls.

## 6 · What to test next

Race has three rivals. Circuits below 4 km run for two laps, longer ones for one, and Akina ends at the painted line. Solo is a timed practice choice. Drift rewards new forward distance, speed and angle, with a chain up to ×5 and marked double zones at Industrial. Auto enables drift assistance in Drift. Arcade and Expert stay selectable. Watch AI is unranked practice, including after a takeover. It follows the racing line and can finish a demonstration with zero drift points.

The [45 full races](race-evidence/motor-club-events.csv) finished without resets. Watch AI placed second 10 times, third four times and fourth 31 times. It never won. The earlier spacing test reduced combined rival contact from 231.96 to 0.83 seconds over 45 single runs. That solved prolonged pushing but revealed how readily the demonstration driver settles behind traffic. It is a conservative reference for a human player.

1. **Control predictability.** Repeat the 50 ms taps and the 100–108 ms XT brake test. Aim for less than 10% steering-angle variation from adding light service brake and less than 5° peak-slip variation between adjacent entry ticks. Preserve the different throttle-controlled exit angles. Check both hands on a real phone.
2. **Recovery.** Target less than 2° heading drift in five seconds of straight reverse on level ground and a stable controller stop on a slope. Keep the handbrake available for deliberate rotation.
3. **Passing.** Give Watch AI a temporary inside or outside target with an abort rule when space closes. Test each rival against the same car's solo acceleration, gearing and surface limits. Measure time spent following, passes completed without contact and finish gaps. A player should be able to see where a rival gains time. Check actual driver results before adjusting difficulty.
4. **Road feel.** Test two wheels on ice, off-center takeoffs and a banked downhill hairpin. Require continuous contact height within 1 mm on the mesh, no tunneling at touchdown and a stable horizon. Run at 30, 60 and 120 Hz rendering with fixed physics steps.
