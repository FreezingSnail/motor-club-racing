// Regenerate the five Porsche 959 showcase modules from the composed Modler project.
// node scripts/import-porsche-959.mjs [path/to/Porsche 959.lowpoly]
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { convertVehicle, generateModule, readZipArchive } from '../../comfyRV/poc/scripts/import-lowpoly-vehicle.mjs'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const OUT = resolve(ROOT, 'src/models/showcase')
const SOURCE = process.argv[2] ?? resolve(ROOT, '../lowpoly-modler/Showcase-Exports/Porsche 959.lowpoly')
const bytes = readFileSync(SOURCE)
const entries = readZipArchive(bytes)
const archive = {
  basename: basename(SOURCE),
  source: SOURCE,
  sha256: createHash('sha256').update(bytes).digest('hex'),
  entries,
}
const composed = JSON.parse(entries.get('project.json'))
const pages = new Map(composed.workspace.assets.map(asset => [asset.id, asset.document]))
const placements = composed.workspace.placements

// Hub centres in Modler source space (+Z forward, +X left, +Y up).
const VARIANTS = [
  { id: 'p959stock', page: 'stock959', hubs: { FL: [.745, .32, 1.23], FR: [-.745, .32, 1.23], RL: [.802, .32, -1.05], RR: [-.802, .32, -1.05] },
    wheelAncestors: /^wheel(F|R)(L|R)$/ },
  // Placement TAFinal59 -> rolling959 is the finished carbon Time Attack car;
  // TAStudy is the side-by-side prototype comparison and stays excluded.
  { id: 'p959attack', page: 'rolling959', hubs: { FL: [.903, .32, 1.23], FR: [-.903, .32, 1.23], RL: [.918, .32, -1.05], RR: [-.918, .32, -1.05] },
    wheelAncestors: /^wheel(F|R)(L|R)$/ },
  { id: 'p959dakar', page: 'dakar959', hubs: { FL: [.78, .355, 1.23], FR: [-.78, .355, 1.23], RL: [.802, .355, -1.05], RR: [-.802, .355, -1.05] },
    wheelAncestors: /^DK[FR][LR]$/, wheelExclude: /^DKHub/ },
  // Rear slick is 2.6 mm smaller in radius than the front; scale its radial
  // profile to the front tyre so all four wheels share one road plane.
  { id: 'p959midnight', page: 'night959', hubs: { FL: [.865, .31435, 1.23], FR: [-.865, .31435, 1.23], RL: [.913, .31435, -1.05], RR: [-.913, .31435, -1.05] },
    // Extended knuckles/uprights stay with the chassis; only tyre and rim spin.
    wheelExclude: /^MSDHub/,
    wheelRadialScale: { FL: 1.0012, FR: 1.0012, RL: 1.0091, RR: 1.0091 },
    decalLayers: [
      { pattern: /^MSSticker[LR]$/, offset: .014 },  // dark sticker backing
      { pattern: /^NK(Left|Right)$/, offset: .022 }, // Night Kids anime art, 8 mm proud of backing
    ],
    wheelAncestors: /^(F|R)(L|R)$/ },
  { id: 'p959lemans', page: 'long959', hubs: { FL: [.841, .322, 1.23], FR: [-.841, .322, 1.23], RL: [.8325, .34, -1.05], RR: [-.8325, .34, -1.05] },
    wheelParts: /^(Slick|Fan)(LF|RF|LB|RB)$/ },
]

const IDENTITY = { x: 0, y: 0, z: 0, w: 1 }
const ONE = { x: 1, y: 1, z: 1 }
const ZERO = { x: 0, y: 0, z: 0 }

function localMatrix(node) {
  const p = node.position ?? ZERO, q = node.rotation ?? IDENTITY, s = node.scale ?? ONE, pivot = node.pivot ?? ZERO
  // Same composition as Modler's sceneMath.createNodeLocalMatrix and the
  // existing vehicle converter: translate(position)*rotate*scale*translate(-pivot).
  return [
    q, p, s, pivot,
  ]
}

function compose(parent, node) {
  // Minimal affine 4x4 (column-major, Three.js convention) multiplication.
  const a = parent, b = localMatrix(node)
  const q = new THREEQuat(b[0]), p = new THREEVec(b[1]), s = new THREEVec(b[2]), pv = new THREEVec(b[3])
  const m = new Mat4().compose(p, q, s).multiply(new Mat4().makeTranslation(-pv.x, -pv.y, -pv.z))
  return a.clone().multiply(m)
}

