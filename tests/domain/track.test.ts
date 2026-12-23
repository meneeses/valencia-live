import { describe, expect, it } from 'vitest';
import { ahead, lengthOf, nextStop, pointOn, snap, type Track } from '../../src/domain/track.ts';

/** Up one side of a street and down the other, twelve metres apart: what a bus loop looks like. */
const loop: Track = {
  line: 'x',
  loop: true,
  points: [0, 0, 1000, 0, 1000, 12, 0, 12, 0, 0],
  stops: [['a', 'Start', 100], ['b', 'Far end', 1006], ['c', 'Back', 1800]],
};
const bend: Track = { line: 'y', points: [0, 0, 100, 0, 100, 100], stops: [['a', 'One', 0], ['b', 'Two', 200]] };

describe('tracks', () => {
  it('follow the bend instead of cutting the corner', () => {
    expect(lengthOf(bend)).toBe(200);
    expect(pointOn(bend, 150)).toEqual({ x: 100, z: 50, dx: 0, dz: 1 });
  });

  it('end where they end, unless they go round', () => {
    expect(pointOn(bend, 999)).toMatchObject({ x: 100, z: 100 });
    expect(pointOn(loop, lengthOf(loop) + 30)).toMatchObject({ x: 30, z: 0 });
  });

  it('offer both sides of a street for one position, nearest first', () => {
    const found = snap(loop, 400, 4, 50);
    expect(found.map(({ at }) => Math.round(at))).toEqual([400, 1612]);
    expect(found[0]!.off).toBeCloseTo(4);
  });

  it('refuse a position that is too far away', () => {
    expect(snap(loop, 400, 300, 50)).toEqual([]);
  });

  it('measure ahead around the loop, and a small step back as a step back', () => {
    expect(ahead(loop, 2000, 50)).toBe(lengthOf(loop) - 1950);
    expect(ahead(loop, 500, 480)).toBe(-20);
    expect(ahead(bend, 150, 100)).toBe(-50);
  });

  it('know the next stop, past the end of the loop too', () => {
    expect(nextStop(loop, 200)?.name).toBe('Far end');
    expect(nextStop(loop, 1900)?.name).toBe('Start');
    expect(nextStop(bend, 200)).toBeNull();
  });
});
