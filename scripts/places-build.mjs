// Collects what has a name in the downloaded map tiles, for the search box:
//   public/places.json   streets and places of the region, with their position in metres
// Run after `npm run region:fetch`. Nothing that a visitor types ever leaves the browser.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { DETAIL_ZOOM, REGION, project } from './region-config.mjs';

const CACHE = '.cache/region';
const EXTENT = 4096;

/** What each class of the map is called here. Classes that nobody would search for are left out. */
const KINDS = {
  museum: ['museum', 'art_gallery', 'castle', 'monument', 'attraction', 'aquarium', 'zoo', 'theme_park'],
  culture: ['theatre', 'cinema', 'library', 'music', 'town_hall'],
  health: ['hospital', 'doctors', 'clinic', 'dentist'],
  pharmacy: ['pharmacy'],
  food: ['restaurant', 'fast_food'],
  cafe: ['cafe', 'ice_cream', 'bakery'],
  bar: ['bar', 'beer'],
  grocery: ['grocery', 'butcher'],
  shop: ['shop', 'clothing_store', 'alcohol_shop'],
  hotel: ['lodging', 'campsite'],
  school: ['school', 'college', 'university', 'kindergarten'],
  sport: ['stadium', 'pitch', 'swimming', 'swimming_pool', 'golf', 'climbing', 'ice_rink'],
  park: ['park', 'garden', 'playground', 'dog_park'],
  service: ['post', 'police', 'fire_station', 'bank', 'laundry', 'fuel'],
  worship: ['place_of_worship', 'cemetery'],
};
const kindOf = new Map(Object.keys(KINDS).flatMap((kind, i) => KINDS[kind].map((name) => [name, i])));

const [minX, maxZ] = project(REGION.west, REGION.south);
const [maxX, minZ] = project(REGION.east, REGION.north);
const inside = ([x, z]) => x > minX && x < maxX && z > minZ && z < maxZ;

const streets = new Map();
const places = new Map();
for (const file of readdirSync(CACHE).filter((name) => name.startsWith(`${DETAIL_ZOOM}-`))) {
  const [, tileX, tileY] = file.replace('.pbf', '').split('-').map(Number);
  const { layers } = new VectorTile(new PbfReader(readFileSync(`${CACHE}/${file}`)));
  const toMetres = ({ x, y }) => {
    const n = Math.PI * (1 - (2 * (tileY + y / EXTENT)) / 2 ** DETAIL_ZOOM);
    return project(((tileX + x / EXTENT) / 2 ** DETAIL_ZOOM) * 360 - 180, (Math.atan(Math.sinh(n)) * 180) / Math.PI);
  };
  for (let i = 0; i < (layers.transportation_name?.length ?? 0); i++) {
    const feature = layers.transportation_name.feature(i);
    const { name } = feature.properties;
    if (!name) continue;
    const list = streets.get(name) ?? [];
    streets.set(name, list);
    for (const line of feature.loadGeometry()) list.push(line.map(toMetres));
  }
  for (let i = 0; i < (layers.poi?.length ?? 0); i++) {
    const feature = layers.poi.feature(i);
    const { name, class: kind, subclass } = feature.properties;
    const code = kindOf.get(kind) ?? kindOf.get(subclass);
    const at = toMetres(feature.loadGeometry()[0][0]);
    if (!name || code === undefined || !inside(at)) continue;
    // The same place shows up in every tile whose margin it touches.
    places.set(`${name} ${code} ${Math.round(at[0] / 40)} ${Math.round(at[1] / 40)}`, [name, code, Math.round(at[0]), Math.round(at[1])]);
  }
}

/** The pieces of a street that lie together. Every town has its Carrer Major. */
const TOGETHER = 900;
const lengthOf = (line) => line.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - line[i][0], z - line[i][1]), 0);
const found = [];
for (const [name, lines] of streets) {
  const groups = [];
  for (const line of lines) {
    const near = groups.filter((group) => group.some((other) => [0, other.length - 1].some((k) => Math.hypot(other[k][0] - line[0][0], other[k][1] - line[0][1]) < TOGETHER)));
    for (const group of near) groups.splice(groups.indexOf(group), 1);
    groups.push([...near.flat(), line]);
  }
  for (const group of groups) {
    const total = group.reduce((sum, line) => sum + lengthOf(line), 0) || 1;
    const middle = [0, 1].map((axis) => group.reduce((sum, line) => sum + (lengthOf(line) * line.reduce((s, p) => s + p[axis], 0)) / line.length, 0) / total);
    // On the street itself, not in the middle of its bend.
    const at = group.flat().sort((a, b) => Math.hypot(a[0] - middle[0], a[1] - middle[1]) - Math.hypot(b[0] - middle[0], b[1] - middle[1]))[0];
    if (inside(at)) found.push([name, Math.round(at[0]), Math.round(at[1])]);
  }
}

const collator = new Intl.Collator('ca');
const out = {
  kinds: Object.keys(KINDS),
  streets: found.sort((a, b) => collator.compare(a[0], b[0]) || a[1] - b[1]),
  places: [...places.values()].sort((a, b) => collator.compare(a[0], b[0]) || a[2] - b[2]),
};
writeFileSync('public/places.json', JSON.stringify(out));
console.log(`${out.streets.length} streets, ${out.places.length} places`);
