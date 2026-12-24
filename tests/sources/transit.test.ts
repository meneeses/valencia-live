import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fix } from '../../src/domain/transit.ts';
import { createHttp } from '../../src/resilience/http.ts';
import type { SourceAdapter } from '../../src/resilience/source.ts';
import { busesFromEmt } from '../../src/sources/buses-emt.ts';
import { metroFromTimetable } from '../../src/sources/timetables.ts';
import { longDistanceFromRenfe, trainsFromGtfs, trainsFromRenfe } from '../../src/sources/trains-renfe.ts';
import { noticesFromRenfe } from '../../src/sources/notices-renfe.ts';
import { warningsFromAemet } from '../../src/sources/warnings-aemet.ts';
import { loadNetwork, onDay, readFixture, readTimetable, replay, workingDay, type Fixture } from '../helpers.ts';

const API = '/api/live';
const load = <T>(adapter: SourceAdapter<T>, fixture: Fixture) => adapter.load(createHttp(replay(fixture), 1_000));
const only = (fixture: Fixture) => Object.values(fixture.answers)[0];
const atCapture = (name: string) => {
  const fixture = readFixture(name);
  vi.setSystemTime(fixture.capturedAt);
  return fixture;
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('buses-emt', () => {
  it('turns one answer into buses on their lines', async () => {
    const fixture = atCapture('buses-emt');
    const { data, observedAt } = await load(busesFromEmt(loadNetwork), fixture);
    expect(data).toHaveLength(only(fixture).features.length);
    expect(Date.now() - observedAt!).toBeLessThan(120_000);
    expect(data.every((bus) => bus.basis === 'live' && bus.mode === 'bus')).toBe(true);
    // Nearly all of them stand on the route that the city publishes for their line.
    const placed = data.filter((bus) => (bus.motion as Fix).track !== null);
    expect(placed.length / data.length).toBeGreaterThan(0.7);
  });

  it('drops the buses that stopped reporting', async () => {
    const fixture = atCapture('buses-emt');
    const { features } = only(fixture);
    features[0].attributes.fecha -= 20 * 60_000;
    expect((await load(busesFromEmt(loadNetwork), fixture)).data).toHaveLength(features.length - 1);
  });

  it('is down when every position is old, whatever the status says', async () => {
    const fixture = atCapture('buses-emt');
    vi.setSystemTime(Date.now() + 3_600_000);
    await expect(load(busesFromEmt(loadNetwork), fixture)).rejects.toMatchObject({ kind: 'outdated' });
  });

  it('accepts that no bus runs at four in the morning', async () => {
    const fixture = atCapture('buses-emt');
    only(fixture).features = [];
    expect(await load(busesFromEmt(loadNetwork), fixture)).toEqual({ observedAt: null, data: [] });
  });
});

describe('trains', () => {
  it('reads delays and stations from the live map', async () => {
    const fixture = atCapture('trains-renfe');
    const { data } = await load(trainsFromRenfe(API, loadNetwork), fixture);
    const train = data.find((t) => t.id === 'C2-24077')!;
    expect(train).toMatchObject({ line: 'C2', delayMin: 0, nextStop: 'Alfafar-Benetússer', destination: 'Moixent', basis: 'live' });
    expect(train.motion).toMatchObject({ kind: 'fix', track: { id: 'commuter-C2.out' } });
  });

  it('says that the delay is unknown with the open feed', async () => {
    const { data } = await load(trainsFromGtfs(API, loadNetwork), atCapture('trains-gtfs'));
    expect(data.length).toBeGreaterThan(3);
    expect(data.every((train) => train.delayMin === null && /^C\d$/.test(train.line))).toBe(true);
  });

  it('uses the same id in both feeds, so a train does not jump when one takes over', async () => {
    const fromMap = await load(trainsFromRenfe(API, loadNetwork), atCapture('trains-renfe'));
    const fromFeed = await load(trainsFromGtfs(API, loadNetwork), atCapture('trains-gtfs'));
    const ids = new Set(fromFeed.data.map((train) => train.id));
    expect(fromMap.data.some((train) => ids.has(train.id))).toBe(true);
  });

  it('refuses a live map that stopped hours ago', async () => {
    const fixture = atCapture('trains-renfe');
    vi.setSystemTime(Date.now() + 3 * 3_600_000);
    await expect(load(trainsFromRenfe(API, loadNetwork), fixture)).rejects.toMatchObject({ kind: 'outdated' });
  });

  it('places long-distance trains and forgets the silent ones', async () => {
    const fixture = atCapture('longDistance-renfe');
    const { data } = await load(longDistanceFromRenfe(API, loadNetwork), fixture);
    expect(data.find((train) => train.id === 'LD-05181')).toMatchObject({ line: '5181', delayMin: -1, destination: 'Madrid Chamartín' });
    vi.setSystemTime(Date.now() + 3_600_000);
    expect((await load(longDistanceFromRenfe(API, loadNetwork), fixture)).data).toEqual([]);
  });
});

describe('metro-timetable', () => {
  const metro = readTimetable('metro');
  const fixture: Fixture = { capturedAt: '', answers: { '/transit/metro.json': metro } };

  it('fills the lines on a working afternoon and empties them at night', async () => {
    vi.setSystemTime(onDay(workingDay(metro), '18:00'));
    const { data } = await load(metroFromTimetable('/transit/metro.json', loadNetwork), fixture);
    expect(data.length).toBeGreaterThan(35);
    expect(data.every((train) => train.basis === 'timetable')).toBe(true);
    vi.setSystemTime(onDay(workingDay(metro), '04:00'));
    expect((await load(metroFromTimetable('/transit/metro.json', loadNetwork), fixture)).data).toEqual([]);
  });

  it('fails with a reason once the published period is over', async () => {
    vi.setSystemTime(onDay(`${metro.to.slice(0, 4)}-${metro.to.slice(4, 6)}-${metro.to.slice(6)}`, '10:00') + 2 * 86_400_000);
    await expect(load(metroFromTimetable('/transit/metro.json', loadNetwork), fixture)).rejects.toMatchObject({ kind: 'expired' });
  });
});

describe('notices-renfe', () => {
  it('ties each notice to lines and to stations by name', async () => {
    const { data, observedAt } = await load(noticesFromRenfe(API, loadNetwork), atCapture('notices-renfe'));
    const { stations } = await loadNetwork();
    expect(data.length).toBeGreaterThan(0);
    expect(observedAt).toBeGreaterThan(Date.parse('2026-12-01'));
    for (const { lines, stops, es } of data) {
      expect(lines.length + stops.length).toBeGreaterThan(0);
      expect(lines.every((line) => /^C\d$/.test(line))).toBe(true);
      expect(stops.every((stop) => Object.values(stations).includes(stop))).toBe(true);
      expect(es.length).toBeGreaterThan(10);
    }
  });

  it('leaves out what has not begun or is over', async () => {
    vi.setSystemTime('2026-12-24T10:00:00Z');
    const now = Date.now() / 1000;
    const notice = (id: string, start: number | null, end: number | null) => ({ id, lines: ['C1'], stops: [], es: 'Obras', va: null, start: start && String(start), end: end && String(end) });
    const answers = { '/api/live?feed=notices': { at: null, notices: [notice('on', now - 60, null), notice('later', now + 60, null), notice('over', now - 99, now - 9), notice('always', null, null)] } };
    const { data } = await load(noticesFromRenfe(API, loadNetwork), { capturedAt: '', answers });
    expect(data.map(({ id }) => id)).toEqual(['on', 'always']);
  });
});

describe('warnings-aemet', () => {
  const fixture = (): Fixture => ({
    capturedAt: '',
    answers: {
      '/api/live?feed=warnings': {
        at: '2026-12-22T22:50:01+00:00',
        warnings: [
          { title: 'Aviso. Nivel naranja. Lluvias. Litoral sur de Valencia', description: 'Aviso de lluvias de nivel naranja de 18:00 22-12-2026 CET (UTC+1) a 23:59 22-12-2026 CET (UTC+1).' },
          { title: 'Something else entirely', description: '' },
        ],
      },
    },
  });

  it('keeps level, place and period in the words of the agency', async () => {
    vi.setSystemTime('2026-12-22T20:00:00Z');
    const { data } = await load(warningsFromAemet(API), fixture());
    expect(data).toEqual([
      { level: 'orange', phenomenon: 'Lluvias', zone: 'Litoral sur de Valencia', from: Date.UTC(2026, 11, 22, 17), to: Date.UTC(2026, 11, 22, 22, 59) },
    ]);
  });

  it('forgets a warning when its time is over', async () => {
    vi.setSystemTime('2026-12-23T08:00:00Z');
    expect((await load(warningsFromAemet(API), fixture())).data).toEqual([]);
  });
});
