# Driving model motion

Vehicle-specific animation lives in `src/driving.js`; it only changes render
transforms. All vehicles share the existing simulation and drift assist.
Campout and Longhaul wall contacts use a pickup footprint derived from its mesh bounds,
rotated with the simulation heading. This covers the offset cab/nose and rear
corners at world boundaries, Akina rails and Playground curbs. The trailer does
not contribute physical collision forces: near walls its visible articulation
is constrained to a safe pose where one exists. If every allowed pose is
obstructed, it uses the least penetrating pose; it cannot move the pickup to
make room. Clearance checks use flat horizontal footprints, independent of
render interpolation and body lean.

- Campout: the trailer, axle, tongue and coupler share a pivot at factory
  coordinates (0.36, 0.46, 0). Models face +X, with Y up. The parked silhouette
  is preserved by subtracting that pivot when reparenting the trailer meshes.
  Ordinary turns create yaw lag. Drift entry reverses the articulation so the
  trailer tail swings outward around the hitch, exaggerating the pickup's drift
  angle. The targets blend smoothly between roughly 7 and 29 degrees of slip.
  A damped spring delays direction changes,
  fades at low forward speed and in reverse, and limits articulation to about
  52 degrees. Reset and vehicle changes clear trailer motion.
- Longhaul reuses the Campout pickup with a bed-mounted fifth wheel at factory
  coordinates (1.0, 1.4, 0), above the rear axle. Its tandem-axle trailer
  uses one continuous swept shell with a raised front compartment over the bed.
  The lower nose sits 0.74 units behind the pickup bumper when parked; the
  upper step comes within 0.29 units. Its shell and kingpin share the bed mount pivot and
  visual-only articulation and wall clearance behavior. Its wider chase framing
  keeps the longer rig in view; visual framing remains to be reviewed in browser.
  Longhaul uses a moderately softer, more damped spring and a smaller drift
  articulation target (up to 0.65 radians). It follows changing targets freely,
  without hard speed or acceleration caps that delayed countersteer. Pickup
  countersteer and Campout's existing swing response remain intact.
- All eight models have paired front steering axles, including their wheel hubs.
- Daytripper has softer body motion; Rambler has stronger, slower sway;
  Campout's pickup has tighter motion; Silverline has restrained, slower lean
  and less acceleration pitch. Factory proportions remain intact.

Verification: `npm run test:driving:collision` checks front/rear/rotated
pickup contacts at world bounds, contacts with both rail sides, and trailer
clearance when articulation has room. It compares identical trajectories with
trailer wall avoidance enabled and disabled, including checks at 10 fps.

Verification: `npm run build`, `npm run test:driving:visuals`,
`npm run test:driving:player`, `npm run test:driving:fps`, and
`node scripts/test-driving.mjs 1 vehicles` passed. The visual-motion test uses
real factories and the real driving update loop with a mocked canvas/renderer.
It checks steering, ordinary-turn trailer lag, strong drift swing in both
directions, articulation limits and reset at 10/30/60 fps. Since comfyRV-dj9
the nine models intentionally have distinct physical handling profiles, so
identical-trajectory parity is obsolete: each model now deterministically
syncs its own simulated state (repeat-run equality) and its trajectory
measurably differs from the Roadliner baseline. Handling differences are
proven by `npm run test:driving:fleet`; Roadliner physics is unchanged.

Rendered review remains incomplete: starting Vite was denied with bind EPERM;
an existing server was reachable on port 5173, but the installed Chrome headless
process exited with code 134 and no diagnostic output. No browser capture
endpoint was available. Geometry and runtime assertions are not rendered visual
evidence; composition and the subjective motion still need an in-browser look.

Independent Longhaul review: `npm run test:driving:hitch` checks 135 combined
heading, body-roll and trailer-yaw/roll poses with the real parent scale
compensation. The kingpin stays on the bed mount, trailer motion leaves pickup
meshes fixed, and the shell and raised compartment clear the pickup. The
continuous side profile integrates the raised compartment, and all four tandem
tires touch flat ground. Shell clearance uses triangle intersections against
pickup part bounds, rather than the concave shell’s enclosing box. The trailer wall
footprint includes the slightly wider hubs. These are structural and runtime
checks; a rendered appearance review remains unavailable. Reset-camera frustum
checks also keep the whole rig in view, and Longhaul motion and rail-clearance
checks pass at 10, 30 and 60 fps (rail checks at 10 and 60 fps).

