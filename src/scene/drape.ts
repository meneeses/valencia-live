import type { HeightGrid } from './region-model.ts';

/** A plane over one half of a grid square: height = a * x + b * z + c, and its three corners. */
interface Slope {
  corners: [x: number, z: number][];
  a: number;
  b: number;
  c: number;
}

/** The corners of a triangle, each with its own values for the shader. */
export interface Flat {
  /** x, y, z per vertex; y is ignored. */
  positions: ArrayLike<number>;
  /** Extra values per vertex, blended where a triangle is cut. */
  values: ArrayLike<number>;
  valuesPerVertex: number;
  indices: ArrayLike<number>;
}

export interface Draped {
  positions: Float32Array;
  normals: Float32Array;
  values: Float32Array;
  indices: Uint32Array;
}

/** Which way a grid square is folded: along the diagonal that climbs less, because it follows the ridges better. */
export const foldsForward = (h00: number, h10: number, h01: number, h11: number): boolean => Math.abs(h00 - h11) < Math.abs(h10 - h01);

/** Height of the hills at a point, exactly as they are drawn. Zero in the plain. */
export function heightAt({ minX, minZ, step, columns, rows, values }: HeightGrid, x: number, z: number): number {
  const i = Math.floor((x - minX) / step);
  const j = Math.floor((z - minZ) / step);
  if (i < 0 || j < 0 || i + 1 >= columns || j + 1 >= rows) return 0;
  const at = j * columns + i;
  const [h00, h10, h01, h11] = [values[at]!, values[at + 1]!, values[at + columns]!, values[at + columns + 1]!];
  const [u, v] = [(x - minX) / step - i, (z - minZ) / step - j];
  if (foldsForward(h00, h10, h01, h11)) {
    return u > v ? h00 + (h10 - h00) * u + (h11 - h10) * v : h00 + (h11 - h01) * u + (h01 - h00) * v;
  }
  return u + v < 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
}

/** Upwards from the hills, smooth from one grid square to the next. Not of length one. */
export function normalAt(grid: HeightGrid, x: number, z: number): [number, number, number] {
  const { step } = grid;
  return [heightAt(grid, x - step / 2, z) - heightAt(grid, x + step / 2, z), step, heightAt(grid, x, z - step / 2) - heightAt(grid, x, z + step / 2)];
}

/**
 * Lays flat ground over the hills: every triangle is cut along the folds of the relief, so that
 * streets and fields lie exactly on the slope. What is in the plain is left out, because the
 * flat ground already shows it. `origin` is where the piece's own zero lies, and `scale` how many
 * metres its unit has.
 */
export function drape(flat: Flat, grid: HeightGrid, origin: { x: number; z: number }, scale: number): Draped | null {
  const positions: number[] = [];
  const normals: number[] = [];
  const values: number[] = [];
  const indices: number[] = [];
  const width = flat.valuesPerVertex + 2;
  const corner = (index: number): number[] => {
    const point = [flat.positions[index * 3]! * scale + origin.x, flat.positions[index * 3 + 2]! * scale + origin.z];
    for (let k = 0; k < flat.valuesPerVertex; k++) point.push(flat.values[index * flat.valuesPerVertex + k]!);
    return point;
  };

  for (let t = 0; t < flat.indices.length; t += 3) {
    const triangle = [corner(flat.indices[t]!), corner(flat.indices[t + 1]!), corner(flat.indices[t + 2]!)];
    const [a, b, c] = triangle as [number[], number[], number[]];
    // All of them face up, or half of the ground would be lit from below.
    if ((b[0]! - a[0]!) * (c[1]! - a[1]!) > (b[1]! - a[1]!) * (c[0]! - a[0]!)) triangle.reverse();
    for (const slope of slopesUnder(triangle, grid)) {
      const piece = cutTo(triangle, slope.corners, width);
      if (piece.length < 3) continue;
      const first = positions.length / 3;
      for (const [x, z, ...rest] of piece as [number, number, ...number[]][]) {
        positions.push((x - origin.x) / scale, (slope.a * x + slope.b * z + slope.c) / scale, (z - origin.z) / scale);
        normals.push(...normalAt(grid, x, z));
        values.push(...rest);
      }
      for (let k = 2; k < piece.length; k++) indices.push(first, first + k - 1, first + k);
    }
  }
  if (indices.length === 0) return null;
  return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), values: Float32Array.from(values), indices: Uint32Array.from(indices) };
}

/** The halves of the grid squares under a triangle, without those that lie in the plain. */
function* slopesUnder(triangle: number[][], { minX, minZ, step, columns, rows, values }: HeightGrid): Generator<Slope> {
  const range = (axis: 0 | 1, min: number, count: number) => {
    const along = triangle.map((point) => point[axis]!);
    return [Math.max(0, Math.floor((Math.min(...along) - min) / step)), Math.min(count - 2, Math.floor((Math.max(...along) - min) / step))] as const;
  };
  const [i0, i1] = range(0, minX, columns);
  const [j0, j1] = range(1, minZ, rows);
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const at = j * columns + i;
      const [h00, h10, h01, h11] = [values[at]!, values[at + 1]!, values[at + columns]!, values[at + columns + 1]!];
      if (!(h00 || h10 || h01 || h11)) continue;
      const [x0, z0, x1, z1] = [minX + i * step, minZ + j * step, minX + (i + 1) * step, minZ + (j + 1) * step];
      const plane = (corners: Slope['corners'], a: number, b: number, h: number): Slope => ({ corners, a: a / step, b: b / step, c: h - (a / step) * corners[0]![0] - (b / step) * corners[0]![1] });
      if (foldsForward(h00, h10, h01, h11)) {
        yield plane([[x0, z0], [x1, z0], [x1, z1]], h10 - h00, h11 - h10, h00);
        yield plane([[x0, z0], [x1, z1], [x0, z1]], h11 - h01, h01 - h00, h00);
      } else {
        yield plane([[x0, z0], [x1, z0], [x0, z1]], h10 - h00, h01 - h00, h00);
        yield plane([[x1, z1], [x0, z1], [x1, z0]], h11 - h01, h11 - h10, h11);
      }
    }
  }
}

/** Sutherland-Hodgman: what a polygon and a triangle have in common. */
function cutTo(polygon: number[][], corners: Slope['corners'], width: number): number[][] {
  let kept = polygon;
  for (let edge = 0; edge < 3 && kept.length; edge++) {
    const [ax, az] = corners[edge]!;
    const [bx, bz] = corners[(edge + 1) % 3]!;
    const inside = (point: number[]) => (bx - ax) * (point[1]! - az) - (bz - az) * (point[0]! - ax);
    const next: number[][] = [];
    kept.forEach((point, k) => {
      const before = kept[(k + kept.length - 1) % kept.length]!;
      const [here, there] = [inside(point), inside(before)];
      if (here >= 0 !== there >= 0) {
        const share = there / (there - here);
        next.push(Array.from({ length: width }, (_, n) => before[n]! + (point[n]! - before[n]!) * share));
      }
      if (here >= 0) next.push(point);
    });
    kept = next;
  }
  return kept;
}
