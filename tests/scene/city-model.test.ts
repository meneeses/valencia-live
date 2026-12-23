import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import network from '../../src/data/network.json';
import { parseCity, pushRibbon, type CityModel } from '../../src/scene/city-model.ts';

/** Reads the real file that ships with the app, so a bad rebuild of the model cannot slip in. */
describe('city.bin.gz', () => {
  let model: CityModel;
  beforeAll(() => {
    const raw = gunzipSync(readFileSync(new URL('../../public/city.bin.gz', import.meta.url)));
    model = parseCity(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
  });

  it('holds the city: buildings, streets, trees and a sea', () => {
    const triangles = model.buildings.reduce((sum, chunk) => sum + chunk.indices.length / 3, 0);
    expect(triangles).toBeGreaterThan(500_000);
    expect(model.trees.length / 3).toBeGreaterThan(10_000);
    expect(model.roads.indices.length).toBeGreaterThan(10_000);
    expect(model.ground.find((layer) => layer.name === 'sea')!.indices.length).toBeGreaterThan(100);
  });

  it('never points outside its own vertices', () => {
    const highest = (indices: Uint32Array) => indices.reduce((max, index) => Math.max(max, index), 0);
    for (const chunk of model.buildings) {
      expect(highest(chunk.indices)).toBeLessThan(chunk.positions.length / 3);
      expect(chunk.traits.length / 4).toBe(chunk.positions.length / 3);
    }
    for (const layer of [...model.ground, model.roads]) {
      if (layer.indices.length) expect(highest(layer.indices)).toBeLessThan(layer.positions.length / 3);
    }
  });

  it('has a shape for the streets that the traffic layers report on', () => {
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
