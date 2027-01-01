import assert from 'node:assert/strict';
import test from 'node:test';
import { dynamics, select, frame, demo, scene, trackButtons, THREE } from './race-fixture.mjs?circuits&dynamics&assist';
import { defaultTune, defaultAids } from '../src/race-setup.js';

const PORSCHES = ['p959stock', 'p959attack', 'p959dakar', 'p959midnight', 'p959lemans'];
const HZ = 60;

test('all five Porsches cycle every camera and keep the cockpit sightline clear', () => {
  for (const id of PORSCHES) {
    select(id);
    for (let i = 0; i < 5; i++) {
      const mode = demo.cycleCamera();
      frame({}, HZ);
      const camera = demo.camera;
      assert.ok(camera.position.toArray().every(Number.isFinite), id + ' ' + mode + ' camera finite');
      if (mode === 'Interior') {
        const model = scene.getObjectByName(id);
        assert.ok(model, id + ' interior model');
        scene.updateMatrixWorld();
        const ray = new THREE.Raycaster(camera.position, camera.getWorldDirection(new THREE.Vector3()), camera.near, 3);
        const meshes = [];
        model.traverseVisible(node => { if (node.isMesh) meshes.push(node); });
        const hits = ray.intersectObjects(meshes, false);
        assert.equal(hits.length, 0, id + ' interior blocked by ' + (hits[0]?.object?.material?.name ?? 'mesh'));
      }
    }
    assert.equal(demo.cameraName(), 'Chase');
  }
});

test('300 km/h chase camera stays level instead of pitching down with speed', () => {
  dynamics.setMode('auto');
  dynamics.save('p959lemans', { mode: 'auto', tune: defaultTune('p959lemans'), aids: defaultAids('auto') });
  trackButtons.find(button => button.dataset.track === 'coastal').handlers.click();
  select('p959lemans');
  let t = frame({}, HZ);
  let lowPitch = null, highPitch = null, highSpeed = 0, lowSpeed = 0;
  for (let i = 0; i < HZ * 35 && t.speed * 3.6 < 300; i++) {
    t = frame({ throttle: 1 }, HZ);
    const kmh = t.speed * 3.6;
    const direction = demo.camera.getWorldDirection(new THREE.Vector3());
    const pitch = Math.asin(-direction.y) * 180 / Math.PI;
    if (lowPitch === null && kmh >= 140) { lowPitch = pitch; lowSpeed = kmh; }
    if (kmh >= 290) { highPitch = pitch; highSpeed = kmh; }
  }
  assert.ok(highPitch !== null, 'reached high speed, got ' + highSpeed + ' km/h');
  assert.ok(highPitch < 16, 'chase camera does not pitch down at ' + Math.round(highSpeed) + ' km/h: ' + highPitch.toFixed(1) + '°');
  assert.ok(Math.abs(highPitch - lowPitch) < 2.5,
    'pitch stays stable from ' + Math.round(lowSpeed) + ' to ' + Math.round(highSpeed) + ' km/h: ' + lowPitch.toFixed(1) + '° -> ' + highPitch.toFixed(1) + '°');
});
