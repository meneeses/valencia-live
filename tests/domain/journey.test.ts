import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { arrivingBy, cycle, groundOf, journeys, meritsOf, onStreets, plan, walkedIn, weave, weaveBefore, type Journey } from '../../src/domain/journey.ts';
import { project } from '../../src/domain/projection.ts';
import type { Network, Timetable } from '../../src/domain/timetable.ts';
import { linesOf, ridesBetween } from '../../src/domain/lines.ts';
import { nearbyStops } from '../../src/domain/nearby.ts';
import { Streets, type StreetIndex, type StreetSquare } from '../../src/domain/streets.ts';
import { network, onDay, readTimetable, workingDay } from '../helpers.ts';

/** Two lines that cross: one goes east, the other north from its middle. */
const cross: Network = {
  lines: { 'bus-1': { name: '1', mode: 'bus', color: '#c8102e' }, 'bus-2': { name: '2', mode: 'bus', color: '#c8102e' } },
  tracks: {
    'bus-1.0': { line: 'bus-1', points: [0, 0, 8000, 0], stops: [['a', 'West', 0], ['b', 'Middle', 4000], ['c', 'East', 8000]] },
    'bus-2.0': { line: 'bus-2', points: [4000, 100, 4000, 8000], stops: [['d', 'Crossing', 0], ['e', 'North', 7900]] },
  },
  stations: {},
};
const table: Timetable = {
  source: 'test', from: '20261201', to: '20261231',
  patterns: [
    { track: 'bus-1.0', headsign: 'East', stops: [0, 1, 2], times: [0, 0, 600, 600, 1200, 1200] },
    { track: 'bus-2.0', headsign: 'North', stops: [0, 1], times: [0, 0, 900, 900] },
  ],
  services: [[[0, 10 * 3600], [0, 10.5 * 3600], [1, 10 * 3600 + 660], [1, 10 * 3600 + 1200]]],
  days: { 20261224: [0] },
};
const ten = Date.parse('2026-12-24T10:00:00+01:00');
const early = ten - 10 * 60_000;
const lines = ({ legs }: Journey) => legs.flatMap((leg) => (leg.kind === 'ride' ? [leg.lineId] : []));

/** Nobody is in two places at once, and every leg starts where the last one ended. */
function expectPossible({ legs, start, end }: Journey) {
  expect(legs[0]!.start).toBe(start);
  expect(legs.at(-1)!.end).toBe(end);
  legs.forEach((leg, i) => {
    expect(leg.end).toBeGreaterThanOrEqual(leg.start);
    if (i > 0) expect(leg.start).toBeGreaterThanOrEqual(legs[i - 1]!.end - 1);
  });
}

describe('plan', () => {
  const web = weave([table], cross, early);

  it('takes one line where one is enough, and leaves home just in time', () => {
    const [best] = plan(web, { x: 0, z: 100 }, { x: 8000, z: 0 }, early);
    expect(lines(best!)).toEqual(['bus-1']);
    expect(best!.end).toBe(ten + 20 * 60_000);
    expect(best!.start).toBe(ten - ((100 * 1.3) / 1.25) * 1000);
    expectPossible(best!);
  });

  it('changes lines, and gives time to walk between the stops', () => {
    const [best] = plan(web, { x: 0, z: 0 }, { x: 4000, z: 8000 }, early);
    expect(lines(best!)).toEqual(['bus-1', 'bus-2']);
    // The one that leaves a minute after the first bus arrives cannot be caught.
    const second = best!.legs.filter(({ kind }) => kind === 'ride')[1]!;
    expect(second.start).toBe(ten + 20 * 60_000);
    expectPossible(best!);
  });

  it('walks when that is quicker than waiting', () => {
    const [best] = journeys(web, { x: 0, z: 0 }, { x: 500, z: 0 }, early);
    expect(best!.legs.map(({ kind }) => kind)).toEqual(['walk']);
  });

  it('finds nothing when nothing runs, instead of making something up', () => {
    const later = Date.parse('2027-03-01T10:00:00+01:00');
    expect(journeys(weave([table], cross, later), { x: 0, z: 0 }, { x: 8000, z: 0 }, later)).toEqual([]);
  });

  it('walks further where no stop is near', () => {
    expect(plan(web, { x: 0, z: -1500 }, { x: 8000, z: 0 }, early)).toEqual([]);
    expect(lines(journeys(web, { x: 0, z: -1500 }, { x: 8000, z: 0 }, ten - 40 * 60_000)[0]!)).toEqual(['bus-1']);
  });
});

