import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WEATHER_IDS, WEATHER_PRESETS, normalizeWeather, resolveWeather, weatherPreset,
  weatherSceneLook, weatherPalette, applyWeatherToTrack, createWeatherEffects,
} from '../src/race-weather.js';
import { demo, select, frame, dynamics, trackButtons, scene, THREE } from './race-fixture.mjs?circuits&dynamics&assist';
import { defaultAids, defaultTune } from '../src/race-setup.js';

test('auto conditions theme Industrial night, Dakar dust and Coastal wet', () => {
  assert.deepEqual([...WEATHER_IDS], ['auto', 'clear', 'night', 'wet', 'dust']);
  assert.equal(resolveWeather('auto', 'industrial'), 'night');
  assert.equal(resolveWeather('auto', 'dakar'), 'dust');
  assert.equal(resolveWeather('auto', 'coastal'), 'wet');
  assert.equal(resolveWeather('auto', 'portside'), 'clear');
  assert.equal(resolveWeather('bogus', 'industrial'), 'clear');
  assert.equal(normalizeWeather(undefined), 'clear');
  assert.equal(weatherPreset('auto', 'coastal').rain, true);
  assert.ok(WEATHER_PRESETS.wet.grip < 1 && WEATHER_PRESETS.wet.brake < 1);
  assert.ok(WEATHER_PRESETS.dust.pace < 1 && WEATHER_PRESETS.dust.headlights);
});

test('weather palettes keep original data intact and build curated looks', () => {
  const base = { sky: 0x84cdf7, road: 0x62687a, accent: 0xee5333, range: 1760 };
  const night = weatherPalette('night', 'industrial', base);
  assert.equal(night.accent, 0xff4ba8);
  assert.notEqual(night.sky, base.sky);
  const wet = weatherPalette('wet', 'coastal', base);
  assert.ok(wet.range < base.range);
  assert.equal(wet.road, 0x2a323d);
  const dust = weatherPalette('dust', 'dakar', { ...base, range: 670 });
  assert.equal(dust.road, 0xae7847);
  assert.equal(dust.range, 369);
  assert.equal(weatherSceneLook('clear', 'portside'), null);
  assert.equal(weatherSceneLook('night', 'industrial').fog, 0x1d1038);
  assert.ok(weatherSceneLook('dust', 'dakar').fogFar < 300);
  assert.ok(weatherSceneLook('wet', 'coastal').fogFar < 600);
  assert.equal(base.sky, 0x84cdf7, 'base palette is never mutated');
  const track = { id: 'industrial', palette: { ...base } };
  const themed = applyWeatherToTrack(track, 'auto');
  assert.notEqual(themed, track);
  assert.equal(themed.weather, 'night');
  assert.equal(themed.palette.accent, 0xff4ba8);
  assert.equal(track.palette.accent, 0xee5333);
  assert.equal(applyWeatherToTrack(track, 'clear'), track);
});

function loopTrack(id) {
  const segments = 32, radius = 45, points = [], heights = [], frames = [];
  for (let i = 0; i < segments; i++) {
    const angle = i / segments * Math.PI * 2;
    points.push(new THREE.Vector2(Math.cos(angle) * radius, Math.sin(angle) * radius));
    heights.push(Math.sin(angle * 2) * 1.2);
    frames.push({ nx: -Math.cos(angle), nz: -Math.sin(angle), slope: Math.sin(angle * 3) * .04 });
  }
  return {
    id, points, heights, frames, segments, closed: true, halfWidth: 9, shoulder: 4, wall: 13,
    length: 280, driftZones: [[.2, .4], [.6, .8]],
  };
}

