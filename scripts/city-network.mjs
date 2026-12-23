// The shape of the road stretches the city reports on. It never changes, so it ships with the
// app and the live requests ask for three small columns instead of 450 KB of coordinates.
import { writeFileSync } from 'node:fs';
import { project } from './city-config.mjs';

const LAYER = (id) =>
  `https://geoportal.valencia.es/server/rest/services/OPENDATA/Trafico/MapServer/${id}/query` +
  '?where=1%3D1&outFields=idtramo&outSR=4326&geometryPrecision=6&f=geojson';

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
  const { features } = await (await fetch(LAYER(id))).json();
  const lines = (network[name] = {});
  for (const { geometry, properties } of features) {
    if (!geometry || properties.idtramo === null) continue;
    const parts = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    for (const part of parts) {
      const metres = simplify(part.map(([lon, lat]) => project(lon, lat)));
      (lines[properties.idtramo] ??= []).push(metres.flat().map((n) => Math.round(n * 2) / 2));
    }
  }
  console.log(name, Object.keys(lines).length);
}
writeFileSync('src/data/network.json', `${JSON.stringify(network)}\n`);