// Small standalone matrix helpers so this script needs no DOM or scene setup.
class THREEVec {
  constructor(v) { this.x = v.x; this.y = v.y; this.z = v.z }
}
class THREEQuat {
  constructor(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w }
}
class Mat4 {
  constructor() { this.e = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }
  clone() { const m = new Mat4(); m.e = this.e.slice(); return m }
  multiply(other) {
    const a = this.e, b = other.e, out = new Array(16)
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
    }
    const m = new Mat4(); m.e = out; return m
  }
  makeTranslation(x, y, z) { const m = new Mat4(); m.e[12] = x; m.e[13] = y; m.e[14] = z; return m }
  compose(p, q, s) {
    const { x, y, z } = q, x2 = x + x, y2 = y + y, z2 = z + z
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2
    const wx = wSafe(q) * x2, wy = wSafe(q) * y2, wz = wSafe(q) * z2
    const m = new Mat4(), te = m.e
    te[0] = (1 - (yy + zz)) * s.x; te[1] = (xy + wz) * s.x; te[2] = (xz - wy) * s.x; te[3] = 0
    te[4] = (xy - wz) * s.y; te[5] = (1 - (xx + zz)) * s.y; te[6] = (yz + wx) * s.y; te[7] = 0
    te[8] = (xz + wy) * s.z; te[9] = (yz - wx) * s.z; te[10] = (1 - (xx + yy)) * s.z; te[11] = 0
    te[12] = p.x; te[13] = p.y; te[14] = p.z; te[15] = 1
    return m
  }
  apply(v) {
    const e = this.e
    return {
      x: e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12],
      y: e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13],
      z: e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14],
    }
  }
}
function wSafe(q) { return q.w }

function assemble(variant) {
  const id = variant.id
  const project = {
    format: composed.format, formatVersion: composed.formatVersion,
    groups: [{ ...IDENTITY_NODE(id, 'Porsche 959 • ' + id, null) }],
    parts: [], materials: [], textures: [], clips: [], cameras: [],
  }
  const placementsByPage = new Map()
  for (const p of placements) {
    if (!placementsByPage.has(p.pageId)) placementsByPage.set(p.pageId, [])
    placementsByPage.get(p.pageId).push(p)
  }
  function place(page, parent, ancestors) {
    if (ancestors.includes(page)) throw Error('Recursive placement ' + page)
    const doc = pages.get(page)
    if (!doc) throw Error('Missing page ' + page)
    const local = key => key ? page + '-' + key : null
    const instance = key => key ? parent + '/' + key : parent
    for (const m of doc.materials ?? []) project.materials.push({ ...m, id: local(m.id) })
    for (const t of doc.textures ?? []) project.textures.push({ ...t, id: local(t.id), image: 'pages/' + page + '/' + t.image })
    const ids = new Map()
    for (const g of doc.groups) ids.set(g.id, instance(g.id))
    for (const g of doc.groups) {
      project.groups.push({ ...g, id: ids.get(g.id), parentGroupId: ids.get(g.parentGroupId) ?? parent })
    }
    for (const p of doc.parts) {
      const faces = p.mesh.faces.map(f => ({ ...f, textureId: local(f.textureId), materialId: local(f.materialId) }))
      // Repeated mounts of one page (four identical wheels) must own distinct
      // vertex records so baking each wheel's local frame cannot overwrite them.
      const vertices = p.mesh.vertices.map(v => ({
        ...v,
        position: Array.isArray(v.position) ? [...v.position] : { ...v.position },
      }))
      project.parts.push({ ...p, id: instance(p.id), parentGroupId: ids.get(p.parentGroupId) ?? parent, mesh: { ...p.mesh, vertices, faces } })
    }
    for (const mount of placementsByPage.get(page) ?? []) {
      if (!ids.has(mount.nodeId)) throw Error(id + ': missing mount ' + mount.nodeId + ' on ' + page)
      place(mount.sourcePageId, ids.get(mount.nodeId), [...ancestors, page])
    }
  }
  place(variant.page, id, [])
  return project
}

function IDENTITY_NODE(id, name, parentGroupId) {
  return { id, name, parentGroupId, position: ZERO, rotation: IDENTITY, scale: ONE, pivot: ZERO }
}

function nodeWorldMatrix(project, nodeId) {
  const byId = new Map(project.groups.map(g => [g.id, g]))
  const chain = []
  let cur = nodeId
  while (cur && byId.has(cur)) {
    chain.push(byId.get(cur))
    cur = byId.get(cur).parentGroupId
  }
  let m = new Mat4()
  for (const node of chain.reverse()) m = compose(m, node)
  return m
}

