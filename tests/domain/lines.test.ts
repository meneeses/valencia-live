import { describe, expect, it } from 'vitest';
import { board, everyMinutes, linesNear, isMetrobus, linesOf, liveArrivals, nextAtStops, onTheLine, passingsAt, placeOn, stopsOf, stretch, townsOf } from '../../src/domain/lines.ts';
import { BusFleet } from '../../src/domain/fleet.ts';
import type { Network, Timetable } from '../../src/domain/timetable.ts';
import { lengthOf, pointOn } from '../../src/domain/track.ts';
import type { Fix, Vehicle } from '../../src/domain/transit.ts';
import { network, readTimetable } from '../helpers.ts';

/** Out along one side of a street and back along the other: 1 km each way, a bus every ten minutes. */
const street: Network = {
  lines: { 'bus-1': { name: '1', mode: 'bus', color: '#c8102e' }, 'bus-N1': { name: 'N1', mode: 'bus', color: '#22345f' } },
  tracks: {
    'bus-1.0': { line: 'bus-1', loop: true, points: [0, 0, 1000, 0, 1000, 20, 0, 20, 0, 0], stops: [['a', 'Port', 0], ['b', 'Market', 500], ['c', 'Beach', 1000], ['d', 'Beach', 1020], ['e', 'Market', 1520], ['f', 'Port', 2020]] },
    'bus-N1.0': { line: 'bus-N1', loop: true, points: [0, 0, 1000, 0, 0, 0], stops: [['b', 'Market', 500], ['c', 'Beach', 1000]] },
  },
  stations: {},
};
const table: Timetable = {
  source: 'test',
  from: '20261201',
  to: '20261231',
  patterns: [
    { track: 'bus-1.0', headsign: 'Beach', stops: [0, 1, 2], times: [0, 0, 120, 120, 240, 240] },
    { track: 'bus-1.0', headsign: 'Port', stops: [3, 4, 5], times: [0, 0, 120, 120, 240, 240] },
    { track: 'bus-1.0', headsign: 'Market', stops: [0, 1], times: [0, 0, 120, 120] },
  ],
  services: [[...Array.from({ length: 60 }, (_, i): [number, number] => [0, 8 * 3600 + i * 600]), ...Array.from({ length: 60 }, (_, i): [number, number] => [1, 8 * 3600 + 300 + i * 600]), [2, 24.5 * 3600]]],
  days: { 20261223: [0], 20261224: [0] },
};
const at = (time: string) => Date.parse(`2026-12-24T${time}:00+01:00`);
const [line, night] = linesOf([table], street);
const [out, back] = line!.directions;

const live = (distance: number, now: number, speed: number | null = 4): Vehicle => ({
  id: `seen-${distance}`, mode: 'bus', basis: 'live', lineId: 'bus-1', line: '1', destination: null, nextStop: null, nextStopAt: null, delayMin: null,
  motion: { kind: 'fix', lon: 0, lat: 0, at: now, track: { id: 'bus-1.0', distance }, speed, until: null } satisfies Fix,
});

describe('lines', () => {
  it('have two directions, and a run that turns back early belongs to one of them', () => {
    expect(line!.directions.map(({ towards, also }) => [towards, also])).toEqual([['Beach', ['Market']], ['Port', []]]);
    expect(out!.stops).toEqual([0, 1, 2]);
  });

  it('include those without a timetable, and say so', () => {
    expect(night).toMatchObject({ id: 'bus-N1', unscheduled: true });
    expect(nextAtStops(night!, night!.directions[0]!, street, at('10:00'))).toEqual([null, null]);
    expect(everyMinutes(night!, night!.directions[0]!, street, at('10:00'))).toBeNull();
  });

  it('pass a stop when the timetable says, and never "leave" the last one', () => {
    const times = passingsAt(line!, out!, street, 'b', at('10:00'), at('10:30')).map(({ at: time }) => new Date(time).toISOString().slice(11, 16));
    expect(times).toEqual(['09:02', '09:12', '09:22']);
    expect(passingsAt(line!, out!, street, 'c', at('10:00'), at('10:30'))).toEqual([]);
  });

  it('go on after midnight on the service of the day before', () => {
    const [last] = passingsAt(line!, out!, street, 'a', at('00:05'), at('01:00'));
    expect(last).toEqual({ at: at('00:30'), towards: 'Market' });
  });

  it('have no times on days that nobody has published', () => {
    const later = Date.parse('2027-02-01T10:00:00+01:00');
    expect(passingsAt(line!, out!, street, 'b', later, later + 3_600_000)).toEqual([]);
    expect(onTheLine(line!, street, [], later)).toEqual([]);
  });

  it('know how often they run and the next time at each stop', () => {
    expect(everyMinutes(line!, out!, street, at('12:00'))).toBe(10);
    expect(nextAtStops(line!, back!, street, at('10:00'))).toEqual([at('10:05'), at('10:07'), at('10:09')]);
  });
});

