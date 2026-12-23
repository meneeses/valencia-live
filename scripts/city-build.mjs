// Turns the downloaded tiles into one compact file, public/city.bin.gz.
//
// The runtime reads: [uint32 header length][JSON header][varint stream]. Every coordinate is
// in half metres and delta-encoded, so most vertices take two bytes before gzip.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { VectorTile } from '@mapbox/vector-tile';
import ClipperLib from 'clipper-lib';
import { PbfReader } from 'pbf';
import { BOUNDS, FAR_ZOOM, ZOOM, latToTile, lonToTile, project } from './city-config.mjs';

const CACHE = '.cache/city';
const UNITS_PER_METRE = 2;
const EXTENT = 4096;
const [minX, maxZ] = project(BOUNDS.west, BOUNDS.south);
const [maxX, minZ] = project(BOUNDS.east, BOUNDS.north);

const { Clipper, ClipperOffset, Paths, PolyTree, PolyType, ClipType, PolyFillType, JoinType, EndType } =
  ClipperLib;

// ---- geometry helpers -------------------------------------------------------------------

/** Tile pixels to clipper integers: 1/32 m, which keeps offsets of about a metre precise. */
const CLIP_SCALE = 32;

function tileProjector(x, y, zoom = ZOOM) {
  const lon = (px) => ((x + px / EXTENT) / 2 ** zoom) * 360 - 180;
  const lat = (py) => {
    const n = Math.PI * (1 - (2 * (y + py / EXTENT)) / 2 ** zoom);
    return (Math.atan(Math.sinh(n)) * 180) / Math.PI;
  };
  return (point) => {
    const [mx, mz] = project(lon(point.x), lat(point.y));
    return { X: Math.round(mx * CLIP_SCALE), Y: Math.round(mz * CLIP_SCALE) };
  };
}

