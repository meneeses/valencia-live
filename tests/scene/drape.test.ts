import { describe, expect, it } from 'vitest';
import { drape, heightAt } from '../../src/scene/drape.ts';

/** One hill, 80 m high, in the middle of a plain. */
const grid = { minX: 0, minZ: 0, step: 100, columns: 5, rows: 5, values: new Float32Array(25).map((_, i) => (i === 12 ? 80 : 0)) };
const square = (min: number, max: number, order = [0, 1, 2, 0, 2, 3]) => ({
  positions: [min, 0, min, max, 0, min, max, 0, max, min, 0, max],
  values: [3, 3, 3, 3],
  valuesPerVertex: 1,
  indices: order,
});

const trianglesOf = ({ positions, indices }: { positions: ArrayLike<number>; indices: ArrayLike<number> }) =>
  Array.from({ length: indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => [0, 1, 2].map((axis) => positions[indices[t * 3 + k]! * 3 + axis]!)));
const signedArea = ([a, b, c]: number[][]) => ((b![0]! - a![0]!) * (c![2]! - a![2]!) - (b![2]! - a![2]!) * (c![0]! - a![0]!)) / 2;

describe('heightAt', () => {
  it('meets the grid at its points and reaches zero at the foot of the hill', () => {
    expect(heightAt(grid, 200, 200)).toBe(80);
    expect(heightAt(grid, 250, 200)).toBeCloseTo(40);
    expect(heightAt(grid, 100, 200)).toBe(0);
    expect(heightAt(grid, -50, 9_000)).toBe(0);
  });
});

describe('drape', () => {
  const draped = drape(square(120, 280), grid, { x: 0, z: 0 }, 1)!;

  it('keeps every point on the relief, between the cuts too', () => {
    for (const corners of trianglesOf(draped)) {
      for (const [x, y, z] of corners) expect(y).toBeCloseTo(heightAt(grid, x!, z!), 2);
      const [x, y, z] = [0, 1, 2].map((axis) => corners.reduce((sum, p) => sum + p[axis]!, 0) / 3);
      expect(y).toBeCloseTo(heightAt(grid, x!, z!), 2);
    }
  });

  it('covers the same ground, once', () => {
    const area = trianglesOf(draped).reduce((sum, t) => sum + Math.abs(signedArea(t)), 0);
    expect(area).toBeCloseTo(160 * 160, 0);
  });

  it('faces up whichever way the ground was drawn', () => {
    for (const order of [[0, 1, 2, 0, 2, 3], [2, 1, 0, 3, 2, 0]]) {
      for (const t of trianglesOf(drape(square(120, 280, order), grid, { x: 0, z: 0 }, 1)!)) expect(signedArea(t)).toBeLessThanOrEqual(0);
    }
  });

  it('carries the kind of ground along', () => {
    expect([...draped.values].every((value) => value === 3)).toBe(true);
  });

  it('leaves the plain alone', () => {
    expect(drape(square(5, 60), grid, { x: 0, z: 0 }, 1)).toBeNull();
  });
});
