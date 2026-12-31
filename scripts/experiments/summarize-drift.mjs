import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const out=new URL('../../docs/experiments/drift-comparison/',import.meta.url);
const report=JSON.parse(await readFile(new URL('results.json',out),'utf8'));
const row=(name,scenario)=>report.results.find(r=>r.candidate===name&&r.scenario===scenario);
const names=[...new Set(report.results.map(r=>r.candidate))];
const f=(x,n=2)=>x===null||x===undefined?'not reached':x.toFixed(n);
const time=x=>x===null?'not reached':`${f(x)} s`;
const cols=[...new Set(report.results.flatMap(r=>Object.keys(r)))];
await writeFile(new URL('metrics.csv',out),[cols.join(','),...report.results.map(r=>cols.map(k=>r[k]??'').join(','))].join('\n')+'\n');
const hash=createHash('sha256').update(await readFile(new URL('./fixtures/driving-before-balanced.js',import.meta.url))).digest('hex');
if(hash!==report.sourceHash)throw new Error('Production source changed after comparison; rerun before summarizing.');
const grip=names.map(n=>row(n,'grip-control'));
if(grip.some(r=>Math.abs(r.meanSpeed-grip[0].meanSpeed)>.001||Math.abs(r.turnDegrees-grip[0].turnDegrees)>.001))throw new Error('Grip control differs between candidates.');
for(const n of names){const a=row(n,'hairpin'),b=row(n,'hairpin-mirror');if(Math.abs(a.radius-b.radius)/a.radius>.01)throw new Error(`Mirror mismatch: ${n}`);}
const balanced=row('balanced-tap','repeated-taps');
const text=`# Headless RV drift comparison

Run: ${report.createdAt}

This comparison preserves isolated test implementations against frozen source.
The balanced-tap candidate has since been integrated into player driving; current
verification is in [balanced-live](../balanced-live/README.md). A modified copy of the RV simulation is imported in
memory; physics, tyres, steering input pipeline, and fixed-step integration remain
the actual application code. Controller and calibration experiments live only in
scripts/experiments/.

## Main comparison

| Candidate | Sweep mean km/h | Sweep mean slip | Sweep effective radius | 90° travel turn (3 s limit) | 180° travel turn (4 s limit) | Figure Eight laps / 90 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
${names.map(n=>{const s=row(n,'sweeper');return `| ${n} | ${f(s.meanSpeed*3.6,1)} | ${f(s.meanSlide,1)}° | ${f(s.radius,1)} m | ${time(row(n,'right-angle').completionSeconds)} | ${time(row(n,'hairpin').completionSeconds)} | ${f(row(n,'figure-policy').laps)} |`;}).join('\n')}

"Not reached" means the requested travel-heading change was not reached within
the scripted window. It is not an application error. Turning the body alone does
not count: measurements use heading minus measured slip to recover travel heading.
Radius is distance travelled divided by accumulated travel heading change. Sweep
statistics include the initial entry transient; there is no discarded warm-up.

## Implementations

- **current:** production assist including the latest steering/force-budget edit.
- **legacy:** reconstructs the pre-assist physical path, including the full entry
  kick and generic retention. There is no historical Git checkout to compare with.
- **steering:** additive steering-normal force, yaw stabilization relative to
  achieved travel turning, speed support reduced as steering demand increases.
  It never subtracts tyre cornering to enforce a fixed radius.
- **steering-tap:** adds a short travel-normal pulse and a small target-angle bump
  on a fresh Space press while sliding. It suppresses the old repeated handbrake
  grip cut and entry kick. Merely stacking a pulse on that old behavior was tried
  first and still widened the turn; that failed iteration was not retained.
- **balanced-tap:** retains that tap behavior, blends engine thrust 65% toward
  travel while assisted, and scales tyre capacity from 40% at neutral steering
  to 100% at full into-slide steering. Normal-force assist is 8 m/s² at full
  steering; tap peak is another 10 m/s² for 0.28 s, with a 0.45 s cooldown. These
  are experimental arcade choices, not validated production calibration.

The aggressive steering candidate can make tight turns but also tightens the
broad sweep substantially. Balanced-tap is the stronger candidate for a browser
trial because it retains the broad sweep while giving steering useful range.

## Steering response

The first 0.15 s always uses identical 70% steering plus Space. Thereafter:

| Hold steering | Current radius | Balanced-tap radius | Balanced-tap mean km/h |
| --- | ---: | ---: | ---: |
${[['10%','sweeper-light'],['30%','sweeper'],['60%','sweeper-medium'],['100%','sweeper-full']].map(([label,sc])=>`| ${label} | ${f(row('current',sc).radius,1)} m | ${f(row('balanced-tap',sc).radius,1)} m | ${f(row('balanced-tap',sc).meanSpeed*3.6,1)} |`).join('\n')}

The balanced profile trades speed for turning at high steering demand. It does
not attempt a hairpin at the broad-sweeper speed.

## Space tap: paired comparison

Identical scripts until a second 0.12 s press at t=1 s. Values below describe the
same 1.0–1.6 s interval; both runs retain throttle and full into-slide steering.

| Candidate | Corner | No-tap travel turn | Re-tap travel turn | No-tap radius | Re-tap radius |
| --- | --- | ---: | ---: | ---: | ---: |
${report.paired.filter(p=>['current','balanced-tap'].includes(p.candidate)).map(p=>`| ${p.candidate} | ${p.corner} | ${f(p.noTap.turnDegrees,1)}° | ${f(p.retap.turnDegrees,1)}° | ${f(p.noTap.radius,1)} m | ${f(p.retap.radius,1)} m |`).join('\n')}

Repeated taps at half-second intervals produced ${f(balanced.maxSlide,1)}° maximum
slide and ${f(balanced.spinSeconds)} seconds at or above the 75° spin threshold
in the balanced profile's four-second run. This is one deterministic stress
scenario, not proof against every tap sequence.

## Method and limits

- Sweep entry speed: 25 m/s; six seconds. 90° entry: 18 m/s; three seconds.
  Hairpin entry: 14 m/s; four seconds. Additional 12 m/s and 22 m/s entries are
  in the raw report. These initial velocities are injected before the run;
  a shortened acceleration phase is not being confused with cornering ability.
- All controls pass through a fake standard gamepad and the real input polling
  path at 120 Hz. Left turns are measured; mirrored hairpin runs agree within 1%.
- The no-Space grip-control scenario matches speed and heading change within
  0.001 between all five candidates. All sampled physics values are finite.
- The open flat fixture measures response, not a surveyed road corridor.
  Reaching 90°/180° means travel-heading completion, **not clearance of road gates
  or successful corner exit**. The scripts keep steering after reaching the goal.
  The JSON also records radius up to the goal separately from whole-window radius.
- Figure Eight uses the saved AI input policy through the **player** physics
  profile for all candidates. This driver responds to each car and produces
  different input sequences. It is a common feedback policy, not identical
  recorded inputs and not a human playtest. Laps are ordered sampled-route
  progress; reset detection looks for large step displacements. All compared
  Figure Eight runs have zero off-course time and zero estimated resets.
- The Figure Eight results show that the current profile is drivable by that
  automated policy. They do not invalidate the reported difficulty with manual
  steering. The open-loop steering test exposes the much weaker radius response.
- Countersteer exits, linked transitions, airborne/contact behavior, frame-rate
  variation, and physical keyboard/gamepad feel still need dedicated validation
  before selecting a production replacement. Browser rendering was not tested.

## Reproduce and inspect

~~~sh
node scripts/experiments/compare-drift.mjs
node scripts/experiments/summarize-drift.mjs
~~~

- [Full metrics](results.json)
- [Spreadsheet-ready metrics](metrics.csv)
- [Downsampled physical telemetry](traces.json): 20 Hz for open-loop runs,
  10 Hz for Figure Eight; includes position, speed, measured/target slip,
  steering, throttle, assist force components, and profile state.
- [Candidate implementations](../../../scripts/experiments/drift-candidates.mjs)
- [Simulation runner](../../../scripts/experiments/compare-drift.mjs)

Production source SHA-256: ${report.sourceHash}.
Candidate source SHA-256: ${report.candidatesHash}.
`;
await writeFile(new URL('README.md',out),text);
console.log('Wrote comparison report and CSV; source hash, grip controls, and mirrored hairpins checked.');
