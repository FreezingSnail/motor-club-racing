import assert from 'node:assert/strict'
import test from 'node:test'
import { Box3, Vector3 } from 'three'
import { raceFleet } from '../src/race-fleet.js'
import { showcaseModels } from '../src/models/showcase.js'

const wheelbases = { toyota: 2.236, lotus: 2.46, exa88: 2.43, arctic88: 2.43, mbstock: 2.15, mbattack: 2.15, sunset: 2.84, xtbase85: 2.466, nsorchid: 2.466, p959stock: 2.28, p959attack: 2.28, p959dakar: 2.28, p959midnight: 2.28, p959lemans: 2.28 }
assert.deepEqual(Object.keys(showcaseModels), Object.keys(wheelbases))
for (const [id, make] of Object.entries(showcaseModels)) {
  test(id + ' body, steering and tire contact', () => {
    const car = make()
    assert.equal(car.name, id)
    assert.equal(car.userData.wheelbase, wheelbases[id])
    const bounds = new Box3().setFromObject(car, true)
    const size = bounds.getSize(new Vector3())
    assert.ok(size.x > 3 && size.x < (id.startsWith('p959') ? 5.3 : 5) && size.z < 3.01 && size.y < 4)
    assert.ok(Math.abs(bounds.min.y) < 0.0001)
    const wheels = []
    car.traverse(node => {
      if (node.userData.spinWheel) wheels.push(node)
      if (node.isMesh) {
        for (const attribute of Object.values(node.geometry.attributes)) assert.ok(attribute.array.every(Number.isFinite))
      }
    })
    assert.equal(wheels.length, 4)
    const corners = new Set()
    for (const wheel of wheels) {
      const pivot = wheel.getWorldPosition(new Vector3())
      corners.add([Math.sign(pivot.x), Math.sign(pivot.z)].join())
      assert.equal(Boolean(wheel.parent.userData.steeringWheel), pivot.x > 0)
      assert.equal(wheel.userData.spinAxis, 'z')
      assert.ok(Math.abs(pivot.y - wheel.userData.spinWheel) < 0.003)
      assert.ok(Math.abs(new Box3().setFromObject(wheel, true).min.y) < 0.0001)
      wheel.rotation.z = Math.PI / 2
      if (pivot.x > 0) wheel.parent.rotation.y = 0.3
      assert.ok(wheel.getWorldPosition(new Vector3()).distanceTo(pivot) < 0.0001)
    }
    assert.equal(corners.size, 4)
  })
}

test('Midnight Orchid retains the full kit and starts with straight wheels', () => {
  const car = showcaseModels.nsorchid()
  assert.equal(car.userData.source.counts.triangles, 58033)
  assert.equal(car.userData.source.counts.skippedDegenerateFaces, 0)
  car.traverse(node => {
    if (node.userData.spinWheel) assert.equal(node.userData.spinWheel, 0.305)
  })
})

test('race glazing preserves tint and exhaust jets start hidden at their nozzles', () => {
  for (const [id, alpha, count] of [
    ['nsorchid',98,1], ['lotus',61,2], ['arctic88',124,2], ['toyota',66,2], ['mbattack',118,1],
  ]) {
    const model = raceFleet[id]()
    assert.ok(model.children.some(({material:m}) =>
      m?.transparent && !m.depthWrite && m.opacity === alpha/255), id)
    const jets = model.children.filter(node => node.userData.jet)
    assert.equal(jets.length, count, id)
    for (const jet of jets) {
      assert.equal(jet.visible, false)
      jet.scale.setScalar(1)
      const box = new Box3().setFromObject(jet)
      assert.ok(box.distanceToPoint(jet.position) < .01)
      assert.ok(box.getSize(new Vector3()).length() > .3)
    }
  }
})
