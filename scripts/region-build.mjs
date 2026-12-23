// Turns the downloaded tiles into the files the browser loads:
//   public/region/base.bin.gz     the whole region, simplified: enough for any distant view
//   public/region/{x}_{z}.bin.gz  one chunk each, in full detail, loaded when the camera is near
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { BASE_ZOOM, CHUNK_METRES, DETAIL_ZOOM, HORIZON, REGION, SEA_ZOOM, project } from './region-config.mjs';
import { CLIP_SCALE, areaOf, boxPath, centreOf, clipLines, clipTo, offset, rectangleAround, simplifyLine, subtract, toPolygons, union } from './lib/clip.mjs';
import { UNITS_PER_METRE, createPacker } from './lib/pack.mjs';
import { altitudeAt, buildRelief } from './lib/relief.mjs';

const CACHE = '.cache/region';
const OUT = 'public/region';
const EXTENT = 4096;

/** In drawing order. The browser gives each one its look; see src/scene/ground.ts. */
const LAYERS = ['farm', 'orchard', 'rice', 'town', 'industry', 'wild', 'park', 'sand', 'apron', 'pitch', 'dry', 'sea', 'water'];
const ROAD_WIDTHS = { motorway: 20, trunk: 18, primary: 15, secondary: 12, tertiary: 9.5, minor: 6.5, busway: 6, pier: 7, raceway: 12, taxiway: 22, runway: 45, rail: 5, transit: 5 };
const ROAD_KINDS = Object.keys(ROAD_WIDTHS);
/** In drawing order too: what crosses on top comes last. */
const MAIN_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'runway', 'rail']);

const FLAT = 0;
const HIPPED = 1;
const GABLED = 2;
const SHED = 3;

// Modelled by hand in src/scene/landmarks.ts: centre and reach of what to leave out.
const MODELLED = JSON.parse(readFileSync(new URL('../src/scene/modelled.json', import.meta.url), 'utf8'));

const [minX, maxZ] = project(REGION.west, REGION.south);
const [maxX, minZ] = project(REGION.east, REGION.north);
const cell = (metres) => Math.floor(metres / CHUNK_METRES);
const CELLS = { minX: cell(minX), maxX: cell(maxX), minZ: cell(minZ), maxZ: cell(maxZ) };
const relief = buildRelief();

// ---- reading the tiles ------------------------------------------------------------------

