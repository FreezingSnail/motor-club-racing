// Measured paved performance references for the five Motor Club cars.
// Flat dry pad, factory tune, Sport (auto) assists, 120 Hz harness physics:
//   top     maximum speed in km/h over 30 s at full throttle (integer)
//   sprint  0-100 km/h time in seconds (1 decimal)
//   braking distance in whole metres from 100 km/h to <= 2 km/h under full brakes
// Values come from the real driving fixture, not internal force parameters.
export const pavedReference = Object.freeze({
  mbattack: Object.freeze({ top: 203, sprint: 3.7, braking: 30 }),
  nsorchid: Object.freeze({ top: 214, sprint: 4.3, braking: 32 }),
  lotus: Object.freeze({ top: 216, sprint: 3.4, braking: 32 }),
  arctic88: Object.freeze({ top: 194, sprint: 4.2, braking: 38 }),
  toyota: Object.freeze({ top: 170, sprint: 4.5, braking: 41 }),
});
