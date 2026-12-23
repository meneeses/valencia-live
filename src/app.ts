import { createLocalStore } from './resilience/store.ts';
import { Journal } from './resilience/journal.ts';
import type { Network } from './domain/timetable.ts';
import { createCity, type Snapshot } from './sources/catalog.ts';

/** The one place where the engine meets the browser. */
const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return undefined; // Blocked by the visitor: the app works, it just does not remember.
  }
})();

/** Asked for by the feeds and by the scene; the browser downloads it once. */
export const loadNetwork = async (): Promise<Network> => (await import('./data/tracks.json')).default as unknown as Network;

export const city = createCity({
  fetch: (url, init) => fetch(url, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer' }),
  store: createLocalStore(storage),
  specs: {
    api: import.meta.env.VITE_LIVE_API === 'none' ? null : (import.meta.env.VITE_LIVE_API ?? '/api/live'),
    base: import.meta.env.BASE_URL,
    loadNetwork,
  },
  loadSnapshot: async () => (await import('./data/snapshot.json')).default as unknown as Snapshot,
});

export const journal = new Journal(Object.values(city.feeds));