function tileProjector(x, y, zoom) {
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

function* tilesAt(zoom) {
  for (const file of readdirSync(CACHE).filter((name) => name.startsWith(`${zoom}-`))) {
    const [, x, y] = file.replace('.pbf', '').split('-').map(Number);
    const tile = new VectorTile(new PbfReader(readFileSync(`${CACHE}/${file}`)));
    const toClip = tileProjector(x, y, zoom);
    // One pixel of overlap hides the seams between tiles.
    const box = [[-1, -1], [EXTENT + 1, -1], [EXTENT + 1, EXTENT + 1], [-1, EXTENT + 1]].map(([px, py]) => toClip({ x: px, y: py }));
    const features = function* (name) {
      const layer = tile.layers[name];
      for (let i = 0; i < (layer?.length ?? 0); i++) {
        const feature = layer.feature(i);
        yield [feature.properties, feature.loadGeometry().map((ring) => ring.map(toClip))];
      }
    };
    yield { box, features };
  }
}

/** Every field south of the city and east of the motorway is a paddy: the lake's natural park. */
const [riceWest] = project(-0.415, 0);
const [riceEast] = project(-0.29, 0);
const riceNorth = project(0, 39.415)[1];
const isPaddy = ([x, z]) => z > riceNorth && x > riceWest + Math.max(0, 6_000 - (z - riceNorth)) * 0.35 && x < riceEast;

const INDUSTRY = new Set(['industrial', 'commercial', 'retail', 'railway', 'quarry']);
const TOWN = new Set(['residential', 'neighbourhood', 'suburb', 'quarter', 'school', 'hospital', 'university', 'college', 'kindergarten']);

function groundLayer(source, { class: kind, subclass, intermittent }, rings) {
  // Most watercourses here are ramblas: a bed of gravel that only carries water after a storm.
  if (source === 'water') return kind === 'ocean' ? 'sea' : kind === 'swimming_pool' ? null : intermittent ? 'dry' : 'water';
  if (source === 'aeroway') return kind === 'apron' ? 'apron' : null;
  if (source === 'landuse') return kind === 'pitch' || kind === 'track' ? 'pitch' : INDUSTRY.has(kind) ? 'industry' : TOWN.has(kind) ? 'town' : null;
  if (kind === 'sand' || subclass === 'beach') return 'sand';
  if (kind === 'farmland') return subclass === 'orchard' || subclass === 'plant_nursery' ? 'orchard' : isPaddy(centreOf(rings[0])) ? 'rice' : 'farm';
  if (kind === 'wetland') return 'wild';
  if (['park', 'garden', 'grass', 'village_green', 'golf_course', 'recreation_ground', 'flowerbed'].includes(subclass)) return 'park';
  if (kind === 'grass' || kind === 'wood') return 'wild';
  return null;
}

/** Standing water at the mouths of the rivers is as low as the sea. Anything higher has to flow. */
const SEA_LEVEL = 8;

/**
 * OpenStreetMap marks nearly every rambla here as intermittent. Some stretches carry the mark only
 * on the line along the middle and not on the bed around it: those take it from the line.
 */
const waterways = [...tilesAt(DETAIL_ZOOM)].flatMap(({ features }) =>
  [...features('waterway')].flatMap(([properties, paths]) => paths.flat().map((point) => ({ ...point, dry: Boolean(properties.intermittent) }))),
);
function isDry({ class: kind, intermittent }, rings) {
  if (intermittent || kind !== 'river') return Boolean(intermittent);
  const inside = waterways.filter((point) => contains(rings, point.X, point.Y));
  const dry = inside.filter((point) => point.dry).length;
  return dry > inside.length / 2 && altitudeAt(...centreOf(rings[0])) > SEA_LEVEL;
}

function* groundOf(features) {
  for (const source of ['landcover', 'landuse', 'aeroway', 'water']) {
    for (const [properties, rings] of features(source)) {
      const layer = rings.length ? groundLayer(source, source === 'water' ? { ...properties, intermittent: isDry(properties, rings) } : properties, rings) : null;
      if (layer) yield [layer, rings];
    }
  }
}

function* roadsOf(features) {
  for (const source of ['transportation', 'aeroway']) {
    for (const [properties, lines] of features(source)) {
      const kind = properties.class;
      if (kind in ROAD_WIDTHS && properties.brunnel !== 'tunnel') yield [kind, lines.filter((line) => line.length > 1)];
    }
  }
}

const emptyLayers = () => Object.fromEntries(LAYERS.map((name) => [name, []]));

// ---- detail, chunk by chunk -------------------------------------------------------------

const chunks = new Map();
const chunkAt = (x, z) => {
  const [cx, cz] = [cell(x), cell(z)];
  if (cx < CELLS.minX || cx > CELLS.maxX || cz < CELLS.minZ || cz > CELLS.maxZ) return null;
  const key = `${cx}_${cz}`;
  let chunk = chunks.get(key);
  if (!chunk) {
    const [x0, z0] = [cx * CHUNK_METRES, cz * CHUNK_METRES];
    chunk = { cx, cz, box: boxPath(x0, z0, x0 + CHUNK_METRES, z0 + CHUNK_METRES), ground: emptyLayers(), roads: [], buildings: [], footprints: [], trees: [] };
    chunks.set(key, chunk);
  }
  return chunk;
};

function chunksUnder(paths) {
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const path of paths) {
    for (const p of path) {
      x0 = Math.min(x0, p.X);
      x1 = Math.max(x1, p.X);
      z0 = Math.min(z0, p.Y);
      z1 = Math.max(z1, p.Y);
    }
  }
  const found = [];
  for (let cx = cell(x0 / CLIP_SCALE); cx <= cell(x1 / CLIP_SCALE); cx++) {
    for (let cz = cell(z0 / CLIP_SCALE); cz <= cell(z1 / CLIP_SCALE); cz++) {
      const chunk = chunkAt((cx + 0.5) * CHUNK_METRES, (cz + 0.5) * CHUNK_METRES);
      if (chunk) found.push(chunk);
    }
  }
  return found;
}

