import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import network from '../../src/data/network.json';
import { GROUND_LAYERS } from '../../src/scene/format.ts';
import { project } from '../../src/domain/projection.ts';
import { parseBase, parseChunk, pushRibbon, type BaseModel, type ChunkModel } from '../../src/scene/region-model.ts';

const unpack = (name: string) => {
  const raw = gunzipSync(readFileSync(new URL(`../../public/region/${name}.bin.gz`, import.meta.url)));
  return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
};
const highest = (indices: Uint32Array) => indices.reduce((max, index) => Math.max(max, index), 0);

/** Reads the real files that ship with the app, so a bad rebuild of the model cannot slip in. */
describe('the region files', () => {
  let base: BaseModel;
  let centre: ChunkModel;
  beforeAll(() => {
    base = parseBase(unpack('base'));
    centre = parseChunk(unpack('-1_0'), base.chunkMetres, base.hills.near);
  });

  it('cover the area from Sagunt to the Albufera', () => {
    const has = (x: number, z: number) => base.chunks.some(({ column, row }) => column === Math.floor(x / 2000) && row === Math.floor(z / 2000));
    expect(has(7_900, -23_500)).toBe(true); // Sagunt
    expect(has(-3_200, 7_200)).toBe(true); // Catarroja
    expect(has(-8_200, -13_800)).toBe(true); // Bétera
    expect(base.blocks.length).toBeGreaterThan(200);
    expect(base.hills.near.values.length).toBe(base.hills.near.columns * base.hills.near.rows);
  });

  it('have a hill under the castle of Sagunt and none under the cathedral', () => {
    const { minX, minZ, step, columns, values } = base.hills.near;
    const at = (x: number, z: number) => values[Math.round((z - minZ) / step) * columns + Math.round((x - minX) / step)]!;
    expect(at(7_520, -23_160)).toBeGreaterThan(50);
    expect(at(-800, -900)).toBe(0);
  });

  it('draw the ramblas dry and keep the water where it is permanent', () => {
    const covered = (kinds: string[]) => (x: number, z: number) => {
      const { positions, indices, kinds: kindOf } = base.land;
      for (let t = 0; t < indices.length; t += 3) {
        if (!kinds.includes(GROUND_LAYERS[kindOf[indices[t]!]!]!)) continue;
        const [ax, az, bx, bz, cx, cz] = [0, 1, 2].flatMap((k) => [positions[indices[t + k]! * 3]! / 2, positions[indices[t + k]! * 3 + 2]! / 2]) as [number, number, number, number, number, number];
        const side = (px: number, pz: number, qx: number, qz: number) => Math.sign((qx - px) * (z - pz) - (qz - pz) * (x - px));
        const sides = [side(ax, az, bx, bz), side(bx, bz, cx, cz), side(cx, cz, ax, az)];
        if (sides.every((s) => s >= 0) || sides.every((s) => s <= 0)) return true;
      }
      return false;
    };
    const isDry = covered(['dry']);
    expect(GROUND_LAYERS).toContain('dry');
    // From the middle of the bed on the map, within a few metres.
    const around = (lon: number, lat: number) => {
      const [x, z] = project(lon, lat);
      return [-60, -30, 0, 30, 60].some((dx) => [-60, -30, 0, 30, 60].some((dz) => isDry(x + dx, z + dz)));
    };
    expect(around(-0.4005, 39.4085)).toBe(true); // Rambla del Poio, between Massanassa and Catarroja
    expect(around(-0.2774, 39.6831)).toBe(true); // Palancia at Sagunt
    expect(around(-0.4017, 39.4433)).toBe(true); // new channel of the Turia
  });

  it('hold a dense centre with trees', () => {
    expect(centre.buildings.indices.length / 3).toBeGreaterThan(50_000);
    expect(centre.trees.length / 3).toBeGreaterThan(500);
    expect(centre.roads.indices.length).toBeGreaterThan(5_000);
  });

  it('never point outside their own vertices', () => {
    for (const { indices, positions } of [centre.land, centre.water, centre.roads, centre.buildings, base.land, base.water, base.roads, ...base.blocks]) {
      if (indices.length) expect(highest(indices)).toBeLessThan(positions.length / 3);
    }
    expect(centre.buildings.traits.length / 4).toBe(centre.buildings.positions.length / 3);
    expect(Math.max(...centre.land.kinds)).toBeLessThanOrEqual(GROUND_LAYERS.length);
  });

  it('stay small enough for the first visit', () => {
    const size = (name: string) => readFileSync(new URL(`../../public/region/${name}.bin.gz`, import.meta.url)).length;
    expect(size('base')).toBeLessThan(450_000);
    expect(Math.max(...base.chunks.map(({ kilobytes }) => kilobytes))).toBeLessThan(140);
  });

  it('come with a shape for the streets that the traffic layers report on', () => {
    expect(Object.keys(network.states).length).toBeGreaterThan(300);
    expect(Object.keys(network.flows).length).toBeGreaterThan(300);
    for (const [flow, state] of Object.values(network.counters)) {
      if (flow) expect(network.flows).toHaveProperty([flow]);
      if (state) expect(network.states).toHaveProperty([state]);
    }
  });
});

describe('pushRibbon', () => {
  it('makes a strip of constant width with mitred corners', () => {
    const points: [number, number][] = [];
    const indices: number[] = [];
    pushRibbon([0, 0, 10, 0, 10, 10], 1, (x, z) => points.push([x, z]), indices, 0);
    expect(points.map(([x, z]) => [+x.toFixed(3) + 0, +z.toFixed(3) + 0])).toEqual([
      [0, 1], [0, -1], [9, 1], [11, -1], [9, 10], [11, 10],
    ]);
    expect(indices).toHaveLength(12);
  });
});
