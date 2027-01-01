// Garage livery presets. Paint is recoloured on the model instance's own
// vertex colours (luminance-preserving) so shading, glass, rubber and decals
// keep working; textured carbon bodies are tinted through the material colour.
import * as THREE from 'three';

const STORAGE_KEY = 'motor-club.livery.v1';

const PRESET_DEFS = {
  p959stock: [
    ['factory', 'Arctic Silver', null],
    ['guards', 'Guards Red', 0xd5001c],
    ['gulf', 'Gulf Blue', 0x5eb4e6],
    ['slate', 'Slate Black', 0x23262b],
    ['ivory', 'Grand Prix Ivory', 0xf2ead8],
  ],
  p959attack: [
    ['factory', 'Clear Carbon', null],
    ['vermilion', 'Vermilion', 0xff3b1f],
    ['alpine', 'Alpine White', 0xe9eceb],
    ['acid', 'Acid Lime', 0xb7e021],
    ['blue', 'Midnight Blue', 0x1b2d5c],
  ],
  p959dakar: [
    ['factory', 'Works Ivory', null],
    ['rothmans', 'Raid Blue', 0x173b7a],
    ['signal', 'Signal Red', 0xdc2f2a],
    ['sand', 'Dune Sand', 0xd8b477],
    ['forest', 'Forest Green', 0x2e5d3a],
  ],
  p959midnight: [
    ['factory', 'Midnight Plum', null],
    ['black', 'Midnight Black', 0x16131c],
    ['acid', 'Acid Green', 0xb6ff2e],
    ['cherry', 'Cherry Metallic', 0xc2214a],
    ['ice', 'Ice White', 0xe9edf2],
  ],
  p959lemans: [
    ['factory', 'Porcelain Pearl', null],
    ['emerald', 'Emerald', 0x007e5c],
    ['orange', 'Gulf Orange', 0xff550c],
    ['midnight', 'Le Mans Night', 0x131a24],
    ['cream', 'Cream', 0xf5ecd8],
  ],
};

// Materials that carry each model's main body paint. Vertex-coloured entries
// are recoloured per vertex; textured entries are tinted via material.color.
const PAINT = {
  p959stock: {
    vertex: ['shell959-silver', ...['8', '9', '10', '11', '15', '19', '20', '23', '25', '26'].map(n => 'shell959-finish' + n)],
    textured: [],
  },
  p959attack: { vertex: [], textured: ['rolling959-TAShell'] },
  p959dakar: { vertex: ['dakar959-DKPaint'], textured: [] },
  p959midnight: { vertex: ['night959-MSPlum', 'night959-MSPearl'], textured: [] },
  p959lemans: { vertex: ['long959-LMPearl'], textured: [] },
};

const clamp01 = value => Math.min(1, Math.max(0, value));

export function liveryPresets(vehicle) {
  return (PRESET_DEFS[vehicle] ?? []).map(([id, label, color]) => ({ id, label, color }));
}

function readStore() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}

export function getLivery(vehicle) {
  const presets = PRESET_DEFS[vehicle] ?? [];
  if (!presets.length) return null;
  const id = readStore()[vehicle];
  return presets.some(([preset]) => preset === id) ? id : 'factory';
}

export function setLivery(vehicle, id) {
  const presets = PRESET_DEFS[vehicle] ?? [];
  if (!presets.length) return null;
  const next = presets.some(([preset]) => preset === id) ? id : 'factory';
  try {
    const store = readStore();
    if (next === 'factory') delete store[vehicle];
    else store[vehicle] = next;
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch { /* Session-only livery still applies to the rebuilt model. */ }
  return next;
}

function paintTarget(presets, id) {
  const found = presets.find(([preset]) => preset === id);
  return found ? found[2] : null;
}

function recolorVertexPaint(mesh, hex) {
  const colors = mesh.geometry?.attributes?.color;
  if (!colors || colors.count === 0) return;
  if (!mesh.userData.liveryFactoryColors) {
    mesh.userData.liveryFactoryColors = new Float32Array(colors.array);
  }
  const factory = mesh.userData.liveryFactoryColors;
  const target = new THREE.Color(hex);
  // Mean linear luminance of the factory paint palette.
  let total = 0;
  for (let i = 0; i < factory.length; i += 3) {
    total += 0.2126 * factory[i] + 0.7152 * factory[i + 1] + 0.0722 * factory[i + 2];
  }
  const mean = total / Math.max(1, factory.length / 3) || 1;
  const out = colors.array;
  for (let i = 0; i < factory.length; i += 3) {
    const lum = 0.2126 * factory[i] + 0.7152 * factory[i + 1] + 0.0722 * factory[i + 2];
    const shade = Math.min(1.8, Math.max(0.2, lum / mean));
    out[i] = clamp01(target.r * shade);
    out[i + 1] = clamp01(target.g * shade);
    out[i + 2] = clamp01(target.b * shade);
  }
  colors.needsUpdate = true;
}

export function applyLiveryPreset(car, vehicle, id = 'factory') {
  const def = PAINT[vehicle];
  const presets = PRESET_DEFS[vehicle] ?? [];
  if (!car || !def || !presets.length) return car;
  const hex = paintTarget(presets, presets.some(([preset]) => preset === id) ? id : 'factory');
  const vertex = new Set(def.vertex);
  const textured = new Set(def.textured);
  car.traverse(node => {
    if (!node.isMesh) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!material) continue;
      if (textured.has(material.name)) {
        if (!material.userData.liveryFactoryColor) material.userData.liveryFactoryColor = material.color.clone();
        if (hex == null) material.color.copy(material.userData.liveryFactoryColor);
        else material.color.set(hex);
      }
    }
    if (hex == null) {
      // Restore factory vertex paint if a previous livery recoloured it.
      const factory = node.userData.liveryFactoryColors;
      const colors = node.geometry?.attributes?.color;
      if (factory && colors) {
        colors.array.set(factory);
        colors.needsUpdate = true;
      }
    } else if (materials.some(material => material && vertex.has(material.name))) {
      recolorVertexPaint(node, hex);
    }
  });
  car.userData.livery = hex == null ? 'factory' : id;
  return car;
}

export function applyLivery(car, vehicle) {
  const id = getLivery(vehicle);
  return id ? applyLiveryPreset(car, vehicle, id) : car;
}