const contains = (rings, x, z) => {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = [ring[i], ring[j]];
      if (a.Y > z !== b.Y > z && x < ((b.X - a.X) * (z - a.Y)) / (b.Y - a.Y) + a.X) inside = !inside;
    }
  }
  return inside;
};

const isModelled = ([x, z]) => MODELLED.some(([cx, cz, reach]) => Math.hypot(x - cx, z - cz) < reach);

/** Splits a multipolygon into its parts: in vector tiles an outer ring turns the other way from a hole. */
function parts(rings) {
  const list = [];
  const outerSign = Math.sign(areaOf(rings[0]));
  for (const ring of rings) {
    if (Math.sign(areaOf(ring)) === outerSign || list.length === 0) list.push([ring]);
    else list.at(-1).push(ring);
  }
  return list;
}

function addBuildings(box, features) {
  const industry = [];
  for (const [properties, rings] of features('landuse')) if (INDUSTRY.has(properties.class)) industry.push(rings);
  const inIndustry = ([x, z]) => industry.some((rings) => contains(rings, x * CLIP_SCALE, z * CLIP_SCALE));

  // Cadastre buildings arrive as many small parts. A low house on a plain rectangle keeps its own
  // roof. Everything else is merged with the neighbours of the same height, which removes the
  // walls nobody can see and more than halves the vertex count.
  const bands = new Map();
  for (const [properties, rings] of features('building')) {
    if (properties.hide_3d) continue;
    const height = Math.max(3, Math.min(130, properties.render_height ?? 6));
    for (const polygon of parts(rings)) {
      const ring = polygon[0];
      const area = Math.abs(areaOf(ring));
      if (area < 6) continue;
      const centre = centreOf(ring);
      const chunk = chunkAt(...centre);
      if (!chunk || isModelled(centre)) continue;
      chunk.footprints.push({ height, rings: polygon, area });
      if (height <= 11.5 && area > 34 && area < 420 && polygon.length === 1) {
        const frame = rectangleAround(simplifyLine([...ring, ring[0]], 0.6).slice(0, -1));
        const narrow = Math.min(frame.width, frame.depth);
        if (area / frame.area > 0.86 && narrow > 4 && narrow < 15) {
          // The first side is always the long one: the ridge runs along it.
          const corners = frame.width >= frame.depth ? frame.corners : [...frame.corners.slice(1), frame.corners[0]];
          const roof = area > 90 && Math.max(frame.width, frame.depth) / narrow < 1.7 ? HIPPED : GABLED;
          chunk.buildings.push({ height, roof, polygon: [corners] });
          continue;
        }
      }
      const isShed = area > 500 && height < 16 && inIndustry(centre);
      const band = isShed ? -Math.round(height) : height > 45 ? Math.round(height) : Math.round(height / 3.7) * 3.7;
      if (!bands.has(band)) bands.set(band, []);
      bands.get(band).push(...clipTo(polygon, box));
    }
  }
  for (const [band, rings] of bands) {
    const height = Math.abs(band);
    const closed = offset(offset(union(rings), 1.1), -1.1);
    for (const polygon of toPolygons(closed, { tolerance: 1.2, minArea: height > 12 ? 22 : 34, minHole: 45 })) {
      chunkAt(...centreOf(polygon[0]))?.buildings.push({ height, roof: band < 0 ? SHED : FLAT, polygon });
    }
  }
}