Longhaul grounding now compensates for pickup body tilt at the fixed kingpin,
aligns the trailer with the terrain and checks tire-width support corners plus
the chassis underside. This changes only trailer orientation. Grounding is
skipped in flight. `npm run test:driving:grounding` checks transformed mesh
vertices against flat and sloped ground under pickup pitch up to ±0.5 radians,
roll ±0.18, and trailer yaw ±0.9, with the parent scale compensation. Real-loop
visual tests also check the contact points at 10/30/60 fps; existing trajectory
trajectory-determinism, distinct-profile and rail-clearance checks pass.

Longhaul body review: [three-angle mesh diagnostic](artifacts/longhaul-unified-body/mesh-review.png) shows the current unified shell, roof transition, close-fitting swept nose, and a 0.85-radian swing. It uses actual factory geometry and painted atlases in a software orthographic renderer; final PS1 effects are omitted. The enclosing OBB of a concave fifth-wheel profile would falsely cover the empty neck area, so clearance checks intersect the actual shell triangles with conservative pickup-part boxes. An additional check found no hull/neck/cab intersections in 45 grounded combinations of pickup roll/pitch ±0.18 and trailer yaw up to ±0.9. The actual gallery setup also frames the complete rig at aspect ratios 0.75, 1, and 1.6.

Longhaul response checks in `test:driving:visuals` measure drift entry and
countersteer in both directions at 10/30/60/120 fps. The trailer reaches
0.5 radians of swing in 1.70–1.79 seconds (measured) and crosses 0.2 radians
into the opposite swing 1.50–1.58 seconds after a countersteer tap. The same
scenario takes Campout 1.0 seconds (entry) and 1.17 seconds (reverse). Peak
Longhaul relative rotation rate is about 1.32 rad/s versus Campout's 3.29 rad/s.
Pickup promptness is asserted per profile in the visuals test: Campout pickup
beta reversal ≤0.75 s, and Longhaul yaw-sign reversal <1.0 s (its lagged inputs
exit the assist rather than reversing beta within the window) — there is no
longer a blanket 0.6 s claim. Trailer visual-only independence (trailer motion
never feeds pickup physics/collision) is covered by
`npm run test:driving:collision` clearance/footprint checks, not by matching
trajectory runs: since comfyRV-dj9 each profile has distinct physics, so
identical-trajectory parity was removed from the visuals test. Wall clearance
may override the visual swing to avoid rail penetration. These are headless
runtime measurements only — no browser/rendered claim. Live driving feel
remains to be reviewed in the app.

## Presentation feedback (comfyRV-5g2)

Suspension, tyre feedback and camera motion are presentation-only transforms
driven by measured state in `src/driving.js` via pure bounded helpers in
`src/drift-assist.js` (`suspensionTargets`, `presentationFeedback`,
`cameraTargets`). Roll/pitch springs keep per-profile lean/sway/damping/
pitchScale; heave adds restrained squat/dive/dig-sink and airborne unload
(±0.075 m target). Smoke/dust/roost, skid colour/opacity and tyre audio
follow measured rear slip angle and the dominant surface (asphalt smoke/dark
skids; Dakar packed→loose→deep dust/roost, faint marks, muffled audio;
Sunliner `heaveScale` 1.25 with the scaled heave target clamped to
±0.075 m), suppressed airborne/stopped. Emitted skid marks live in
per-surface layers with fixed color/opacity, so a mark never changes when
the vehicle crosses into another surface. The chase camera
keeps per-vehicle framing and tunnel/Longhaul framing but sway ≤1.6 m,
roll ≤0.025 rad, FOV ≤57°, pull-back ≤0.6 m. Reset and vehicle selection
clear particles, skids, heave, roost/afterfire and tyre audio and restore
FOV 52. Physics, trailer articulation/grounding and collision footprints
are untouched (heave ≤0.09 m is a render offset applied after physics
interpolation). `npm run test:driving:presentation` (47 checks) asserts
bounds, settling, surface differences, suppression, reset/selection
clearing and Roadliner-asphalt vs Sunliner-Dakar behaviour headlessly;
no rendered/browser claim is made (see limitation above).
