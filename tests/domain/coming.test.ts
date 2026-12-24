import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createHandler } from '../../api/live.ts';
import { approachOf, callsOf, onItsWay, reportedAt, withReports, type StopReports } from '../../src/domain/coming.ts';
import type { Ride } from '../../src/domain/journey.ts';
import { board, linesOf, onTheLine } from '../../src/domain/lines.ts';
import { unproject } from '../../src/domain/projection.ts';
import { pointOn } from '../../src/domain/track.ts';
import { network, onDay, readTimetable, workingDay } from '../helpers.ts';

const recorded = JSON.parse(readFileSync(new URL('../fixtures/metrobus-stop.json', import.meta.url), 'utf8'));
const at = Date.parse(recorded.capturedAt);
const answer = async (): Promise<StopReports> => (await createHandler(async () => Response.json(recorded.answers), () => at)(new Request('https://example.test/api/live?feed=metrobus&stop=3027'))).json();

const table = readTimetable('metrobus');
const lines = linesOf([table], network);
const line = lines.find(({ id }) => id === 'metrobus-180')!;
const ten = onDay(workingDay(table), '10:00');

/** The first run of the 180 to Valencia after ten that calls at a stop well into its way. */
const direction = line.directions.find(({ towards }) => towards.startsWith('València'))!;
const track = network.tracks[direction.track]!;
const [board8, leave20] = [direction.stops[8]!, direction.stops[20]!];
const pattern = table.patterns[direction.patterns.find((i) => table.patterns[i]!.stops.includes(board8) && table.patterns[i]!.stops.includes(leave20) && table.patterns[i]!.track === direction.track)!]!;
const secondsAt = (stop: number, leaving: 0 | 1) => pattern.times[pattern.stops.indexOf(stop) * 2 + leaving]!;
const boardId = track.stops[board8]![0];
const ride = (start: number): Ride => ({ kind: 'ride', lineId: line.id, track: direction.track, towards: 'València', board: board8, leave: leave20, stops: 12, start, end: start + (secondsAt(leave20, 0) - secondsAt(board8, 1)) * 1000 });

/** A bus some metres before that stop, as the stop would announce it. */
const announce = (metres: number, minutes: number, next: string | null, left: string | null = null, load: 'low' | null = 'low'): StopReports => {
  const { x, z } = pointOn(track, track.stops[board8]![2] - metres);
  const { lon, lat } = unproject(x, z);
  return { at: ten, lines: [{ line: '180', towards: 'València', buses: [{ id: '1', minutes, load, lat, lon, next, left }] }] };
};
const nextFrom = (metres: number) => track.stops.find(([, , place]) => place > track.stops[board8]![2] - metres)![0].slice(1);

describe('what Metrobús says at a stop', () => {
  it('is read from a real answer, each bus on its line and before the stop', async () => {
    const buses = reportedAt(await answer(), 'm3027', network);
    expect(buses.map(({ lineId, at: when, load }) => [lineId, (when - at) / 60_000, load])).toEqual([
      ['metrobus-180', 1, 'low'],
      ['metrobus-186A', 4, null],
      ['metrobus-180', 10, null],
      ['metrobus-186A', 21, 'low'],
    ]);
    // Announced, but nobody knows where it is.
    expect(buses[2]!.vehicle).toBeNull();
    const near = approachOf(buses[0]!.vehicle!, 'm3027', network, at)!;
    expect(near.metres).toBeLessThan(1_500);
    expect(near.stops.at(-1)!.id).toBe('m3027');
  });

  it('puts a bus on the right side of the street, by the stop it goes to next', () => {
    const [bus] = reportedAt(announce(1_500, 6, nextFrom(1_500)), boardId, network);
    const way = approachOf(bus!.vehicle!, boardId, network, ten)!;
    expect(way.metres).toBeGreaterThan(1_400);
    expect(way.metres).toBeLessThan(1_600);
    const drawn = way.points.reduce((sum, _, i, list) => (i % 2 || i === 0 ? sum : sum + Math.hypot(list[i]! - list[i - 2]!, list[i + 1]! - list[i - 1]!)), 0);
    expect(Math.abs(drawn - way.metres)).toBeLessThan(20);
  });

  it('does not take a bus that comes back in an hour for one that is arriving', () => {
    const [bus] = reportedAt(announce(1, 68, null), boardId, network);
    expect(bus!.at).toBe(ten + 68 * 60_000);
    // It is on the other side of the street, with the rest of its round to do first.
    expect(approachOf(bus!.vehicle!, boardId, network, ten)!.stops.length).toBeGreaterThan(10);
  });

  it('shows a bus again only once, and knows 161A as 161', () => {
    const said = announce(500, 0, null);
    said.lines[0]!.buses.push({ ...said.lines[0]!.buses[0]!, minutes: 61 });
    said.lines.push({ line: '161A', towards: 'Quart', buses: [{ id: '2', minutes: 3, load: null, lat: null, lon: null, next: null, left: null }] }, { line: 'X', towards: '', buses: [{ id: '3', minutes: 1, load: null, lat: null, lon: null, next: null, left: null }] });
    expect(reportedAt(said, boardId, network).map(({ lineId }) => lineId)).toEqual(['metrobus-180', 'metrobus-161']);
  });
});