console.time('detail');
for (const { box, features } of tilesAt(DETAIL_ZOOM)) {
  for (const [layer, rings] of groundOf(features)) {
    const clipped = clipTo(rings, box);
    for (const chunk of chunksUnder(clipped)) chunk.ground[layer].push(...clipTo(clipped, chunk.box));
  }
  for (const [kind, lines] of roadsOf(features)) {
    const clipped = clipLines(lines, box);
    for (const chunk of chunksUnder(clipped)) {
      for (const line of clipLines(clipped, chunk.box)) {
        const simple = simplifyLine(line, 0.8);
        if (simple.length > 1) chunk.roads.push({ kind: ROAD_KINDS.indexOf(kind), line: simple });
      }
    }
  }
  addBuildings(box, features);
}
console.timeEnd('detail');

const TREE_HEIGHTS = { '0/4': 0, '4/8': 1, '8/12': 2, '8 - 12m': 2, '4 - 8m': 1, '>12': 3 };
const TREE_GROUPS = { Palmacea: 1, Conifera: 2 };
for (const name of readdirSync(CACHE).filter((file) => file.startsWith('trees-'))) {
  for (const { geometry, properties } of JSON.parse(readFileSync(`${CACHE}/${name}`, 'utf8')).features) {
    if (!geometry || properties.grupo === 'Arbusto arb/trep.') continue;
    const [x, z] = project(...geometry.coordinates);
    chunkAt(x, z)?.trees.push({ x, z, kind: (TREE_GROUPS[properties.grupo] ?? 0) * 4 + (TREE_HEIGHTS[properties.altura] ?? 1) });
  }
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const sortRoads = (roads) => roads.sort((a, b) => a.kind === b.kind ? a.line[0].X - b.line[0].X : ROAD_KINDS.length - a.kind - (ROAD_KINDS.length - b.kind));
const onHill = (polygon) => Math.round(relief.at(...centreOf(polygon[0])));

const index = [];
const hash = createHash('sha1');
const totals = { chunks: 0, bytes: 0, largest: 0, buildings: 0 };
for (const [key, chunk] of [...chunks].sort(([a], [b]) => a.localeCompare(b))) {
  if (chunk.roads.length === 0 && chunk.buildings.length < 3) continue;
  const pack = createPacker();
  for (const name of LAYERS) {
    const green = name === 'park' || name === 'wild';
    pack.polygons(toPolygons(union(chunk.ground[name]), { tolerance: 1.5, minArea: green ? 60 : 120, minHole: 80 }).map((polygon) => ({ polygon })));
  }
  pack.lines(sortRoads(chunk.roads));
  pack.polygons(
    chunk.buildings
      .sort((a, b) => a.polygon[0][0].X - b.polygon[0][0].X)
      .map(({ polygon, height, roof }) => ({ polygon, fields: [Math.round(height * UNITS_PER_METRE), roof, onHill(polygon)] })),
  );
  pack.points(chunk.trees.sort((a, b) => a.x - b.x));
  const file = pack.finish({ version: 2, x: chunk.cx, z: chunk.cz });
  writeFileSync(`${OUT}/${key}.bin.gz`, file);
  index.push([chunk.cx, chunk.cz, Math.max(1, Math.round(file.length / 1024))]);
  hash.update(file);
  totals.chunks += 1;
  totals.bytes += file.length;
  totals.largest = Math.max(totals.largest, file.length);
  totals.buildings += chunk.buildings.length;
}

// ---- the whole region, simplified ---------------------------------------------------------

const base = { ground: emptyLayers(), roads: [], blocks: [] };
const regionBox = boxPath(CELLS.minX * CHUNK_METRES, CELLS.minZ * CHUNK_METRES, (CELLS.maxX + 1) * CHUNK_METRES, (CELLS.maxZ + 1) * CHUNK_METRES);
for (const { box, features } of tilesAt(BASE_ZOOM)) {
  const ground = emptyLayers();
  for (const [layer, rings] of groundOf(features)) ground[layer].push(...clipTo(clipTo(rings, box), regionBox));
  for (const [layer, rings] of Object.entries(ground)) {
    // Farmland is what the bare ground looks like already.
    if (layer === 'farm' || layer === 'pitch') continue;
    const fine = layer === 'sea' || layer === 'water' || layer === 'dry';
    const closed = fine ? union(rings) : offset(offset(union(rings), 14), -14);
    base.ground[layer].push(...toPolygons(closed, { tolerance: fine ? 6 : 14, minArea: layer === 'water' || layer === 'dry' ? 9_000 : 30_000, minHole: 30_000 }));
  }
  for (const [kind, lines] of roadsOf(features)) {
    if (!MAIN_ROADS.has(kind)) continue;
    for (const line of clipLines(clipLines(lines, box), regionBox)) {
      const simple = simplifyLine(line, 7);
      const length = simple.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.X - simple[i].X, p.Y - simple[i].Y), 0) / CLIP_SCALE;
      if (simple.length > 1 && length > 60) base.roads.push({ kind: ROAD_KINDS.indexOf(kind), line: simple });
    }
  }
}

