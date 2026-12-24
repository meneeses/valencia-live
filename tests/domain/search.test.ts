import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import tracks from '../../src/data/tracks.json';
import { LANDMARKS, TOWN_PLACES, ZONE_PLACES } from '../../src/domain/places.ts';
import { fixedEntries, isClose, kindFor, nearest, plain, search, type PlacesFile } from '../../src/domain/search.ts';
import { stationsOf, type Network } from '../../src/domain/timetable.ts';

const file = JSON.parse(readFileSync('public/places.json', 'utf8')) as PlacesFile;
const entries = fixedEntries(LANDMARKS, TOWN_PLACES, ZONE_PLACES, stationsOf(tracks as unknown as Network), file);
const centre = { x: -700, z: -400 };
const find = (text: string, from = centre) => search(entries, text, from).map(({ entry }) => entry);
const first = (text: string, from = centre) => find(text, from)[0]?.name ?? null;

describe('plain', () => {
  it('drops accents, capitals and punctuation', () => expect(plain('  L’Àgora, Puçol ')).toBe('l agora pucol'));
});

describe('search', () => {
  it.each([
    ['Estació del Nord', 'Estació del Nord'],
    ['estacio del nord', 'Estació del Nord'],
    ['Estación del Norte', 'Estació del Nord'],
    ['north station', 'Estació del Nord'],
    ['SAGUNTO', 'Sagunt / Sagunto'],
    ['castillo de sagunto', 'Castell de Sagunt'],
    ['ciudad de las artes', 'Ciutat de les Arts i les Ciències'],
    ['city of arts', 'Ciutat de les Arts i les Ciències'],
    ['mercado central', 'Mercat Central'],
    ['catarroja', 'Catarroja'],
    ['pucol', 'Puçol'],
    ['albufera', 'L’Albufera'],
    ['cabanyal', 'El Cabanyal'],
    ['ruzafa', 'Russafa'],
    ['el ensanche', 'L’Eixample'],
    ['barrio del carmen', 'El Carme'],
    ['plaza de toros', 'Plaça de Bous'],
  ])('answers "%s" with %s', (text, name) => expect(first(text)).toBe(name));

  it('finds a street under its Spanish name, the nearest of its name first', () => {
    const [street] = find('calle colon');
    expect(street).toMatchObject({ name: 'Carrer de Colón', group: 'street' });
    expect(Math.hypot(street!.at!.x - centre.x, street!.at!.z - centre.z)).toBeLessThan(800);
    expect(first('calle de la paz')).not.toBeNull();
  });

  it('puts the nearest first when a kind of place is asked for', () => {
    const hits = search(entries, 'farmacia', centre);
    expect(hits.every(({ entry }) => entry.kind === 'pharmacy')).toBe(true);
    expect(hits.map(({ metres }) => metres)).toEqual(hits.map(({ metres }) => metres!).toSorted((a, b) => a - b));
    expect(hits[0]!.metres).toBeLessThan(400);
  });

  it('forgives a slip of the finger, and only when nothing fits better', () => {
    expect(first('micalte')).toBe('El Micalet');
    expect(first('oceanografik')).toBe('L’Oceanogràfic');
  });

  it('leaves out the number of the house, which the map does not have', () => {
    expect(first('calle colon 23')).toBe('Carrer de Colón');
    expect(first('Carrer de Colón, 5 B')).toBe('Carrer de Colón');
    expect(first('calle colon nº 7')).toBe('Carrer de Colón');
  });

  it('finds nothing for nonsense, blanks and punctuation', () => {
    for (const text of ['zzzqx', '', '   ', '’']) expect(find(text)).toEqual([]);
  });

  it('answers while someone types', () => {
    search(entries, 'warm up', centre);
    const start = performance.now();
    for (const text of ['c', 'ca', 'carrer', 'carrer de sant vicent']) search(entries, text, centre);
    expect((performance.now() - start) / 4).toBeLessThan(150);
  });
});

describe('kindFor', () => {
  it('knows whole words, and long enough beginnings', () => {
    expect([kindFor('Farmacias'), kindFor('farm'), kindFor('fa'), kindFor('colon')]).toEqual(['pharmacy', 'pharmacy', null, null]);
  });
});

describe('isClose', () => {
  it('counts a swap as one mistake', () => {
    expect([isClose('micalte', 'micalet', 1), isClose('abc', 'abcde', 1), isClose('nord', 'nard', 1), isClose('nord', 'nart', 1)]).toEqual([true, false, true, false]);
  });
});

describe('nearest', () => {
  it('respects the reach', () => {
    expect(nearest(entries, centre)?.name).toBeTruthy();
    expect(nearest(entries, { x: 90_000, z: 0 }, 100)).toBeNull();
  });
});
