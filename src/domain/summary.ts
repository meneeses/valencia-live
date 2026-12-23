import type { AirLevel, AirReading, BikeStation, TrafficSegment } from './model.ts';
import { zoneOf } from './zones.ts';

/**
 * The city in one line, as facts instead of prose: the words live in i18n, in two languages.
 * A part is null when there is no data to support it, and then it is simply not said.
 */
export interface Summary {
  bikes: { kind: 'scarce' | 'low' | 'fine'; zone: string | null; total: number } | null;
  traffic: { kind: 'flowing' | 'busy' | 'heavy'; troubled: number; known: number } | null;
  air: { level: AirLevel } | null;
}

/** Share of docks holding a bike below which a zone is running out. */
const SCARCE_SHARE = 0.12;
const LOW_SHARE = 0.25;
/** A zone with one or two stations says more about a corner than about a neighbourhood. */
const MIN_STATIONS = 4;

const BUSY_SHARE = 0.06;
const HEAVY_SHARE = 0.15;

export function summarise(city: {
  bikes?: BikeStation[] | undefined;
  traffic?: TrafficSegment[] | undefined;
  air?: AirReading[] | undefined;
}): Summary {
  return {
    bikes: city.bikes?.length ? summariseBikes(city.bikes) : null,
    traffic: city.traffic ? summariseTraffic(city.traffic) : null,
    air: city.air?.length ? { level: typicalLevel(city.air) } : null,
  };
}

function summariseBikes(stations: BikeStation[]): NonNullable<Summary['bikes']> {
  const zones = new Map<string, { bikes: number; docks: number; stations: number }>();
  let total = 0;
  for (const station of stations) {
    total += station.bikes;
    const zone = zoneOf(station)?.name;
    if (!zone) continue;
    const sum = zones.get(zone) ?? { bikes: 0, docks: 0, stations: 0 };
    sum.bikes += station.bikes;
    sum.docks += station.bikes + station.freeDocks;
    sum.stations += 1;
    zones.set(zone, sum);
  }

  let emptiest: { name: string; share: number } | null = null;
  for (const [name, zone] of zones) {
    if (zone.stations < MIN_STATIONS || zone.docks === 0) continue;
    const share = zone.bikes / zone.docks;
    if (!emptiest || share < emptiest.share) emptiest = { name, share };
  }

  if (!emptiest || emptiest.share >= LOW_SHARE) return { kind: 'fine', zone: null, total };
  return { kind: emptiest.share < SCARCE_SHARE ? 'scarce' : 'low', zone: emptiest.name, total };
}

function summariseTraffic(segments: TrafficSegment[]): Summary['traffic'] {
  const known = segments.filter((segment) => segment.state !== 'unknown');
  if (known.length === 0) return null;
  const jammed = known.filter((segment) => segment.state === 'jammed').length;
  const dense = known.filter((segment) => segment.state === 'dense').length;
  // Closed stretches are usually roadworks, not congestion, so they do not count.
  const pressure = (dense + jammed * 2) / known.length;
  const kind = pressure >= HEAVY_SHARE ? 'heavy' : pressure >= BUSY_SHARE ? 'busy' : 'flowing';
  return { kind, troubled: dense + jammed, known: known.length };
}

/** The upper median: the level that at least half of the stations reach or improve on. */
function typicalLevel(readings: AirReading[]): AirLevel {
  const levels = readings.map((reading) => reading.level).toSorted((a, b) => a - b);
  return levels[levels.length >> 1]!;
}
