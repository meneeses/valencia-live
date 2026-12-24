import { describe, expect, it } from 'vitest';
import type { AirLevel, AirReading, BikeStation, TrafficSegment, TrafficState } from '../../src/domain/model.ts';
import { summarise } from '../../src/domain/summary.ts';
import { tidyName } from '../../src/domain/text.ts';
import { ZONES, zoneOf } from '../../src/domain/zones.ts';

const zone = (name: string) => ZONES.find((z) => z.name === name)!;
const stations = (zoneName: string, count: number, bikes: number, freeDocks: number): BikeStation[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${zoneName}${i}`, name: '', lon: zone(zoneName).lon, lat: zone(zoneName).lat, bikes, freeDocks }));
const segments = (counts: Partial<Record<TrafficState, number>>): TrafficSegment[] =>
  Object.entries(counts).flatMap(([state, count]) =>
    Array.from({ length: count }, (_, i) => ({ id: state + i, name: '', state: state as TrafficState })),
  );
const air = (...levels: AirLevel[]): AirReading[] =>
  levels.map((level, i) => ({ id: String(i), name: '', lon: 0, lat: 0, level, method: 'measured', no2: null, pm10: null, pm25: null, o3: null }));

describe('summarise', () => {
  it('names the neighbourhood that is running out of bikes', () => {
    const bikes = [...stations('Russafa', 5, 1, 19), ...stations('Benimaclet', 5, 10, 10)];
    expect(summarise({ bikes }).bikes).toEqual({ kind: 'scarce', zone: 'Russafa', total: 55 });
  });

  it('distinguishes low from scarce, and says fine when nowhere is low', () => {
    expect(summarise({ bikes: stations('Russafa', 5, 4, 16) }).bikes).toMatchObject({ kind: 'low', zone: 'Russafa' });
    expect(summarise({ bikes: stations('Russafa', 5, 10, 10) }).bikes).toMatchObject({ kind: 'fine', zone: null });
  });

  it('does not judge a neighbourhood by a couple of stations', () => {
    const bikes = [...stations('Russafa', 2, 0, 20), ...stations('Benimaclet', 5, 10, 10)];
    expect(summarise({ bikes }).bikes).toMatchObject({ kind: 'fine' });
  });

  it.each([
    [{ fluid: 98, dense: 2 }, 'flowing'],
    [{ fluid: 92, dense: 8 }, 'busy'],
    [{ fluid: 90, jammed: 10 }, 'heavy'],
    [{ fluid: 90, closed: 10 }, 'flowing'],
  ] as const)('reads %o as %s', (counts, kind) => {
    expect(summarise({ traffic: segments(counts) }).traffic).toMatchObject({ kind });
  });

  it('ignores stretches without data, and says nothing if that is all there is', () => {
    expect(summarise({ traffic: segments({ fluid: 9, unknown: 91 }) }).traffic).toMatchObject({ known: 9 });
    expect(summarise({ traffic: segments({ unknown: 5 }) }).traffic).toBeNull();
  });

  it('is not swayed by one bad air station', () => {
    expect(summarise({ air: air(1, 1, 1, 6) }).air).toEqual({ level: 1 });
    expect(summarise({ air: air(1, 3, 3) }).air).toEqual({ level: 3 });
  });

  it('has nothing to say without data', () => {
    expect(summarise({})).toEqual({ bikes: null, traffic: null, air: null });
  });
});

describe('zoneOf', () => {
  it('finds the nearest zone and gives up far away', () => {
    expect(zoneOf({ lon: -0.3735, lat: 39.4622 })?.name).toBe('Russafa');
    expect(zoneOf({ lon: -0.5, lat: 39.3 })).toBeNull();
  });
});

describe('tidyName', () => {
  it.each([
    ['PLAÇA DEL AJUNTAMENT', 'Plaça del Ajuntament'],
    ['GLORIETA - PAZ', 'Glorieta - Paz'],
    ['Grabador Jordan - Escultor Pastor', 'Grabador Jordan - Escultor Pastor'],
    ['REINA  ', 'Reina'],
    ['Francia', 'Francia'],
  ])('%s -> %s', (raw, tidy) => expect(tidyName(raw)).toBe(tidy));
});
