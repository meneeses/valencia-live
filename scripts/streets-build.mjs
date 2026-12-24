// Joins the streets and paths of the downloaded map tiles into a web that people can walk and
// cycle on, and ties the entrances of the metro to their stations:
//   public/streets/<x>_<z>.json   squares of 4 km, so that a walk needs one or two of them
//   public/streets/index.json     which squares there are, and the entrances
// Run after `npm run region:fetch` and `npm run transit:build`.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { pointOn } from '../src/domain/track.ts';
import { DETAIL_ZOOM, REGION, project } from './region-config.mjs';

const CACHE = '.cache/region';
const EXTENT = 4096;
const STREETS_SQUARE = 4_000;
/** The kinds of way, in the order that src/domain/streets.ts knows them. */
const STREET = 0;
const ON_FOOT = 1;
const BIKE_LANE = 2;
const BIG_ROAD = 3;
const PATHS = { cycleway: BIKE_LANE, path: STREET, footway: ON_FOOT, pedestrian: ON_FOOT, steps: ON_FOOT, corridor: ON_FOOT, platform: ON_FOOT };
const ROADS = { service: STREET, minor: STREET, busway: ON_FOOT, pier: ON_FOOT, tertiary: STREET, secondary: BIG_ROAD, primary: BIG_ROAD };

const [minX, maxZ] = project(REGION.west, REGION.south);
const [maxX, minZ] = project(REGION.east, REGION.north);

/** A line with everything outside the tile cut off: the neighbour has that part too. */
function clip(line) {
  const parts = [];
  let part = [];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    let [from, to] = [0, 1];
    for (const [start, change] of [[a.x, b.x - a.x], [a.y, b.y - a.y]]) {
      if (change === 0) {
        if (start < 0 || start > EXTENT) to = -1;
        continue;
      }
      const [enter, leave] = [-start / change, (EXTENT - start) / change].sort((p, q) => p - q);
      [from, to] = [Math.max(from, enter), Math.min(to, leave)];
    }
    if (from >= to) continue;
    const at = (t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    if (from > 0 || part.length === 0) part = parts[parts.push([at(from)]) - 1];
    part.push(at(to));
    if (to < 1) part = [];
  }
  return parts;
}

const ways = [];
const names = [];
for (const file of readdirSync(CACHE).filter((name) => name.startsWith(`${DETAIL_ZOOM}-`))) {
  const [, tileX, tileY] = file.replace('.pbf', '').split('-').map(Number);
  const { layers } = new VectorTile(new PbfReader(readFileSync(`${CACHE}/${file}`)));
  const toMetres = ({ x, y }) => {
    const n = Math.PI * (1 - (2 * (tileY + y / EXTENT)) / 2 ** DETAIL_ZOOM);
    return project(((tileX + x / EXTENT) / 2 ** DETAIL_ZOOM) * 360 - 180, (Math.atan(Math.sinh(n)) * 180) / Math.PI);
  };
  const { transportation, transportation_name: named } = layers;
  for (let i = 0; i < (transportation?.length ?? 0); i++) {
    const feature = transportation.feature(i);
    if (feature.type !== 2) continue;
    const { class: kind, subclass, brunnel } = feature.properties;
    const code = kind === 'path' ? PATHS[subclass] : ROADS[kind];
    if (code === undefined) continue;
    for (const line of feature.loadGeometry()) {
      for (const part of clip(line)) ways.push({ points: part.map(toMetres), code, yard: kind === 'service', level: brunnel === 'bridge' || brunnel === 'tunnel' ? 1 : 0 });
    }
  }
  for (let i = 0; i < (named?.length ?? 0); i++) {
    const feature = named.feature(i);
    if (feature.type !== 2 || !feature.properties.name) continue;
    for (const line of feature.loadGeometry()) names.push({ name: feature.properties.name, points: line.map(toMetres) });
  }
}
console.log('ways', ways.length);

/** Pieces of lines by the square that they cross, to find what is near. */
function squares(lines, side) {
  const map = new Map();
  lines.forEach(({ points }, line) => {
    for (let i = 1; i < points.length; i++) {
      const [[ax, az], [bx, bz]] = [points[i - 1], points[i]];
      for (let x = Math.floor(Math.min(ax, bx) / side); x <= Math.floor(Math.max(ax, bx) / side); x++) {
        for (let z = Math.floor(Math.min(az, bz) / side); z <= Math.floor(Math.max(az, bz) / side); z++) {
          const key = x * 100_003 + z;
          if (!map.has(key)) map.set(key, []);
          map.get(key).push([line, i]);
        }
      }
    }
  });
  return (x, z, reach) => {
    const found = [];
    for (let i = Math.floor((x - reach) / side); i <= Math.floor((x + reach) / side); i++) {
      for (let j = Math.floor((z - reach) / side); j <= Math.floor((z + reach) / side); j++) found.push(...(map.get(i * 100_003 + j) ?? []));
    }
    return found;
  };
}

