import { BufferAttribute, BufferGeometry, Mesh } from 'three';
import { litMaterial } from './materials.ts';
import type { HeightGrid } from './region-model.ts';

/**
 * Only what stands out of the plain has a height; see scripts/lib/relief.mjs. The hills are a
 * separate surface over the flat ground, with pines on the gentle slopes and rock on the steep.
 */
export function createHills(grids: readonly { grid: HeightGrid; except?: HeightGrid }[]): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const { grid, except } of grids) {
    const { minX, minZ, step, columns, rows, values } = grid;
    const vertices = new Map<number, number>();
    const vertex = (i: number, j: number) => {
      const at = j * columns + i;
      let index = vertices.get(at);
      if (index === undefined) {
        index = positions.length / 3;
        positions.push(minX + i * step, values[at]!, minZ + j * step);
        vertices.set(at, index);
      }
      return index;
    };
    const covered = (x: number, z: number) =>
      except && x > except.minX && z > except.minZ && x < except.minX + (except.columns - 1) * except.step && z < except.minZ + (except.rows - 1) * except.step;
    for (let j = 0; j + 1 < rows; j++) {
      for (let i = 0; i + 1 < columns; i++) {
        const at = j * columns + i;
        if (!(values[at]! || values[at + 1]! || values[at + columns]! || values[at + columns + 1]!)) continue;
        if (covered(minX + (i + 0.5) * step, minZ + (j + 0.5) * step)) continue;
        const [a, b, c, d] = [vertex(i, j), vertex(i + 1, j), vertex(i, j + 1), vertex(i + 1, j + 1)];
        // The shorter diagonal follows the ridges better.
        if (Math.abs(values[at]! - values[at + columns + 1]!) < Math.abs(values[at + 1]! - values[at + columns]!)) indices.push(a, c, d, a, d, b);
        else indices.push(a, c, b, b, c, d);
      }
    }
  }
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3)).setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, hillMaterial());
  mesh.receiveShadow = mesh.castShadow = true;
  // A little up, so that it wins over the flat ground where both meet.
  mesh.position.y = 0.3;
  return mesh;
}

const hillMaterial = () =>
  litMaterial(
    'hill',
    { color: '#ffffff', flatShading: false },
    {
      vertexHead: 'varying float vUp;',
      vertex: 'vUp = normalize(normal).y;',
      fragmentHead: 'varying float vUp;',
      color: /* glsl */ `
        vec2 p = vWorld.xz;
        float pixel = max(fwidth(p.x), fwidth(p.y));
        float broad = hash(floor(p / 140.0 + 0.3 * sin(p.yx / 90.0)));
        float bush = hash(floor(p / 11.0));
        float seen = 1.0 - smoothstep(4.0, 22.0, pixel);
        vec3 scrub = mix(vec3(0.47, 0.49, 0.27), vec3(0.58, 0.53, 0.34), broad);
        vec3 pine = vec3(0.24, 0.35, 0.17) * (0.8 + 0.4 * bush);
        vec3 rock = vec3(0.68, 0.58, 0.46) * (0.88 + 0.2 * hash(floor(p / 5.0) + floor(vWorld.y / 3.0)));
        float trees = step(mix(0.45, 0.62, broad), bush) * smoothstep(8.0, 30.0, vWorld.y);
        diffuseColor.rgb = mix(scrub, pine, mix(0.45, trees, seen));
        diffuseColor.rgb = mix(diffuseColor.rgb, rock, smoothstep(0.93, 0.80, vUp) * 0.85);
      `,
    },
  );

/** Height of the hills at a point, for whatever has to stand on them. */
export function heightAt({ minX, minZ, step, columns, rows, values }: HeightGrid, x: number, z: number): number {
  const i = Math.floor((x - minX) / step);
  const j = Math.floor((z - minZ) / step);
  if (i < 0 || j < 0 || i + 1 >= columns || j + 1 >= rows) return 0;
  const [u, v] = [(x - minX) / step - i, (z - minZ) / step - j];
  const h = (a: number, b: number) => values[(j + b) * columns + i + a]!;
  return (h(0, 0) * (1 - u) + h(1, 0) * u) * (1 - v) + (h(0, 1) * (1 - u) + h(1, 1) * u) * v;
}
