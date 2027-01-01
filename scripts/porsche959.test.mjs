import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { Box3, Vector3 } from 'three'
import { showcaseModels } from '../src/models/showcase.js'
import { raceFleet } from '../src/race-fleet.js'
import { handlingProfile } from './race-fixture.mjs?dynamics&assist'
import { pavedReference } from '../src/race-reference.js'
import { defaultTune } from '../src/race-setup.js'
import { engineLabel } from '../src/engine-voice.js'
import { engineState, applyDrivetrain } from '../src/engine-audio.js'
import { liveryPresets, applyLiveryPreset } from '../src/livery.js'

const VARIANTS = ['p959stock', 'p959attack', 'p959dakar', 'p959midnight', 'p959lemans']
const PALETTE = {
  p959stock: 83,
  p959attack: 52,
  p959dakar: 111,
  p959midnight: 100,
  p959lemans: 32,
}
const EXHAUST = {
  p959stock: { length: .48, pop: .48 },
  p959attack: { length: .72, pop: .66 },
  p959dakar: { length: .56, pop: .55 },
  p959midnight: { length: .82, pop: .74 },
  p959lemans: { length: .64, pop: .60 },
}

for (const id of VARIANTS) {
  test(id + ' imports all four steered wheels grounded at the 2.28 m wheelbase', () => {
    assert.notEqual(raceFleet[id], showcaseModels[id])
    const car = showcaseModels[id]()
    assert.equal(car.name, id)
    assert.equal(car.userData.wheelbase, 2.28)
    assert.equal(car.userData.source.counts.palette, PALETTE[id])
    const bounds = new Box3().setFromObject(car, true)
    const size = bounds.getSize(new Vector3())
    assert.ok(Math.abs(bounds.min.y) < 0.0001)
    assert.ok(size.x > 3.8 && size.x < 5.3)
    assert.ok(size.z > 1.8 && size.z < 2.5)
    assert.ok(size.y > 1 && size.y < 1.7)
    const wheels = []
    car.traverse(node => {
      if (node.userData.spinWheel) wheels.push(node)
      if (node.isMesh) {
        for (const attribute of Object.values(node.geometry.attributes)) {
          assert.ok(attribute.array.every(Number.isFinite))
        }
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

  test(id + ' has a calibrated flat-pad performance reference and flat-six audio', () => {
    const p = handlingProfile(id)
    const ref = pavedReference[id]
    assert.ok(ref && Number.isFinite(ref.top) && Number.isFinite(ref.sprint) && Number.isFinite(ref.braking))
    assert.equal(p.wheelbase, 2.28)
    assert.match(engineLabel(id), /flat-six/)
    const motor = engineState(id)
    assert.equal(motor.family, 'turbo6')
    assert.equal(motor.cylinders, 6)
    assert.ok(motor.limit > 6900 && motor.limit < 7800)
    // Drag balances peak cruise thrust at the factory top-speed target.
    const vmax = p.topSpeedKmh / 3.6
    assert.ok(Math.abs(p.drag * vmax * vmax + p.rolling * vmax - p.engineForce * 0.72) < 1e-6)
  })
}

test('959 variants separate by real chassis role', () => {
  const stock = handlingProfile('p959stock')
  const attack = handlingProfile('p959attack')
  const dakar = handlingProfile('p959dakar')
  const midnight = handlingProfile('p959midnight')
  const lemans = handlingProfile('p959lemans')
  assert.equal(stock.frontPower, .25)
  assert.equal(dakar.discipline, 'Rally')
  assert.equal(midnight.discipline, 'Drift')
  assert.equal(midnight.frontPower, 0)
  assert.equal(lemans.frontPower, 0)
  assert.ok(dakar.sandTraction > stock.sandTraction && stock.sandTraction === 1)
  assert.ok(midnight.slideRatio < stock.slideRatio)
  assert.ok(midnight.driftGrip > stock.driftGrip)
  assert.ok(midnight.sandGrip < 1 && midnight.sandTraction < 1)
  assert.ok(attack.engineForce > stock.engineForce)
  assert.ok(pavedReference.p959attack.sprint < pavedReference.p959stock.sprint)
  assert.ok(pavedReference.p959lemans.top > pavedReference.p959attack.top)
  assert.ok(pavedReference.p959lemans.top > pavedReference.p959stock.top)
  assert.ok(pavedReference.p959lemans.top >= pavedReference.p959midnight.top)
  // Le Mans is the low-drag top-speed build; Time Attack is the sharper,
  // stronger-braking technical-hairpin build.
  assert.ok(lemans.drag < attack.drag)
  assert.ok(attack.brakeForce > lemans.brakeForce)
  assert.ok(attack.steerRate > lemans.steerRate)
  assert.ok(attack.maxSteerLow > lemans.maxSteerLow)
  assert.ok(attack.yawInertia < lemans.yawInertia)
  assert.ok(pavedReference.p959attack.braking < pavedReference.p959lemans.braking)
  assert.ok(pavedReference.p959stock.sprint < 4.6 && pavedReference.p959stock.sprint > 4.0)
  assert.ok(pavedReference.p959stock.top >= 305 && pavedReference.p959stock.top <= 320)
  assert.equal(defaultTune('p959dakar').compound, 'gravel')
  assert.equal(defaultTune('p959attack').compound, 'slick')
  assert.equal(defaultTune('p959lemans').compound, 'slick')
})

for (const id of VARIANTS) {
  test(id + ' race model carries twin flame jets and a backfire pop at its tips', () => {
    const base = showcaseModels[id]()
    const car = raceFleet[id]()
    assert.equal(car.name, id)
    assert.equal(car.userData.exhaust.length, 2)
    const jets = [], pops = []
    car.traverse(node => {
      if (node.userData.jet) jets.push(node)
      if (node.userData.afterfire) pops.push(node)
    })
    assert.equal(jets.length, 2)
    assert.equal(pops.length, 1)
    const tips = car.userData.exhaust.map(p => p.slice())
    assert.deepEqual(jets.map(j => j.position.toArray()), tips)
    for (const jet of jets) {
      assert.equal(jet.visible, false)
      assert.equal(jet.scale.x, .001)
      assert.ok(jet.children.length >= 3)
      assert.ok(jet.children.every(flame => flame.geometry && flame.material.blending === 2))
    }
    assert.equal(pops[0].visible, false)
    assert.equal(pops[0].position.x, (tips[0][0] + tips[1][0]) / 2)
    assert.equal(pops[0].position.z, (tips[0][2] + tips[1][2]) / 2)
    const box = new Box3().setFromObject(base, true)
    const withFx = new Box3().setFromObject(car, true)
    assert.ok(box.min.distanceTo(withFx.min) < 0.01)
  })
}

test('all five 959 flat-sixes are turbocharged with distinct turbo sizing and anti-lag', async () => {
  const worklet = await readFile(new URL('../src/engine-worklet.js', import.meta.url), 'utf8')
  const voice = await readFile(new URL('../src/engine-voice.js', import.meta.url), 'utf8')
  const audio = await readFile(new URL('../src/engine-audio.js', import.meta.url), 'utf8')
  const cars = worklet.slice(worklet.indexOf('  const CARS = {'), worklet.indexOf('\n  };', worklet.indexOf('  const CARS = {')))
  const entryFor = id => {
    const start = cars.indexOf('    ' + id + ':')
    const rest = cars.slice(start + 1)
    const end = rest.search(/\n    [a-z]/i)
    return rest.slice(0, end < 0 ? rest.length : end)
  }
  for (const id of VARIANTS) {
    assert.match(audio, new RegExp(id + ":\\['turbo6'"))
    assert.match(voice, new RegExp(id + ':\\{label:.*flat-six'))
    const entry = entryFor(id)
    assert.match(entry, /whineLo:/)
    assert.match(entry, /alsAmp:/)
  }
  const whine = Object.fromEntries(VARIANTS.map(id => [id, Number(/whineLo:\s*([\d.]+)/.exec(entryFor(id))[1])]))
  const als = Object.fromEntries(VARIANTS.map(id => [id, Number(/alsAmp:\s*([\d.]+)/.exec(entryFor(id))[1])]))
  assert.ok(whine.p959midnight < whine.p959stock && whine.p959stock < whine.p959lemans,
    'big twin-scroll spools lower than sequential stock, endurance spools higher')
  assert.ok(als.p959midnight > als.p959attack && als.p959attack > als.p959stock,
    'big-turbo builds crackle harder than the stock exhaust')
})

test('garage lists a collapsible Porsche 959 group above its five variants', async () => {
  const garage = await readFile(new URL('../src/garage.js', import.meta.url), 'utf8')
  const css = await readFile(new URL('../src/race.css', import.meta.url), 'utf8')
  assert.match(garage, /const PORSCHE_VARIANTS=\['p959stock','p959attack','p959dakar','p959midnight','p959lemans'\]/)
  assert.match(garage, /classList|className='garage-group-header'|className='garage-variant'/)
  assert.match(garage, /setPorscheExpanded/)
  assert.match(garage, /PORSCHE 959 <small>/)
  assert.match(css, /\.garage-group-header\[aria-expanded=false\]::after/)
  assert.match(garage, /p959stock: \['959 Komfort','coastal',4,2,2\]/)
  assert.match(garage, /p959attack: \['Unlimited Aero','switchyard',5,1,1\]/)
  assert.match(garage, /p959dakar: \['186 • Works Dakar','dakar',3,2,5\]/)
  assert.match(garage, /p959midnight: \['09-59 • Midnight','industrial',2,5,1\]/)
  assert.match(garage, /p959lemans: \['59 • Le Mans','coastal',5,1,1\]/)
})

test('all five 959s expose livery presets that recolour paint and restore factory', () => {
  for (const id of VARIANTS) {
    const presets = liveryPresets(id)
    assert.ok(presets.length >= 4, id + ' livery choices')
    assert.equal(presets[0].id, 'factory')
    assert.equal(presets[0].color, null)
    assert.ok(presets.some(p => p.color != null))
    const car = raceFleet[id]()
    const firstPaint = () => {
      let signature = 0
      car.traverse(node => {
        if (node.isMesh && node.geometry.attributes.color) {
          const a = node.geometry.attributes.color.array
          // Sample corners across the mesh to catch recoloured paint buckets.
          for (let i = 0; i < a.length; i += 3) signature += a[i] * 0.21 + a[i + 1] * 0.72 + a[i + 2] * 0.07
        } else if (node.isMesh) {
          signature += node.material.color.r + node.material.color.g * .5 + node.material.color.b * .25
        }
      })
      return signature
    }
    const factory = firstPaint()
    const preset = presets.find(p => p.color != null)
    applyLiveryPreset(car, id, preset.id)
    assert.equal(car.userData.livery, preset.id)
    assert.notEqual(firstPaint(), factory, id + ' paint changes')
    applyLiveryPreset(car, id, 'factory')
    assert.equal(car.userData.livery, 'factory')
    assert.ok(Math.abs(firstPaint() - factory) < 1e-4, id + ' factory paint restores')
  }
})

test('turbo size tune changes spool inertia, torque, rev limit and audio spec', async () => {
  const worklet = await readFile(new URL('../src/engine-worklet.js', import.meta.url), 'utf8')
  assert.match(worklet, /turboSize/)
  const spec = (turbo) => {
    const motor = engineState('p959stock')
    applyDrivetrain(motor, { tune: { turbo, gears: [1, 1, 1, 1, 1, 1], finalDrive: 1 } })
    return motor
  }
  const small = spec(0.6), stock = spec(1), big = spec(1.4)
  assert.ok(small.gearTorque[0] < stock.gearTorque[0] && stock.gearTorque[0] < big.gearTorque[0])
  assert.ok(small.inertia < stock.inertia && stock.inertia < big.inertia)
  assert.ok(small.limit < stock.limit && stock.limit < big.limit)
  assert.ok(small.turboSize < stock.turboSize && stock.turboSize < big.turboSize)
  const twice = spec(1.4); applyDrivetrain(twice, { tune: { turbo: 1.4, gears: [1, 1, 1, 1, 1, 1], finalDrive: 1 } })
  assert.ok(Math.abs(twice.gearTorque[0] - big.gearTorque[0]) < 1e-12)
  assert.ok(Math.abs(twice.inertia - big.inertia) < 1e-12)
  assert.ok(Math.abs(twice.limit - big.limit) < 1e-12)
})

test('Midnight anime decals are lifted clear of the sail panel to prevent z-fighting', async () => {
  const importer = await readFile(new URL('../scripts/import-porsche-959.mjs', import.meta.url), 'utf8')
  assert.match(importer, /pattern: \/\^MSSticker\[LR\]\$\/, offset: \.014/)
  assert.match(importer, /pattern: \/\^NK\(Left\|Right\)\$\/, offset: \.022/)
  assert.match(importer, /Lift each layer along its outward normal/)
})
