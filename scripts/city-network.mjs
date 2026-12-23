// The shape of the road stretches the city reports on. It never changes, so it ships with the
// app and the live requests ask for three small columns instead of 450 KB of coordinates.
import { writeFileSync } from 'node:fs';
import { project } from './region-config.mjs';

const layer = async (id, field) => {
  const url =
    `https://geoportal.valencia.es/server/rest/services/OPENDATA/Trafico/MapServer/${id}/query` +
    `?where=1%3D1&outFields=${field}&outSR=4326&geometryPrecision=6&f=geojson`;
  return (await (await fetch(url)).json()).features.filter((f) => f.geometry && f.properties[field] !== null);
};

/** Drops points that move the line by less than a metre. */
function simplify(points, tolerance = 1) {
  if (points.length < 3) return points;
  const [ax, az] = points[0];
  const [bx, bz] = points.at(-1);
  const length = Math.hypot(bx - ax, bz - az) || 1;
  let worst = 0;
  let index = 0;
  points.forEach(([x, z], i) => {
    const d = Math.abs((bx - ax) * (az - z) - (ax - x) * (bz - az)) / length;
    if (d > worst) [worst, index] = [d, i];
  });
  if (worst <= tolerance) return [points[0], points.at(-1)];
  return [...simplify(points.slice(0, index + 1)).slice(0, -1), ...simplify(points.slice(index))];
}

const network = {};
for (const [name, id] of [['states', 192], ['flows', 188]]) {
  const lines = (network[name] = {});
  for (const { geometry, properties } of await layer(id, 'idtramo')) {
    const parts = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    for (const part of parts) {
      const metres = simplify(part.map(([lon, lat]) => project(lon, lat)));
      (lines[properties.idtramo] ??= []).push(metres.flat().map((n) => Math.round(n * 2) / 2));
    }
  }
  console.log(name, Object.keys(lines).length);
}
/** The counters are points. Each one is tied to the stretch it sits on, in both networks. */
function nearest(lines, x, z, within) {
  let best = null;
  let bestDistance = within;
  for (const [id, parts] of Object.entries(lines)) {
    for (const line of parts) {
      for (let i = 0; i + 3 < line.length; i += 2) {
        const [ax, az, bx, bz] = line.slice(i, i + 4);
        const [dx, dz] = [bx - ax, bz - az];
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        const distance = Math.hypot(x - ax - dx * t, z - az - dz * t);
        if (distance < bestDistance) [best, bestDistance] = [id, distance];
      }
    }
  }
  return best;
}

network.counters = {};
for (const { geometry, properties } of await layer(208, 'idpm')) {
  const [x, z] = project(...geometry.coordinates);
  const flow = nearest(network.flows, x, z, 22);
  const state = nearest(network.states, x, z, 22);
  if (flow || state) network.counters[properties.idpm] = [flow, state];
}
console.log('counters', Object.keys(network.counters).length);
writeFileSync('src/data/network.json', `${JSON.stringify(network)}\n`);
