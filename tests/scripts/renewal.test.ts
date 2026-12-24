import { describe, expect, it } from 'vitest';
import { problemsWith, sizeOf } from '../../scripts/lib/renewal.ts';
import type { Timetable } from '../../src/domain/timetable.ts';
import { network, readTimetable } from '../helpers.ts';

const LINES = Array.from({ length: 10 }, (_, i) => `bus-${i}`);
const tracks = Object.fromEntries(LINES.map((line) => [`${line}.0`, { line, points: [0, 0, 1000, 0], stops: [] }]));

/** `trips` runs a day on each of the first `lines` lines. */
const table = (lines: number, trips: number, from = '20270101', to = '20270131'): Timetable => ({
  source: 'test', from, to,
  patterns: LINES.slice(0, lines).map((line) => ({ track: `${line}.0`, headsign: '', stops: [], times: [] })),
  services: [LINES.slice(0, lines).flatMap((_, pattern) => Array.from({ length: trips }, (_, i) => [pattern, i * 600] as const)), []],
  days: { [from]: [0], [to]: [1] },
});
const before = sizeOf(table(10, 10), { tracks });
const problems = (next: Timetable, today = '20270110') => problemsWith(next, sizeOf(next, { tracks }), before, today);

describe('a renewed timetable', () => {
  it('counts lines and the trips of the busiest day', () => {
    expect(before).toEqual({ lines: LINES, trips: 100 });
  });

  it('passes when it is about as big as the one before', () => {
    expect(problems(table(10, 10))).toEqual([]);
    expect(problems(table(9, 8))).toEqual([]);
    expect(problems(table(10, 10), '20270131')).toEqual([]);
  });

  it('fails once it has expired, or before it begins', () => {
    expect(problems(table(10, 10), '20270201')).toEqual([expect.stringContaining('expired on 20270131')]);
    expect(problems(table(10, 10), '20261231')).toEqual([expect.stringContaining('only begins on 20270101')]);
  });

  it('fails with far fewer lines, and names them', () => {
    expect(problems(table(7, 15))).toEqual([expect.stringContaining('gone: bus-7, bus-8, bus-9')]);
  });

  it('fails with far fewer trips', () => {
    expect(problems(table(10, 5))).toEqual([expect.stringContaining('50 trips')]);
  });

  it('fails when it is empty', () => {
    const { from: _from, to: _to, ...rest } = table(0, 0);
    expect(problems({ ...rest, days: {} } as unknown as Timetable)).toEqual(['it has no days at all']);
  });

  it('is measured well on the files that ship with the app', () => {
    for (const [name, lines, trips] of [['bus', 40, 5_000], ['metrobus', 80, 1_500], ['metro', 8, 1_000], ['trains', 4, 100]] as const) {
      const size = sizeOf(readTimetable(name), network);
      expect(size.lines.length, name).toBeGreaterThan(lines);
      expect(size.trips, name).toBeGreaterThan(trips);
    }
  });
});
