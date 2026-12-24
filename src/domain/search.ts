import { project } from './projection.ts';
import type { Destination } from './places.ts';
import type { Station } from './timetable.ts';

export type Group = 'landmark' | 'town' | 'zone' | 'station' | 'street' | 'poi' | 'bikes' | 'parking' | 'air' | 'traffic' | 'vehicle' | 'line' | 'busstop';

/** One thing that the search box can find. */
export interface Entry {
  name: string;
  group: Group;
  /** Metres on the map, or null for what moves. */
  at: { x: number; z: number } | null;
  /** How close to go, and from which side to look. */
  distance: number;
  from?: number | undefined;
  /** What sort of place, for points of interest. */
  kind?: string | undefined;
  /** The name in the timetable, for stations. */
  stop?: string;
  /** What to open, for things with live data. */
  ref?: { layer: 'buses' | 'rail' | 'bikes' | 'traffic' | 'air' | 'parking'; id: string };
  detail?: string;
  /** The line to open, for lines. */
  line?: string;
  keys: readonly string[];
}

export interface Hit {
  entry: Entry;
  /** From the middle of the map, or null for what moves. */
  metres: number | null;
}

/** The packed index written by scripts/places-build.mjs. */
export interface PlacesFile {
  kinds: string[];
  streets: [name: string, x: number, z: number][];
  places: [name: string, kind: number, x: number, z: number][];
}

const ACCENTS = /\p{Diacritic}/gu;
/** Words that people leave out, or write in the other language. */
const SMALL_WORDS = new Set(['de', 'del', 'la', 'el', 'l', 'les', 'los', 'las', 'els', 'the', 'of', 'i', 'y', 'd']);
/** The map speaks Valencian. Visitors ask in Spanish or in English. */
const SAME_WORD = new Map(
  Object.entries({
    carrer: 'calle c street', avinguda: 'avenida av avda avd avenue', placa: 'plaza pl plz square', passeig: 'paseo', cami: 'camino', pont: 'puente bridge',
    mercat: 'mercado market', esglesia: 'iglesia church', estacio: 'estacion station', platja: 'playa beach', jardi: 'jardin garden', jardins: 'jardines gardens',
    parc: 'parque park', museu: 'museo museum', sant: 'san', castell: 'castillo castle', port: 'puerto', universitat: 'universidad university', ajuntament: 'ayuntamiento', torres: 'towers',
  }).flatMap(([ours, theirs]) => theirs.split(' ').map((word) => [word, ours] as const)),
);
const STREET_WORDS = /^(carrer|avinguda|placa|passeig|cami|ronda|travessera|gran via) /;

