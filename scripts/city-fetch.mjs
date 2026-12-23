// One-off download of the raw material for the city model into .cache/ (git-ignored).
// Sequential and cached on purpose: these are free public services.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { BOUNDS, FAR_ZOOM, ORIGIN, ZOOM, latToTile, lonToTile } from './city-config.mjs';

const CACHE = '.cache/city';
mkdirSync(CACHE, { recursive: true });

async function save(url, file) {
  if (existsSync(file)) return;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  console.log('saved', file);
  await new Promise((resolve) => setTimeout(resolve, 150));
}

const { tiles } = await (await fetch('https://tiles.openfreemap.org/planet')).json();
for (let x = lonToTile(BOUNDS.west); x <= lonToTile(BOUNDS.east); x++) {
  for (let y = latToTile(BOUNDS.north); y <= latToTile(BOUNDS.south); y++) {
    const url = tiles[0].replace('{z}', ZOOM).replace('{x}', x).replace('{y}', y);
    await save(url, `${CACHE}/${ZOOM}-${x}-${y}.pbf`);
  }
}

for (let dx = -1; dx <= 1; dx++) {
  for (let dy = -1; dy <= 1; dy++) {
    const x = lonToTile(ORIGIN.lon, FAR_ZOOM) + dx;
    const y = latToTile(ORIGIN.lat, FAR_ZOOM) + dy;
    const url = tiles[0].replace('{z}', FAR_ZOOM).replace('{x}', x).replace('{y}', y);
    await save(url, `${CACHE}/${FAR_ZOOM}-${x}-${y}.pbf`);
  }
}

// One tree in eight from the municipal tree inventory (118,581 trees when this was written).
const TREES =
  'https://geoportal.valencia.es/server/rest/services/OPENDATA/MedioAmbiente/MapServer/151/query' +
  '?where=MOD(objectid,8)%3D0&outFields=objectid,altura,grupo&outSR=4326&geometryPrecision=5&f=geojson&orderByFields=objectid';
for (let offset = 0, page = 0; page < 8; page++, offset += 2000) {
  await save(`${TREES}&resultOffset=${offset}&resultRecordCount=2000`, `${CACHE}/trees-${page}.json`);
}
