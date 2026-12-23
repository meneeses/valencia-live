import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fetch } from '../../src/resilience/http.ts';
import { createCity, type Snapshot } from '../../src/sources/catalog.ts';
import { memoryStore, readFixture, type Fixture } from '../helpers.ts';

/** The whole engine, wired as in the app, against recorded answers and a pulled plug. */
const IDS = ['bikes-jcdecaux', 'bikes-citybikes', 'traffic-city', 'flow-city', 'air-city', 'air-open-meteo', 'weather-city', 'weather-open-meteo', 'parking-city'];
const FIXTURES: Fixture[] = IDS.map(readFixture);
const ANSWERS = Object.assign({}, ...FIXTURES.map((fixture) => fixture.answers)) as Record<string, unknown>;
const page = { hidden: false, addEventListener() {}, removeEventListener() {} };

const stored = <T>(data: T) => ({ data, observedAt: null, sourceId: 'x', fetchedAt: 1 });
const SNAPSHOT = { bikes: stored([]), traffic: stored([]), flow: stored([]), air: stored([]), parking: stored([]), weather: stored({}) } as unknown as Snapshot;

function start() {
  const requests: string[] = [];
  const fetch: Fetch = async (url) => {
    requests.push(url);
    return Response.json(ANSWERS[url]);
  };
  const city = createCity({ fetch, store: memoryStore(), loadSnapshot: async () => SNAPSHOT });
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
