import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { project } from '../../src/domain/projection.ts';
import { squaresIn, Streets, type StreetIndex, type StreetSquare } from '../../src/domain/streets.ts';

const read = <T>(name: string): T => JSON.parse(readFileSync(`public/streets/${name}.json`, 'utf8')) as T;
const at = (lon: number, lat: number) => {
  const [x, z] = project(lon, lat);
  return { x, z };
};

/** Two streets that meet in a corner, and a third one that nothing reaches. North is up, z grows to the south. */
const corner: StreetSquare = {
  names: ['Carrer Major', 'Carrer Nou', 'Carrer Sol'],
  nodes: [0, 0, 0, -200, 300, 0, 0, 2000, 100, 0],
  //      from, to, kind, name, metres, bends
  edges: [0, 1, 0, 1, 200, 0, 1, 1, 0, 2, 300, 0, 2, 1, 0, 3, 100, 0],
};

describe('a few streets', () => {
  const streets = new Streets([corner]);

  it('goes round the corner instead of through the houses, and says which way to turn', () => {
    const path = streets.from({ x: 0, z: 0 }, 1_000).pathTo({ x: 300, z: -200 })!;
    expect(path.metres).toBeCloseTo(500, 0);
    expect(path.along).toMatchObject([{ name: 'Carrer Major', turn: null }, { name: 'Carrer Nou', turn: 'right' }]);
  });

  it('says left on the way back', () => {
    expect(streets.from({ x: 300, z: -200 }, 1_000).pathTo({ x: 0, z: 0 })!.along.at(-1)).toMatchObject({ name: 'Carrer Major', turn: 'left' });
  });

  it('counts the steps from the door to the street', () => {
    expect(streets.from({ x: 20, z: -50 }, 1_000).metresTo({ x: -10, z: -150 })).toBeCloseTo(130, 0);
  });

  it('has no answer past the limit, for what no street reaches, or far from any street', () => {
    const reach = streets.from({ x: 0, z: 0 }, 400);
    expect(reach.metresTo({ x: 300, z: -200 })).toBeNull();
    expect(streets.from({ x: 0, z: 0 }, 9_000).metresTo({ x: 350, z: 1_800 })).toBeNull();
    expect(streets.from({ x: 0, z: 0 }, 9_000).pathTo({ x: 9_000, z: 9_000 })).toBeNull();
  });
});

describe('the streets of the city', () => {
  const index = read<StreetIndex>('index');
  const square = (names: string[]) => new Streets(names.map((name) => read<StreetSquare>(name)));
  const [station, market] = [at(-0.3774, 39.4668), at(-0.3791, 39.4736)];

  it('loads the squares around a walk, and those that hold both ends', () => {
    const names = squaresIn(index, { left: Math.min(station.x, market.x), right: Math.max(station.x, market.x), top: Math.min(station.z, market.z), bottom: Math.max(station.z, market.z) });
    expect(names.length).toBeGreaterThan(0);
    expect(names.length).toBeLessThanOrEqual(4);
    const path = square(names).from(station, 3_000).pathTo(market)!;
    const straight = Math.hypot(station.x - market.x, station.z - market.z);
    expect(path.metres).toBeGreaterThan(straight * 0.98);
    expect(path.metres).toBeLessThan(straight * 1.6);
    expect(path.along.some(({ name }) => name)).toBe(true);
    // Metres that are said add up to metres that are walked.
    expect(path.along.reduce((sum, { metres }) => sum + metres, 0)).toBeGreaterThan(path.metres * 0.8);
  });

  it('knows the doors of the stations under the ground', () => {
    expect(index.doors['Colón']!.length).toBeGreaterThan(2);
    expect(Object.keys(index.doors).length).toBeGreaterThan(100);
  });
});
