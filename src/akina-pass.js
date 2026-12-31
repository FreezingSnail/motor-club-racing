// A compressed Route 33 descent. Each leg gives the distance in metres to
// the next tangent, its outgoing heading in the X/Z plane, and optionally
// an apex marker. Reversals use unwrapped angles to pick the turn direction.
const legs = [
  // Lake overlook, caldera rim and the first steep forest bends.
  [115, 0], [145, -53], [95, -16], [155, -120], [65, -120],
  [115, -175], [160, -60], [125, -105], [130, -15], [90, -15],
  [165, -147], [105, -94], [125, -174], [70, -174], [150, -42],
  // Fast ridge traverse. Break up the sweepers with two short esses.
  [180, -116], [135, -62], [90, -105], [105, -57], [145, -133],
  [120, -169], [95, -169], [170, -83], [125, -30], [85, -68],
  [130, -8], [255, -8],
  // The full Akina route's four reversing traverses, reprofiled with
  // unequal lengths and slightly diverging entries down the mountainside.
  [110, -172, 'pin'], [110, -172], [90, -3, 'pin'], [155, -3],
  [120, -175, 'pin'], [80, -175], [95, -7, 'pin'], [140, -7],
  // Fictional fifth turn. The open entry tightens deep into the corner.
  [115, -173, 'late'], [65, -173],
  // Ravine exit, winding valley road and the run into Ikaho.
  [125, -59], [105, -141], [135, -186], [90, -186], [145, -40],
  [95, -92], [115, -10], [130, -103], [100, -59], [175, -168],
  [140, -88], [95, -143], [140, -16], [90, -16], [125, -83],
  [105, -155], [140, -155],
];

export function makeAkinaPass(THREE, parent) {
  const points = [new THREE.Vector2()], heights = [0], hairpins = [];
  const step = 2.5;
  let heading = 0;
  for (const [length, degrees, pin] of legs) {
    const count = length / step;
    const entry = pin === 'late' ? .66 : .1;
    const exit = .1;
    const area = 1 - (entry + exit) / 2;
    // Mark the middle of the tightest arc for the map and roadside cues.
    if (pin) hairpins.push(points.length - 1 + Math.round(count * (entry + 1 - exit) / 2));
    const turn = degrees * Math.PI / 180 - heading;
    // Integrate a trapezoidal curvature profile and normalize by its area
    // so changing the entry ramp preserves the intended exit tangent.
    for (let i = 0; i < count; i++) {
      const t = (i + .5) / count;
      const progress = t < entry ? t*t / (2*entry)
        : t > 1-exit ? area - (1-t)**2 / (2*exit)
        : t - entry/2;
      const angle = heading + turn * progress / area;
      const p = points[points.length - 1];
      points.push(new THREE.Vector2(p.x + step*Math.cos(angle), p.y + step*Math.sin(angle)));
    }
    heading += turn;
  }

  const box = new THREE.Box2().setFromPoints(points);
  const centre = box.getCenter(new THREE.Vector2());
  const size = box.getSize(new THREE.Vector2());
  const finishIndex = points.length - 1;
  // Smooth vertical transitions, easing off at the summit and valley floor.
  for (let i = finishIndex; i >= 0; i--) {
    points[i].sub(centre);
    const u = i / finishIndex;
    const grade = .063 - .021*Math.cos(2*Math.PI*u) + .012*Math.sin(12*Math.PI*u);
    heights[i] = i === finishIndex ? 65 : heights[i+1] + step*grade;
  }
  const spawn = points[0].clone(), next = points[1];
  return {
    id:'akina-sprint', label:'AKINA DOWNHILL', subtitle:parent.subtitle,
    style:'akina', pass:true, elevated:true, closed:false, map:true,
    mapTitle:'MT. AKINA', japanese:parent.japanese, mapStart:parent.mapStart,
    mapFinish:parent.mapFinish, mapFeature:'FIVE HAIRPINS',
    halfWidth:6.6, shoulder:3.2, segments:points.length,
    bounds:{x:Math.ceil(size.x/2)+100, z:Math.ceil(size.y/2)+100},
    points, heights, hairpins, toriiIndex:12, landmarkIndex:hairpins[0],
    spawn, spawnHeading:Math.atan2(spawn.y-next.y, next.x-spawn.x),
    finishIndex, jumpIndex:null, wall:null,
  };
}
