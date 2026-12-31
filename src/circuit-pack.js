// Inject the redesigned circuits into the standalone racer. The full model
// viewer and its legacy practice courses do not import these environments.
import { courses as waterfront } from './circuits-waterfront.js';
import { courses as technical } from './circuits-technical.js';
import { courses as mountain } from './circuits-mountain.js';
import { courses as desert } from './circuits-desert.js';
import { makeCircuit } from './circuit-road.js';
import { addCircuitScenery } from './circuit-scenery.js';

export const circuitPack = {
  courses:{...waterfront,...technical,...mountain,...desert},
  makeCircuit, addCircuitScenery,
};
