import { createLocalStore } from './resilience/store.ts';
import { Journal } from './resilience/journal.ts';
import type { Network, Timetable } from './domain/timetable.ts';
import type { PlacesFile } from './domain/search.ts';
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

/** Asked for once and kept. A failure is not kept, so the next visit to the box tries again. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let asked: Promise<T> | null = null;
  return () => (asked ??= load().catch((error: unknown) => ((asked = null), Promise.reject(error))));
}

async function ownFile<T>(path: string): Promise<T> {
  const response = await fetch(`${import.meta.env.BASE_URL}${path}`);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return (await response.json()) as T;
}

/** Street and place names, fetched when somebody first wants to look for one. */
export const loadPlaces = once(() => ownFile<PlacesFile>('places.json'));

export const loadTimetables = once(() => Promise.all([ownFile<Timetable>('transit/trains.json'), ownFile<Timetable>('transit/metro.json')]));

/** The buses too. Four times the size of the others, so only for those who look at lines. */
export const loadAllTimetables = once(async () => [...(await loadTimetables()), await ownFile<Timetable>('transit/bus.json')]);

/** Written on this device and never sent anywhere. */
export const memory = {
  get(key: string): string | null {
    try {
      return storage?.getItem(`valencia-live:${key}`) ?? null;
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      storage?.setItem(`valencia-live:${key}`, value);
    } catch {
      // Not remembered, not a problem.
    }
  },
};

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