function onto([x, z], [ax, az], [bx, bz]) {
  const [dx, dz] = [bx - ax, bz - az];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return { t, far: Math.hypot(x - ax - dx * t, z - az - dz * t), at: [ax + dx * t, az + dz * t] };
}

// ---- where ways meet ---------------------------------------------------------------------
const TOUCHES = 2;
const near = squares(ways, 40);
/** Points to add to each piece of each way: `cuts[way]` is a list of [piece, how far along, point]. */
const cuts = ways.map(() => []);
ways.forEach((way, w) => {
  for (const end of [way.points[0], way.points.at(-1)]) {
    for (const [other, i] of near(end[0], end[1], TOUCHES)) {
      if (other === w || ways[other].level !== way.level && ways[other].level === 1) continue;
      const { t, far, at } = onto(end, ways[other].points[i - 1], ways[other].points[i]);
      if (far <= TOUCHES && t > 0 && t < 1) cuts[other].push([i, t, at]);
    }
  }
  if (way.level) return;
  for (let i = 1; i < way.points.length; i++) {
    const [a, b] = [way.points[i - 1], way.points[i]];
    const [cx, cz] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    for (const [other, j] of near(cx, cz, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2)) {
      if (other <= w || ways[other].level) continue;
      const [c, d] = [ways[other].points[j - 1], ways[other].points[j]];
      const [r, s] = [[b[0] - a[0], b[1] - a[1]], [d[0] - c[0], d[1] - c[1]]];
      const cross = r[0] * s[1] - r[1] * s[0];
      if (Math.abs(cross) < 1e-9) continue;
      const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / cross;
      const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / cross;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue;
      const at = [a[0] + r[0] * t, a[1] + r[1] * t];
      cuts[w].push([i, t, at]);
      cuts[other].push([j, u, at]);
    }
  }
});

// ---- one web -----------------------------------------------------------------------------
const nodes = [];
const cells = new Map();
const cellOf = (x, z) => Math.floor(x / 2) * 100_003 + Math.floor(z / 2);
function nodeAt([x, z], alone) {
  if (!alone) {
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const known of cells.get(cellOf(x + i * 2, z + j * 2)) ?? []) if (Math.hypot(nodes[known].x - x, nodes[known].z - z) < 1.5) return known;
      }
    }
  }
  const id = nodes.push({ x, z, links: [] }) - 1;
  if (!alone) {
    const key = cellOf(x, z);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(id);
  }
  return id;
}
const links = [];
function join(a, b, code, yard = false) {
  if (a === b || nodes[a].links.some((link) => (links[link].a === b || links[link].b === b))) return;
  const link = links.push({ a, b, code, yard, name: -1, metres: Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z), points: [] }) - 1;
  nodes[a].links.push(link);
  nodes[b].links.push(link);
}
ways.forEach(({ points, code, level, yard }, w) => {
  const added = cuts[w].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let last = nodeAt(points[0], false);
  let c = 0;
  for (let i = 1; i < points.length; i++) {
    for (; c < added.length && added[c][0] === i; c++) {
      const next = nodeAt(added[c][2], false);
      join(last, next, code, yard);
      last = next;
    }
    // The middle of a bridge touches nothing of what is under it.
    const next = nodeAt(points[i], level === 1 && i < points.length - 1);
    join(last, next, code, yard);
    last = next;
  }
});
console.log('nodes', nodes.length, 'links', links.length);

