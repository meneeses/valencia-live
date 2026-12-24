import { describe, expect, it } from 'vitest';
import { NOTHING_KEPT, readKept, RECENT, wentTo } from '../../src/domain/kept.ts';

const place = (name: string, x = 0) => ({ name, x, z: 0 });

describe('the places that are kept', () => {
  it('reads what it wrote', () => {
    const kept = { home: place('Casa', 100), work: null, recent: [place('Mestalla', 900)] };
    expect(readKept(JSON.stringify(kept))).toEqual(kept);
  });

  it.each([null, '', '{', 'null', '[]', '{"home":{"name":7}}', '{"recent":"no","work":{"name":"a","x":null,"z":1}}'])('makes nothing of %s', (text) => {
    expect(readKept(text)).toEqual(NOTHING_KEPT);
  });

  it('puts the last trip first, once, and forgets the oldest', () => {
    let kept = NOTHING_KEPT;
    for (const x of [100, 200, 300, 400, 500, 300]) kept = wentTo(kept, place(`p${x}`, x));
    expect(kept.recent.map(({ name }) => name)).toEqual(['p300', 'p500', 'p400', 'p200']);
    expect(kept.recent).toHaveLength(RECENT);
  });

  it('does not repeat home among them', () => {
    const kept = { ...NOTHING_KEPT, home: place('Casa', 100) };
    expect(wentTo(kept, place('Carrer de Cadis', 110))).toBe(kept);
  });
});
