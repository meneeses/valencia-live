// Timetables and bus routes for the transit layer, into .cache/transit (git-ignored).
// Files that are already there are kept: delete the folder to renew them. The Renfe one is a big
// national file. Anything that is not what was asked for ends the script, so that nothing is built from it.
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { openZip } from './lib/zip.mjs';

const CACHE = '.cache/transit';
const TRIES = 3;
mkdirSync(CACHE, { recursive: true });

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The answer, once `check` accepts it. A public server may have a bad moment, so it gets three tries. */
async function get(url, check) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok) throw new Error(`status ${response.status}`);
      const body = Buffer.from(await response.arrayBuffer());
      return { body, value: check(body) };
    } catch (error) {
      if (attempt === TRIES) throw new Error(`Download failed after ${TRIES} tries: ${url}: ${error.message}`, { cause: error });
      console.warn(`try ${attempt} of ${TRIES} failed: ${url}: ${error.message}`);
      await pause(attempt * 5_000);
    }
  }
}

/** The map server reports its errors with status 200. */
function json(body) {
  const value = JSON.parse(body.toString('utf8'));
  if (value.error) throw new Error(`the server says ${JSON.stringify(value.error)}`);
  return value;
}

async function save(url, file) {
  const path = `${CACHE}/${file}`;
  if (existsSync(path)) return;
  // Under another name until it is known to be good: a file that is there is not downloaded again.
  const partial = `${path}.part`;
  await get(url, (body) => {
    if (!file.endsWith('.zip')) json(body);
    writeFileSync(partial, body);
    if (!file.endsWith('.zip')) return;
    const { names } = openZip(partial);
    const missing = ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'shapes.txt'].filter((name) => !names.includes(name));
    if (missing.length) throw new Error(`the timetable has no ${missing.join(', ')}`);
  });
  renameSync(partial, path);
  console.log('saved', file);
  await pause(120);
}

await save('https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip', 'renfe.zip');
await save('https://www.metrovalencia.es/google_transit_feed/google_transit.zip', 'metro.zip');
// The yellow buses of the towns around the city, all six concessions of the ATMV in one file.
await save('https://gateway.softoursistemas.com/auth/public/gtfs/atmv-publico/active', 'metrobus.zip');

// The bus company's timetable is replaced every few weeks, under another name each time.
const { value: bus } = await get('https://opendata.vlci.valencia.es/api/3/action/package_show?id=google-transit-lines-stops-bus-schedules', (body) => {
  const zip = json(body).result?.resources?.find(({ url }) => url.endsWith('.zip'));
  if (!zip) throw new Error('the bus dataset lists no zip');
  return zip.url;
});
await save(bus, 'emt-gtfs.zip');

// The night lines are not in it. The city's map has one group per line, each with its route and its stops.
const EMT = 'https://geoportal.valencia.es/server/rest/services/EMT/Seguimiento_EMT/MapServer';
const { value: layers } = await get(`${EMT}?f=json`, (body) => {
  const list = json(body).layers;
  if (!list?.length) throw new Error('the map of the buses has no layers');
  return list;
});
for (const group of layers.filter((layer) => layer.type === 'Group Layer')) {
  const line = group.name.replace(/^L[ií]nea\s*/i, '').trim();
  // The rest of that map is older than the timetable, and not used.
  if (!/^N/.test(line)) continue;
  for (const [name, fields] of [['Ruta', 'id_tramo'], ['Paradas', 'id_parada,denominacion']]) {
    const layer = layers.find((candidate) => candidate.parentLayerId === group.id && candidate.name.trim() === name);
    if (!layer) continue;
    const query = `where=1%3D1&outFields=${fields}&outSR=4326&geometryPrecision=6&f=json`;
    await save(`${EMT}/${layer.id}/query?${query}`, `emt-${name.toLowerCase()}-${encodeURIComponent(line)}.json`);
  }
}
