import type { Place } from './model.ts';

/** Names people actually use, with an approximate centre. Used for the summary and the signs. */
export interface Zone {
  name: string;
  lon: number;
  lat: number;
}

export const ZONES: readonly Zone[] = [
  { name: 'El Carmen', lon: -0.3794, lat: 39.4787 },
  { name: 'Ruzafa', lon: -0.3727, lat: 39.4617 },
  { name: 'El Ensanche', lon: -0.3668, lat: 39.4672 },
  { name: 'Extramurs', lon: -0.386, lat: 39.4708 },
  { name: 'Campanar', lon: -0.3962, lat: 39.4832 },
  { name: 'Benimaclet', lon: -0.3585, lat: 39.4865 },
  { name: 'Mestalla', lon: -0.3583, lat: 39.4746 },
  { name: 'Algirós', lon: -0.343, lat: 39.4766 },
  { name: 'El Cabanyal', lon: -0.3297, lat: 39.4703 },
  { name: 'El Grao', lon: -0.3345, lat: 39.4612 },
  { name: 'Quatre Carreres', lon: -0.3647, lat: 39.4527 },
  { name: 'Patraix', lon: -0.3965, lat: 39.4602 },
  { name: 'L’Olivereta', lon: -0.4035, lat: 39.4703 },
  { name: 'Jesús', lon: -0.3857, lat: 39.4527 },
  { name: 'La Saïdia', lon: -0.3752, lat: 39.4872 },
  { name: 'Benicalap', lon: -0.3905, lat: 39.4935 },
];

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
