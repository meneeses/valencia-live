import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourceAdapter } from '../../src/resilience/source.ts';
import { createHttp } from '../../src/resilience/http.ts';
import { airFromCity } from '../../src/sources/air-city.ts';
import { bikesFromCitybikes, parseTimestamp } from '../../src/sources/bikes-citybikes.ts';
import { bikesFromJcdecaux } from '../../src/sources/bikes-jcdecaux.ts';
import { flowFromCity } from '../../src/sources/flow-city.ts';
import { airFromOpenMeteo, levelFromEuropeanIndex, weatherFromOpenMeteo } from '../../src/sources/open-meteo.ts';
import { parkingFromCity } from '../../src/sources/parking-city.ts';
import { trafficFromCity } from '../../src/sources/traffic-city.ts';
import { meanDirection, median, weatherFromCity } from '../../src/sources/weather-city.ts';
import { readFixture, replay, type Fixture } from '../helpers.ts';

const load = <T>(adapter: SourceAdapter<T>, fixture: Fixture) => adapter.load(createHttp(replay(fixture), 1_000));
const answerOf = (fixture: Fixture, urlPart = '') =>
  fixture.answers[Object.keys(fixture.answers).find((url) => url.includes(urlPart))!];

const ADAPTERS = {
  'bikes-jcdecaux': bikesFromJcdecaux,
  'bikes-citybikes': bikesFromCitybikes,
  'traffic-city': trafficFromCity,
  'flow-city': flowFromCity,
  'air-city': airFromCity,
  'air-open-meteo': airFromOpenMeteo,
  'weather-city': weatherFromCity,
  'weather-open-meteo': weatherFromOpenMeteo,
  'parking-city': parkingFromCity,
} satisfies Record<string, () => SourceAdapter<unknown>>;

const at = (fixture: Fixture) => vi.setSystemTime(fixture.capturedAt);

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));

describe.each(Object.entries(ADAPTERS))('%s', (id, create) => {
  it('normalises the recorded answer', async () => {
    const fixture = readFixture(id);
    at(fixture);
    const { data, observedAt } = await load<unknown>(create(), fixture);
    expect(Array.isArray(data) ? data.length : 1).toBeGreaterThan(0);
    if (observedAt !== null) {
      const ageMs = Date.now() - observedAt;
      expect(ageMs).toBeGreaterThan(-60_000);
      expect(ageMs).toBeLessThan(3 * 3_600_000);
    }
  });

  it('rejects an answer in another shape', async () => {
    const http = createHttp(async () => Response.json({ error: { code: 500, message: 'Service not started' } }), 1_000);
    await expect(create().load(http)).rejects.toMatchObject({ kind: 'schema' });
  });
});

describe('Valenbisi', () => {
  it('joins the two GBFS halves into stations', async () => {
    const { data } = await load(bikesFromJcdecaux(), readFixture('bikes-jcdecaux'));
    expect(data[0]).toEqual({
      id: '1',
      name: 'C/Guillem de Castro esquina con C/Na Jordana',
      lon: -0.38302,
      lat: 39.48001,
      bikes: expect.any(Number),
      freeDocks: expect.any(Number),
    });
  });

  it('leaves out stations that are not renting', async () => {
    const fixture = readFixture('bikes-jcdecaux');
    answerOf(fixture, 'station_status').data.stations[0].is_renting = false;
    const { data } = await load(bikesFromJcdecaux(), fixture);
    expect(data.find((station) => station.id === '1')).toBeUndefined();
  });

  it('downloads the station list once, not on every poll', async () => {
    const fixture = readFixture('bikes-jcdecaux');
    const fetch = vi.fn(replay(fixture));
    const adapter = bikesFromJcdecaux();
    const http = createHttp(fetch, 1_000);
    await adapter.load(http);
    await adapter.load(http);
    expect(fetch.mock.calls.map(([url]) => url.split('/').at(-1))).toEqual([
      'station_information.json',
      'station_status.json',
      'station_status.json',
    ]);
  });

  it('gives a station the same id in both sources', async () => {
    const fromCitybikes = await load(bikesFromCitybikes(), readFixture('bikes-citybikes'));
    const answer = answerOf(readFixture('bikes-citybikes')).network.stations[0];
    expect(fromCitybikes.data[0]!.id).toBe(answer.extra.uid);
    expect(fromCitybikes.data[0]!.id).toMatch(/^\d+$/);
  });

  it('reads the malformed CityBikes timestamps', () => {
    expect(parseTimestamp('2026-12-23T15:43:11.087+00:00Z')).toBe(Date.parse('2026-12-23T15:43:11.087Z'));
  });
});

