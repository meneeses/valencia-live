import type { Place } from './model.ts';

/** Names people actually use, in Valencian, with an approximate centre. Used for the summary and the signs. */
export interface Zone {
  name: string;
  /** What else to find it by. */
  also?: readonly string[];
  lon: number;
  lat: number;
}

export const ZONES: readonly Zone[] = [
  { name: 'El Carme', also: ['El Carmen', 'Barrio del Carmen'], lon: -0.3794, lat: 39.4787 },
  { name: 'Russafa', also: ['Ruzafa'], lon: -0.3727, lat: 39.4617 },
  { name: 'L’Eixample', also: ['El Ensanche', 'Ensanche'], lon: -0.3668, lat: 39.4672 },
  { name: 'Extramurs', lon: -0.386, lat: 39.4708 },
  { name: 'Campanar', lon: -0.3962, lat: 39.4832 },
  { name: 'Benimaclet', lon: -0.3585, lat: 39.4865 },
  { name: 'Mestalla', lon: -0.3583, lat: 39.4746 },
  { name: 'Algirós', lon: -0.343, lat: 39.4766 },
  { name: 'El Cabanyal', also: ['El Cabañal', 'Cabañal'], lon: -0.3297, lat: 39.4703 },
  { name: 'El Grau', also: ['El Grao', 'Grao'], lon: -0.3345, lat: 39.4612 },
  { name: 'Quatre Carreres', lon: -0.3647, lat: 39.4527 },
  { name: 'Patraix', lon: -0.3965, lat: 39.4602 },
  { name: 'L’Olivereta', lon: -0.4035, lat: 39.4703 },
  { name: 'Jesús', lon: -0.3857, lat: 39.4527 },
  { name: 'La Saïdia', also: ['La Zaidía', 'Zaidia'], lon: -0.3752, lat: 39.4872 },
  { name: 'Benicalap', lon: -0.3905, lat: 39.4935 },
];

export interface Town extends Zone {
  /** 1 for the ones to name first when seen from far away. */
  rank: 1 | 2 | 3;
}

/** The towns of the metropolitan area, with the names that they use themselves. */
export const TOWNS: readonly Town[] = [
  { name: 'València', lon: -0.3763, lat: 39.4699, rank: 1 },
  { name: 'Sagunt / Sagunto', lon: -0.2737, lat: 39.6795, rank: 1 },
  { name: 'Port de Sagunt', lon: -0.2222, lat: 39.6605, rank: 2 },
  { name: 'Puçol', lon: -0.3028, lat: 39.6155, rank: 2 },
  { name: 'El Puig', lon: -0.3035, lat: 39.589, rank: 3 },
  { name: 'Massamagrell', lon: -0.3298, lat: 39.5705, rank: 2 },
  { name: 'Alboraia', lon: -0.3505, lat: 39.4998, rank: 2 },
  { name: 'Montcada', lon: -0.3953, lat: 39.5455, rank: 2 },
  { name: 'Burjassot', lon: -0.4132, lat: 39.5095, rank: 2 },
  { name: 'Bétera', lon: -0.4617, lat: 39.592, rank: 2 },
  { name: 'Paterna', lon: -0.4406, lat: 39.5028, rank: 1 },
  { name: 'Manises', lon: -0.4632, lat: 39.4915, rank: 2 },
  { name: 'Aeroport', lon: -0.4775, lat: 39.4885, rank: 3 },
  { name: 'Quart de Poblet', lon: -0.4393, lat: 39.4815, rank: 3 },
  { name: 'Mislata', lon: -0.4178, lat: 39.4755, rank: 2 },
  { name: 'Xirivella', lon: -0.4283, lat: 39.4632, rank: 3 },
  { name: 'Aldaia', lon: -0.4602, lat: 39.4655, rank: 2 },
  { name: 'Alaquàs', lon: -0.461, lat: 39.4568, rank: 3 },
  { name: 'Torrent', lon: -0.4655, lat: 39.4371, rank: 1 },
  { name: 'Picanya', lon: -0.4337, lat: 39.4357, rank: 3 },
  { name: 'Paiporta', lon: -0.4178, lat: 39.4278, rank: 2 },
  { name: 'Benetússer', lon: -0.3962, lat: 39.4243, rank: 3 },
  { name: 'Alfafar', lon: -0.3905, lat: 39.4218, rank: 3 },
  { name: 'Massanassa', lon: -0.3987, lat: 39.4108, rank: 3 },
  { name: 'Catarroja', lon: -0.4035, lat: 39.4025, rank: 1 },
  { name: 'Albal', lon: -0.4155, lat: 39.3965, rank: 2 },
  { name: 'Silla', lon: -0.4118, lat: 39.3627, rank: 1 },
  { name: 'Picassent', lon: -0.459, lat: 39.3625, rank: 2 },
  { name: 'Sollana', lon: -0.3815, lat: 39.277, rank: 3 },
  { name: 'El Saler', lon: -0.3318, lat: 39.383, rank: 2 },
  { name: 'L’Albufera', lon: -0.352, lat: 39.335, rank: 1 },
  { name: 'El Palmar', lon: -0.3195, lat: 39.3135, rank: 3 },
];

/** The city's own services (bikes, traffic, parking, air stations) stop at about its limits. */
export const CITY_CENTRE = { lon: -0.3763, lat: 39.4699 };
export const CITY_REACH_KM = 5.5;

const KM_PER_DEG_LAT = 111.03;
const KM_PER_DEG_LON = KM_PER_DEG_LAT * Math.cos((39.47 * Math.PI) / 180);
const MAX_KM = 1.2;

export function distanceKm(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
  return Math.hypot((a.lon - b.lon) * KM_PER_DEG_LON, (a.lat - b.lat) * KM_PER_DEG_LAT);
}

/** The nearest zone, or null for places too far from all of them. */
export function zoneOf(place: Pick<Place, 'lon' | 'lat'>): Zone | null {
  let best: Zone | null = null;
  let bestKm = MAX_KM;
  for (const zone of ZONES) {
    const km = distanceKm(place, zone);
    if (km < bestKm) [best, bestKm] = [zone, km];
  }
  return best;
}
