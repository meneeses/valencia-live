import origin from './origin.json' with { type: 'json' };

/** Metres around the origin of the model: x to the east, z to the south. */
const M_PER_DEG_LAT = 111_035;
const M_PER_DEG_LON = 111_320 * Math.cos((origin.lat * Math.PI) / 180);

export const project = (lon: number, lat: number): [x: number, z: number] => [
  (lon - origin.lon) * M_PER_DEG_LON,
  -(lat - origin.lat) * M_PER_DEG_LAT,
];

export const unproject = (x: number, z: number): { lon: number; lat: number } => ({ lon: origin.lon + x / M_PER_DEG_LON, lat: origin.lat - z / M_PER_DEG_LAT });