function clipTo(paths, box, open = false) {
  const clipper = new Clipper();
  clipper.AddPaths(paths, PolyType.ptSubject, !open);
  clipper.AddPath(box, PolyType.ptClip, true);
  if (open) {
    const tree = new PolyTree();
    clipper.Execute(ClipType.ctIntersection, tree, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
    return Clipper.OpenPathsFromPolyTree(tree);
  }
  const out = new Paths();
  clipper.Execute(ClipType.ctIntersection, out, PolyFillType.pftEvenOdd, PolyFillType.pftNonZero);
  return out;
}

function offset(paths, metres) {
  const co = new ClipperOffset(2, 0.25 * CLIP_SCALE);
  co.AddPaths(paths, JoinType.jtMiter, EndType.etClosedPolygon);
  const out = new Paths();
  co.Execute(out, metres * CLIP_SCALE);
  return out;
}

function union(paths) {
  const clipper = new Clipper();
  clipper.AddPaths(paths, PolyType.ptSubject, true);
  const out = new Paths();
  clipper.Execute(ClipType.ctUnion, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return out;
}

function simplifyLine(points, tolerance) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  const length = Math.hypot(b.X - a.X, b.Y - a.Y);
  let worst = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const d = length
      ? Math.abs((b.X - a.X) * (a.Y - p.Y) - (a.X - p.X) * (b.Y - a.Y)) / length
      : Math.hypot(p.X - a.X, p.Y - a.Y);
    if (d > worst) [worst, index] = [d, i];
  }
  if (worst <= tolerance * CLIP_SCALE) return [a, b];
  return [
    ...simplifyLine(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplifyLine(points.slice(index), tolerance),
  ];
}

function simplifyRing(ring, tolerance) {
  let far = 0;
  let index = 0;
  ring.forEach((p, i) => {
    const d = Math.hypot(p.X - ring[0].X, p.Y - ring[0].Y);
    if (d > far) [far, index] = [d, i];
  });
  const closed = [...ring, ring[0]];
  return [
    ...simplifyLine(closed.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplifyLine(closed.slice(index), tolerance).slice(0, -1),
  ];
}

const areaOf = (ring) => Clipper.Area(ring) / CLIP_SCALE ** 2;

/** Groups rings into [outer, ...holes] polygons, simplified, dropping specks. */
function toPolygons(paths, { tolerance, minArea, minHole }) {
  const clipper = new Clipper();
  clipper.AddPaths(paths, PolyType.ptSubject, true);
  const tree = new PolyTree();
  clipper.Execute(ClipType.ctUnion, tree, PolyFillType.pftEvenOdd, PolyFillType.pftEvenOdd);
  const polygons = [];
  const visit = (node) => {
    for (const child of node.Childs()) {
      if (!child.IsHole()) {
        const outer = child.Contour();
        if (Math.abs(areaOf(outer)) >= minArea) {
          const holes = child
            .Childs()
            .map((hole) => hole.Contour())
            .filter((hole) => Math.abs(areaOf(hole)) >= minHole);
          const rings = [outer, ...holes]
            .map((ring) => simplifyRing(ring, tolerance))
            .filter((ring) => ring.length >= 3);
          if (rings.length) polygons.push(rings);
        }
      }
      visit(child);
    }
  };
  visit(tree);
  return polygons;
}

// ---- reading the tiles ------------------------------------------------------------------

const LAYERS = { farSea: [], farWater: [], sea: [], farm: [], green: [], park: [], sand: [], pitch: [], water: [] };
const ROAD_WIDTHS = { motorway: 18, trunk: 18, primary: 16, secondary: 13, tertiary: 10, minor: 6.5, busway: 6, pier: 7, rail: 4 };
const ROAD_KINDS = Object.keys(ROAD_WIDTHS);
const buildings = [];
const roads = [];

function groundLayer(layer, { class: kind, subclass }) {
  if (layer === 'water') return kind === 'ocean' ? 'sea' : kind === 'swimming_pool' ? null : 'water';
  if (layer === 'landuse') return kind === 'pitch' ? 'pitch' : null;
  if (kind === 'sand' || subclass === 'beach') return 'sand';
  if (kind === 'farmland') return 'farm';
  if (subclass === 'park' || subclass === 'garden') return 'park';
  if (kind === 'grass' || kind === 'wood') return 'green';
  return null;
}

for (const file of readdirSync(CACHE).filter((name) => name.startsWith(`${ZOOM}-`))) {
  const [, x, y] = file.replace('.pbf', '').split('-').map(Number);
  const tile = new VectorTile(new PbfReader(readFileSync(`${CACHE}/${file}`)));
  const toClip = tileProjector(x, y);
  // One pixel of overlap hides the seams between tiles.
  const box = [[-1, -1], [EXTENT + 1, -1], [EXTENT + 1, EXTENT + 1], [-1, EXTENT + 1]].map(([px, py]) =>
    toClip({ x: px, y: py }),
  );
  const features = function* (name) {
    const layer = tile.layers[name];
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const feature = layer.feature(i);
      yield [feature.properties, feature.loadGeometry().map((ring) => ring.map(toClip))];
    }
  };

  const ground = Object.fromEntries(Object.keys(LAYERS).map((key) => [key, []]));
  for (const name of ['landcover', 'landuse', 'water']) {
    for (const [properties, rings] of features(name)) {
      const target = groundLayer(name, properties);
      if (target) ground[target].push(...clipTo(rings, box));
    }
  }
  for (const [key, rings] of Object.entries(ground)) {
    const merged = toPolygons(union(rings), { tolerance: 1.5, minArea: key === 'park' || key === 'green' ? 60 : 120, minHole: 80 });
    LAYERS[key].push(...merged.map((polygon) => ({ polygon })));
  }

  for (const [properties, lines] of features('transportation')) {
    const kind = properties.class;
    if (!(kind in ROAD_WIDTHS) || properties.brunnel === 'tunnel') continue;
    for (const line of clipTo(lines.filter((l) => l.length > 1), box, true)) {
      const simple = simplifyLine(line, 0.8);
      if (simple.length > 1) roads.push({ kind: ROAD_KINDS.indexOf(kind), line: simple });
    }
  }

  // Cadastre buildings arrive as many small parts. Parts of the same height that touch are
  // merged, which removes the walls nobody can see and more than halves the vertex count.
  const bands = new Map();
  for (const [properties, rings] of features('building')) {
    const height = Math.max(3, Math.min(130, properties.render_height ?? 6));
    const band = height > 45 ? Math.round(height) : Math.round(height / 3.7) * 3.7;
    if (!bands.has(band)) bands.set(band, []);
    bands.get(band).push(...clipTo(rings, box));
  }
  for (const [height, rings] of bands) {
    const closed = offset(offset(union(rings), 1.1), -1.1);
    for (const polygon of toPolygons(closed, { tolerance: 1.3, minArea: height > 12 ? 22 : 40, minHole: 45 })) {
      buildings.push({ height, polygon });
    }
  }
}

// The coast outside the detailed tiles, with the detailed rectangle cut out of it.
{
  const corner = (x, y) => tileProjector(x, y)({ x: 0, y: 0 });
  const nw = corner(lonToTile(BOUNDS.west), latToTile(BOUNDS.north));
  const se = corner(lonToTile(BOUNDS.east) + 1, latToTile(BOUNDS.south) + 1);
  const detailed = [nw, { X: se.X, Y: nw.Y }, se, { X: nw.X, Y: se.Y }];
  for (const file of readdirSync(CACHE).filter((name) => name.startsWith(`${FAR_ZOOM}-`))) {
    const [, x, y] = file.replace('.pbf', '').split('-').map(Number);
    const layer = new VectorTile(new PbfReader(readFileSync(`${CACHE}/${file}`))).layers.water;
    const toClip = tileProjector(x, y, FAR_ZOOM);
    const box = [[-1, -1], [EXTENT + 1, -1], [EXTENT + 1, EXTENT + 1], [-1, EXTENT + 1]].map(([px, py]) =>
      toClip({ x: px, y: py }),
    );
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const feature = layer.feature(i);
      const rings = clipTo(feature.loadGeometry().map((r) => r.map(toClip)), box);
      const clipper = new Clipper();
      clipper.AddPaths(rings, PolyType.ptSubject, true);
      clipper.AddPath(detailed, PolyType.ptClip, true);
      const outside = new Paths();
      clipper.Execute(ClipType.ctDifference, outside, PolyFillType.pftEvenOdd, PolyFillType.pftNonZero);
      const target = feature.properties.class === 'ocean' ? 'farSea' : 'farWater';
      const polygons = toPolygons(outside, { tolerance: 12, minArea: 1_500_000, minHole: 20_000 });
      LAYERS[target].push(...polygons.map((polygon) => ({ polygon })));
    }
  }
}