// Paths across squares and parks are areas on the map, not lines. Their ends reach over the gap.
const GAP = 30;
function parts() {
  const part = new Int32Array(nodes.length).fill(-1);
  const sizes = [];
  nodes.forEach((_, first) => {
    if (part[first] >= 0) return;
    const id = sizes.push(0) - 1;
    const queue = [first];
    part[first] = id;
    while (queue.length) {
      const node = queue.pop();
      sizes[id]++;
      for (const link of nodes[node].links) {
        const other = links[link].a === node ? links[link].b : links[link].a;
        if (part[other] < 0) (part[other] = id), queue.push(other);
      }
    }
  });
  return { part, sizes, main: sizes.indexOf(Math.max(...sizes)) };
}
for (let round = 0; round < 4; round++) {
  const { part, main, sizes } = parts();
  console.log('parts', sizes.length, 'main', sizes[main]);
  const best = new Map();
  const wide = new Map();
  nodes.forEach(({ x, z }, id) => {
    const key = Math.floor(x / GAP) * 100_003 + Math.floor(z / GAP);
    if (!wide.has(key)) wide.set(key, []);
    wide.get(key).push(id);
  });
  nodes.forEach(({ x, z }, id) => {
    if (part[id] === main) return;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const other of wide.get((Math.floor(x / GAP) + i) * 100_003 + Math.floor(z / GAP) + j) ?? []) {
          if (part[other] === part[id]) continue;
          const far = Math.hypot(nodes[other].x - x, nodes[other].z - z);
          if (far < GAP && far < (best.get(part[id])?.far ?? Infinity)) best.set(part[id], { far, id, other });
        }
      }
    }
  });
  for (const { id, other } of best.values()) join(id, other, ON_FOOT);
}
const { part, main } = parts();

// ---- names -------------------------------------------------------------------------------
const nearNames = squares(names, 40);
const list = [];
const numbers = new Map();
for (const link of links) {
  if (part[link.a] !== main) continue;
  const [a, b] = [nodes[link.a], nodes[link.b]];
  const middle = [(a.x + b.x) / 2, (a.z + b.z) / 2];
  let best = 9;
  for (const [line, i] of nearNames(middle[0], middle[1], best)) {
    const [p, q] = [names[line].points[i - 1], names[line].points[i]];
    const { far } = onto(middle, p, q);
    if (far >= best) continue;
    const along = Math.abs((b.x - a.x) * (q[0] - p[0]) + (b.z - a.z) * (q[1] - p[1])) / (link.metres * Math.hypot(q[0] - p[0], q[1] - p[1]) || 1);
    if (along < 0.9) continue;
    best = far;
    const { name } = names[line];
    if (!numbers.has(name)) numbers.set(name, list.push(name) - 1);
    link.name = numbers.get(name);
  }
}

// Yards, car parks and ramps that lead nowhere take a third of the file and nobody anywhere.
const loose = nodes.flatMap(({ links: own }, id) => (own.length === 1 ? [id] : []));
while (loose.length) {
  const id = loose.pop();
  const [link] = nodes[id].links;
  if (nodes[id].links.length !== 1 || !links[link].yard || links[link].name >= 0) continue;
  nodes[id].links = [];
  const other = links[link].a === id ? links[link].b : links[link].a;
  nodes[other].links = nodes[other].links.filter((one) => one !== link);
  if (nodes[other].links.length === 1) loose.push(other);
}

// ---- fewer points ------------------------------------------------------------------------
/** Drops what moves the line by less than this many metres. */
function simplify(points, tolerance = 2) {
  if (points.length < 3) return points;
  const [ax, az] = points[0];
  const [bx, bz] = points.at(-1);
  const length = Math.hypot(bx - ax, bz - az);
  let [worst, index] = [0, 0];
  points.forEach(([x, z], i) => {
    const far = length ? Math.abs((bx - ax) * (az - z) - (ax - x) * (bz - az)) / length : Math.hypot(x - ax, z - az);
    if (far > worst) [worst, index] = [far, i];
  });
  if (worst <= tolerance) return [points[0], points.at(-1)];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}
const kept = nodes.map((node, id) => {
  if (part[id] !== main || node.links.length === 0) return false;
  return node.links.length !== 2;
});
const order = kept.map((keep, id) => id).filter((id) => kept[id] && nodes[id].x > minX && nodes[id].x < maxX && nodes[id].z > minZ && nodes[id].z < maxZ);
// Neighbours in the file are neighbours on the map: small differences pack well.
order.sort((a, b) => Math.floor(nodes[a].x / 250) - Math.floor(nodes[b].x / 250) || nodes[a].z - nodes[b].z);
const place = new Map(order.map((id, i) => [id, i]));
const edges = [];
const used = new Set();
for (const start of order) {
  for (const first of nodes[start].links) {
    if (used.has(first)) continue;
    let [here, link, metres] = [start, first, 0];
    const points = [[nodes[start].x, nodes[start].z]];
    // Between two corners a street has one name and is of one kind: the ones that most of it has.
    const share = { name: new Map(), code: new Map() };
    for (;;) {
      used.add(link);
      metres += links[link].metres;
      for (const [what, votes] of Object.entries(share)) votes.set(links[link][what], (votes.get(links[link][what]) ?? 0) + links[link].metres);
      here = links[link].a === here ? links[link].b : links[link].a;
      points.push([nodes[here].x, nodes[here].z]);
      if (kept[here]) break;
      link = nodes[here].links.find((other) => other !== link);
      if (link === undefined || used.has(link)) break;
    }
    if (!place.has(here)) continue;
    const [name, code] = [share.name, share.code].map((votes) => [...votes].sort((p, q) => q[1] - p[1])[0][0]);
    edges.push({ a: place.get(start), b: place.get(here), code, name, metres, between: simplify(points).slice(1, -1) });
  }
}

