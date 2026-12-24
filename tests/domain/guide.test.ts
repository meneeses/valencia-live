import { describe, expect, it } from 'vitest';
import { guide } from '../../src/domain/guide.ts';
import type { Journey } from '../../src/domain/journey.ts';
import type { Network } from '../../src/domain/timetable.ts';

/** A line to the east with a stop every 500 metres. */
const network = {
  stations: {},
  lines: { a: { name: '1', mode: 'bus', color: '#c8102e' } },
  tracks: { t: { line: 'a', points: [0, 0, 2_000, 0], stops: [0, 1, 2, 3, 4].map((i) => [`s${i}`, `Stop ${i}`, i * 500]) } },
} as unknown as Network;
const ten = Date.parse('2026-12-28T10:00:00+01:00');
const min = (n: number) => ten + n * 60_000;
const journey: Journey = {
  start: ten,
  end: min(16),
  legs: [
    { kind: 'walk', from: { x: 500, z: 300 }, to: { x: 500, z: 0 }, metres: 300, start: ten, end: min(4) },
    { kind: 'ride', lineId: 'a', track: 't', towards: 'Stop 4', board: 1, leave: 4, stops: 3, start: min(5), end: min(12) },
    { kind: 'walk', from: { x: 2_000, z: 0 }, to: { x: 2_000, z: -300 }, metres: 300, start: min(12), end: min(16) },
  ],
};
const look = (at: number, x: number, z: number, reached = 0) => guide(journey, network, min(at), { x, z }, reached);

describe('with a position', () => {
  it('goes through the whole way, one thing at a time', () => {
    expect(look(0, 500, 300)).toMatchObject({ leg: 0, phase: 'walk' });
    expect(look(3, 505, 20)).toMatchObject({ leg: 1, phase: 'wait', overdue: false });
    expect(look(6, 760, 10, 1)).toMatchObject({ leg: 1, phase: 'ride', stopsLeft: 3, nextStop: 'Stop 2', ready: false });
    expect(look(9, 1_600, 5, 1)).toMatchObject({ stopsLeft: 1, nextStop: 'Stop 4', ready: true });
    expect(look(12, 1_990, 5, 1)).toMatchObject({ leg: 2, phase: 'walk' });
    expect(look(15, 2_000, -280, 2)).toMatchObject({ leg: 3, phase: 'there' });
  });

  it('waits when the bus is late, and says that it should have come', () => {
    expect(look(7, 500, 0, 1)).toMatchObject({ phase: 'wait', overdue: false });
    expect(look(9, 500, 0, 1)).toMatchObject({ phase: 'wait', overdue: true });
  });

  it('notices who took an earlier one', () => {
    expect(look(1, 1_200, 0)).toMatchObject({ leg: 1, phase: 'ride' });
  });

  it('does not take a walk beside the line for a ride', () => {
    expect(look(1, 700, 100)).toMatchObject({ leg: 0, phase: 'walk' });
  });

  it('never goes back, whatever a jumpy position says', () => {
    expect(look(13, 500, 300, 2).leg).toBe(2);
  });
});

describe('without a position', () => {
  it('goes by the timetable', () => {
    const at = (n: number, reached = 0) => guide(journey, network, min(n), null, reached);
    expect(at(-5)).toMatchObject({ leg: 0, phase: 'before' });
    expect(at(2)).toMatchObject({ leg: 0, phase: 'walk', metres: null });
    expect(at(4.5)).toMatchObject({ leg: 1, phase: 'wait' });
    expect(at(8)).toMatchObject({ leg: 1, phase: 'ride', ready: false });
    expect(at(11.5)).toMatchObject({ leg: 1, phase: 'ride', ready: true });
    expect(at(17)).toMatchObject({ phase: 'there' });
  });
});