/** Lower case, without accents or punctuation. */
export const plain = (text: string): string => text.normalize('NFD').replace(ACCENTS, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The words that matter, in one language. */
export function normal(text: string): string {
  const words = plain(text).split(' ');
  const kept = words.map((word) => (word.length === 1 && words.length === 1 ? word : (SAME_WORD.get(word) ?? word))).filter((word) => !SMALL_WORDS.has(word));
  return (kept.length ? kept : words).join(' ');
}

export const keysOf = (...names: readonly string[]): string[] => [...new Set(names.map(normal).filter(Boolean))];

/** What people type when they want any of a kind, in the three languages, whole or the beginning. */
const KIND_WORDS: Record<string, string> = {
  pharmacy: 'farmacia farmacias pharmacy pharmacies chemist',
  grocery: 'supermercado supermercados supermarket supermarkets supermercat mercadona consum groceries',
  cafe: 'cafe cafes cafeteria coffee heladeria horchata bakery panaderia forn',
  food: 'restaurante restaurantes restaurant restaurants comer food paella',
  bar: 'bar bares bars cerveza beer',
  museum: 'museo museos museum museums museu monumento monument sights',
  culture: 'teatro theatre cine cinema biblioteca library',
  health: 'hospital hospitales hospitals medico doctor clinica dentista dentist',
  hotel: 'hotel hoteles hotels hostal hostel',
  park: 'parque parques park parks parc jardin garden playground',
  sport: 'gimnasio piscina pool sport deporte estadio stadium',
  school: 'colegio escuela school universidad university',
  shop: 'tienda tiendas shop shops ropa clothes',
  service: 'correos post policia police banco bank gasolinera fuel lavanderia laundry',
  worship: 'iglesia church iglesias churches cementerio cemetery',
  bikes: 'bici bicis bicicleta bike bikes valenbisi',
  parking: 'parking aparcamiento aparcar park garaje',
  station: 'metro tranvia tram tren train trains estacion station',
};

/** The kind that a whole word stands for. "Farm" is on its way to "farmacia"; "far" could be anything. */
export function kindFor(text: string): string | null {
  const typed = plain(text);
  if (typed.length < 3) return null;
  const words = Object.entries(KIND_WORDS).map(([kind, list]) => [kind, list.split(' ')] as const);
  const whole = words.find(([, list]) => list.includes(typed));
  const begun = typed.length >= 4 ? words.find(([, list]) => list.some((word) => word.startsWith(typed))) : undefined;
  return (whole ?? begun)?.[0] ?? null;
}

const destinationEntry = (group: Group) => ({ name, also = [], lon, lat, distance, from }: Destination): Entry => {
  const [x, z] = project(lon, lat);
  return { name, group, at: { x, z }, distance, from, keys: keysOf(name, ...also) };
};

/** Everything that stays where it is. Built once. */
export function fixedEntries(landmarks: readonly Destination[], towns: readonly Destination[], zones: readonly Destination[], stations: readonly Station[], file: PlacesFile | null): Entry[] {
  return [
    ...landmarks.map(destinationEntry('landmark')),
    ...towns.map(destinationEntry('town')),
    ...stations.map(({ name, stop, x, z }): Entry => ({ name, stop, group: 'station', at: { x, z }, distance: 420, keys: keysOf(name) })),
    ...zones.map(destinationEntry('zone')),
    ...(file?.streets ?? []).map(([name, x, z]): Entry => {
      const [key = ''] = keysOf(name);
      const bare = key.replace(STREET_WORDS, '');
      return { name, group: 'street', at: { x, z }, distance: 420, keys: bare === key ? [key] : [key, bare] };
    }),
    ...(file?.places ?? []).map(([name, kind, x, z]): Entry => ({ name, group: 'poi', kind: file!.kinds[kind], at: { x, z }, distance: 320, keys: keysOf(name) })),
  ];
}

const WEIGHT: Record<Group, number> = { landmark: 0.95, town: 0.8, zone: 0.78, station: 0.75, line: 0.9, vehicle: 0.6, street: 0.45, parking: 0.3, bikes: 0.25, busstop: 0.22, air: 0.2, poi: 0.2, traffic: 0 };
/** Two entries with one name this close are the same place for whoever is looking for it. */
const SAME_PLACE_METRES = 700;

/** How well a name answers what was typed; 0 for not at all. */
function fit(key: string, wanted: string, words: readonly string[]): number {
  if (key === wanted) return 4;
  if (key.startsWith(wanted)) return 3;
  const spaced = ` ${key}`;
  if (spaced.includes(` ${wanted}`)) return 2;
  return words.length > 1 && words.every((word) => spaced.includes(` ${word}`)) ? 1 : 0;
}

/** At most `most` letters added, lost, changed or swapped. */
export function isClose(a: string, b: string, most: number): boolean {
  if (Math.abs(a.length - b.length) > most) return false;
  let [before, row]: number[][] = [[], Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      let best = Math.min(row![j]! + 1, next[j - 1]! + 1, row![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, before![j - 2]! + 1);
      next.push(best);
    }
    [before, row] = [row, next];
  }
  return row![b.length]! <= most;
}

function almost(key: string, words: readonly string[]): boolean {
  const own = key.split(' ');
  return words.every((word) => own.some((other) => other === word || (word.length >= 4 && isClose(word, other, word.length >= 8 ? 2 : 1))));
}

/** "Carrer de Colón, 23": the map has no numbers, so the street is the best answer. */
const HOUSE_NUMBER = /^(.*?\p{L}.*?)[,\s]+(?:n[ºo.]*\s*)?\d{1,3}\s?\p{L}?$/u;

export function search(entries: readonly Entry[], text: string, from: { x: number; z: number }, limit = 8): Hit[] {
  const hits = find(entries, text, from, limit);
  const [, street] = hits.length ? [] : (HOUSE_NUMBER.exec(text.trim()) ?? []);
  return street ? find(entries, street, from, limit) : hits;
}

/** The best answers first: how well the name fits, then what sort of thing it is, then how near. */
function find(entries: readonly Entry[], text: string, from: { x: number; z: number }, limit = 8): Hit[] {
  if (!plain(text)) return [];
  const metresTo = ({ at }: Entry) => (at ? Math.hypot(at.x - from.x, at.z - from.z) : null);
  const kind = kindFor(text);
  const ofKind = kind
    ? entries
        .filter((entry) => entry.kind === kind || entry.group === kind)
        .map((entry): Hit => ({ entry, metres: metresTo(entry) }))
        .sort((a, b) => a.metres! - b.metres!)
    : [];

  const wanted = normal(text);
  const words = wanted.split(' ');
  const rate = (fits: (key: string) => number) => {
    const rated: { hit: Hit; value: number }[] = [];
    for (const entry of entries) {
      let best = 0;
      for (const key of entry.keys) best = Math.max(best, fits(key));
      if (best === 0) continue;
      const metres = metresTo(entry);
      const near = metres === null ? 0 : 0.7 / (1 + metres / 2_500);
      rated.push({ hit: { entry, metres }, value: best + WEIGHT[entry.group] + near });
    }
    return rated.sort((a, b) => b.value - a.value).map(({ hit }) => hit);
  };
  let named = rate((key) => fit(key, wanted, words));
  if (named.length === 0 && ofKind.length === 0 && wanted.length >= 4) named = rate((key) => (almost(key, words) ? 1 : 0));

  // Someone who types "farmacia" wants the nearest one; but Estació del Nord still wins over it for "estacio nord".
  const landmarks = kind ? named.filter(({ entry }) => entry.group === 'landmark' && entry.keys.includes(wanted)) : [];
  const hits: Hit[] = [];
  for (const hit of [...landmarks, ...ofKind.slice(0, limit), ...named]) {
    if (hits.length >= limit) break;
    const twin = hits.some(
      ({ entry }) => entry === hit.entry || (entry.name === hit.entry.name && entry.at && hit.entry.at && entry.group !== 'vehicle' && Math.hypot(entry.at.x - hit.entry.at.x, entry.at.z - hit.entry.at.z) < (kind ? 60 : SAME_PLACE_METRES)),
    );
    if (!twin) hits.push(hit);
  }
  return hits;
}

/** The nearest of some entries, if there is one within reach. */
export function nearest(entries: Iterable<Entry>, at: { x: number; z: number }, reach = Infinity): Entry | null {
  let best: Entry | null = null;
  let bestDistance = reach;
  for (const entry of entries) {
    if (!entry.at) continue;
    const distance = Math.hypot(entry.at.x - at.x, entry.at.z - at.z);
    if (distance < bestDistance) [best, bestDistance] = [entry, distance];
  }
  return best;
}
