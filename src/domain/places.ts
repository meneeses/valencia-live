import { TOWNS, ZONES } from './zones.ts';

/** Somewhere to go to: a name, what else people call it, and how close to go. */
export interface Destination {
  name: string;
  /** The name in the other languages, and short forms. */
  also?: readonly string[];
  lon: number;
  lat: number;
  /** Metres from the camera to the place. */
  distance: number;
  /** From which side it shows its face; without it the camera keeps its own. */
  from?: number;
}

export const LANDMARKS: readonly Destination[] = [
  { name: 'Estació del Nord', also: ['Estación del Norte', 'Estació Nord', 'North Station'], lon: -0.37726, lat: 39.46679, distance: 520, from: 15 },
  { name: 'Estació Joaquín Sorolla', also: ['Joaquin Sorolla'], lon: -0.38164, lat: 39.45884, distance: 700 },
  { name: 'Estació del Cabanyal', also: ['Estación del Cabañal'], lon: -0.33469, lat: 39.47024, distance: 700 },
  { name: 'Estació de Sagunt', also: ['Estación de Sagunto', 'Sagunto station'], lon: -0.27154, lat: 39.6758, distance: 800 },
  { name: 'Aeroport de València', also: ['Aeropuerto de Manises', 'Valencia Airport'], lon: -0.4775, lat: 39.4885, distance: 2_200 },
  { name: 'Port de València', also: ['Puerto de Valencia', 'Port of Valencia'], lon: -0.32112, lat: 39.43568, distance: 2_400 },
  { name: 'Ciutat de les Arts i les Ciències', also: ['Ciudad de las Artes y las Ciencias', 'City of Arts and Sciences', 'CAC'], lon: -0.35265, lat: 39.45621, distance: 1_050, from: 215 },
  { name: 'Palau de les Arts', also: ['Palacio de las Artes', 'Opera'], lon: -0.35592, lat: 39.45805, distance: 480, from: 215 },
  { name: 'L’Hemisfèric', also: ['Hemisférico'], lon: -0.35389, lat: 39.4567, distance: 380, from: 40 },
  { name: 'Museu de les Ciències', also: ['Museo de las Ciencias', 'Science Museum'], lon: -0.35148, lat: 39.45593, distance: 560, from: 40 },
  { name: 'L’Àgora', also: ['Caixaforum'], lon: -0.34973, lat: 39.45392, distance: 420, from: 215 },
  { name: 'Pont de l’Assut de l’Or', also: ['Puente de la Azud del Oro', 'Jamonero'], lon: -0.3498, lat: 39.4547, distance: 560, from: 330 },
  { name: 'El Micalet', also: ['El Miguelete', 'Catedral de València', 'Cathedral'], lon: -0.37562, lat: 39.47532, distance: 330, from: 200 },
  { name: 'Torres de Serrans', also: ['Torres de Serranos', 'Serranos Towers'], lon: -0.376, lat: 39.4792, distance: 300, from: 20 },
  { name: 'Torres de Quart', also: ['Torres de Cuarte', 'Quart Towers'], lon: -0.384, lat: 39.4757, distance: 300, from: 280 },
  { name: 'Mercat Central', also: ['Mercado Central', 'Central Market'], lon: -0.379, lat: 39.4735, distance: 380, from: 60 },
  { name: 'Plaça de Bous', also: ['Plaza de Toros', 'Bullring'], lon: -0.37577, lat: 39.46695, distance: 380, from: 30 },
  { name: 'L’Oceanogràfic', also: ['Oceanográfico', 'Aquarium', 'Acuario'], lon: -0.3478, lat: 39.4527, distance: 420, from: 235 },
  { name: 'Veles e Vents', also: ['Marina de València', 'Marina Real'], lon: -0.32398, lat: 39.4608, distance: 430, from: 230 },
  { name: 'Camp de Mestalla', also: ['Estadio de Mestalla', 'Mestalla stadium'], lon: -0.3583, lat: 39.4746, distance: 560 },
  { name: 'Castell de Sagunt', also: ['Castillo de Sagunto', 'Sagunto Castle', 'Teatre Romà', 'Teatro Romano'], lon: -0.27946, lat: 39.67628, distance: 900, from: 118 },
  { name: 'Jardí del Túria', also: ['Jardín del Turia', 'Turia Gardens'], lon: -0.3665, lat: 39.4745, distance: 1_300 },
  { name: 'Platja de la Malva-rosa', also: ['Playa de la Malvarrosa', 'Malvarrosa', 'Malvarrosa beach'], lon: -0.3245, lat: 39.4795, distance: 1_500 },
];

const SPANISH_TOWNS: Record<string, readonly string[]> = {
  'Sagunt / Sagunto': ['Sagunto', 'Sagunt', 'Morvedre'],
  'Port de Sagunt': ['Puerto de Sagunto'],
  Puçol: ['Puzol'],
  Alboraia: ['Alboraya'],
  Montcada: ['Moncada'],
  Aeroport: ['Aeropuerto', 'Airport'],
  Torrent: ['Torrente'],
  Picanya: ['Picaña'],
  Alaquàs: ['Alacuás'],
  Aldaia: ['Aldaya'],
  Benetússer: ['Benetúser'],
  'L’Albufera': ['La Albufera', 'Albufera lake'],
};

export const TOWN_PLACES: readonly Destination[] = TOWNS.map(({ name, lon, lat, rank }) => ({ name, lon, lat, also: SPANISH_TOWNS[name] ?? [], distance: rank === 1 ? 2_400 : 1_700 }));

export const ZONE_PLACES: readonly Destination[] = ZONES.map(({ name, also = [], lon, lat }) => ({ name, also, lon, lat, distance: 1_500 }));
