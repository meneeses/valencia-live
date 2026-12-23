import { readFileSync } from 'node:fs';

// Shared by the two city scripts. The model is a rectangle of the real city, in metres
// around an origin near the Turia, x to the east and z to the south (three.js axes).
export const ORIGIN = JSON.parse(readFileSync(new URL('../src/scene/origin.json', import.meta.url), 'utf8'));
export const BOUNDS = { west: -0.4235, south: 39.4375, east: -0.302, north: 39.4985 };
export const ZOOM = 14;

const M_PER_DEG_LAT = 111_035;
const M_PER_DEG_LON = 111_320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

export const project = (lon, lat) => [
  (lon - ORIGIN.lon) * M_PER_DEG_LON,
  -(lat - ORIGIN.lat) * M_PER_DEG_LAT,
];

/** Lower zoom for the coast and the Albufera beyond the detailed rectangle. */
export const FAR_ZOOM = 10;

export const lonToTile = (lon, zoom = ZOOM) => Math.floor(((lon + 180) / 360) * 2 ** zoom);
export const latToTile = (lat, zoom = ZOOM) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** zoom);
};
