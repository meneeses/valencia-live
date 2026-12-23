// One-off download of the raw material for the model into .cache/ (git-ignored).
// Sequential and cached on purpose: these are free public services.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { BASE_ZOOM, DETAIL_ZOOM, HORIZON, REGION, SEA_ZOOM, TERRAIN_ZOOM, tilesOver } from './region-config.mjs';

const CACHE = '.cache/region';
mkdirSync(CACHE, { recursive: true });

async function save(url, file) {
  if (existsSync(file)) return;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  await new Promise((resolve) => setTimeout(resolve, 80));
}

const { tiles } = await (await fetch('https://tiles.openfreemap.org/planet')).json();
for (const [zoom, area] of [[SEA_ZOOM, HORIZON], [BASE_ZOOM, REGION], [DETAIL_ZOOM, REGION]]) {
  let count = 0;
  for (const [x, y] of tilesOver(area, zoom)) {
    const url = tiles[0].replace('{z}', zoom).replace('{x}', x).replace('{y}', y);
    await save(url, `${CACHE}/${zoom}-${x}-${y}.pbf`);
    count += 1;
  }
  console.log(`map tiles, zoom ${zoom}: ${count}`);
}

for (const [x, y] of tilesOver(HORIZON, TERRAIN_ZOOM)) {
  await save(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${TERRAIN_ZOOM}/${x}/${y}.png`, `${CACHE}/height-${x}-${y}.png`);
}

// One tree in eight from the municipal tree inventory (118,581 trees when this was written).
const TREES =
  'https://geoportal.valencia.es/server/rest/services/OPENDATA/MedioAmbiente/MapServer/151/query' +
  '?where=MOD(objectid,8)%3D0&outFields=objectid,altura,grupo&outSR=4326&geometryPrecision=5&f=geojson&orderByFields=objectid';
for (let offset = 0, page = 0; page < 8; page++, offset += 2000) {
  await save(`${TREES}&resultOffset=${offset}&resultRecordCount=2000`, `${CACHE}/trees-${page}.json`);
}
