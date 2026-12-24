import type { Vehicle } from './transit.ts';

/**
 * The city in our own words. Adapters translate every provider into these types, and nothing
 * outside src/sources knows what a provider's payload looks like.
 */
export interface Place {
  id: string;
  name: string;
  lon: number;
  lat: number;
}

export interface BikeStation extends Place {
  bikes: number;
  freeDocks: number;
}

export type TrafficState = 'fluid' | 'dense' | 'jammed' | 'closed' | 'unknown';

/** Geometry is not here: it never changes, so it ships with the app (see src/data/network.json). */
export interface TrafficSegment {
  id: string;
  name: string;
  state: TrafficState;
}

/** One counter under the asphalt. */
export interface TrafficCount {
  id: string;
  vehiclesPerHour: number;
}

/** The six bands of the European Air Quality Index, 1 good to 6 extremely poor. */
export type AirLevel = 1 | 2 | 3 | 4 | 5 | 6;

/** Measured by an instrument in the street, or estimated by a model for the whole area. */
export type Method = 'measured' | 'modelled';

export interface AirReading extends Place {
  level: AirLevel;
  method: Method;
  /** Micrograms per cubic metre; null when the station does not measure it. */
  no2: number | null;
  pm10: number | null;
  pm25: number | null;
  o3: number | null;
}

export interface Weather {
  method: Method;
  temperatureC: number;
  humidityPct: number;
  windKmh: number;
  /** Degrees the wind comes from, clockwise from north. */
  windFromDeg: number;
  rainMm: number;
}

export interface CarPark extends Place {
  totalSpaces: number;
  freeSpaces: number;
}

export type WarningLevel = 'yellow' | 'orange' | 'red';

/** An official weather warning. The words are the agency's own, in Spanish. */
export interface Warning {
  level: WarningLevel;
  phenomenon: string;
  zone: string;
  from: number;
  to: number;
}

/** What the railway says about a line or a station, in its own words. */
export interface Notice {
  id: string;
  /** "C1", and names of stations as in the timetable. */
  lines: string[];
  stops: string[];
  es: string;
  va: string | null;
}

export interface CityData {
  bikes: BikeStation[];
  traffic: TrafficSegment[];
  flow: TrafficCount[];
  air: AirReading[];
  weather: Weather;
  parking: CarPark[];
  buses: Vehicle[];
  trains: Vehicle[];
  longDistance: Vehicle[];
  metro: Vehicle[];
  warnings: Warning[];
  notices: Notice[];
}

export type FeedId = keyof CityData;
export const FEED_IDS: readonly FeedId[] = [
  'buses', 'trains', 'longDistance', 'metro', 'bikes', 'traffic', 'flow', 'parking', 'air', 'weather', 'warnings', 'notices',
];
