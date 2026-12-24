import { project } from './projection.ts';

/** The city that is not a route: its days, its falles, and what one needs in the street. */
export type SpotKind = 'falles' | 'fonts' | 'banys' | 'refugis';
export const SPOT_KINDS: readonly SpotKind[] = ['falles', 'fonts', 'banys', 'refugis'];

type Row = [name: string, x: number, z: number];
/** What `npm run terreta:build` writes. */
export interface TerretaFile {
  /** The year of the monuments, mottos and artists. */
  year: number;
  falles: [...Row, founded: number, motto: string, artist: string][];
  fonts: Row[];
  banys: Row[];
  refugis: Row[];
}

export interface CitySpot {
  id: string;
  kind: SpotKind;
  name: string;
  x: number;
  z: number;
  founded?: number;
  motto?: string;
  artist?: string;
}

export const spotsOf = (file: TerretaFile, kind: SpotKind): CitySpot[] =>
  file[kind].map(([name, x, z, founded, motto, artist], i) => ({
    id: `${kind}${i}`, kind, name, x, z,
    ...(founded && { founded }), ...(motto && { motto }), ...(artist && { artist }),
  }));

export const closest = (spots: readonly CitySpot[], at: { x: number; z: number }, most: number, reach = Infinity): (CitySpot & { metres: number })[] =>
  spots.map((spot) => ({ ...spot, metres: Math.hypot(spot.x - at.x, spot.z - at.z) })).filter(({ metres }) => metres <= reach).sort((a, b) => a.metres - b.metres).slice(0, most);

// ---- the days of the year ----------------------------------------------------------------

export type FestaId = 'reis' | 'vicentMartir' | 'crida' | 'mascletaes' | 'falles' | 'marinera' | 'vicentFerrer' | 'mareDeu' | 'corpus' | 'santJoan' | 'batalla' | 'nou';

export interface Festa {
  id: FestaId;
  /** Days as YYYY-MM-DD. The same one twice when it lasts one day. */
  first: string;
  last: string;
  /** From today to its first day, zero while it lasts. */
  days: number;
  at: { name: string; x: number; z: number };
}

const DAY = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const day = (year: number, month: number, date: number) => Date.UTC(year, month - 1, date);
/** Sunday is 0. */
const weekday = (time: number) => new Date(time).getUTCDay();
const lastSunday = (year: number, month: number) => {
  const end = day(year, month + 1, 0);
  return end - weekday(end) * DAY;
};

/** Easter Sunday, by the method of Meeus, Jones and Butcher. */
export function easter(year: number): number {
  const [a, b, c] = [year % 19, Math.floor(year / 100), year % 100];
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return day(year, Math.floor(n / 31), (n % 31) + 1);
}

const place = (name: string, lon: number, lat: number) => {
  const [x, z] = project(lon, lat);
  return { name, x, z };
};
const HALL = place('Plaça de l’Ajuntament', -0.3763, 39.4699);
const CATHEDRAL = place('Catedral de València', -0.3753, 39.4756);
const VIRGIN = place('Plaça de la Mare de Déu', -0.3757, 39.4766);
const TOWERS = place('Torres de Serrans', -0.376, 39.4792);
const CABANYAL = place('El Cabanyal', -0.3297, 39.4697);
const BEACH = place('Platja de la Malva-rosa', -0.3243, 39.4785);
const PROMENADE = place('Passeig de l’Albereda', -0.3634, 39.4723);

/** Every Thursday at noon, for a thousand years: the farmers settle who waters and when. */
export const TRIBUNAL = place('Porta dels Apòstols', -0.3756, 39.4762);

function festesOf(year: number) {
  const sunday = easter(year);
  const may = day(year, 5, 1);
  const one = (id: FestaId, at: Festa['at'], first: number, last = first) => ({ id, at, span: [first, last] as [number, number] });
  return [
    one('reis', HALL, day(year, 1, 5)),
    one('vicentMartir', CATHEDRAL, day(year, 1, 22)),
    one('crida', TOWERS, lastSunday(year, 2)),
    one('mascletaes', HALL, day(year, 3, 1), day(year, 3, 19)),
    one('falles', HALL, day(year, 3, 15), day(year, 3, 19)),
    one('marinera', CABANYAL, sunday - 7 * DAY, sunday),
    one('vicentFerrer', VIRGIN, sunday + 8 * DAY),
    one('mareDeu', VIRGIN, may + (((7 - weekday(may)) % 7) + 7) * DAY),
    one('corpus', VIRGIN, sunday + 63 * DAY),
    one('santJoan', BEACH, day(year, 6, 23)),
    one('batalla', PROMENADE, lastSunday(year, 7)),
    one('nou', HALL, day(year, 10, 9)),
  ];
}

/** Today as the city counts it, whatever the clock of the visitor says. */
const todayIn = (now: number): number => Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(now)}T00:00:00Z`);

/** What comes next, or is on, the first to begin first. */
export function festes(now: number, most: number): Festa[] {
  const today = todayIn(now);
  const year = new Date(today).getUTCFullYear();
  return [year, year + 1]
    .flatMap(festesOf)
    .filter(({ span }) => span[1] >= today)
    .sort((a, b) => a.span[0] - b.span[0])
    .slice(0, most)
    .map(({ id, at, span: [first, last] }) => ({ id, at, first: iso(first), last: iso(last), days: Math.max(0, Math.round((first - today) / DAY)) }));
}

// ---- one word a day ----------------------------------------------------------------------

/** Words of the street, with what they mean in Spanish and in English. */
export const WORDS: readonly [word: string, es: string, en: string][] = [
  ['terreta', 'la tierra de uno, dicho con cariño', 'one’s homeland, said with love'],
  ['socarrat', 'el arroz tostado del fondo de la paella', 'the toasted rice at the bottom of the paella'],
  ['creïlla', 'patata', 'potato'],
  ['mascletà', 'petardos en serie que se oyen con el cuerpo', 'firecrackers in series, felt more than heard'],
  ['vesprada', 'la tarde', 'the afternoon'],
  ['espill', 'espejo', 'mirror'],
  ['pensat i fet', 'dicho y hecho', 'no sooner thought than done'],
  ['bresquilla', 'melocotón', 'peach'],
  ['xiquet', 'niño', 'child'],
  ['séquia', 'acequia, el canal que riega la huerta', 'a channel that waters the fields'],
  ['ninot', 'cada figura de una falla', 'each figure of a falla'],
  ['granera', 'escoba', 'broom'],
  ['a poqueta nit', 'al anochecer', 'at nightfall'],
  ['mocadorà', 'dulces de mazapán en un pañuelo, el 9 de octubre', 'marzipan sweets in a scarf, on 9 October'],
  ['faena', 'trabajo', 'work'],
  ['rabosa', 'zorro', 'fox'],
  ['casal', 'el local donde se reúne una falla', 'the place where the people of a falla meet'],
  ['esmorzaret', 'el almuerzo de media mañana, con calma', 'the mid-morning meal, taken slowly'],
  ['horta', 'los campos regados que rodean la ciudad', 'the watered fields around the city'],
  ['barraca', 'casa de la huerta con el tejado muy inclinado', 'a farmhouse with a very steep roof'],
  ['cremà', 'la noche en que arden las fallas', 'the night when the falles burn'],
  ['iaia', 'abuela', 'grandmother'],
  ['roig', 'rojo', 'red'],
  ['xe!', 'sirve para la sorpresa, el enfado y el saludo', 'for surprise, anger and hello'],
];

export const wordOf = (now: number) => WORDS[Math.floor(todayIn(now) / DAY) % WORDS.length]!;
