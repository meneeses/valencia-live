import { BufferAttribute, BufferGeometry, Mesh } from 'three';
import { foldsForward, normalAt } from './drape.ts';
import { LAND } from './format.ts';
import { landOnSlopes } from './ground.ts';
import type { HeightGrid } from './region-model.ts';

/**
 * Only what stands out of the plain has a height; see scripts/lib/relief.mjs. The hills are a
 * separate surface over the flat ground, in the same colours, so nobody sees where it begins.
 * Streets, fields and rivers are laid over it by src/scene/drape.ts.
 */
export function createHills(grids: readonly { grid: HeightGrid; except?: HeightGrid }[], order: number): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const { grid, except } of grids) {
    const { minX, minZ, step, columns, rows, values } = grid;
    const vertices = new Map<number, number>();
    const vertex = (i: number, j: number) => {
      const at = j * columns + i;
      let index = vertices.get(at);
      if (index === undefined) {
        index = positions.length / 3;
        const [x, z] = [minX + i * step, minZ + j * step];
        positions.push(x, values[at]!, z);
        normals.push(...normalAt(grid, x, z));
        vertices.set(at, index);
      }
      return index;
    };
    const covered = (x: number, z: number) =>
      except && x > except.minX && z > except.minZ && x < except.minX + (except.columns - 1) * except.step && z < except.minZ + (except.rows - 1) * except.step;
    for (let j = 0; j + 1 < rows; j++) {
      for (let i = 0; i + 1 < columns; i++) {
        const at = j * columns + i;
        const heights = [values[at]!, values[at + 1]!, values[at + columns]!, values[at + columns + 1]!] as const;
        if (!heights.some(Boolean)) continue;
        if (covered(minX + (i + 0.5) * step, minZ + (j + 0.5) * step)) continue;
        const [a, b, c, d] = [vertex(i, j), vertex(i + 1, j), vertex(i, j + 1), vertex(i + 1, j + 1)];
        if (foldsForward(...heights)) indices.push(a, c, d, a, d, b);
        else indices.push(a, c, b, b, c, d);
      }
    }
  }
  const geometry = new BufferGeometry()
    .setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3))
    .setAttribute('normal', new BufferAttribute(Float32Array.from(normals), 3))
    .setAttribute('kind', new BufferAttribute(new Float32Array(positions.length / 3).fill(LAND), 1))
    .setIndex(indices);
  const mesh = new Mesh(geometry, landOnSlopes(true));
  mesh.receiveShadow = mesh.castShadow = true;
  mesh.renderOrder = order;
  return mesh;
}
