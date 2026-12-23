// Timetables and bus routes for the transit layer, into .cache/transit (git-ignored).
// Delete a file there to download it again. The Renfe one is a big national file.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const CACHE = '.cache/transit';
mkdirSync(CACHE, { recursive: true });

async function save(url, file) {
  if (existsSync(`${CACHE}/${file}`)) return;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  writeFileSync(`${CACHE}/${file}`, Buffer.from(await response.arrayBuffer()));
  console.log('saved', file);
  await new Promise((resolve) => setTimeout(resolve, 120));
}

await save('https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip', 'renfe.zip');
await save('https://www.metrovalencia.es/google_transit_feed/google_transit.zip', 'metro.zip');

// The bus company's timetable is replaced every few weeks, under another name each time.
const { result } = await (await fetch('https://opendata.vlci.valencia.es/api/3/action/package_show?id=google-transit-lines-stops-bus-schedules')).json();
await save(result.resources.find(({ url }) => url.endsWith('.zip')).url, 'emt-gtfs.zip');

// The night lines are not in it. The city's map has one group per line, each with its route and its stops.
const EMT = 'https://geoportal.valencia.es/server/rest/services/EMT/Seguimiento_EMT/MapServer';
await save(`${EMT}?f=json`, 'emt.json');
const { layers } = await (await fetch(`${EMT}?f=json`)).json();
for (const group of layers.filter((layer) => layer.type === 'Group Layer')) {
  const line = group.name.replace(/^L[ií]nea\s*/i, '').trim();
  for (const [name, fields] of [['Ruta', 'id_tramo'], ['Paradas', 'id_parada,denominacion']]) {
    const layer = layers.find((candidate) => candidate.parentLayerId === group.id && candidate.name.trim() === name);
    if (!layer) continue;
    const query = `where=1%3D1&outFields=${fields}&outSR=4326&geometryPrecision=6&f=json`;
    await save(`${EMT}/${layer.id}/query?${query}`, `emt-${name.toLowerCase()}-${encodeURIComponent(line)}.json`);
  }
}
