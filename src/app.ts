// A timetable names stops by their place in tracks.json, so the two must be of one age. As files with
// a name of their own for each version they are, whatever a browser or a deploy still has lying around.
import busUrl from './data/transit/bus.json?url';
import metrobusUrl from './data/transit/metrobus.json?url';
import metroUrl from './data/transit/metro.json?url';
import trainsUrl from './data/transit/trains.json?url';
import type { StopReports } from './domain/coming.ts';
import type { TerretaFile } from './domain/terreta.ts';
import { createLocalStore } from './resilience/store.ts';
import { Journal } from './resilience/journal.ts';
import type { Network, Timetable } from './domain/timetable.ts';
import type { PlacesFile } from './domain/search.ts';
import { SQUARE_METRES, squaresIn, Streets, type StreetIndex, type StreetSquare } from './domain/streets.ts';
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

const ownFile = <T>(path: string): Promise<T> => jsonAt<T>(`${import.meta.env.BASE_URL}${path}`);

async function jsonAt<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return (await response.json()) as T;
}

/** Street and place names, fetched when somebody first wants to look for one. */
export const loadPlaces = once(() => ownFile<PlacesFile>('places.json'));

/** Falles, fountains, toilets and shelters. */
export const loadTerreta = once(() => ownFile<TerretaFile>('terreta.json'));

export const loadTimetables = once(() => Promise.all([jsonAt<Timetable>(trainsUrl), jsonAt<Timetable>(metroUrl)]));

/** The buses too. Four times the size of the others, so only for those who look at lines. */
export const loadAllTimetables = once(async () => [...(await loadTimetables()), ...(await Promise.all([jsonAt<Timetable>(busUrl), jsonAt<Timetable>(metrobusUrl)]))]);

const LIVE_API: string | null = import.meta.env.VITE_LIVE_API === 'none' ? null : (import.meta.env.VITE_LIVE_API ?? '/api/live');

/** The buses that a stop of Metrobús expects, or null where the page has no server. */
export const loadStopReports = async (stop: string): Promise<StopReports | null> => (LIVE_API ? jsonAt<StopReports>(`${LIVE_API}?feed=metrobus&stop=${stop}`) : null);

const loadStreetIndex = once(() => ownFile<StreetIndex>('streets/index.json'));
const squares = new Map<string, () => Promise<StreetSquare>>();
let lastStreets: { key: string; streets: Streets } | null = null;

const AROUND_METRES = 1_500;
/** Nobody walks or cycles further than this, so the land between is not needed. */
const BETWEEN_METRES = 2.5 * SQUARE_METRES;

export interface Ways {
  streets: Streets;
  doors: StreetIndex['doors'];
}

/** The streets around some places, and between them when they are not far apart. */
export async function loadStreets(places: readonly { x: number; z: number }[]): Promise<Ways> {
  const index = await loadStreetIndex();
  const box = (of: readonly { x: number; z: number }[]) => {
    const [xs, zs] = [of.map(({ x }) => x), of.map(({ z }) => z)];
    return { left: Math.min(...xs) - AROUND_METRES, right: Math.max(...xs) + AROUND_METRES, top: Math.min(...zs) - AROUND_METRES, bottom: Math.max(...zs) + AROUND_METRES };
  };
  const whole = box(places);
  const near = whole.right - whole.left < BETWEEN_METRES + 2 * AROUND_METRES && whole.bottom - whole.top < BETWEEN_METRES + 2 * AROUND_METRES;
  const wanted = [...new Set((near ? [whole] : places.map((place) => box([place]))).flatMap((one) => squaresIn(index, one)))].sort();
  const key = wanted.join();
  if (lastStreets?.key !== key) {
    const loaded = await Promise.all(
      wanted.map((name) => {
        if (!squares.has(name)) squares.set(name, once(() => ownFile<StreetSquare>(`streets/${name}.json`)));
        return squares.get(name)!();
      }),
    );
    lastStreets = { key, streets: new Streets(loaded) };
  }
  return { streets: lastStreets.streets, doors: index.doors };
}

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
    api: LIVE_API,
    timetables: { trains: trainsUrl, metro: metroUrl },
    loadNetwork,
  },
  loadSnapshot: async () => (await import('./data/snapshot.json')).default as unknown as Snapshot,
});

export const journal = new Journal(Object.values(city.feeds));