test('weather effects layer exposes lights, stars, rain, dust and spray', () => {
  const world = new THREE.Scene();
  const effects = createWeatherEffects({ THREE, scene: world });
  const model = new THREE.Group();
  model.userData.bounds = { min: [-2, 0, -1], max: [2, 1.2, 1] };
  const car = new THREE.Group();
  car.position.set(4, 1, -2);
  const camera = new THREE.PerspectiveCamera(52, 1, .1, 1000);
  camera.position.set(2, 5, 6);
  const rivalModel = new THREE.Group();
  rivalModel.userData.bounds = { min: [-2, 0, -1], max: [2, 1.2, 1] };
  const rivals = [{ model: rivalModel, x: 9, y: 1, z: 4, speed: 22, heading: .6 }];
  const byName = name => world.getObjectByName(name);
  const industrial = loopTrack('industrial'), coastal = loopTrack('coastal'), dakar = loopTrack('dakar');

  effects.setCondition('night', industrial);
  assert.equal(effects.root.visible, true);
  assert.equal(byName('weather-stars').visible, true);
  assert.equal(byName('weather-rain').visible, false);
  assert.equal(byName('weather-dust').visible, false);
  assert.equal(byName('weather-neon').visible, true);
  assert.ok(byName('weather-neon-arch-0'), 'Industrial night builds glowing arches');
  assert.ok(byName('weather-neon-bars'), 'Industrial night builds edge light bars');
  assert.ok(byName('weather-neon-sign-0'), 'Industrial night builds zone signage');
  effects.update({ dt: 1 / 60, car, heading: 0, speed: 18, playerModel: model, rivals, camera });
  const beam = byName('weather-beam-0'), lamp = byName('weather-lamp-0'), spot = byName('weather-spot');
  assert.equal(beam.visible, true);
  assert.equal(lamp.visible, true);
  assert.equal(spot.visible, true);
  assert.ok(beam.position.toArray().every(Number.isFinite));
  assert.ok(spot.target.position.toArray().every(Number.isFinite));
  assert.ok(spot.target.position.x > car.position.x, 'headlight aims forward');
  const neonOpacity = byName('weather-neon-arch-0').material.opacity;
  effects.update({ dt: 1 / 60, car, heading: 0, speed: 18, playerModel: model, rivals, camera });
  assert.ok(Number.isFinite(neonOpacity) && neonOpacity > 0, 'neon panels glow');
  assert.notEqual(byName('weather-spray-shadow-0').visible, true, 'dry night hides spray shadows');

  effects.setCondition('wet', coastal);
  assert.equal(byName('weather-rain').visible, true);
  assert.equal(byName('weather-dust').visible, false);
  assert.equal(byName('weather-stars').visible, false);
  assert.equal(byName('weather-neon').visible, false);
  assert.equal(byName('weather-wet-sheen'), undefined, 'wet conditions have no road sheen shader');
  for (let i = 0; i < 12; i++) effects.update({ dt: 1 / 60, car, heading: 0, speed: 24, playerModel: model, rivals, camera });
  const rainPositions = byName('weather-rain').geometry.attributes.position;
  assert.ok(rainPositions.array.every(Number.isFinite));
  assert.ok(byName('weather-trail').visible);
  const trail = byName('weather-trail').geometry.attributes.position.array;
  let liveSpray = 0;
  for (let i = 1; i < trail.length; i += 3) if (trail[i] > -100) liveSpray++;
  assert.ok(liveSpray > 0, 'wet driving emits tire spray');
  const shadow = byName('weather-spray-shadow-0'), rivalShadow = byName('weather-spray-shadow-1');
  assert.equal(shadow.visible, true, 'wet car casts a spray shadow');
  assert.equal(rivalShadow.visible, true, 'wet rival casts a spray shadow');
  assert.ok(shadow.material.uniforms.opacity.value > 0);
  assert.ok(shadow.position.x < car.position.x, 'shadow trails behind the car');
  assert.ok(shadow.scale.x > 4 && shadow.scale.z > 2);
  assert.ok(rivalShadow.position.toArray().every(Number.isFinite));

  effects.setCondition('dust', dakar);
  assert.equal(byName('weather-dust').visible, true);
  assert.equal(byName('weather-rain').visible, false);
  effects.update({ dt: 1 / 60, car, heading: 0, speed: 24, playerModel: model, rivals, camera });
  assert.ok(byName('weather-dust').geometry.attributes.position.array.every(Number.isFinite));
  assert.equal(byName('weather-spray-shadow-0').visible, true, 'dust plumes cast shadows too');

  effects.setCondition('clear', industrial);
  assert.equal(effects.root.visible, false);
  effects.reset();
  assert.ok(byName('weather-rain').geometry.attributes.position);
});

test('driving weather changes grip, braking and scene look; auto follows the course', () => {
  dynamics.setMode('auto');
  const id = 'p959stock';
  const run = condition => {
    demo.setCondition(condition);
    dynamics.save(id, { mode: 'auto', tune: defaultTune(id), aids: defaultAids('auto') });
    let t = select(id);
    t = frame({}, 60);
    let sprint = null, braking = 0;
    for (let i = 1; i <= 60 * 15; i++) {
      t = frame({ throttle: 1 }, 60);
      if (sprint === null && t.speed * 3.6 >= 100) sprint = i / 60;
      if (t.speed * 3.6 >= 150) break;
    }
    for (let i = 0; i < 60 * 6 && t.speed > 1; i++) {
      const previous = t;
      t = frame({ brake: 1 }, 60);
      braking += (previous.speed + t.speed) * .5 / 60;
    }
    return { t, sprint, braking };
  };
  const clear = run('clear');
  const wet = run('wet');
  assert.equal(demo.activeCondition, 'wet');
  assert.ok(wet.sprint > clear.sprint + .3, 'wet launch is slower');
  assert.ok(wet.braking > clear.braking + 10, 'wet braking distance grows');
  assert.ok(wet.t.weatherGrip < 1 && wet.t.weatherBrake < 1);

  trackButtons.find(button => button.dataset.track === 'industrial').handlers.click();
  demo.setCondition('auto');
  frame({}, 60);
  assert.equal(demo.activeCondition, 'night');
  assert.equal(demo.telemetry().weather, 'night');
  assert.ok(scene.fog.far < 400);
  trackButtons.find(button => button.dataset.track === 'dakar').handlers.click();
  assert.equal(demo.activeCondition, 'dust');
  assert.ok(scene.fog.far < 300);
  trackButtons.find(button => button.dataset.track === 'coastal').handlers.click();
  assert.equal(demo.activeCondition, 'wet');
  assert.ok(scene.getObjectByName('weather-rain').visible);
  demo.setCondition('clear');
  assert.equal(demo.activeCondition, 'clear');
  assert.equal(scene.getObjectByName('weather-effects').visible, false);
});