function bakeAndSplitWheels(project, variant) {
  const rootId = variant.id
  const groupById = new Map(project.groups.map(g => [g.id, g]))
  const ancestorIds = part => {
    const chain = []
    let cur = part.parentGroupId
    while (cur && groupById.has(cur) && cur !== rootId) {
      chain.push(cur)
      cur = groupById.get(cur).parentGroupId
    }
    return chain
  }
  const hubs = variant.hubs
  const wheelParts = new Map()
  for (const part of project.parts) {
    const chain = ancestorIds(part)
    let corner = null
    if (variant.wheelParts) {
      const match = variant.wheelParts.exec(part.id.split('/').at(-1))
      if (match) corner = match[2].replace('LF', 'FL').replace('RF', 'FR').replace('LB', 'RL').replace('RB', 'RR')
    } else if (variant.wheelAncestors) {
      for (const g of chain) {
        const key = g.split('/').at(-1)
        if (variant.wheelAncestors.test(key)) {
          const m = /([FR])([LR])$/.exec(key)
          corner = m ? m[1] + m[2] : null
          break
        }
      }
    }
    if (!corner || (variant.wheelExclude && variant.wheelExclude.test(part.id.split('/').at(-1)))) continue
    if (!wheelParts.has(corner)) wheelParts.set(corner, [])
    wheelParts.get(corner).push(part)
  }
  if (wheelParts.size !== 4 || Object.keys(hubs).some(k => !wheelParts.get(k)?.length)) {
    throw Error(variant.id + ': expected four wheel corners, got ' + [...wheelParts].map(([k, v]) => k + ':' + v.length))
  }
  // Bake every part into the common root frame; wheel parts then become local
  // to their hub so the converter emits the correct spin/steer pivots.
  for (const part of project.parts) {
    const m = nodeWorldMatrix(project, part.parentGroupId).multiply(
      new Mat4().compose(new THREEVec(part.position ?? ZERO), new THREEQuat(part.rotation ?? IDENTITY), new THREEVec(part.scale ?? ONE))
        .multiply(new Mat4().makeTranslation(-(part.pivot?.x ?? 0), -(part.pivot?.y ?? 0), -(part.pivot?.z ?? 0)))
    )
    let hub = ZERO, adjust = ZERO, radialScale = 1
    for (const [corner, parts] of wheelParts) {
      if (parts.includes(part)) {
        hub = { x: hubs[corner][0], y: hubs[corner][1], z: hubs[corner][2] }
        const a = variant.wheelAdjust?.[corner]
        if (a) adjust = { x: a[0], y: a[1], z: a[2] }
        radialScale = variant.wheelRadialScale?.[corner] ?? 1
        break
      }
    }
    for (const v of part.mesh.vertices) {
      const p = v.position
      const src = Array.isArray(p) ? { x: p[0], y: p[1], z: p[2] } : p
      const world = m.apply(src)
      const y = world.y - hub.y + adjust.y, z = world.z - hub.z + adjust.z
      const out = { x: world.x - hub.x + adjust.x, y: y * radialScale, z: z * radialScale }
      v.position = out
    }
    part.position = ZERO
    part.rotation = IDENTITY
    part.scale = ONE
    part.pivot = ZERO
    part.parentGroupId = rootId
  }
  // The sail-panel decals sit 0.6-5 mm off the body/glass and the anime art
  // sits ~1 mm off its dark backing in the source project, which z-fights in
  // perspective. Lift each layer along its outward normal with a clear gap.
  if (variant.decalLayers) {
    for (const { pattern, offset } of variant.decalLayers) {
      for (const part of project.parts) {
        if (!pattern.test(part.id.split('/').at(-1))) continue
        const vs = part.mesh.vertices
        const byId = new Map(vs.map(v => [v.id, v]))
        let nx = 0, ny = 0, nz = 0
        for (const face of part.mesh.faces) {
          const a = byId.get(face.vertexIds[0]).position
          const b = byId.get(face.vertexIds[1]).position
          const c = byId.get(face.vertexIds[2]).position
          const u = [b.x - a.x, b.y - a.y, b.z - a.z], v = [c.x - a.x, c.y - a.y, c.z - a.z]
          const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
          const len = Math.hypot(...n) || 1
          nx += n[0] / len; ny += n[1] / len; nz += n[2] / len
        }
        const len = Math.hypot(nx, ny, nz) || 1
        for (const vertex of vs) {
          vertex.position.x += nx / len * offset
          vertex.position.y += ny / len * offset
          vertex.position.z += nz / len * offset
        }
      }
    }
  }
  // Locate the twin exhaust tips in model coordinates (+X forward, +Z right)
  // so the game can anchor flame jets and backfire exactly at the pipes.
  const centerX = Object.values(hubs).reduce((s, h) => s + h[0], 0) / 4
  const centerZ = Object.values(hubs).reduce((s, h) => s + h[2], 0) / 4
  const wheelPartSet = new Set([...wheelParts.values()].flat())
  let minY = Infinity, minZ = Infinity
  for (const part of project.parts) for (const v of part.mesh.vertices) {
    if (!wheelPartSet.has(part)) minY = Math.min(minY, v.position.y)
    minZ = Math.min(minZ, v.position.z)
  }
  const exhaustTip = /^(TAExit|MNExit|Pipe)[LR]$/
  const tips = project.parts.filter(p => exhaustTip.test(p.id.split('/').at(-1)))
  const exhaust = tips.length >= 2
    ? tips.filter(p => exhaustTip.test(p.id.split('/').at(-1))).map(p => {
      const c = ['x', 'y', 'z'].map(axis => p.mesh.vertices.reduce((s, v) => s + v.position[axis], 0) / p.mesh.vertices.length)
      return [+(c[2] - centerZ).toFixed(4), +(c[1] - minY).toFixed(4), +(-(c[0] - centerX)).toFixed(4)]
    }).sort((a, b) => a[2] - b[2])
    : [[+(minZ - centerZ + .08).toFixed(4), .34, -.36], [+(minZ - centerZ + .08).toFixed(4), .34, .36]]
  // Source tyre rings are occasionally a few millimetres oval; match the
  // fore/aft radius to the vertical radius so wheels never wobble in a turn.
  for (const parts of wheelParts.values()) {
    let ry = 0, rz = 0
    for (const part of parts) for (const v of part.mesh.vertices) {
      ry = Math.max(ry, Math.abs(v.position.y))
      rz = Math.max(rz, Math.abs(v.position.z))
    }
    const ratio = ry && rz ? Math.max(.98, Math.min(1.02, ry / rz)) : 1
    if (Math.abs(ratio - 1) < .001) continue
    for (const part of parts) for (const v of part.mesh.vertices) v.position.z *= ratio
  }
  project.userDataExhaust = exhaust
  const spinIds = []
  project.groups = [{ ...IDENTITY_NODE(rootId, project.groups[0].name, null) }]
  for (const [corner, hub] of Object.entries(hubs)) {
    const axle = corner[0] === 'F' ? 'front' : 'rear'
    const side = corner[1] === 'L' ? 'L' : 'R'
    const spinId = rootId + '/wheel-' + axle + '-' + side + '-wheel-' + axle + '-spin'
    project.groups.push({
      ...IDENTITY_NODE(spinId, 'Wheel ' + corner, rootId),
      position: { x: hub[0], y: hub[1], z: hub[2] },
    })
    spinIds.push(spinId)
    for (const part of wheelParts.get(corner)) part.parentGroupId = spinId
  }
  return spinIds
}

