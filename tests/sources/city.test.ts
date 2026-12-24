import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fetch } from '../../src/resilience/http.ts';
import { createCity, type Snapshot } from '../../src/sources/catalog.ts';
import { loadNetwork, memoryStore, movedTo, readFixture, readTimetable, type Fixture } from '../helpers.ts';

/** The whole engine, wired as in the app, against recorded answers and a pulled plug. */
const IDS = ['bikes-jcdecaux', 'bikes-citybikes', 'traffic-city', 'flow-city', 'air-city', 'air-open-meteo', 'weather-city', 'weather-open-meteo', 'parking-city', 'buses-emt', 'trains-renfe', 'trains-gtfs', 'longDistance-renfe', 'warnings-aemet', 'notices-renfe'];
const FIXTURES: Fixture[] = IDS.map(readFixture);
const DAY = FIXTURES[0]!.capturedAt.slice(0, 10);
const ANSWERS = Object.assign({}, ...FIXTURES.map((fixture) => fixture.answers), {
  '/transit/metro.json': movedTo(readTimetable('metro'), DAY),
  '/transit/trains.json': movedTo(readTimetable('trains'), DAY),
}) as Record<string, unknown>;
const page = { hidden: false, addEventListener() {}, removeEventListener() {} };

const stored = <T>(data: T) => ({ data, observedAt: null, sourceId: 'x', fetchedAt: 1 });
const SNAPSHOT = { bikes: stored([]), traffic: stored([]), flow: stored([]), air: stored([]), parking: stored([]), weather: stored({}) } as unknown as Snapshot;

function start(api: string | null = '/api/live') {
  const requests: string[] = [];
  const fetch: Fetch = async (url) => {
    requests.push(url);
    return Response.json(ANSWERS[url]);
  };
  const city = createCity({ fetch, store: memoryStore(), loadSnapshot: async () => SNAPSHOT, specs: { api, timetables: { trains: '/transit/trains.json', metro: '/transit/metro.json' }, loadNetwork } });
  city.start(page);
  return { city, requests };
}

describe('createCity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXTURES[0]!.capturedAt);
  });

  it('brings every feed up from its first source', async () => {
    const { city } = start();
    await vi.advanceTimersByTimeAsync(10);
    for (const feed of Object.values(city.feeds)) {
      expect(feed.state, feed.id).toMatchObject({ onFallback: false, reading: { origin: 'live' } });
    }
  });

  it('survives a pulled plug and recovers by itself once it is plugged back in', async () => {
    const { city, requests } = start();
    await vi.advanceTimersByTimeAsync(10);

    city.unplug('bikes-jcdecaux', 'cut');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(city.feeds.bikes.state).toMatchObject({ onFallback: true, reading: { origin: 'live', sourceId: 'bikes-citybikes' } });
    expect(city.feeds.traffic.state.reading?.origin).toBe('live');

    city.plugIn('bikes-jcdecaux');
    expect(city.feeds.bikes.state.onFallback).toBe(true);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(city.feeds.bikes.state).toMatchObject({ onFallback: false, reading: { sourceId: 'bikes-jcdecaux' } });
    expect(requests.some((url) => url.includes('citybik.es'))).toBe(true);
  });

  it('runs trains from the timetable when neither live source answers', async () => {
    const { city } = start();
    await vi.advanceTimersByTimeAsync(10);
    city.unplug('trains-renfe', 'cut');
    city.unplug('trains-gtfs', 'garbage');
    await vi.advanceTimersByTimeAsync(8_000);
    const { reading, onFallback } = city.feeds.trains.state;
    expect(reading).toMatchObject({ origin: 'live', sourceId: 'trains-timetable' });
    expect(onFallback).toBe(true);
    expect(reading!.data.every((train) => train.basis === 'timetable')).toBe(true);
  });

  it('does without the proxy on a host that only serves files', async () => {
    const { city, requests } = start(null);
    await vi.advanceTimersByTimeAsync(10);
    expect(requests.some((url) => url.includes('/api/'))).toBe(false);
    expect(city.feeds.trains.state).toMatchObject({ onFallback: false, reading: { sourceId: 'trains-timetable' } });
    expect(city.feeds.warnings.state).toMatchObject({ reading: null, sources: [] });
  });

  it('shows no vehicles at all when it has never heard of any', async () => {
    const { city } = start();
    city.unplug('buses-emt', 'cut');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(city.feeds.buses.state.reading).toBeNull();
  });

  it('holds the last good data where there is no second source', async () => {
    const { city } = start();
    await vi.advanceTimersByTimeAsync(10);
    const before = city.feeds.traffic.state.reading!;
    city.unplug('traffic-city', 'garbage');
    await vi.advanceTimersByTimeAsync(200_000);
    expect(city.feeds.traffic.state.reading).toEqual({ ...before, origin: 'held' });
    expect(city.feeds.traffic.state.sources[0]).toMatchObject({ lastFailure: { kind: 'schema' } });
  });

  it('probes a dead source less and less often', async () => {
    const { city, requests } = start();
    await vi.advanceTimersByTimeAsync(10);
    city.unplug('bikes-jcdecaux', 'cut');
    requests.length = 0;
    await vi.advanceTimersByTimeAsync(600_000);
    // Each round costs one CityBikes request: 10, 20, 40, then every 60 seconds.
    const rounds = requests.filter((url) => url.includes('citybik.es')).length;
    expect(rounds).toBeGreaterThan(8);
    expect(rounds).toBeLessThan(15);
  });

  it('can be told to try again now', async () => {
    const { city } = start();
    await vi.advanceTimersByTimeAsync(10);
    city.unplug('air-city', 'cut');
    await vi.advanceTimersByTimeAsync(3_000);
    city.plugIn('air-city');
    city.probe('air-city');
    await vi.advanceTimersByTimeAsync(10);
    expect(city.feeds.air.state).toMatchObject({ onFallback: false, reading: { sourceId: 'air-city' } });
  });
});
