import * as v from 'valibot';
import type { BikeStation } from '../domain/model.ts';
import { tidyName } from '../domain/text.ts';
import type { SourceAdapter } from '../resilience/source.ts';

const Network = v.object({
  network: v.object({
    stations: v.pipe(
      v.array(
        v.object({
          latitude: v.number(),
          longitude: v.number(),
          timestamp: v.string(),
          free_bikes: v.pipe(v.number(), v.minValue(0)),
          empty_slots: v.pipe(v.number(), v.minValue(0)),
          extra: v.object({ uid: v.string(), address: v.string(), renting: v.boolean() }),
        }),
      ),
      v.minLength(1),
    ),
  }),
});

/**
 * The same bikes seen by CityBikes, a volunteer aggregator that polls the operator every few
 * minutes. `extra.uid` is the operator's own station id, so columns keep their identity when
 * the app switches from one source to the other.
 */
export const bikesFromCitybikes = (): SourceAdapter<BikeStation[]> => ({
  id: 'bikes-citybikes',
  async load(http) {
    const { network } = await http('https://api.citybik.es/v2/networks/valenbisi', Network);
    return {
      observedAt: Math.max(...network.stations.map((station) => parseTimestamp(station.timestamp))),
      data: network.stations
        .filter((station) => station.extra.renting)
        .map((station) => ({
          id: station.extra.uid,
          name: tidyName(station.extra.address),
          lon: station.longitude,
          lat: station.latitude,
          bikes: station.free_bikes,
          freeDocks: station.empty_slots,
        })),
    };
  },
});

/** They send "2026-12-23T15:43:11.087529+00:00Z": an offset and a Z, which no parser accepts. */
export const parseTimestamp = (raw: string): number => Date.parse(raw.replace(/([+-]\d\d:\d\d)Z$/, '$1'));