for (const variant of VARIANTS) {
  const project = assemble(variant)
  const centerGroups = bakeAndSplitWheels(project, variant)
  const options = {
    source: archive.source, id: variant.id, group: variant.id, outAtlasDir: OUT, scale: 1,
    centerGroups: centerGroups.join(','), steerPattern: 'front', afterfireGroup: 'none',
  }
  const data = convertVehicle(project, options, archive)
  const { bounds, counts, wheels } = data.metadata
  console.log(variant.id, 'parts', counts.selectedParts, 'tris', counts.triangles,
    'palette', counts.palette, 'wheelbase', data.metadata.wheelbase,
    'wheels', wheels.map(w => [w.pivot, w.radius]))
  if (counts.palette > 256 || wheels.length !== 4 || wheels.some(w => w.steer !== (w.pivot[0] > 0))) {
    throw Error(variant.id + ': conversion validation failed')
  }
  for (const t of data.textures) writeFileSync(resolve(OUT, t.filename), t.bytes)
  const js = generateModule(data, options, OUT)
    .replace(/\/\/ Generated by .*\n\/\/ Regenerate: .*/, '// Generated by node scripts/import-porsche-959.mjs')
    .replace('  root.userData.wheelbase = SOURCE.wheelbase;',
      `  root.userData.wheelbase = SOURCE.wheelbase;\n  root.userData.exhaust = ${JSON.stringify(project.userDataExhaust)};`)
  writeFileSync(resolve(OUT, variant.id + '.js'), js.replace(/[ \t]+$/gm, ''))
}
