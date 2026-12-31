# Motor Club Racing · keyboard and phone controls

30 December 2026 · Local Auto handling tests · [Paired course data](race-evidence/motor-club-inputs.csv)

A quick steering correction used to disappear if the driver pressed and released a key between frames. At 100 km/h, a 25 ms left tap in the Mighty Boy Voltage produced anywhere from 0° to 5.51° of heading change depending on frame rate. With timestamped inputs applied at 120 Hz physics steps, the same tap produced **0.66° at all eight tested frame rates** from 10 to 144 fps. That comparison used a 44 ms start offset and measured heading after 600 ms. Shifting the tap within a physics step still changes the result slightly.

## Driving a corner

**Keyboard.** Tap A or D to trim the line. Hold to tighten the turn. Steering demand builds over 110 ms at low speed and up to 270 ms at high speed. Full lock takes longer on fast roads, but reversing direction unwinds the wheels quickly. S brakes without changing the steering curve. Keep holding S at a stop to reverse. Backing straight now registers zero slip.

**Phone.** Start near the middle of the left pad, drag sideways and lift to straighten. The starting point sets neutral. For a fixed target, choose steering buttons in Menu. On the right, slide from Gas to Brake to slow down. Slide up from Gas to pull the handbrake under power, then across to Boost when available. These placements draw on [Apple’s touch control guidance](https://developer.apple.com/videos/play/wwdc2024/10085/) and [guidance on target size and spacing](https://gameaccessibilityguidelines.com/ensure-interactive-elements-virtual-controls-are-large-and-well-spaced-particularly-on-small-or-touch-screens/).

**Grip and drift.** Analog steering retains its proportional response. Auto damps growing sideslip during ordinary fast turns. Space still pulls the handbrake directly. With drift assistance enabled, the controller allows 160 ms to add steering after braking. One decision triggers both the physical kick and the assisted catch. The XT now peaks at 14.5° of slip for both 100 and 108 ms delays in the [original test](motor-club-driving-review.md).

## What the tests measured

We compared the pre-change working game and updated Auto controls over nine solo courses each with keyboard and analog touch inputs. Every 75 ms the AI planner supplied a steering request and target speed. A script aimed for 90% of that speed and sent commands through the player controls. Both versions finished all 18 events without contacts or resets. Scripted A/D presses fell from **5,679 to 4,605** across the nine keyboard runs. Four touch runs took longer. The touch runs injected steering and pedal values directly.

Separate browser emulation checked thumb gestures, simultaneous inputs, release and menu layout across portrait and landscape sizes. These checks leave actual thumb reach, fatigue and human driving feel for a physical-device playtest.

## Setup and assists

Garage > Setup edits each car separately while assists are shared by the player profile. Factory, Time Attack, Drift and Rally presets apply per car. Each aid switch works independently. The garage Overview lists fixed dry asphalt reference runs for 30 s speed, 0–100 km/h and 100–2 km/h.

Sport enables the drift controller and momentum aid only in Drift events. Arcade allows them in any event. Simulation turns the seven driving assists off. Automatic gears is a separate preference near the top of Garage > Assists. A fresh game uses automatic gears. Switching presets keeps the current automatic or manual choice. Toggling automatic gears alone does not select Custom or change the seven assists.

With automatic shifting off, shift with Q and E, controller LB and Y, or the touch − and + buttons. Apply saves the setup and restarts the selected car on the current course. Cancel discards the draft. Timing records are keyed by setup.

Run `npm run test:race:dynamics` for the focused dynamics tests and `npm run test:race:tracks` for the track check. The earlier measurements above are historical evidence from that Auto build.