// ---- entrances of the metro --------------------------------------------------------------
const network = JSON.parse(readFileSync('src/data/tracks.json', 'utf8'));
const stations = new Map();
for (const track of Object.values(network.tracks)) {
  if (!['metro', 'tram'].includes(network.lines[track.line]?.mode)) continue;
  for (const [id, name, at] of track.stops) stations.set(id, { name, ...pointOn(track, at) });
}
const answer = await fetch('https://geoportal.valencia.es/server/rest/services/OPENDATA/Trafico/MapServer/220/query?where=1%3D1&outFields=denominacion,idparada&outSR=4326&f=json');
const plain = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const byName = new Map([...stations].map(([id, { name }]) => [plain(name), id]));
const doors = {};
const unknown = [];
for (const { attributes, geometry } of (await answer.json()).features) {
  const at = project(geometry.x, geometry.y);
  // Some stations have changed their name since the city made this list.
  const near = [...stations].map(([id, { x, z }]) => ({ id, far: Math.hypot(x - at[0], z - at[1]) })).sort((p, q) => p.far - q.far)[0];
  const id = byName.get(plain(attributes.denominacion)) ?? (near.far < 260 ? near.id : null);
  if (id === null) unknown.push(attributes.denominacion);
  else (doors[stations.get(id).name] ??= []).push(...at.map(Math.round));
}
console.log('stations with entrances', Object.keys(doors).length, 'not matched', unknown.length, [...new Set(unknown)].join(', '));

const OUT = 'public/streets';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const squaresOf = new Map();
for (const edge of edges) {
  const { x, z } = nodes[order[edge.a]];
  const key = `${Math.floor(x / STREETS_SQUARE)}_${Math.floor(z / STREETS_SQUARE)}`;
  if (!squaresOf.has(key)) squaresOf.set(key, []);
  squaresOf.get(key).push(edge);
}
for (const [key, own] of squaresOf) {
  // Each square stands alone: a corner on its border is in both, at the same place.
  const [corners, words] = [new Map(), new Map()];
  const numberIn = (map, value) => map.get(value) ?? (map.set(value, map.size), map.size - 1);
  const wanted = [...new Set(own.flatMap(({ a, b }) => [a, b]))].sort((p, q) => p - q);
  wanted.forEach((corner) => numberIn(corners, corner));
  // Everything as differences from the number before, in whole metres.
  const file = { names: [], nodes: [], edges: [] };
  let [px, pz] = [0, 0];
  for (const corner of wanted) {
    const [x, z] = [Math.round(nodes[order[corner]].x), Math.round(nodes[order[corner]].z)];
    file.nodes.push(x - px, z - pz);
    [px, pz] = [x, z];
  }
  let previous = 0;
  for (const { a, b, code, name, metres, between } of own) {
    const [from, to] = [corners.get(a), corners.get(b)];
    // from, to, kind, name, metres, how many points in between, and those points
    file.edges.push(from - previous, to - from, code, name < 0 ? 0 : numberIn(words, name) + 1, Math.max(1, Math.round(metres)), between.length);
    previous = from;
    let [x, z] = [Math.round(nodes[order[a]].x), Math.round(nodes[order[a]].z)];
    for (const point of between) {
      const [nx, nz] = point.map(Math.round);
      file.edges.push(nx - x, nz - z);
      [x, z] = [nx, nz];
    }
  }
  file.names = [...words.keys()].map((name) => list[name]);
  writeFileSync(`${OUT}/${key}.json`, `${JSON.stringify(file)}\n`);
}
writeFileSync(`${OUT}/index.json`, `${JSON.stringify({ squares: [...squaresOf.keys()].sort(), doors })}\n`);
console.log('squares', squaresOf.size, 'nodes', order.length, 'edges', edges.length, 'names', list.length, 'km', Math.round(edges.reduce((sum, { metres }) => sum + metres, 0) / 1000));
