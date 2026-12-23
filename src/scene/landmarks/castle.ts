import { Vector3 } from 'three';
import { heightAt } from '../drape.ts';
import type { HeightGrid } from '../region-model.ts';
import { beam, block, surface, tower, type Builder } from './shapes.ts';

/** The ridge above Sagunt, from west to east, and how far the walls stand from it on each side. */
const RIDGE = [
  [6960, -23318, 26],
  [7080, -23292, 34],
  [7200, -23258, 38],
  [7300, -23232, 44],
  [7400, -23212, 48],
  [7500, -23192, 44],
  [7600, -23206, 40],
  [7700, -23226, 42],
  [7800, -23244, 34],
  [7870, -23262, 18],
] as const;

/**
 * Castell de Sagunt, almost a kilometre of walls from Iberian to Napoleonic times, along the top
 * of the hill, and the Roman theatre below it. The line of the walls follows the relief: it is
 * not a survey.
 */
export function buildCastle(builder: Builder, hills: HeightGrid): void {
  const ground = (x: number, z: number) => heightAt(hills, x, z);
  const north = RIDGE.map(([x, z, reach]) => [x, z - reach] as const);
  const south = RIDGE.map(([x, z, reach]) => [x, z + reach] as const);
  const wall = (points: readonly (readonly [number, number])[]) => {
    for (let i = 1; i < points.length; i++) {
      const [[ax, az], [bx, bz]] = [points[i - 1]!, points[i]!];
      const steps = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 13));
      for (let k = 0; k < steps; k++) {
        const at = (t: number) => [ax + (bx - ax) * t, az + (bz - az) * t] as const;
        const [p, q] = [at(k / steps), at((k + 1) / steps)];
        const foot = Math.min(ground(...p), ground(...q)) - 3;
        const top = Math.max(ground(...p), ground(...q)) + 7;
        const axis = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
        const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
        builder.add('ruin', block(length + 1.5, top - foot, 2.6), (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, axis, foot);
        for (let m = 0; m < 4; m++) {
          const [x, z] = at((k + (m + 0.5) / 4) / steps);
          builder.add('ruin', block(1.7, 1.5, 2.6), x, z, axis, top);
        }
      }
      builder.add('ruin', tower(5.4, 17, i % 2 ? 4 : 12, 5), bx, bz, 45, ground(bx, bz) - 4);
      builder.add('ruin', tower(5.7, 1.4, i % 2 ? 4 : 12), bx, bz, 45, ground(bx, bz) + 12);
    }
  };
  wall([...north, ...south.toReversed(), north[0]!]);
  // Walls across divide the castle into its courtyards.
  for (const i of [2, 4, 6, 7]) wall([north[i]!, south[i]!]);
  // What is left of the buildings inside.
  for (const [x, z, length, width, height, axis] of [[7345, -23222, 34, 11, 8, 14], [7450, -23205, 22, 16, 14, 8], [7548, -23196, 40, 9, 6, -6], [7655, -23214, 26, 13, 9, 11], [7750, -23236, 18, 14, 16, 12], [7140, -23276, 30, 8, 5, 16]] as const) {
    builder.add('ruin', block(length, height + 3, width), x, z, axis, ground(x, z) - 3);
  }
  theatre(builder, 7612, -23282, ground);
}

/** Half a bowl of steps cut into the slope, facing north over the town. */
function theatre(builder: Builder, x: number, z: number, ground: (x: number, z: number) => number): void {
  const foot = ground(x, z - 25) + 1;
  const rows = 11;
  for (let i = 0; i < rows; i++) {
    const radius = 12 + i * 2.7;
    const y = 1 + i * 1.7;
    builder.add('ruin', surface(22, 2, (u, v) => {
      const turn = Math.PI * u;
      const [r, h] = [[radius, y - 1.7], [radius, y], [radius + 2.7, y]][Math.round(v * 2)] as [number, number];
      return [Math.cos(turn) * r, h, Math.sin(turn) * r];
    }), x, z, 0, foot);
  }
  builder.add('ruin', surface(22, 1, (u, v) => [Math.cos(Math.PI * u) * 42, v * 20.5 - (1 - v) * 14, Math.sin(Math.PI * u) * 42]), x, z, 0, foot);
  builder.add('ruin', block(64, 17, 8), x, z - 8, 0, foot - 3);
  for (const side of [-1, 1]) builder.add('ruin', block(8, 21, 13), x + side * 34, z - 6, 0, foot - 3);
  builder.add('ruin', beam(new Vector3(-32, 14, -12), new Vector3(32, 14, -12), 1.2), x, z, 0, foot);
}