// Beyond the region there is only the coast.
for (const { box, features } of tilesAt(SEA_ZOOM)) {
  for (const [properties, rings] of features('water')) {
    if (properties.class !== 'ocean') continue;
    base.ground.sea.push(...toPolygons(subtract(clipTo(rings, box), [regionBox]), { tolerance: 20, minArea: 1_000_000, minHole: 50_000 }));
  }
}

// Distant towns: whole blocks melted together, at their average height.
for (const chunk of chunks.values()) {
  for (const [low, high] of [[0, 13], [13, 200]]) {
    const group = chunk.footprints.filter(({ height }) => height >= low && height < high);
    if (group.length === 0) continue;
    const melted = offset(offset(union(group.flatMap(({ rings }) => [rings[0]])), 8), -8);
    for (const polygon of toPolygons(melted, { tolerance: 9, minArea: low ? 320 : 700, minHole: 3_000 })) {
      const near = group.filter(({ rings }) => contains(polygon, rings[0][0].X, rings[0][0].Y));
      const weight = near.reduce((sum, f) => sum + f.area, 0);
      const height = weight ? near.reduce((sum, f) => sum + f.area * f.height, 0) / weight : (low + 7);
      base.blocks.push({ polygon, fields: [Math.round(height * UNITS_PER_METRE), 0, onHill(polygon)] });
    }
  }
}

const pack = createPacker();
for (const name of LAYERS) pack.polygons(base.ground[name].map((polygon) => ({ polygon })));
pack.lines(sortRoads(base.roads));
const cellOf = ({ polygon }) => cell(centreOf(polygon[0])[1]) * 1000 + cell(centreOf(polygon[0])[0]);
pack.polygons(base.blocks.sort((a, b) => cellOf(a) - cellOf(b)));
pack.points([]);
pack.grid(relief.near.values);
pack.grid(relief.far.values);
const { values: _near, ...near } = relief.near;
const { values: _far, ...far } = relief.far;
const build = hash.digest('hex').slice(0, 8);
const file = pack.finish({ version: 2, build, chunkMetres: CHUNK_METRES, chunks: index, near, far, built: new Date().toISOString().slice(0, 10) });
writeFileSync(`${OUT}/base.bin.gz`, file);
writeFileSync('src/scene/format.json', `${JSON.stringify({ layers: LAYERS, roads: ROAD_WIDTHS })}\n`);

const vertices = (list) => list.reduce((n, polygon) => n + polygon.reduce((m, ring) => m + ring.length, 0), 0);
console.log(totals, {
  baseKB: Math.round(file.length / 1024),
  blocks: base.blocks.length,
  blockVertices: vertices(base.blocks.map((b) => b.polygon)),
  roads: base.roads.length,
  roadPoints: base.roads.reduce((n, r) => n + r.line.length, 0),
  ...Object.fromEntries(LAYERS.map((name) => [name, `${base.ground[name].length}/${vertices(base.ground[name])}`])),
});
console.log('around the centre', index.filter(([x, z]) => Math.abs(x) < 3 && Math.abs(z) < 3).map((c) => c.join(' ')).join(' | '));
