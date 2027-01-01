// Crank-angle engine pressure synthesizer (AudioWorkletProcessor, classic script).
// Loaded as raw text via ?raw -> Blob URL -> audioWorklet.addModule so it works
// identically in Vite dev, the offline PWA build, and Node tests (via vm).
//
// Signal chain follows ange-yaghi/engine-sim at a pragmatic browser scale:
//   slider-crank volume -> valve/orifice gas flow -> per-cylinder exhaust flow
//   -> header propagation delay + reflection -> collector sum/backpressure
//   -> muffler resonance -> jitter / DC block / dF/F mix / air noise
//   -> short exhaust impulse-response convolution -> adaptive leveler
//   -> interior/exterior colouring.
(function (scope) {
  'use strict';

  const TAU = Math.PI * 2;
  const FOUR_PI = Math.PI * 4;
  const GAMMA = 1.35;
  const GAS_SOUND_SPEED = 470; // m/s, hot exhaust gas
  const IR_LEN = 160;
  // Cylinder pressures start from zero, so the first revolutions settle with
  // a pressure overshoot. Fade in smoothly and trim the output to the legacy
  // engine bus level so unlocking audio on game start never bangs.
  const STARTUP_FADE = .10;
  const OUTPUT_LEVEL = .42;

  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const raisedCos = (a, open, close) => {
    if (a <= open || a >= close) return 0;
    const s = Math.sin(Math.PI * (a - open) / (close - open));
    return s * s * Math.sqrt(s);
  };

  // Firing orders are 0-based cylinder indices in 720-degree order.
  const LAYOUTS = {
    triple: { firing: [0, 2, 1], comp: 9.5, evo: 2.30, evc: 6.40, ivo: 6.15, ivc: 10.55, burn: 0.92 },
    four:   { firing: [0, 2, 3, 1], comp: 10.5, evo: 2.32, evc: 6.42, ivo: 6.10, ivc: 10.60, burn: 0.85 },
    turbo4: { firing: [0, 2, 3, 1], comp: 8.8, evo: 2.28, evc: 6.38, ivo: 6.12, ivc: 10.58, burn: 0.82 },
    turbo6: { firing: [0, 4, 2, 5, 3, 1], comp: 9.0, evo: 2.28, evc: 6.40, ivo: 6.10, ivc: 10.58, burn: 0.86 },
    turbo8: { firing: [0, 5, 2, 7, 3, 6, 1, 4], comp: 9.2, evo: 2.26, evc: 6.38, ivo: 6.08, ivc: 10.55, burn: 0.78 },
    v8:     { firing: [0, 7, 3, 2, 5, 4, 6, 1], comp: 9.6, evo: 2.34, evc: 6.44, ivo: 6.12, ivc: 10.62, burn: 0.90 },
    diesel: { firing: [0, 4, 2, 5, 3, 1], comp: 17.5, evo: 2.42, evc: 6.48, ivo: 6.05, ivc: 10.50, burn: 0.68 },
  };

  // Per-vehicle acoustic character. Header lengths in metres; unequal headers,
  // bore/stroke, compression, muffler tuning and impulse-response decay are what
  // make each car sound like itself rather than a pitch-shifted copy.
  const CARS = {
    // Mighty Boy F5A 543cc inline-3 (62x60mm, 8.5:1): tiny kei putt-putt.
    mbstock:     { family: 'triple', bore: .062, stroke: .060, headers: [.74,.86,.79], collector: 1.1, tail: 1.7, mufflerCut: 950, mufflerTune: 165, irDecay: .0055, irTone: .42, restriction: .048, cabin: 96 },
    // Voltage rally car: game-defined turbo4 swap (model carries no named engine).
    mbattack:    { family: 'turbo4', bore: .086, stroke: .086, headers: [.52,.66,.58,.72], collector: .85, tail: 1.35, mufflerCut: 1500, mufflerTune: 220, irDecay: .0046, irTone: .55, restriction: .042, cabin: 112 },
    // EG33 flat-6 + twin boost mounts in model: 96.9x75mm, firing 1-6-3-2-5-4.
    nsorchid:    { family: 'turbo6', bore: .0969, stroke: .075, firing: [0,5,1,3,2,4], headers: [.62,.70,.66,.64,.72,.68], collector: 1.05, tail: 1.55, mufflerCut: 1400, mufflerTune: 195, irDecay: .0056, irTone: .48, restriction: .045, cabin: 102 },
    // Subaru XT EA82T flat-4 turbo (92x67mm): unequal headers for boxer rumble.
    xtbase85:    { family: 'turbo4', bore: .092, stroke: .067, headers: [.52,.78,.60,.84], collector: .95, tail: 1.45, mufflerCut: 1100, mufflerTune: 180, irDecay: .0062, irTone: .36, restriction: .055, cabin: 90 },
    // Sunset 86 = 4A-GE 1.6L (81x77mm, 9.4:1): high-revving NA four.
    sunset:      { family: 'four', bore: .081, stroke: .077, headers: [.62,.74,.66,.78], collector: 1.0, tail: 1.6, mufflerCut: 1050, mufflerTune: 175, irDecay: .0060, irTone: .42, restriction: .050, cabin: 98 },
    // EXA mountca18de: CA18DE 1.8L (83x83.6mm, 10:1) NA four.
    exa88:       { family: 'four', bore: .083, stroke: .0836, headers: [.58,.62,.58,.62], collector: .90, tail: 1.4, mufflerCut: 1000, mufflerTune: 170, irDecay: .0062, irTone: .42, restriction: .048, cabin: 104 },
    // Arctic sr20detMount: SR20DET 2.0L (86x86mm, 8.5:1) turbo four.
    arctic88:    { family: 'turbo4', bore: .086, stroke: .086, headers: [.55,.61,.55,.61], collector: .88, tail: 1.38, mufflerCut: 1400, mufflerTune: 210, irDecay: .0054, irTone: .50, restriction: .044, cabin: 108 },
    // Lotus Type 918 twin-turbo V8 (83x81mm, 3.5L, flat-plane): firing 1-5-3-7-4-8-2-6.
    lotus:       { family: 'turbo8', bore: .083, stroke: .081, firing: [0,4,2,6,3,7,1,5], headers: [.58,.66,.62,.70,.60,.68,.64,.72], collector: 1.0, tail: 1.6, mufflerCut: 1350, mufflerTune: 185, irDecay: .0060, irTone: .48, restriction: .040, cabin: 105 },
    // 1JZ-GTE (86x71.5mm, 2.5L twin-turbo inline-six, firing 1-5-3-6-2-4).
    toyota:      { family: 'turbo6', bore: .086, stroke: .0715, headers: [.70,.70,.70,.70,.70,.70], collector: 1.08, tail: 1.62, mufflerCut: 1150, mufflerTune: 185, irDecay: .0066, irTone: .34, restriction: .058, cabin: 88 },
    // 959.50 2.85 L flat-six (95x67mm, 8.3:1), firing 1-6-3-2-5-4.
    // Sequential small twins, factory muffling and gentle boost character.
    p959stock:    { family: 'turbo6', bore: .095, stroke: .067, firing: [0,5,2,1,4,3], headers: [.64,.72,.66,.68,.74,.70], collector: 1.06, tail: 1.58, mufflerCut: 1250, mufflerTune: 190, irDecay: .0058, irTone: .38, restriction: .052, cabin: 96,
      whineLo: 440, whineHi: 1250, whineAmp: .0026, hissAmp: .0020, alsAmp: .22, ventFreq: 780, barkFreq: 105 },
    // Oversized big-frame turbos, open titanium: deep slow spool, loud wastegate and ALS.
    p959attack:   { family: 'turbo6', bore: .095, stroke: .067, firing: [0,5,2,1,4,3], headers: [.58,.66,.60,.62,.68,.64], collector: .92, tail: 1.34, mufflerCut: 1900, mufflerTune: 235, irDecay: .0044, irTone: .62, restriction: .032, cabin: 122,
      whineLo: 270, whineHi: 1050, whineAmp: .0052, hissAmp: .0046, alsAmp: 1.15, roarAmp: .064, hissFreq: 980, ventFreq: 640, barkFreq: 78, crackFreq: 480 },
    // Rally sequential twins: strong induction, gravel-spec wastegate and mid anti-lag.
    p959dakar:    { family: 'turbo6', bore: .095, stroke: .067, firing: [0,5,2,1,4,3], headers: [.66,.74,.68,.70,.76,.72], collector: 1.12, tail: 1.66, mufflerCut: 1350, mufflerTune: 190, irDecay: .0058, irTone: .42, restriction: .048, cabin: 98,
      whineLo: 380, whineHi: 1180, whineAmp: .0038, hissAmp: .0036, alsAmp: .82, roarAmp: .054, ventFreq: 720, barkFreq: 96 },
    // Big twin-scrolls + anti-lag: deepest spool, violent lift barks and BOV flutter.
    p959midnight: { family: 'turbo6', bore: .095, stroke: .067, firing: [0,5,2,1,4,3], headers: [.60,.68,.62,.64,.70,.66], collector: .96, tail: 1.40, mufflerCut: 1750, mufflerTune: 220, irDecay: .0046, irTone: .58, restriction: .034, cabin: 118,
      whineLo: 240, whineHi: 980, whineAmp: .0058, hissAmp: .0052, alsAmp: 1.35, roarAmp: .068, hissFreq: 940, ventFreq: 600, barkFreq: 72, crackFreq: 440 },
    // Endurance high-boost twins: high-pitched spool through a resonant Inconel exhaust.
    p959lemans:   { family: 'turbo6', bore: .095, stroke: .067, firing: [0,5,2,1,4,3], headers: [.62,.70,.64,.66,.72,.68], collector: 1.00, tail: 1.50, mufflerCut: 1650, mufflerTune: 225, irDecay: .0050, irTone: .52, restriction: .038, cabin: 110,
      whineLo: 520, whineHi: 1580, whineAmp: .0042, hissAmp: .0038, alsAmp: .48, roarAmp: .058, ventFreq: 920, barkFreq: 130 },
    sunliner:    { family: 'diesel', bore: .105, stroke: .112, headers: [.48,.52,.50,.54,.51,.53], collector: 1.3, tail: 2.1, mufflerCut: 620, mufflerTune: 112, irDecay: .0090, irTone: .18, restriction: .078, cabin: 68 },
    roadliner:   { family: 'v8', bore: .103, stroke: .092, headers: [.62,.86,.68,.92,.65,.89,.71,.95], collector: 1.25, tail: 1.95, mufflerCut: 1050, mufflerTune: 160, irDecay: .0072, irTone: .28, restriction: .065, cabin: 78 },
    daytripper:  { family: 'v8', bore: .105, stroke: .094, headers: [.62,.80,.68,.84,.65,.82,.70,.87], collector: 1.32, tail: 2.05, mufflerCut: 980, mufflerTune: 150, irDecay: .0078, irTone: .24, restriction: .068, cabin: 74 },
    rambler:     { family: 'v8', bore: .102, stroke: .090, headers: [.50,.72,.56,.78,.53,.75,.59,.81], collector: 1.02, tail: 1.55, mufflerCut: 1450, mufflerTune: 215, irDecay: .0056, irTone: .44, restriction: .052, cabin: 92 },
    campout:     { family: 'v8', bore: .098, stroke: .090, headers: [.66,.82,.72,.86,.69,.85,.74,.88], collector: 1.38, tail: 2.15, mufflerCut: 850, mufflerTune: 135, irDecay: .0085, irTone: .20, restriction: .072, cabin: 70 },
    longhaul:    { family: 'diesel', bore: .108, stroke: .115, headers: [.42,.46,.44,.48,.43,.47], collector: 1.35, tail: 2.25, mufflerCut: 540, mufflerTune: 96, irDecay: .0096, irTone: .14, restriction: .085, cabin: 63 },
    silverline:  { family: 'v8', bore: .100, stroke: .090, headers: [.66,.83,.72,.87,.69,.85,.74,.89], collector: 1.30, tail: 2.00, mufflerCut: 880, mufflerTune: 140, irDecay: .0082, irTone: .22, restriction: .070, cabin: 72 },
    bosozoku:    { family: 'v8', bore: .106, stroke: .094, headers: [.44,.44,.44,.44,.44,.44,.44,.44], collector: .62, tail: 1.05, mufflerCut: 2000, mufflerTune: 220, irDecay: .0042, irTone: .68, restriction: .034, cabin: 120 },
    mintbosozoku:{ family: 'v8', bore: .103, stroke: .092, headers: [.48,.56,.50,.58,.49,.57,.51,.59], collector: .76, tail: 1.22, mufflerCut: 1400, mufflerTune: 185, irDecay: .0060, irTone: .50, restriction: .042, cabin: 106 },
  };

  function specFor(id, motor) {
    const base = CARS[id] || CARS.roadliner;
    const layout = LAYOUTS[base.family] || LAYOUTS.v8;
    const cylinders = clamp(Math.round(Number(motor && motor.cylinders) || layout.firing.length), 3, 8);
    // Per-car firing-order override (real engines: EG33 flat-6, Lotus 918 V8);
    // falls back to the family layout when the cylinder count differs.
    const firing = (Array.isArray(base.firing) && base.firing.length === cylinders)
      ? base.firing.slice() : layout.firing.slice(0, cylinders);
    const limit = clamp(Number(motor && motor.limit) || 7000, 1500, 12000);
    const idle = clamp(Number(motor && motor.idle) || 800, 300, 3000);
    const headers = base.headers.slice(0, cylinders);
    const invSq = headers.map((l) => 1 / (l * l));
    const sumInvSq = invSq.reduce((a, b) => a + b, 0) || 1;
    const fireAngle = new Float64Array(cylinders);
    const step = FOUR_PI / cylinders;
    for (let i = 0; i < cylinders; i++) {
      const order = firing.indexOf(i);
      fireAngle[i] = (order < 0 ? i : order) * step;
    }
    const bright = clamp(Number(motor && motor.brightness || 2050) / 2100, .72, 1.32);
    const turbo = base.family.startsWith('turbo');
    // Tune-selected turbo size: bigger units spin lower and louder, small
    // units whistle higher and quieter. 1x reproduces each car's base voice.
    const turboSize = clamp(Number(motor && motor.turboSize) || 1, .6, 1.4);
    const pitch = 1 / Math.sqrt(turboSize);
    const whineLo = (base.whineLo ?? (base.family === 'turbo8' ? 720 : base.family === 'turbo6' ? 460 : 600)) * bright * pitch;
    const whineHi = (base.whineHi ?? (base.family === 'turbo8' ? 1600 : base.family === 'turbo6' ? 1350 : 1750)) * bright * pitch;
    return {
      id: id || 'roadliner',
      family: base.family,
      diesel: base.family === 'diesel',
      turbo,
      turboSize,
      whineLo, whineHi,
      whineAmp: (base.whineAmp ?? (base.family === 'turbo8' ? .0028 : base.family === 'turbo6' ? .0035 : .0035)) * turboSize,
      roarAmp: (base.roarAmp ?? (base.family === 'turbo8' ? .066 : base.family === 'turbo6' ? .046 : .062)) * (.82 + .18 * turboSize),
      alsAmp: (base.alsAmp ?? ((id === 'lotus' || id === 'mbattack' || id === 'arctic88') ? 1
        : (id === 'xtbase85' ? .72 : .52))) * turboSize,
      hissFreq: (base.hissFreq ?? (base.family === 'turbo8' ? 1350 : base.family === 'turbo6' ? 1150 : 1450)) * bright * pitch,
      hissAmp: (base.hissAmp ?? (base.family === 'turbo8' ? .0022 : base.family === 'turbo6' ? .0026 : .0032)) * turboSize,
      ventFreq: (base.ventFreq ?? (base.family === 'turbo8' ? 1350 : base.family === 'turbo6' ? 850 : 1150)) * bright * pitch,
      barkFreq: (base.barkFreq ?? (base.family === 'turbo8' ? 150 : base.family === 'turbo6' ? 115 : 165)) * bright * pitch,
      crackFreq: (base.crackFreq ?? (base.family === 'turbo8' ? 900 : base.family === 'turbo6' ? 620 : 850)) * bright * pitch,
      cylinders, firing, fireAngle,
      bore: base.bore, stroke: base.stroke,
      rodRatio: 3.2,
      comp: layout.comp,
      evo: layout.evo, evc: layout.evc, ivo: layout.ivo, ivc: layout.ivc,
      burn: layout.burn,
      headers,
      headerAtt: invSq.map((v) => v / sumInvSq),
      headerDelay: headers.map((l) => l / GAS_SOUND_SPEED),
      collector: base.collector, tail: base.tail,
      mufflerCut: base.mufflerCut, mufflerTune: base.mufflerTune,
      irDecay: base.irDecay, irTone: base.irTone,
      restriction: base.restriction, cabin: base.cabin,
      idle, limit,
      imbalance: base.family === 'v8' ? .10 : base.family === 'triple' ? .09 : .05,
    };
  }

  // Stable per-spec hash. Seeding from id.length alone made whole length
  // classes share one noise sequence, and some of those impulse responses
  // nearly cancel the exhaust fundamental (the "vacuum cleaner" Lotus bug).
  function specHash(spec) {
    const s = `${spec.id}|${spec.family}|${spec.headers.join(',')}|${spec.mufflerTune}|${spec.mufflerCut}|${spec.cylinders}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h || 0x9e3779b9;
  }

  function makeImpulseResponse(spec, sampleRate) {
    const ir = new Float32Array(IR_LEN);
    const sr = sampleRate || 44100;
    const decay = Math.exp(-1 / Math.max(1, spec.irDecay * sr));
    const noiseAlpha = 1 - Math.exp(-TAU * (350 + 1400 * spec.irTone) / sr);
    const tone = TAU * spec.mufflerTune / sr;
    const taps = [
      Math.round(spec.collector / GAS_SOUND_SPEED * sr),
      Math.round(spec.tail / 343 * sr),
      Math.round(spec.tail * 2 / 343 * sr),
    ];
    let seed = specHash(spec);
    let lp = 0;
    for (let i = 0; i < IR_LEN; i++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      const white = ((seed >>> 0) / 2147483648) - 1;
      lp += (white - lp) * noiseAlpha;
      // Damped pipe resonance + broadband chamber reflections. The sine term
      // guarantees body energy at mufflerTune regardless of the noise draw.
      let v = (.45 + .35 * spec.irTone) * lp
        + (.30 + .35 * (1 - spec.irTone)) * Math.sin(tone * i) * decay;
      for (let k = 0; k < taps.length; k++) {
        if (i === clamp(taps[k], 3, IR_LEN - 1)) v += (k === 1 ? -.38 : k === 2 ? .22 : .30) * (1 - .3 * k);
      }
      ir[i] = v * Math.pow(decay, i) * (i < 2 ? i / 2 : 1);
    }
    // Normalise energy so leveler sees consistent excitation across vehicles.
    let energy = 0;
    for (let i = 0; i < IR_LEN; i++) energy += ir[i] * ir[i];
    const norm = 1 / Math.sqrt(Math.max(1e-6, energy));
    for (let i = 0; i < IR_LEN; i++) ir[i] *= norm;
    return ir;
  }

  function createSynthEngine(spec, sampleRate) {
    const sr = sampleRate || 44100;
    const dt = 1 / sr;
    const n = spec.cylinders;
    const vc = 1 / Math.max(2, spec.comp - 1);
    // Per-cylinder displacement: bigger swept volume = harder blowdown pulse.
    const dispPerCyl = Math.PI / 4 * spec.bore * spec.bore * spec.stroke;
    const dispFactor = clamp(Math.sqrt(dispPerCyl / 0.00065), .72, 1.35);
    const p = new Float64Array(n);
    const imbal = new Float64Array(n);
    const timing = new Float64Array(n);
    const delayLen = spec.headers.map((l) => Math.max(4, Math.round(l / GAS_SOUND_SPEED * sr)));
    const maxDelay = Math.max(...delayLen) * 2 + 8;
    const header = new Float32Array(n * maxDelay);
    const headerPos = new Int32Array(n);
    const outAtt = spec.headerAtt.slice();

    const ir = makeImpulseResponse(spec, sr);
    const irBuf = new Float32Array(IR_LEN);
    let irPos = 0;
    const combLen = clamp(Math.round(spec.tail / 343 * sr), 8, 2048);
    const combBuf = new Float32Array(combLen);
    const combFb = clamp(.22 + spec.irDecay * 42, .22, .62);
    let combPos = 0;

    const mufflerAlpha = 1 - Math.exp(-TAU * spec.mufflerCut * .80 / sr);
    const alphaAir = 1 - Math.exp(-TAU * 1250 / sr);
    const alphaBody = 1 - Math.exp(-TAU * 2000 / sr);
    const alphaCabin = 1 - Math.exp(-TAU * 220 / sr);
    const cutAlpha = 1 - Math.exp(-dt / .012);
    const levelAttack = 1 - Math.exp(-dt / .06);
    const levelRelease = 1 - Math.exp(-dt / 1.2);

    let seed = 0x2545f491 ^ specHash(spec);
    const rand = () => {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      return ((seed >>> 0) / 2147483648) - 1;
    };

    let state = {
      rpm: spec.idle,
      load: .12,
      boost: 0,
      cut: 0,
      interior: false,
      turbo: spec.turbo,
      antiLag: 0,
      vent: 0,
      lift: 0,
      upshift: 0,
      snap: 0,
      variant: .5,
      silence: false,
    };

    // Turbocharger: shaft inertia, quiet damped tone, broadband compressor
    // roar, wastegate hiss, BOV flutter and anti-lag/lift exhaust barks.
    const hissHpAlpha = 1 / (1 + TAU * spec.hissFreq * .32 / sr);
    const hissLpAlpha = 1 - Math.exp(-TAU * spec.hissFreq / sr);
    const roarHpAlpha = 1 / (1 + TAU * 240 / sr);
    const throbAlpha = 1 - Math.exp(-TAU * 130 / sr);
    const crackAlpha = 1 - Math.exp(-TAU * spec.crackFreq / sr);
    let time = 0;
    let shaft = 0, whinePhase = 0;
    let hissX = 0, hissHp = 0, hissLp = 0;
    let roarX = 0, roarHp = 0, roarLp = 0, roarLp2 = 0, throbLp = 0;
    let ventEnv = 0, ventTime = 0, ventDur = .15, ventPhase = 0, ventStrength = 0, ventVariant = .5;
    let barkEnv = 0, barkTime = 0, barkDur = .15, barkStrength = 0, barkLp = 0;
    let crackEnv = 0, crackTime = 0, crackDur = .035, crackStrength = 0, crackLp = 0, crackLp2 = 0;
    let snapDelay = 0, snapStrength = 0;
    let alsNextBang = 0, alsLp = 0;
    let crank = 0;
    let pColl = 0;
    let mufflerLp = 0, mufflerLp2 = 0;
    let res1 = 0, res2 = 0;
    const resFreq = TAU * clamp(spec.mufflerTune, 60, 600) / sr;
    const resQ = clamp(.45 + spec.irTone * .70, .45, 1.15);
    const resR = Math.exp(-resFreq / (2 * resQ));
    const resA = 2 * resR * Math.cos(resFreq);
    const resB = resR * resR;
    let airLp = 0, cabinLp = 0, bodyLp = 0;
    let dcX = 0, dcY = 0, derivX = 0, outDcX = 0, outDcY = 0;
    let hp1X = 0, hp1Y = 0, hp2X = 0, hp2Y = 0;
    let env = .55, levelGain = .8, warmup = 0;
    let cutEnv = 1, interiorMix = 0, flowEnv = 0;
    let fadeTime = 0;
    // Slew-limit load/boost: the host steps load 0->1 in one tick at GO, and
    // the first firing overshoots into a slam. ~160 ms smoothing keeps the
    // swell near steady-state level; steady state is untouched. Lag is
    // loudness-only (rpm still tracks the motor instantly). The first state
    // after reset snaps (cold renders keep exact state); later steps slew.
    let loadSm = .12, boostSm = 0, slewInit = false;
    const prevA = new Float64Array(n);

    function triggerBark(strength, variant, isLift) {
      barkStrength = clamp(strength, 0, 1);
      barkEnv = 1; barkTime = 0;
      barkDur = (isLift ? .165 : .115) * (.9 + .2 * variant);
      crackStrength = barkStrength * (isLift ? 1 : .65);
      crackEnv = 1; crackTime = 0;
      crackDur = .026 + .016 * variant;
      snapDelay = -1;
      if (isLift && state.snap > .5) {
        snapDelay = .105 + variant * .05;
        snapStrength = barkStrength * .45;
      }
    }

    function setState(next) {
      if (spec.turbo && next) {
        if ((Number(next.vent) || 0) > .02 && !(Number(state.vent) || 0 > .02)) {
          ventStrength = clamp(next.vent, 0, 1);
          ventVariant = clamp(next.variant || .5, 0, 1);
          ventEnv = 1; ventTime = 0;
          ventDur = .105 + ventVariant * .055;
          ventPhase = 0;
        }
        const burst = Math.max(Number(next.lift) || 0, Number(next.upshift) || 0);
        const prevBurst = Math.max(Number(state.lift) || 0, Number(state.upshift) || 0);
        if (burst > .02 && !(prevBurst > .02)) {
          triggerBark(burst, next.variant || .5, (Number(next.lift) || 0) > .02);
        }
      }
      state = next;
    }

    function reset() {
      time = 0; shaft = 0; whinePhase = 0;
      hissX = 0; hissHp = 0; hissLp = 0;
      roarX = 0; roarHp = 0; roarLp = 0; roarLp2 = 0; throbLp = 0;
      ventEnv = 0; ventTime = 0; ventPhase = 0;
      barkEnv = 0; barkTime = 0; barkLp = 0;
      crackEnv = 0; crackTime = 0; crackLp = 0; crackLp2 = 0;
      snapDelay = 0; snapStrength = 0;
      alsNextBang = 0; alsLp = 0;
      // Start near intake-manifold vacuum so the first revolutions settle
      // without a cylinder-pressure blowdown spike.
      p.fill(-.7); imbal.fill(1); timing.fill(0); prevA.fill(0);
      header.fill(0); headerPos.fill(0); irBuf.fill(0); combBuf.fill(0);
      crank = 0; pColl = 0; mufflerLp = 0; mufflerLp2 = 0; res1 = 0; res2 = 0;
      airLp = 0; cabinLp = 0; bodyLp = 0; dcX = 0; dcY = 0; derivX = 0; outDcX = 0; outDcY = 0;
      hp1X = 0; hp1Y = 0; hp2X = 0; hp2Y = 0;
      env = .55; levelGain = .8; warmup = 0; cutEnv = 1; flowEnv = 0;
      fadeTime = 0; loadSm = .12; boostSm = 0; slewInit = false;
      combPos = 0;
    }
    reset();

    function delayRead(c, taps) {
      const base = c * maxDelay;
      const delay = clamp(Math.round(delayLen[c] * taps), 4, maxDelay - 2);
      let idx = headerPos[c] - delay;
      if (idx < 0) idx += maxDelay;
      return header[base + idx];
    }

    function sample() {
      const s = state;
      if (s.silence) { fadeTime = 0; return 0; }
      fadeTime = Math.min(STARTUP_FADE, fadeTime + dt);
      const rpm = clamp(Number(s.rpm) || spec.idle, 200, 14000);
      const slew = 1 - Math.exp(-dt / .16);
      if (!slewInit) {
        loadSm = clamp(Number(s.load) || 0, 0, 1);
        boostSm = clamp(Number(s.boost) || 0, 0, 1);
        slewInit = true;
      } else {
        loadSm += (clamp(Number(s.load) || 0, 0, 1) - loadSm) * slew;
        boostSm += (clamp(Number(s.boost) || 0, 0, 1) - boostSm) * slew;
      }
      const load = loadSm;
      const boost = boostSm;
      const cutTarget = s.cut ? .16 : 1;
      cutEnv += (cutTarget - cutEnv) * cutAlpha;
      interiorMix += ((s.interior ? 1 : 0) - interiorMix) * (1 - Math.exp(-dt / .05));

      const omega = rpm * TAU / 60;
      const dAngle = omega * dt;
      crank += dAngle;
      if (crank >= FOUR_PI) crank -= FOUR_PI;

      const revFrac = clamp((rpm - spec.idle) / Math.max(100, spec.limit - spec.idle), 0, 1);
      const ve = clamp(.72 + .42 * Math.sin(Math.PI * Math.pow(revFrac, .75)) - .22 * smoothstep(.86, 1.02, revFrac), .45, 1.15);
      const pInt = -.70 + 1.70 * load * cutEnv + boost * .72;
      const spark = spec.diesel ? .10 : .28;
      const heatBase = dispFactor * (spec.diesel
        ? (.10 + 1.25 * load * cutEnv) * ve
        : (.10 + 1.60 * load * cutEnv * (1 + .80 * boost)) * ve * (spec.comp / 10));
      const kExh = spec.diesel ? 340 : 420;
      const kInt = 260;

      let collectorSum = 0;
      for (let c = 0; c < n; c++) {
        const fire = spec.fireAngle[c];
        let a = crank - fire;
        if (a < 0) a += FOUR_PI;
        else if (a >= FOUR_PI) a -= FOUR_PI;
        if (a < prevA[c]) {
          // Per-cycle combustion variation: small timing + pressure scatter.
          const jitter = rand();
          timing[c] = jitter * (spec.diesel ? .024 : .035);
          imbal[c] = 1 + jitter * spec.imbalance + rand() * spec.imbalance * .5;
        }
        prevA[c] = a;
        let ab = a - (FOUR_PI - spark + timing[c]);
        if (ab < 0) ab += FOUR_PI;
        const V = vc + .5 * (1 - Math.cos(a)) + .04 * Math.sin(a) * Math.sin(a) / spec.rodRatio;
        const dVda = .5 * Math.sin(a) + .08 * Math.sin(a) * Math.cos(a) / spec.rodRatio;
        const dVdt = dVda * omega;

        const evLift = raisedCos(a, spec.evo, spec.evc);
        const ivLift = raisedCos(a, spec.ivo, spec.ivc);
        let dp = -GAMMA * p[c] * dVdt / V;

        if (ab >= 0 && ab < spec.burn) {
          const shape = Math.sin(Math.PI * ab / spec.burn);
          dp += heatBase * imbal[c] * (shape * omega / spec.burn) / V;
        }
        const dpInt = pInt - p[c];
        const dpExh = pColl - p[c];
        const flowIn = ivLift * (dpInt >= 0 ? 1 : -1) * Math.sqrt(Math.abs(dpInt));
        const flowMag = Math.sqrt(Math.abs(dpExh)) * (dpExh >= 0 ? 1 : .32);
        const flowOut = evLift * (dpExh >= 0 ? flowMag : -flowMag);
        dp += (kInt * flowIn - kExh * flowOut) / V;
        p[c] = clamp(p[c] + dp * dt, -1.2, 14);

        // Exhaust valve mass flow: blowdown + pumping + soft overlap reversion.
        const raw = evLift * (dpExh >= 0 ? flowMag : -flowMag * .75);
        const base = c * maxDelay;
        let pos = headerPos[c];
        header[base + pos] = raw;
        if (++pos >= maxDelay) pos = 0;
        headerPos[c] = pos;

        const direct = delayRead(c, 1);
        const reflected = delayRead(c, 2) * -.24 * (.6 + .4 * spec.irTone);
        collectorSum += (direct + reflected) * outAtt[c];
      }

      // Collector backpressure feeds cylinder exhaust/intake flow.
      pColl += (spec.restriction * 1.8 * collectorSum - pColl) * (1 - Math.exp(-dt / .0035));
      pColl = clamp(pColl, -.4, 2.5);

      // High-rpm pulses are shorter in time, so fixed muffler/IR lowpasses
      // attenuate them more; rpm gain compensates (physics backpressure above
      // keeps the unscaled collector signal).
      const rpmGain = .52 + 1.05 * clamp(rpm / spec.limit, 0, 1.1);
      // Manifold-load scaling: at closed throttle cylinder pressures (hence
      // blowdown pulses) are genuinely small, as in engine-sim's chamber flow.
      const loadGain = .30 + 1.15 * load * cutEnv;
      const audioFlow = collectorSum * rpmGain * loadGain;
      flowEnv += (Math.abs(audioFlow) - flowEnv) * (1 - Math.exp(-dt / .02));

      // Muffler chamber: lowpass + resonant pipe body.
      const lpAlpha = mufflerAlpha * (.70 + .30 * load);
      mufflerLp += (audioFlow - mufflerLp) * lpAlpha;
      mufflerLp2 += (mufflerLp - mufflerLp2) * lpAlpha;
      const resIn = audioFlow * (.015 + .045 * spec.irTone);
      const resOut = resIn + resA * res1 - resB * res2;
      res2 = res1; res1 = resOut;
      let x = ((1 - .28 * spec.irTone) * mufflerLp2 + .24 * mufflerLp
        + .30 * audioFlow + resOut * .7) * .15;

      // Closed-throttle turbo overrun carries less exhaust mass flow; ducking
      // the bed lets BOV and anti-lag barks sit clearly above the engine.
      if (spec.turbo && boost > .15 && load < .30) x *= .45 + .55 * (load / .30);

      // Jitter / DC block / derivative mix (engine-sim synthesizer chain).
      x += rand() * .003 * (1 + flowEnv);
      const dc = x - dcX + .994 * dcY;
      dcX = x; dcY = dc;
      const deriv = (dc - derivX) * 5;
      derivX = dc;
      let v = .0014 * deriv + .9986 * dc;

      // Exhaust air noise; subdued and lowpassed so the body stays meaty.
      airLp += (rand() - airLp) * alphaAir;
      const airAmp = (.0025 + .008 * load + .007 * boost) * (.3 + .7 * clamp(flowEnv, 0, 1)) * (.55 + .45 * spec.irTone);
      v += airLp * airAmp;

      // Short impulse-response convolution (muffler/tail reflections).
      irBuf[irPos] = v;
      let idx = irPos;
      let conv = 0;
      for (let k = 0; k < IR_LEN; k++) {
        conv += irBuf[idx] * ir[k];
        if (--idx < 0) idx = IR_LEN - 1;
      }
      if (++irPos >= IR_LEN) irPos = 0;
      const tail = combBuf[combPos];
      combBuf[combPos] = v + tail * combFb * .72;
      if (++combPos >= combLen) combPos = 0;
      v = conv * 1.3 + v * .20 + tail * (1 - combFb) * .70;

      // Cabin resonance for interior perspective.
      cabinLp += (v - cabinLp) * alphaCabin;
      const cabinBody = Math.sin(TAU * spec.cabin / sr) * cabinLp * .35;
      const interior = (cabinLp + cabinBody) * 1.15;
      v = v * (1 - interiorMix) + interior * interiorMix;

      // Body lowpass: tame remaining broadband air without losing midrange punch.
      bodyLp += (v - bodyLp) * alphaBody;
      v = bodyLp * .08 + v * .92;

      // Startup fade applies to the engine bed only; turbo cues fired right
      // after unlock stay audible (they are post-fade events in real use).
      v *= smoothstep(0, STARTUP_FADE, fadeTime);

      // Turbocharger layer (high-pitch fix: quiet damped shaft tone, broad
      // band-limited compressor roar, low wastegate chatter — no thin whistle).
      if (spec.turbo && state.turbo !== false) {
        time += dt;
        const b = clamp(Number(state.boost) || 0, 0, 1);
        const tau = b > shaft
          ? (spec.family === 'turbo8' ? .09 : spec.family === 'turbo6' ? .13 : .10)
          : .22;
        shaft += (b - shaft) * (1 - Math.exp(-dt / tau));
        const rev = clamp(rpm / spec.limit, 0, 1.1);
        const whineHz = spec.whineLo + (spec.whineHi - spec.whineLo) * shaft * (.55 + .45 * rev);
        whinePhase += TAU * whineHz / sr;
        const surge = 1 + .012 * Math.sin(TAU * (22 + 16 * shaft) * time);
        // Whine is strongly boost-gated: near-silent until the shaft is
        // actually spooled, then rises steeply with built boost.
        const whine = Math.sin(whinePhase)
          * spec.whineAmp * Math.pow(shaft, 2.2) * smoothstep(.25, .8, shaft)
          * (.30 + .70 * load) * (cutEnv > .5 ? 1 : .4) * surge;

        const n = rand();
        const rhp = roarHpAlpha * (roarHp + n - roarX);
        roarX = n; roarHp = rhp;
        const roarCut = 1 - Math.exp(-TAU * (spec.whineLo + (spec.whineHi - spec.whineLo) * shaft) / sr);
        roarLp += (roarHp - roarLp) * roarCut;
        roarLp2 += (roarLp - roarLp2) * roarCut;
        const chatter = .78 + .22 * Math.sin(TAU * (19 + 14 * shaft) * time);
        const roar = roarLp2 * spec.roarAmp * Math.pow(shaft, 1.5) * (.35 + .65 * load)
          * chatter * (cutEnv > .5 ? 1 : .35);

        const hp = hissHpAlpha * (hissHp + n - hissX);
        hissX = n; hissHp = hp;
        hissLp += (hp - hissLp) * hissLpAlpha;
        const rough = .70 + .30 * Math.sin(TAU * (26 + 14 * shaft) * time);
        // Wastegate hiss only once boost is actually built (high shaft speed
        // under load); below that the gate is shut and there is no whistle.
        const hiss = hissLp * spec.hissAmp * smoothstep(.60, .97, shaft)
          * smoothstep(.45, .85, load) * rough * (cutEnv > .5 ? 1 : .18);

        throbLp += (rand() - throbLp) * throbAlpha;
        const throb = throbLp * .010 * shaft * (.4 + .6 * load);
        const turboSig = whine + roar + hiss + throb;
        let cueSig = 0;

        // Anti-lag: retarded-ignition exhaust bangs + sustained flame roar.
        const als = clamp(Number(state.antiLag) || 0, 0, 1) * spec.alsAmp;
        if (als > .04) {
          alsNextBang -= dt;
          if (alsNextBang <= 0) {
            triggerBark(clamp(als * (.55 + .45 * rand()), .12, 1), rand(), true);
            snapDelay = -1;
            alsNextBang = .048 + (1 - als) * .075 + rand() * .028;
          }
          alsLp += (rand() - alsLp) * (1 - Math.exp(-TAU * (140 + 260 * als) / sr));
          cueSig += alsLp * als * .30 * (.72 + .28 * Math.sin(TAU * 17 * time));
        } else alsNextBang = 0;

        if (ventEnv > 0) {
          ventTime += dt;
          const p = ventTime / ventDur;
          if (p >= 1) ventEnv = 0;
          else {
            const pulses = ventStrength < .45 ? 3 : 4;
            const gate = Math.pow(Math.max(0, Math.sin(Math.PI * pulses * p)), 1.4);
            const vHz = spec.ventFreq * (1.25 - .8 * p) * (1 + (ventVariant - .5) * .16);
            ventPhase += TAU * vHz / sr;
            const chirp = Math.sin(ventPhase) * .28 + rand() * .72;
            cueSig += chirp * .08 * ventStrength * gate * (1 - .35 * p);
          }
        }
        if (barkEnv > 0) {
          barkTime += dt;
          const p = barkTime / barkDur;
          if (p >= 1) barkEnv = 0;
          else {
            const f = spec.barkFreq * (1.1 - .3 * p);
            barkLp += (rand() - barkLp) * (1 - Math.exp(-TAU * f * 2 / sr));
            cueSig += barkLp * 1.00 * barkStrength * Math.min(1, p * 35) * (1 - p) * (1 - p);
          }
        }
        if (crackEnv > 0) {
          crackTime += dt;
          const p = crackTime / crackDur;
          if (p >= 1) crackEnv = 0;
          else {
            crackLp += (rand() - crackLp) * crackAlpha;
            crackLp2 += (crackLp - crackLp2) * crackAlpha;
            cueSig += (crackLp - crackLp2) * .40 * crackStrength * Math.exp(-p * 5);
          }
        }
        if (snapDelay > 0) {
          snapDelay -= dt;
          if (snapDelay <= 0) {
            crackEnv = 1; crackTime = 0; crackDur = .022;
            crackStrength = snapStrength;
          }
        }
        // Cue gains trimmed to legacy-effects levels: at x8 the bark/crack
        // stack saturated the limiter into a crunchy bang at launch shifts.
        v += turboSig * 7.0 + cueSig * 4.0;
      }

      // AC-couple (cascaded ~56 Hz DC blocks) before leveling so pressure
      // offsets cannot bias the adaptive gain or leak into the output.
      const hp1 = v - hp1X + .992 * hp1Y;
      hp1X = v; hp1Y = hp1;
      const hp2 = hp1 - hp2X + .992 * hp2Y;
      hp2X = hp1; hp2Y = hp2;
      v = hp2;

      // Leveler follows ange-yaghi/engine-sim (leveling_filter.cpp): fast
      // peak follower (0.999/sample decay at 44.1kHz), gain = target/peak
      // clamped, fast smoothing. Peak stays even; RMS still follows throttle
      // via crest factor/duty cycle, so WOT reads louder than idle.
      const level = Math.abs(v);
      env = Math.max(level, env * Math.exp(-dt / .085));
      const targetGain = clamp(.55 / Math.max(env, 1e-4), .18, 1.9);
      levelGain += (targetGain - levelGain) * (1 - Math.exp(-dt / .10));
      const shaped = Math.tanh(v * levelGain * 1.15) * .54;
      const out = shaped - outDcX + .998 * outDcY;
      outDcX = shaped; outDcY = out;
      return Number.isFinite(out) ? out * OUTPUT_LEVEL : 0;
    }

    return { spec, setState, sample, reset, debug: () => ({ p: Array.from(p), pColl, crank, env, levelGain, flowEnv }) };
  }

  if (typeof scope.AudioWorkletProcessor === 'function') {
    class EngineSynthProcessor extends scope.AudioWorkletProcessor {
      constructor() {
        super();
        this.engine = null;
        this.port.onmessage = (event) => {
          const msg = event.data || {};
          if (msg.type === 'motor') {
            const spec = specFor(msg.id, msg.motor);
            this.engine = createSynthEngine(spec, scope.sampleRate);
            // A late module load can finish between frames. Keep the startup
            // fade at zero until the first driving state arrives.
            this.engine.setState({ silence: true });
            if (msg.state) this.engine.setState(msg.state);
          } else if (msg.type === 'state') {
            if (this.engine) this.engine.setState(msg.state);
          } else if (msg.type === 'reset' && this.engine) {
            this.engine.reset();
          }
        };
      }

      process(_inputs, outputs) {
        const out = outputs[0] && outputs[0][0];
        if (!out) return true;
        if (!this.engine) {
          out.fill(0);
          return true;
        }
        for (let i = 0; i < out.length; i++) out[i] = this.engine.sample();
        return true;
      }
    }
    scope.registerProcessor('motor-club-engine-synth', EngineSynthProcessor);
  }

  scope.MotorClubEngineSynth = { specFor, createSynthEngine, makeImpulseResponse, IR_LEN };
})(typeof globalThis !== 'undefined' ? globalThis : this);
