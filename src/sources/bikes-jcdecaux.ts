import * as v from 'valibot';
import type { BikeStation } from '../domain/model.ts';
import { tidyName } from '../domain/text.ts';
import type { SourceAdapter } from '../resilience/source.ts';

const BASE = 'https://api.cyclocity.fr/contracts/valence/gbfs/v2';
const INFORMATION_TTL_MS = 60 * 60_000;

const Information = v.object({
  data: v.object({
    stations: v.pipe(
      v.array(v.object({ station_id: v.string(), address: v.string(), lat: v.number(), lon: v.number() })),
      v.minLength(1),
    ),
  }),
});

const Status = v.object({
  last_updated: v.number(),
  data: v.object({
    stations: v.pipe(
      v.array(
        v.object({
          station_id: v.string(),
          num_bikes_available: v.pipe(v.number(), v.minValue(0)),
          num_docks_available: v.pipe(v.number(), v.minValue(0)),
          is_installed: v.boolean(),
          is_renting: v.boolean(),
        }),
      ),
      v.minLength(1),
    ),
  }),
});

/** Valenbisi straight from its operator, in the GBFS standard. */
export function bikesFromJcdecaux(): SourceAdapter<BikeStation[]> {
  // Stations rarely move, so their half of the feed is fetched once an hour, not every minute.
  let information: { fetchedAt: number; byId: Map<string, { address: string; lat: number; lon: number }> } | null = null;

  return {
    id: 'bikes-jcdecaux',
    async load(http) {
      if (!information || Date.now() - information.fetchedAt > INFORMATION_TTL_MS) {
        const { data } = await http(`${BASE}/station_information.json`, Information);
        information = { fetchedAt: Date.now(), byId: new Map(data.stations.map((s) => [s.station_id, s])) };
      }
      const { byId } = information;
      const status = await http(`${BASE}/station_status.json`, Status);

      return {
        // The per-station `last_reported` is not used: most stations keep last night's value
        // while their counts keep changing, so it would label good data as old.
        observedAt: status.last_updated * 1000,
        data: status.data.stations.flatMap((station) => {
          const place = byId.get(station.station_id);
          if (!place || !station.is_installed || !station.is_renting) return [];
          return {
            id: station.station_id,
            name: tidyName(place.address),
            lon: place.lon,
            lat: place.lat,
            bikes: station.num_bikes_available,
            freeDocks: station.num_docks_available,
          };
        }),
      };
    },
  };
}