describe('Traffic', () => {
  const row = (idtramo: number, estado: number | null) => ({ attributes: { idtramo, denominacion: 'COLÓN', estado } });
  const withRows = (...rows: unknown[]) => {
    const fixture = readFixture('traffic-city');
    answerOf(fixture).features = rows;
    return fixture;
  };

  it('maps every code in the legend, underpasses included, and null to unknown', async () => {
    const codes = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, null];
    const { data } = await load(trafficFromCity(), withRows(...codes.map((code, id) => row(id, code))));
    const five = ['fluid', 'dense', 'jammed', 'closed', 'unknown'];
    expect(data.map((segment) => segment.state)).toEqual([...five, ...five, 'unknown']);
  });

  it('keeps the worst state of a stretch that appears twice', async () => {
    const { data } = await load(trafficFromCity(), withRows(row(7, 0), row(7, 2), row(7, null)));
    expect(data).toEqual([{ id: '7', name: 'Colón', state: 'jammed' }]);
  });

  it('refuses a code that is not in the legend', async () => {
    await expect(load(trafficFromCity(), withRows(row(1, 12)))).rejects.toMatchObject({ kind: 'schema' });
  });

  it('refuses an empty layer, which is how a dead one answers', async () => {
    await expect(load(trafficFromCity(), withRows())).rejects.toMatchObject({ message: expect.stringContaining('empty') });
  });

  it('drops counters that are silent, broken or stuck in the past', async () => {
    const fixture = readFixture('flow-city');
    at(fixture);
    const now = Date.now();
    const counter = (idpm: number, ih: number | null, fecha_actualizacion: number | null) => ({ attributes: { idpm, ih, fecha_actualizacion } });
    answerOf(fixture).features = [
      counter(1, 1200, now - 60_000),
      counter(2, null, now),
      counter(3, -1, now),
      counter(4, 300, now - 5 * 86_400_000),
      counter(5, 300, null),
    ];
    const { data, observedAt } = await load(flowFromCity(), fixture);
    expect(data).toEqual([{ id: '1', vehiclesPerHour: 1200 }]);
    expect(observedAt).toBe(now - 60_000);
  });
});

describe('Air', () => {
  it('refuses readings that stopped hours ago', async () => {
    const fixture = readFixture('air-city');
    vi.setSystemTime(Date.parse(fixture.capturedAt) + 24 * 3_600_000);
    await expect(load(airFromCity(), fixture)).rejects.toMatchObject({ kind: 'outdated' });
  });

  it('keeps the city label as a level and says it was measured', async () => {
    const fixture = readFixture('air-city');
    at(fixture);
    const rows = answerOf(fixture).features;
    rows[0].properties.calidad_am = 'Muy Desfavorable';
    const { data } = await load(airFromCity(), fixture);
    expect(data[0]).toMatchObject({ level: 5, method: 'measured' });
  });

  it.each([
    [0, 1],
    [20, 1],
    [21, 2],
    [60, 3],
    [81, 5],
    [250, 6],
  ])('reads a European index of %i as level %i', (index, level) => {
    expect(levelFromEuropeanIndex(index)).toBe(level);
  });

  it('marks the model as a model', async () => {
    const { data } = await load(airFromOpenMeteo(), readFixture('air-open-meteo'));
    expect(data).toHaveLength(1);
    expect(data[0]!.method).toBe('modelled');
  });
});

describe('Weather', () => {
  it('summarises the stations in km/h', async () => {
    const fixture = readFixture('weather-city');
    at(fixture);
    for (const { properties } of answerOf(fixture).features) properties.viento_vel = 10;
    const { data } = await load(weatherFromCity(), fixture);
    expect(data.windKmh).toBe(36);
    expect(data.temperatureC).toBeGreaterThan(-20);
  });

  it('takes medians and averages directions as vectors', () => {
    expect(median([3, 1, 90])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    const mean = meanDirection([
      { from: 350, speed: 5 },
      { from: 10, speed: 5 },
    ]);
    expect(Math.min(mean, 360 - mean)).toBeLessThan(0.001);
  });
});

describe('Parking', () => {
  it('ignores car parks with a plausible number and an ancient date', async () => {
    const fixture = readFixture('parking-city');
    at(fixture);
    const rows = answerOf(fixture).features;
    const { data } = await load(parkingFromCity(), fixture);
    expect(data.length).toBeGreaterThan(0);
    expect(data.length).toBeLessThan(rows.length);

    const kept = rows.find((r: any) => String(r.properties.objectid) === data[0]!.id);
    kept.properties.ultima_mod -= 240 * 86_400_000;
    const again = await load(parkingFromCity(), fixture);
    expect(again.data).toHaveLength(data.length - 1);
  });
});
