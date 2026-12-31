# Countersteer drift-tap response

A fresh drift-button tap while countersteering an established slide now requests
an intentionally quicker direction change. Normal countersteer corrections and
same-side taps retain their existing behavior. The transition target ramps over
0.18 s and uses faster target smoothing, stronger bounded yaw acceleration and
a temporary yaw-rate ceiling. The simulation integrates these requests at its
existing fixed timestep; it never assigns a new heading or velocity direction.
AI driving keeps its existing yaw limits.

The real-loop mirrored acceptance scenario measures from the countersteer tap
itself, including its 0.1 s press. A first tap establishes at least 0.2 radians
of opposite slip within 0.5 s (measured 0.45 s in both directions in the current
headless run), and both directions settle back into hold with peak angle below
the 75 degree spin gate and less than 25% speed loss from tap speed. Chained
S-bend links (three alternating legs per direction) each flip within 0.6 s
(measured about 0.52 s per leg in the current tuning, including the deliberate
pendulum/yaw-inertia lag); the previous controller took about 1.10 s for a
single flip with the same inputs. A deliberate no-Space link (lift before
opposite steering, opposite steering while still lifted, then reapply at power)
also flips headlessly, while ordinary countersteer catches with a brief lift or
brake followed by reapply keep the original side or exit to grip and never flip.
A partial analog countersteer while lifting, strengthened to full countersteer
and rethrottled within the link window, is likewise a catch (measured final
signed angle +44.9 degrees in hold) and never establishes the opposite slide.
A headless-only seeded real-loop case starts at 1.25 rad (~71.6 degrees): the
protective clamp engages in the real fixed-step loop (target held at the
0.8 rad cap while above 1.18 rad) and the slide recovers to grip below
35 degrees without crossing the 75 degree spin gate or 80 degree safety.
The separate tap-stacking scenario peaks at 60.4 degrees and is hold-cap
overshoot evidence only, not protected-band evidence.

`npm run test:driving:player` also checks three alternating S-bend links in both
directions, 10/30/60/120 fps, no repeated reversal from holding the drift button,
short and sustained countersteer, blocked crossover recovery, braking, boost,
the throttle-mapped sweep, lift feather/reapply, protective/extreme target
clamps (including the seeded real-loop protected recovery above), and
contact/reset behavior. These are headless scripted-input results
only; browser handling feel and rendered appearance remain unverified.
