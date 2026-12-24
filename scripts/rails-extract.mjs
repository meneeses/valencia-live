// The railways out of the map tiles in .cache/region, into scripts/data/rails.json. That file is in the
// repository so that the timetables can be renewed without downloading the map. Run it after region:fetch.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { DETAIL_ZOOM } from './region-config.mjs';

const CACHE = '.cache/region';
const rails = { transit: [], rail: [] };
const files = readdirSync(CACHE).filter((name) => name.startsWith(`${DETAIL_ZOOM}-`));
for (const file of files) {
  const [, tx, ty] = file.replace('.pbf', '').split('-').map(Number);
  const layer = new VectorTile(new PbfReader(readFileSync(`${CACHE}/${file}`))).layers.transportation;
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    const feature = layer.feature(i);
    // Tile, then x and y of each point in units of the tile.
    for (const line of rails[feature.properties.class] ? feature.loadGeometry() : []) {
      rails[feature.properties.class].push([tx, ty, ...line.flatMap(({ x, y }) => [x, y])]);
    }
  }
}
mkdirSync('scripts/data', { recursive: true });
const rows = Object.entries(rails).map(([kind, lines]) => `"${kind}":[\n${lines.map((line) => JSON.stringify(line)).join(',\n')}\n]`);
writeFileSync('scripts/data/rails.json', `{${rows.join(',\n')}}\n`);
console.log(`${files.length} tiles`, ...Object.entries(rails).map(([kind, lines]) => `${kind} ${lines.length}`));
