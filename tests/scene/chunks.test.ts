import { describe, expect, it } from 'vitest';
import { chooseChunks, chooseEvictions, DETAIL_BELOW, type Eye } from '../../src/scene/chunks.ts';

const chunks = Array.from({ length: 21 * 21 }, (_, i) => {
  const [column, row] = [(i % 21) - 10, Math.floor(i / 21) - 10];
  return { key: `${column}_${row}`, column, row, kilobytes: 10 };
});
/** Looks north from the south, two kilometres away. */
const north: Eye = { eye: { x: 1_000, z: 2_900 }, target: { x: 1_000, z: 1_000 }, distance: 2_000 };
const keys = (eye: Eye, limit = 100) => chooseChunks(chunks, 2_000, eye, limit).map(({ key }) => key);

describe('chooseChunks', () => {
  it('starts with what the camera looks at', () => {
    expect(keys(north)[0]).toBe('0_0');
  });

  it('looks further ahead than behind', () => {
    const rows = keys(north).filter((key) => key.startsWith('0_')).map((key) => Number(key.slice(2)));
    expect(Math.min(...rows)).toBeLessThanOrEqual(-2);
    expect(Math.max(...rows)).toBeLessThanOrEqual(1);
  });

  it('respects the limit of small machines, nearest first', () => {
    const few = keys(north, 5);
    expect(few).toHaveLength(5);
    expect(few).toEqual(keys(north).slice(0, 5));
  });

  it('asks for nothing from high up, where the outline is enough', () => {
    expect(keys({ ...north, distance: DETAIL_BELOW + 1 })).toEqual([]);
  });

  it('asks for nothing where there is no map', () => {
    expect(keys({ eye: { x: 90_000, z: 2_000 }, target: { x: 90_000, z: 0 }, distance: 2_000 })).toEqual([]);
  });
});

describe('chooseEvictions', () => {
  const farness = (key: string) => Number(key);
  it('drops the farthest unwanted ones, only above the limit', () => {
    expect(chooseEvictions(['1', '5', '9', '7'], new Set(['9']), 2, farness)).toEqual(['7', '5']);
    expect(chooseEvictions(['1', '5'], new Set(), 2, farness)).toEqual([]);
  });
});