describe('what is on a line', () => {
  it('is what the timetable expects, except next to a bus that reports', () => {
    const now = at('10:01');
    const expected = onTheLine(line!, street, [], now);
    expect(expected.map(({ basis }) => basis)).toEqual(['timetable']);
    expect(placeOn(out!, street, expected[0]!, now)).toBe(1);
    expect(placeOn(back!, street, expected[0]!, now)).toBeNull();
    expect(onTheLine(line!, street, [live(300, now)], now).map(({ id }) => id)).toEqual(['seen-300']);
  });

  it('does not say which way a bus goes from a single position', () => {
    const now = at('10:01');
    expect(placeOn(out!, street, live(300, now, null), now)).toBeNull();
    expect(liveArrivals(line!, out!, street, [live(300, now, null)], 1, now)).toEqual([]);
  });

  it('reaches a stop at the pace of the timetable', () => {
    const now = at('10:01');
    const [bus] = liveArrivals(line!, out!, street, [live(250, now), live(700, now), live(1200, now)], 1, now);
    expect(bus).toMatchObject({ at: now + 60_000, stopsAway: 1 });
    expect(liveArrivals(line!, out!, street, [live(700, now)], 1, now)).toEqual([]);
  });

  it('counts a bus that is seen once, not again as an expected one', () => {
    const now = at('10:01');
    const coming = board([line!], street, 'b', [live(250, now)], now, 15 * 60_000);
    expect(coming.map(({ at: time, live: seen }) => [Math.round((time - now) / 60_000), seen])).toEqual([[1, true], [11, false]]);
  });
});

describe('the real lines', () => {
  const lines = linesOf([readTimetable('bus'), readTimetable('metrobus'), readTimetable('metro'), readTimetable('trains')], network);

  it('all have a direction with stops in order along their track', () => {
    expect(lines.length).toBeGreaterThan(140);
    for (const { id, directions } of lines) {
      expect(directions.length, id).toBeGreaterThan(0);
      for (const { track, stops } of directions) {
        const metres = stops.map((stop) => network.tracks[track]!.stops[stop]![2]);
        expect(metres.every((value, i) => i === 0 || value >= metres[i - 1]!), `${id} ${track}`).toBe(true);
      }
    }
  });

  it('stop where their road is: each stop lies on the drawn track', () => {
    for (const [id, track] of Object.entries(network.tracks)) {
      if (!/^(metro)?bus-.*\.0$/.test(id)) continue;
      for (const [stop, , metres] of track.stops) {
        const known = stopsOf(network).find((one) => one.bus && one.id === stop)!;
        const { x, z } = pointOn(track, metres);
        // Both directions share a stop now and then, and a line passes it on its own side.
        expect(Math.hypot(known.x - x, known.z - z), `${id} ${stop}`).toBeLessThan(90);
      }
    }
  });

  it('are found from a place: the hospital has its buses', () => {
    const hospital = stopsOf(network).find(({ name }) => name.includes('Hospital La Fe'))!;
    const near = linesNear(network, hospital, 400);
    expect(near.map(({ line: id }) => id)).toEqual(expect.arrayContaining(['bus-99', 'bus-64']));
    expect(near.every(({ metres }, i) => i === 0 || metres >= near[i - 1]!.metres)).toBe(true);
  });

  it('reach the towns around the city, under numbers of their own', () => {
    const towns = { Catarroja: '180', Sagunt: '115', Paterna: '140B', Torrent: '170B', Silla: '182' };
    for (const [town, name] of Object.entries(towns)) {
      const line = lines.find(({ id }) => id === `metrobus-${name}`)!;
      expect(line.directions.some(({ track, stops }) => stops.length > 5 && lengthOf(network.tracks[track]!) > 5_000), town).toBe(true);
    }
    const city = new Set(stopsOf(network).filter(({ lines: own }) => own.some((id) => id.startsWith('bus-'))).map(({ id }) => id));
    expect(stopsOf(network).filter(({ lines: own, id }) => own.some(isMetrobus) && city.has(id))).toEqual([]);
  });

  it('are found by the name of a town, which no stop carries', () => {
    const through = (town: string) => lines.filter((line) => townsOf(line, network).includes(town)).map(({ id }) => id);
    expect(through('Catarroja')).toEqual(expect.arrayContaining(['metrobus-180', 'metrobus-181', 'commuter-C1', 'commuter-C2']));
    expect(through('Port de Sagunt')).toEqual(expect.arrayContaining(['metrobus-115', 'metrobus-116A']));
    expect(through('Catarroja')).not.toContain('metrobus-115');
  });

  it('know when their own company stops publishing, before the rest of the file', () => {
    const two: Timetable = {
      ...readTimetable('metrobus'),
      from: '20270101',
      to: '20270131',
      patterns: ['metrobus-180.0', 'metrobus-115.0'].map((track) => ({ track, headsign: '', stops: [0, 1], times: [0, 0, 60, 60] })),
      services: [[[0, 36_000]], [[1, 36_000]]],
      days: { '20270104': [0, 1], '20270129': [1] },
    };
    expect(Object.fromEntries(linesOf([two], network).filter(({ unscheduled }) => !unscheduled).map(({ id, table: { to } }) => [id, to]))).toEqual({ 'metrobus-115': '20270131', 'metrobus-180': '20270104' });
  });

  it('tell the two ways of a ring road apart by the way the bus moves', () => {
    const track = network.tracks['bus-C2.1']!;
    const report = (metres: number, seconds: number) => ({ line: 'C2', journey: 'A - B', lon: 0, lat: 0, ...pointOn(track, metres), at: seconds * 1000 });
    const fleet = new BusFleet(network);
    fleet.update([report(3000, 0)]);
    const [bus] = fleet.update([report(3160, 20)]);
    expect((bus!.motion as Fix).track!.id).toBe('bus-C2.1');
  });
});

describe('stretch', () => {
  it('is the part of a track between two places', () => {
    expect(stretch(street.tracks['bus-1.0']!, 500, 1510)).toEqual([500, 0, 1000, 0, 1000, 20, 510, 20]);
  });
});
