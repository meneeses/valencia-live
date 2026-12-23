import { readFileSync } from 'node:fs';

// Shared by the build scripts. The model is a rectangle of the real region, in metres around an
// origin near the Turia, x to the east and z to the south (three.js axes).
export const ORIGIN = JSON.parse(readFileSync(new URL('../src/domain/origin.json', import.meta.url), 'utf8'));

/** From Sagunto to Sollana, from Betera to the sea. */
export const REGION = { west: -0.56, south: 39.27, east: -0.19, north: 39.72 };

/** The hills around it are drawn as shapes on the horizon, with nothing on them. */
export const HORIZON = { west: -0.86, south: 39.1, east: -0.05, north: 39.95 };

/** Side of a chunk, the unit in which detail is loaded. */
export const CHUNK_METRES = 2000;

/** Everything at street level, and the generalised map that is good enough from far away. */
export const DETAIL_ZOOM = 14;
export const BASE_ZOOM = 12;
export const SEA_ZOOM = 10;
/** Elevation tiles: about 60 m a pixel here. */
export const TERRAIN_ZOOM = 11;

const M_PER_DEG_LAT = 111_035;
const M_PER_DEG_LON = 111_320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

export const project = (lon, lat) => [(lon - ORIGIN.lon) * M_PER_DEG_LON, -(lat - ORIGIN.lat) * M_PER_DEG_LAT];

export const unproject = (x, z) => [ORIGIN.lon + x / M_PER_DEG_LON, ORIGIN.lat - z / M_PER_DEG_LAT];

export const lonToTile = (lon, zoom) => Math.floor(((lon + 180) / 360) * 2 ** zoom);
export const latToTile = (lat, zoom) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** zoom);
};

export function* tilesOver({ west, south, east, north }, zoom) {
  for (let x = lonToTile(west, zoom); x <= lonToTile(east, zoom); x++) {
    for (let y = latToTile(north, zoom); y <= latToTile(south, zoom); y++) yield [x, y];
  }
}