describe('through the real city', () => {
  const tables = [readTimetable('bus'), readTimetable('metrobus'), readTimetable('metro'), readTimetable('trains')];
  const day = workingDay(...tables);
  const ten = onDay(day, '10:00');
  const web = weave(tables, network, ten);
  const at = (lon: number, lat: number) => {
    const [x, z] = project(lon, lat);
    return { x, z };
  };
  const centre = at(-0.3763, 39.4699);
  const places = { beach: at(-0.3245, 39.478), airport: at(-0.4746, 39.492), hospital: at(-0.3757, 39.4437), sagunt: at(-0.2716, 39.6765) };

  it.each(Object.entries(places))('reaches the %s, with legs that fit together', (_, to) => {
    const found = journeys(web, centre, to, ten);
    expect(found.length).toBeGreaterThan(0);
    for (const journey of found) {
      expectPossible(journey);
      expect(journey.end - ten).toBeLessThan(2 * 3_600_000);
      for (const leg of journey.legs) if (leg.kind === 'ride') expect(network.tracks[leg.track]!.line).toBe(leg.lineId);
    }
  });

  it.each([['Port de Sagunt', -0.2217, 39.6597, 100], ['Catarroja', -0.4015, 39.4022, 60], ['Paterna', -0.4413, 39.5028, 60], ['Picassent', -0.4583, 39.3626, 80]] as const)('comes from %s to the centre', (_, lon, lat, minutes) => {
    const found = journeys(web, at(lon, lat), centre, ten);
    found.forEach(expectPossible);
    expect(Math.min(...found.map(({ end }) => end)) - ten).toBeLessThan(minutes * 60_000);
  });

  it('goes to the airport by metro', () => {
    expect(lines(journeys(web, centre, places.airport, ten)[0]!).at(-1)).toMatch(/^metro-[35]$/);
  });

  it('does not offer to leave earlier for the same arrival', () => {
    const found = journeys(web, centre, places.beach, ten);
    for (const a of found) for (const b of found) if (a !== b && lines(a).length >= lines(b).length && lines(b).length) expect(b.start > a.start && b.end <= a.end).toBe(false);
  });

  const index = JSON.parse(readFileSync('public/streets/index.json', 'utf8')) as StreetIndex;
  const streets = new Streets(['-1_-1', '-1_0', '0_-1', '0_0'].map((name) => JSON.parse(readFileSync(`public/streets/${name}.json`, 'utf8')) as StreetSquare));
  const ruzafa = at(-0.3727, 39.4617);
  const campus = at(-0.3436, 39.4811);

  it('walks along the streets, and to the doors of the metro', () => {
    const real = weave(tables, network, ten, index.doors);
    const found = journeys(real, ruzafa, campus, ten, 4, groundOf(streets, ruzafa, campus));
    expect(found.length).toBeGreaterThan(0);
    for (const journey of found) {
      expectPossible(journey);
      for (const leg of onStreets(journey, streets).legs) if (leg.kind === 'walk' && leg.metres > 60) expect(leg.path?.points.length).toBeGreaterThan(4);
    }
  });

  it('gets there in time when that is the question, and no earlier than it must', () => {
    const by = onDay(day, '09:00');
    const found = arrivingBy(weaveBefore(tables, network, by), ruzafa, campus, by);
    expect(found.length).toBeGreaterThan(1);
    for (const journey of found) (expectPossible(journey), expect(journey.end).toBeLessThanOrEqual(by));
    expect(found.map(({ start }) => start)).toEqual(found.map(({ start }) => start).toSorted((a, b) => b - a));
    // Whoever leaves later than the best one is late.
    const late = journeys(weave(tables, network, found[0]!.start + 90_000), ruzafa, campus, found[0]!.start + 90_000).filter(({ legs }) => legs.length > 1);
    expect(Math.min(...late.map(({ end }) => end))).toBeGreaterThan(by);
  });

  it('says what each option is good for, and nothing about the others', () => {
    const found = journeys(web, centre, places.beach, ten, 5);
    expect(found.length).toBeGreaterThan(1);
    const merits = meritsOf(found);
    expect(merits.filter((merit) => merit === 'quickest')).toHaveLength(1);
    expect(found[merits.indexOf('quickest')]!.end).toBe(Math.min(...found.map(({ end }) => end)));
    const lazy = merits.indexOf('lessWalking');
    if (lazy >= 0) expect(walkedIn(found[lazy]!)).toBeLessThan(walkedIn(found[merits.indexOf('quickest')]!));
  });

  it('says what leaves around a place, nearest stop first, each line and way once', () => {
    const stops = nearbyStops(linesOf(tables, network), network, [], ruzafa, ten);
    expect(stops.length).toBeGreaterThan(3);
    expect(stops.map(({ metres }) => metres)).toEqual(stops.map(({ metres }) => metres).toSorted((a, b) => a - b));
    const rows = stops.flatMap(({ leaving }) => leaving.map(({ line, direction }) => `${line.id} ${line.directions.indexOf(direction)}`));
    expect(new Set(rows).size).toBe(rows.length);
    for (const { leaving } of stops) for (const { next } of leaving) expect(next[0]!.at).toBeGreaterThanOrEqual(ten);
  });
});

describe('if it is missed', () => {
  it('lists the next ones that go all the way', () => {
    const [line] = linesOf([table], cross).filter(({ id }) => id === 'bus-1');
    expect(ridesBetween(line!, cross, 'a', 'c', ten + 1, ten + 3_600_000)).toEqual([{ at: ten + 30 * 60_000, arrives: ten + 50 * 60_000 }]);
    expect(ridesBetween(line!, cross, 'c', 'a', ten, ten + 3_600_000)).toEqual([]);
  });
});

describe('by bike', () => {
  const dock = (id: string, x: number, bikes: number, freeDocks: number) => ({ id, name: id, x, z: 0, bikes, freeDocks });
  const [from, to] = [{ x: 0, z: 0 }, { x: 4_000, z: 0 }];

  it('takes one where there are some, and leaves it where there is room', () => {
    const trip = cycle([dock('empty', 50, 0, 20), dock('one left', 90, 1, 19), dock('good', 200, 8, 3), dock('full', 3_990, 20, 0), dock('room', 3_800, 5, 9)], from, to, ten)!;
    expectPossible(trip);
    expect(trip.legs[1]).toMatchObject({ kind: 'bike', from: { id: 'good' }, to: { id: 'room' } });
  });

  it('is no option without bikes, without room, or for a short walk', () => {
    expect(cycle([dock('a', 50, 0, 9), dock('b', 3_990, 9, 9)], from, to, ten)).toBeNull();
    expect(cycle([dock('a', 50, 9, 9), dock('b', 3_990, 9, 0)], from, to, ten)).toBeNull();
    expect(cycle([dock('a', 50, 9, 9), dock('b', 600, 9, 9)], from, { x: 620, z: 0 }, ten)).toBeNull();
  });
});
