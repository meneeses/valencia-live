// Hills, measured from the plain around them. The plain itself slopes so gently that the model
// treats it as flat; only what stands out of it gets a height.
import { readFileSync } from 'node:fs';
import { HORIZON, REGION, TERRAIN_ZOOM, lonToTile, latToTile, project, unproject } from '../region-config.mjs';
import { readRgbPng } from './png.mjs';

const CACHE = '.cache/region';
const STEP = 100;
/** How far to look for the plain, and how much of a rise is still plain. */
const REACH = 13;
const STILL_FLAT = 26;

const tiles = new Map();
function elevation(lon, lat) {
  const fx = ((lon + 180) / 360) * 2 ** TERRAIN_ZOOM;
  const tileX = Math.floor(fx);
  const tileY = latToTile(lat, TERRAIN_ZOOM);
  const key = `${tileX}-${tileY}`;
  if (!tiles.has(key)) tiles.set(key, readRgbPng(readFileSync(`${CACHE}/height-${key}.png`)));
  const { width, height, pixels } = tiles.get(key);
  const r = (lat * Math.PI) / 180;
  const fy = ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** TERRAIN_ZOOM;
  const at = (Math.min(height - 1, Math.floor((fy - tileY) * height)) * width + Math.min(width - 1, Math.floor((fx - tileX) * width))) * 3;
  return Math.max(0, pixels[at] * 256 + pixels[at + 1] + pixels[at + 2] / 256 - 32768);
}

/** Metres above the sea of the ground itself, plain included. */
export const altitudeAt = (x, z) => elevation(...unproject(x, z));

export function buildRelief() {
  const clampTile = (lon, lat) =>
    lonToTile(lon, TERRAIN_ZOOM) >= lonToTile(HORIZON.west, TERRAIN_ZOOM) && lonToTile(lon, TERRAIN_ZOOM) <= lonToTile(HORIZON.east, TERRAIN_ZOOM);
  const [x0, z1] = project(HORIZON.west, HORIZON.south).map((n) => Math.round(n / STEP));
  const [x1, z0] = project(HORIZON.east, HORIZON.north).map((n) => Math.round(n / STEP));
  const columns = x1 - x0 + 1;
  const rows = z1 - z0 + 1;
  const heights = new Float32Array(columns * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const [lon, lat] = unproject((x0 + i) * STEP, (z0 + j) * STEP);
      heights[j * columns + i] = clampTile(lon, lat) ? elevation(lon, lat) : 0;
    }
  }
  const pass = (input, along, pick) => {
    const out = new Float32Array(input.length);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const seen = [];
        for (let k = -REACH; k <= REACH; k++) {
          const ii = along ? i + k : i;
          const jj = along ? j : j + k;
          if (ii >= 0 && jj >= 0 && ii < columns && jj < rows) seen.push(input[jj * columns + ii]);
        }
        out[j * columns + i] = pick(seen);
      }
    }
    return out;
  };
  const lowest = (list) => Math.min(...list);
  const mean = (list) => list.reduce((sum, n) => sum + n, 0) / list.length;
  const plain = pass(pass(pass(pass(heights, true, lowest), false, lowest), true, mean), false, mean);
  const relief = heights.map((h, i) => {
    const rise = h - plain[i] - STILL_FLAT;
    return rise > 0 ? rise + STILL_FLAT * Math.min(1, rise / 40) : 0;
  });

  /** Metres above the plain at a point, blended between the grid's corners. */
  const at = (x, z) => {
    const fx = Math.min(columns - 2, Math.max(0, x / STEP - x0));
    const fz = Math.min(rows - 2, Math.max(0, z / STEP - z0));
    const [i, j] = [Math.floor(fx), Math.floor(fz)];
    const [u, v] = [fx - i, fz - j];
    const h = (a, b) => relief[(j + b) * columns + i + a];
    return (h(0, 0) * (1 - u) + h(1, 0) * u) * (1 - v) + (h(0, 1) * (1 - u) + h(1, 1) * u) * v;
  };
  const sample = (area, step) => {
    const [minX, maxZ] = project(area.west, area.south).map((n) => Math.round(n / step) * step);
    const [maxX, minZ] = project(area.east, area.north).map((n) => Math.round(n / step) * step);
    const grid = { minX, minZ, step, columns: (maxX - minX) / step + 1, rows: (maxZ - minZ) / step + 1, values: [] };
    for (let j = 0; j < grid.rows; j++) {
      for (let i = 0; i < grid.columns; i++) grid.values.push(Math.round(at(minX + i * step, minZ + j * step)));
    }
    return grid;
  };
  return { at, near: sample(REGION, 100), far: sample(HORIZON, 500) };
}
