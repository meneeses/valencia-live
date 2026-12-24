import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { closest, easter, festes, SPOT_KINDS, spotsOf, WORDS, wordOf, type TerretaFile } from '../../src/domain/terreta.ts';
import { COPY } from '../../src/ui/i18n.ts';

const on = (day: string, time = '12:00:00+01:00') => Date.parse(`${day}T${time}`);

describe('the days of the year', () => {
  it.each([[2024, '2024-03-31'], [2025, '2025-04-20'], [2026, '2026-04-05'], [2027, '2027-03-28'], [2038, '2038-04-25']])('knows Easter of %i', (year, day) => {
    expect(new Date(easter(year)).toISOString().slice(0, 10)).toBe(day);
  });

  it('puts the feasts of 2027 on their days', () => {
    const days = Object.fromEntries(festes(on('2027-01-01'), 12).map(({ id, first }) => [id, first]));
    expect(days).toEqual({
      reis: '2027-01-05', vicentMartir: '2027-01-22', crida: '2027-02-28', mascletaes: '2027-03-01', falles: '2027-03-15', marinera: '2027-03-21',
      vicentFerrer: '2027-04-05', mareDeu: '2027-05-09', corpus: '2027-05-30', santJoan: '2027-06-23', batalla: '2027-07-25', nou: '2027-10-09',
    });
  });

  it('goes on into the next year, and keeps a feast until its last day is over', () => {
    expect(festes(on('2026-12-24'), 1)[0]).toMatchObject({ id: 'reis', days: 12 });
    expect(festes(on('2027-03-17'), 2).map(({ id, days }) => [id, days])).toEqual([['mascletaes', 0], ['falles', 0]]);
    expect(festes(on('2027-03-20'), 1)[0]!.id).toBe('marinera');
  });

  it('counts by the midnight of València', () => {
    expect(festes(on('2027-01-05', '23:30:00+01:00'), 1)[0]!.id).toBe('reis');
    expect(festes(on('2027-01-06', '00:30:00+01:00'), 1)[0]!.id).toBe('vicentMartir');
  });
});

describe('the open data of the city', () => {
  const file = JSON.parse(readFileSync('public/terreta.json', 'utf8')) as TerretaFile;

  it('has places of every kind, in the city, and no names of private people', () => {
    for (const kind of SPOT_KINDS) {
      const spots = spotsOf(file, kind);
      expect(spots.length).toBeGreaterThan(20);
      for (const { x, z } of spots) expect(Math.hypot(x, z)).toBeLessThan(25_000);
    }
    for (const falla of file.falles) expect(falla).toHaveLength(6);
  });

  it('finds the nearest ones first', () => {
    const near = closest(spotsOf(file, 'fonts'), { x: 0, z: 0 }, 5);
    expect(near).toHaveLength(5);
    expect(near.map(({ metres }) => metres)).toEqual(near.map(({ metres }) => metres).toSorted((a, b) => a - b));
    expect(closest(near, { x: 0, z: 0 }, 5, 1)).toEqual([]);
  });
});

it('has a word for each day, none twice, and says every feast in every language', () => {
  expect(new Set(WORDS.map(([word]) => word)).size).toBe(WORDS.length);
  expect(wordOf(on('2026-12-24'))).not.toBe(wordOf(on('2026-12-25')));
  for (const { terreta } of Object.values(COPY)) for (const { id } of festes(on('2027-01-01'), 12)) expect(terreta.festes[id].every(Boolean)).toBe(true);
});
