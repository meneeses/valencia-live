import { readFile } from 'node:fs/promises';
import { createHandler } from '../../api/live.ts';
import type { Network } from '../../src/domain/timetable.ts';
import type { Fetch } from '../../src/resilience/http.ts';
import type { SpecOptions } from '../../src/sources/catalog.ts';

const root = new URL('../../', import.meta.url);

/** The browser's options, with this machine in the place of the server. */
export const nodeSpecs: SpecOptions = {
  api: '/api/live',
  timetables: { trains: '/src/data/transit/trains.json', metro: '/src/data/transit/metro.json' },
  loadNetwork: async () => JSON.parse(await readFile(new URL('src/data/tracks.json', root), 'utf8')) as Network,
};

const handler = createHandler((url, init) => fetch(url, init));

/** Our own addresses are answered here, everything else goes out to the network. */
export const nodeFetch: Fetch = async (url, init) => {
  if (url.startsWith('/api/live')) return handler(new Request(`http://localhost${url}`));
  if (url.startsWith('/src/data/')) return new Response(await readFile(new URL(url.slice(1), root)));
  return fetch(url, init);
};
