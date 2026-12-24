import { FEED_IDS, type CityData, type FeedId } from '../domain/model.ts';
import { Feed, type FeedState } from '../resilience/feed.ts';
import type { Fetch } from '../resilience/http.ts';
import { Outages, type OutageMode } from '../resilience/outage.ts';
import { poll, type PageVisibility, type Poller } from '../resilience/poller.ts';
import { Source, type SourceAdapter, type SourcePolicy } from '../resilience/source.ts';
import type { ReadingStore, StoredReading } from '../resilience/store.ts';
import type { Network } from '../domain/timetable.ts';
import { airFromCity } from './air-city.ts';
import { bikesFromCitybikes } from './bikes-citybikes.ts';
import { bikesFromJcdecaux } from './bikes-jcdecaux.ts';
import { busesFromEmt } from './buses-emt.ts';
import { noticesFromRenfe } from './notices-renfe.ts';
import { flowFromCity } from './flow-city.ts';
import { airFromOpenMeteo, weatherFromOpenMeteo } from './open-meteo.ts';
import { parkingFromCity } from './parking-city.ts';
import { metroFromTimetable, trainsFromTimetable } from './timetables.ts';
import { trafficFromCity } from './traffic-city.ts';
import { longDistanceFromRenfe, trainsFromGtfs, trainsFromRenfe } from './trains-renfe.ts';
import { warningsFromAemet } from './warnings-aemet.ts';
import { weatherFromCity } from './weather-city.ts';

/**
 * Three quick tries, then leave the server alone. The cooldown is short because the visitor
 * is watching; it doubles while the source stays down, so a long outage costs one request a
 * minute at most.
 */
export const POLICY: SourcePolicy = {
  timeoutMs: 6_000,
  retry: { attempts: 3, baseDelayMs: 600, maxDelayMs: 5_000 },
  breaker: { failureThreshold: 3, cooldownMs: 10_000, maxCooldownMs: 60_000 },
};

interface FeedSpec<T> {
  /** About as often as the provider publishes something new. */
  intervalMs: number;
  /** For what moves: the exact rhythm of the first source, measured. */
  beatMs?: number;
  /** In order of preference. */
  adapters: SourceAdapter<T>[];
}

export interface SpecOptions {
  /** Address of the proxy in api/live.ts, or null on a host that only serves files. */
  api: string | null;
  /** Where the timetables that ship with the app are. */
  timetables: { trains: string; metro: string };
  /** Lines and tracks: a large file that only the transit layers need. */
  loadNetwork: () => Promise<Network>;
}

/** These say where something should be, not where it is. The interface never calls them live. */
export const isTimetable = (sourceId: string): boolean => sourceId.endsWith('-timetable');

export const createSpecs = ({ api, timetables, loadNetwork }: SpecOptions): { [Id in FeedId]: FeedSpec<CityData[Id]> } => ({
  bikes: { intervalMs: 60_000, adapters: [bikesFromJcdecaux(), bikesFromCitybikes()] },
  traffic: { intervalMs: 90_000, adapters: [trafficFromCity()] },
  flow: { intervalMs: 120_000, adapters: [flowFromCity()] },
  air: { intervalMs: 600_000, adapters: [airFromCity(), airFromOpenMeteo()] },
  weather: { intervalMs: 600_000, adapters: [weatherFromCity(), weatherFromOpenMeteo()] },
  parking: { intervalMs: 120_000, adapters: [parkingFromCity()] },
  buses: { intervalMs: 20_000, beatMs: 30_000, adapters: [busesFromEmt(loadNetwork)] },
  trains: {
    intervalMs: 30_000,
    beatMs: 20_000,
    adapters: [...(api ? [trainsFromRenfe(api, loadNetwork), trainsFromGtfs(api, loadNetwork)] : []), trainsFromTimetable(timetables.trains, loadNetwork)],
  },
  longDistance: { intervalMs: 30_000, beatMs: 15_000, adapters: api ? [longDistanceFromRenfe(api, loadNetwork)] : [] },
  metro: { intervalMs: 120_000, adapters: [metroFromTimetable(timetables.metro, loadNetwork)] },
  warnings: { intervalMs: 900_000, adapters: api ? [warningsFromAemet(api)] : [] },
  notices: { intervalMs: 300_000, adapters: api ? [noticesFromRenfe(api, loadNetwork)] : [] },
});

export type CityFeeds = { [Id in FeedId]: Feed<CityData[Id]> };
export type CityState = { [Id in FeedId]: FeedState<CityData[Id]> };
/** Vehicles are not in it: a saved copy of where a bus was last week helps nobody. */
export type Snapshot = { [Id in FeedId]?: StoredReading<CityData[Id]> };

export interface City {
  feeds: CityFeeds;
  /** Breaks one source on purpose and asks for fresh data at once, so the effect is visible. */
  unplug(sourceId: string, mode: OutageMode): void;
  /** Only removes the fault. Recovery is left to the breaker: that is the point of the demo. */
  plugIn(sourceId: string): void;
  outageOf(sourceId: string): OutageMode | null;
  /** Ends the cooldown of one source and probes it now. */
  probe(sourceId: string): void;
  /** Starts polling every feed; returns the function that stops it. */
  start(page: PageVisibility): () => void;
}

export function createCity(deps: { fetch: Fetch; store: ReadingStore; loadSnapshot: () => Promise<Snapshot>; specs: SpecOptions }): City {
  const outages = new Outages();
  const specs = createSpecs(deps.specs);
  const sources = new Map<string, { source: Source<unknown>; feedId: FeedId }>();
  const pollers = new Map<FeedId, Poller>();

  const build = <Id extends FeedId>(id: Id): Feed<CityData[Id]> => {
    const spec: FeedSpec<CityData[Id]> = specs[id];
    const list = spec.adapters.map(
      (adapter) => new Source(adapter, outages.wrap(adapter.id, deps.fetch), POLICY, () => feed.notify()),
    );
    const feed: Feed<CityData[Id]> = new Feed({
      id,
      sources: list,
      intervalMs: spec.intervalMs,
      ...(spec.beatMs && { beatMs: spec.beatMs }),
      store: deps.store,
      loadSnapshot: async () => {
        const saved = (await deps.loadSnapshot())[id];
        if (!saved) throw new Error(`No saved copy of ${id}`);
        return saved;
      },
    });
    for (const source of list) sources.set(source.id, { source, feedId: id });
    return feed;
  };

  const feeds: CityFeeds = {
    bikes: build('bikes'),
    traffic: build('traffic'),
    flow: build('flow'),
    air: build('air'),
    weather: build('weather'),
    parking: build('parking'),
    buses: build('buses'),
    trains: build('trains'),
    longDistance: build('longDistance'),
    metro: build('metro'),
    warnings: build('warnings'),
    notices: build('notices'),
  };

  const wake = (sourceId: string) => {
    const entry = sources.get(sourceId);
    if (entry) pollers.get(entry.feedId)?.wake();
  };

  return {
    feeds,
    unplug(sourceId, mode) {
      outages.unplug(sourceId, mode);
      wake(sourceId);
    },
    plugIn: (sourceId) => outages.plugIn(sourceId),
    outageOf: (sourceId) => outages.modeOf(sourceId),
    probe(sourceId) {
      sources.get(sourceId)?.source.allowProbe();
      wake(sourceId);
    },
    start(page) {
      // A feed without sources has nobody to ask.
      for (const id of FEED_IDS) if (specs[id].adapters.length) pollers.set(id, poll(feeds[id], page));
      return () => pollers.forEach((poller) => poller.stop());
    },
  };
}