const inside = (p) =>
  p.X / CLIP_SCALE > minX && p.X / CLIP_SCALE < maxX && p.Y / CLIP_SCALE > minZ && p.Y / CLIP_SCALE < maxZ;
// Hand-modelled in src/scene/landmarks.ts: the arts and sciences complex, by centre and reach.
const MODELLED = [[907, 1015, 75], [1085, 1165, 50], [1098, 1315, 45], [1291, 1251, 95], [1444, 1474, 45]];
const isModelled = (ring) => {
  const x = ring.reduce((sum, p) => sum + p.X, 0) / ring.length / CLIP_SCALE;
  const z = ring.reduce((sum, p) => sum + p.Y, 0) / ring.length / CLIP_SCALE;
  return MODELLED.some(([cx, cz, reach]) => Math.hypot(x - cx, z - cz) < reach);
};
const kept = buildings.filter(({ polygon }) => inside(polygon[0][0]) && !isModelled(polygon[0]));

const TREE_HEIGHTS = { '0/4': 0, '4/8': 1, '8/12': 2, '8 - 12m': 2, '4 - 8m': 1, '>12': 3 };
const TREE_GROUPS = { Palmacea: 1, Conifera: 2 };
const trees = readdirSync(CACHE)
  .filter((name) => name.startsWith('trees-'))
  .flatMap((name) => JSON.parse(readFileSync(`${CACHE}/${name}`, 'utf8')).features)
  .filter((f) => f.geometry && f.properties.grupo !== 'Arbusto arb/trep.')
  .map((f) => {
    const [mx, mz] = project(...f.geometry.coordinates);
    return {
      x: Math.round(mx * UNITS_PER_METRE),
      z: Math.round(mz * UNITS_PER_METRE),
      type: (TREE_GROUPS[f.properties.grupo] ?? 0) * 4 + (TREE_HEIGHTS[f.properties.altura] ?? 1),
    };
  })
  .filter((t) => Math.abs(t.x) < 14000 && Math.abs(t.z) < 14000)
  .sort((a, b) => a.x - b.x);

// ---- writing ----------------------------------------------------------------------------

const bytes = [];
let last = { x: 0, z: 0 };
const varint = (value) => {
  let v = value;
  while (v > 127) {
    bytes.push((v & 127) | 128);
    v >>>= 7;
  }
  bytes.push(v);
};
const signed = (value) => varint(value < 0 ? -value * 2 - 1 : value * 2);
const point = (x, z) => {
  signed(x - last.x);
  signed(z - last.z);
  last = { x, z };
};
const ring = (points) => {
  varint(points.length);
  for (const p of points) {
    point(Math.round((p.X / CLIP_SCALE) * UNITS_PER_METRE), Math.round((p.Y / CLIP_SCALE) * UNITS_PER_METRE));
  }
};
const polygonList = (list) => {
  last = { x: 0, z: 0 };
  varint(list.length);
  for (const item of list) {
    varint(Math.round((item.height ?? 0) * UNITS_PER_METRE));
    varint(item.polygon.length);
    item.polygon.forEach(ring);
  }
};

const layerNames = Object.keys(LAYERS);
layerNames.forEach((name) => polygonList(LAYERS[name]));
polygonList(kept);
last = { x: 0, z: 0 };
varint(roads.length);
for (const road of roads) {
  varint(road.kind);
  ring(road.line);
}
last = { x: 0, z: 0 };
varint(trees.length);
for (const tree of trees) {
  varint(tree.type);
  point(tree.x, tree.z);
}

const header = Buffer.from(
  JSON.stringify({
    version: 1,
    unitsPerMetre: UNITS_PER_METRE,
    layers: layerNames,
    roadWidths: Object.values(ROAD_WIDTHS),
    bounds: { minX, maxX, minZ, maxZ },
    built: new Date().toISOString().slice(0, 10),
  }),
);
const size = Buffer.alloc(4);
size.writeUInt32LE(header.length);
const raw = Buffer.concat([size, header, Buffer.from(bytes)]);
const packed = gzipSync(raw, { level: 9 });
writeFileSync('public/city.bin.gz', packed);

const count = (list) => list.reduce((n, item) => n + item.polygon.reduce((m, r) => m + r.length, 0), 0);
console.log({
  buildings: kept.length,
  buildingVertices: count(kept),
  ...Object.fromEntries(layerNames.map((n) => [n, `${LAYERS[n].length} polygons, ${count(LAYERS[n])} vertices`])),
  roads: roads.length,
  trees: trees.length,
  rawKB: Math.round(raw.length / 1024),
  gzipKB: Math.round(packed.length / 1024),
});
