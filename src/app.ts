import { createLocalStore } from './resilience/store.ts';
import { Journal } from './resilience/journal.ts';
import { createCity, type Snapshot } from './sources/catalog.ts';

/** The one place where the engine meets the browser. */
const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return undefined; // Blocked by the visitor: the app works, it just does not remember.
  }
})();

export const city = createCity({
  fetch: (url, init) => fetch(url, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer' }),
  store: createLocalStore(storage),
  loadSnapshot: async () => (await import('./data/snapshot.json')).default as unknown as Snapshot,
});

export const journal = new Journal(Object.values(city.feeds));
