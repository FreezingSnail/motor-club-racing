// Measured paved performance references for the Motor Club race fleet.
// Flat dry pad, factory tune, Sport (auto) assists, 120 Hz harness physics:
//   top     maximum speed in km/h over 30 s at full throttle (integer)
//   sprint  0-100 km/h time in seconds (1 decimal)
//   braking distance in whole metres from 100 km/h to <= 2 km/h under full brakes
// Values come from the real driving fixture, not internal force parameters.
export const pavedReference = Object.freeze({
  mbattack: Object.freeze({ top: 203, sprint: 3.9, braking: 30 }),
  nsorchid: Object.freeze({ top: 210, sprint: 4.3, braking: 32 }),
  lotus: Object.freeze({ top: 216, sprint: 3.6, braking: 32 }),
  arctic88: Object.freeze({ top: 194, sprint: 4.5, braking: 38 }),
  toyota: Object.freeze({ top: 163, sprint: 4.9, braking: 42 }),
  p959stock: Object.freeze({ top: 311, sprint: 4.3, braking: 36 }),
  p959attack: Object.freeze({ top: 315, sprint: 3.1, braking: 25 }),
  p959dakar: Object.freeze({ top: 244, sprint: 4.2, braking: 40 }),
  p959midnight: Object.freeze({ top: 332, sprint: 3.3, braking: 35 }),
  p959lemans: Object.freeze({ top: 344, sprint: 2.9, braking: 30 }),
});
