import { describe, expect, it } from 'vitest';
import network from '../../src/data/tracks.json';
import { stationsOf, type Network } from '../../src/domain/timetable.ts';

describe('stationsOf', () => {
  const stations = stationsOf(network as unknown as Network);

  it('lists each rail station once, with a place', () => {
    expect(new Set(stations.map(({ name }) => name)).size).toBe(stations.length);
    expect(stations.length).toBeGreaterThan(100);
    for (const { x, z } of stations) expect(Number.isFinite(x + z)).toBe(true);
  });

  it('tells a tram stop from the station of a town with the same name', () => {
    expect(stations.filter(({ name }) => name.startsWith('Sagunt'))).toHaveLength(2);
  });
});