describe('the bus of a trip', () => {
  const later = ten + 8 * 60_000;
  it('is the one that the stop announces, late or not', () => {
    const reports = reportedAt(announce(2_000, 11, nextFrom(2_000)), boardId, network);
    const found = onItsWay(ride(later), line, network, [], reports, ten)!;
    expect(found).toMatchObject({ live: true, load: 'low', at: ten + 11 * 60_000 });
    expect(found.approach!.stops.length).toBeGreaterThan(2);
  });

  it('is told apart from the one before and the one after it', () => {
    const due = ride(later);
    const leaves = new Date(later - secondsAt(board8, 1) * 1000).toLocaleTimeString('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' });
    const which = (minutes: number, left: string | null) => onItsWay(due, line, network, [], reportedAt(announce(2_000, minutes, null, left), boardId, network), ten)?.which;
    expect(which(1, null)).toBe('earlier'); // A late one from before, which can still be caught.
    expect(which(9, null)).toBe('planned');
    expect(which(20, null)).toBe('later');
    expect(which(20, leaves)).toBe('planned'); // Twelve minutes late, and still that one.
    expect(which(50, null)).toBeUndefined();
  });

  it('is not one that is gone before the traveller gets there', () => {
    const reports = reportedAt(announce(400, 1, nextFrom(400)), boardId, network);
    expect(onItsWay(ride(later), line, network, [], reports, ten, ten + 7 * 60_000)).toBeNull();
  });

  it('is where the timetable expects it when nobody reports, and says so', () => {
    const boardAt = track.stops[board8]![2];
    // The first one that is under way and still before the stop, whenever that is this morning.
    const [now, expected, due] = Array.from({ length: 60 }, (_, i) => ten + i * 60_000)
      .flatMap((when) => onTheLine(line, network, [], when).flatMap((vehicle) => {
        const time = vehicle.motion.kind === 'run' && vehicle.motion.trackId === direction.track ? vehicle.motion.keys.findLast(([, place]) => place === boardAt)?.[0] : undefined;
        return time !== undefined && time > when + 60_000 ? [[when, vehicle, time] as const] : [];
      }))[0]!;
    const found = onItsWay(ride(due), line, network, [expected], [], now)!;
    expect(found).toMatchObject({ live: false, load: null, at: due });
    expect(found.approach!.stops.at(-1)!.id).toBe(boardId);
  });

  it('makes these stops, in order and on time', () => {
    const calls = callsOf(ride(later), line, network);
    expect(calls).toHaveLength(13);
    expect([calls[0]!.id, calls.at(-1)!.id]).toEqual([boardId, track.stops[leave20]![0]]);
    expect(calls[0]!.at).toBe(later);
    expect(calls.every(({ at: when }, i) => i === 0 || when! >= calls[i - 1]!.at!)).toBe(true);
  });
});

describe('the board of a stop', () => {
  it('believes the stop, and the timetable only after its last bus', () => {
    const reports = reportedAt(announce(1_500, 7, nextFrom(1_500)), boardId, network);
    const list = withReports(board([line], network, boardId, [], ten, 90 * 60_000), reports, [line], network);
    expect(list[0]).toMatchObject({ live: true, at: ten + 7 * 60_000 });
    expect(list[0]!.stopsAway).toBeGreaterThan(1);
    expect(list.slice(1).every(({ live, at: when }) => !live && when > ten + 11 * 60_000)).toBe(true);
  });
});
