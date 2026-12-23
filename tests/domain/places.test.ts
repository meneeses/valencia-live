import { describe, expect, it } from 'vitest';
import network from '../../src/data/tracks.json';
import { DESTINATIONS, findPlace, plain } from '../../src/domain/places.ts';
import { stationsOf, type Network } from '../../src/domain/timetable.ts';

const find = (text: string) => findPlace(DESTINATIONS, text)?.name ?? null;

describe('plain', () => {
  it('drops accents, capitals and punctuation', () => {
    expect(plain('  L’Àgora, Puçol ')).toBe('l agora pucol');
  });
});

describe('findPlace', () => {
  it.each([
    ['Estació del Nord', 'Estació del Nord'],
    ['estacio del nord', 'Estació del Nord'],
    ['Estación del Norte', 'Estació del Nord'],
    ['north station', 'Estació del Nord'],
    ['SAGUNTO', 'Sagunt / Sagunto'],
    ['sagunt', 'Sagunt / Sagunto'],
    ['castillo de sagunto', 'Castell de Sagunt'],
    ['ciudad de las artes', 'Ciutat de les Arts i les Ciències'],
    ['city of arts', 'Ciutat de les Arts i les Ciències'],
    ['mercado central', 'Mercat Central'],
    ['catarroja', 'Catarroja'],
    ['pucol', 'Puçol'],
    ['albufera', 'L’Albufera'],
    ['cabanyal', 'El Cabanyal'],
  ])('answers "%s" with %s', (text, name) => expect(find(text)).toBe(name));

  it('finds nothing for nonsense, blanks and punctuation', () => {
    for (const text of ['zzz', '', '   ', '’']) expect(find(text)).toBeNull();
  });

  it('prefers a whole name to the beginning of another', () => {
    expect(findPlace([{ name: 'Torrent Avinguda' }, { name: 'Torrent' }], 'torrent')?.name).toBe('Torrent');
  });
});

describe('stationsOf', () => {
  const stations = stationsOf(network as unknown as Network);

  it('lists each rail station once, with a place', () => {
    expect(new Set(stations.map(({ name }) => name)).size).toBe(stations.length);
    expect(stations.length).toBeGreaterThan(100);
    for (const { x, z } of stations) expect(Number.isFinite(x + z)).toBe(true);
  });

  it('tells a tram stop from the station of a town with the same name', () => {
    expect(stations.filter(({ name }) => name.startsWith('Sagunt'))).toHaveLength(2);
  });
});
