import { describe, expect, it } from 'vitest';
import { departuresFrom, fromMadridClock, isPublished, nextOnRun, runsAt, type Network, type Timetable } from '../../src/domain/timetable.ts';
import { distanceAt, type Run } from '../../src/domain/transit.ts';
import { network, readTimetable } from '../helpers.ts';

const at = (text: string) => fromMadridClock(text);
const small: Network = {
  lines: { m: { name: '3', mode: 'metro', color: '#dd052c' } },
  tracks: { t: { line: 'm', points: [0, 0, 2000, 0], stops: [['a', 'One', 0], ['b', 'Two', 1000], ['c', 'Three', 2000]] } },
  stations: {},
};
/** One run at 23:50 on working days, one at 24:30 on the same service day, one on Christmas Day. */
const table: Timetable = {
  source: 'test',
  from: '20261223',
  to: '20261225',
  patterns: [{ track: 't', headsign: 'Three', stops: [0, 1, 2], times: [0, 0, 100, 130, 230, 230] }],
  services: [[[0, 85_800], [0, 88_200]], [[0, 36_000]]],
  days: { 20261223: [0], 20261224: [0], 20261225: [1] },
};
const running = (now: number, window = 0) => runsAt(table, small, now, window);
const placeOf = (vehicle: { motion: unknown }, now: number) => distanceAt(vehicle.motion as Run, now);

describe('the clock in Valencia', () => {
  it('is an hour ahead in winter and two in summer', () => {
    expect(at('2026-12-23T18:06:43')).toBe(Date.UTC(2026, 11, 23, 17, 6, 43));
    expect(at('2026-07-01T09:00:00')).toBe(Date.UTC(2026, 6, 1, 7));
  });
});

describe('runsAt', () => {
  it('places a train between its stops, and still while it stands at one', () => {
    const [train] = running(at('2026-12-23T23:50:50'));
    expect(placeOf(train!, at('2026-12-23T23:50:50'))).toBeCloseTo(500, 0);
    expect(placeOf(train!, at('2026-12-23T23:51:50'))).toBe(1000);
    expect(train).toMatchObject({ basis: 'timetable', mode: 'metro', line: '3', destination: 'Three', delayMin: null });
  });

  it('finds the train of 24:30 after midnight, in the service of the day before', () => {
    const now = at('2026-12-24T00:31:00');
    const [train, ...others] = running(now);
    expect(others).toEqual([]);
    expect(placeOf(train!, now)).toBeGreaterThan(400);
  });

  it('follows the holiday service on a holiday', () => {
    expect(running(at('2026-12-25T10:01:00'))).toHaveLength(1);
    expect(running(at('2026-12-25T23:51:00'))).toHaveLength(0);
    // The night after Christmas Eve still belongs to Christmas Eve.
    expect(running(at('2026-12-25T00:31:00'))).toHaveLength(1);
  });

  it('includes the trains about to leave, which are not drawn before their time', () => {
    const now = at('2026-12-23T23:49:00');
    const [train] = running(now, 120_000);
    expect(placeOf(train!, now)).toBeNull();
  });

  it('knows when the published timetable has run out', () => {
    expect(isPublished(table, at('2026-12-25T23:00:00'))).toBe(true);
    expect(isPublished(table, at('2026-12-26T00:30:00'))).toBe(false);
    expect(running(at('2026-12-27T10:01:00'))).toEqual([]);
  });

  it('names the next stop', () => {
    const [train] = running(at('2026-12-23T23:50:50'));
    expect(nextOnRun(train!.motion as Run, small, at('2026-12-23T23:50:50'))).toMatchObject({ name: 'Two' });
  });
});

describe('the timetables that ship with the app', () => {
  it.each(['metro', 'trains'] as const)('%s: every run moves forward along a track that exists', (name) => {
    const timetable: Timetable = readTimetable(name);
    expect(Object.keys(timetable.days).length).toBeGreaterThan(20);
    for (const { track, stops, times } of timetable.patterns) {
      const places = stops.map((stop) => network.tracks[track]!.stops[stop]![2]);
      expect(places.every((place, i) => i === 0 || place > places[i - 1]!)).toBe(true);
      expect(times.every((time, i) => i === 0 || time >= times[i - 1]!)).toBe(true);
    }
  });
});

describe('departuresFrom', () => {
  const one = { stop: 'One', x: 0, z: 0 };
  const lines = (station: typeof one, when: string) => departuresFrom(table, small, station, at(when)).map(({ destination, at: time }) => [destination, time]);

  it('lists what leaves in the next two hours, over midnight too', () => {
    expect(lines(one, '2026-12-23T23:00:00')).toEqual([['Three', at('2026-12-23T23:50:00')], ['Three', at('2026-12-24T00:30:00')]]);
  });

  it('counts from when the train leaves, not from when it arrives', () => {
    expect(lines({ stop: 'Two', x: 1000, z: 0 }, '2026-12-23T23:52:00')).toHaveLength(2);
    expect(lines({ stop: 'Two', x: 1000, z: 0 }, '2026-12-23T23:52:20')).toHaveLength(1);
  });

  it('leaves out trains that end there, other places with that name, and days without a timetable', () => {
    expect(lines({ stop: 'Three', x: 2000, z: 0 }, '2026-12-23T23:00:00')).toEqual([]);
    expect(lines({ stop: 'One', x: 9000, z: 0 }, '2026-12-23T23:00:00')).toEqual([]);
    expect(lines(one, '2027-03-01T10:00:00')).toEqual([]);
  });
});
