import * as v from 'valibot';
import { BusFleet } from '../domain/fleet.ts';
import type { Network } from '../domain/timetable.ts';
import type { Vehicle } from '../domain/transit.ts';
import type { SourceAdapter } from '../resilience/source.ts';
import { project } from '../domain/projection.ts';
import { keepRecent } from './arcgis.ts';

/** Every bus at once. The one-layer-per-line version of the same service needs 48 requests. */
const URL = 'https://geoportal.valencia.es/server/rest/services/EMT/Seguimiento_EMT/MapServer/384/query?where=1%3D1&outFields=linea%2Ctrayecto%2Cfecha&outSR=4326&geometryPrecision=6&f=json';

/** Some buses keep an old position after going home. */
const MAX_AGE_MS = 3 * 60_000;

const Buses = v.object({
  features: v.array(
    v.object({
      attributes: v.object({ linea: v.string(), trayecto: v.nullable(v.string()), fecha: v.number() }),
      geometry: v.object({ x: v.number(), y: v.number() }),
    }),
  ),
});

export const busesFromEmt = (loadNetwork: () => Promise<Network>): SourceAdapter<Vehicle[]> => {
  let fleet: BusFleet | null = null;
  return {
    id: 'buses-emt',
    async load(http) {
      const [{ features }, network] = await Promise.all([http(URL, Buses), loadNetwork()]);
      fleet ??= new BusFleet(network);
      // An empty list is true in the middle of the night, when nothing runs. A list of old
      // positions is not an answer.
      if (features.length === 0) return { observedAt: null, data: fleet.update([]) };
      const recent = keepRecent(features, (bus) => bus.attributes.fecha, MAX_AGE_MS);
      return {
        observedAt: Math.max(...recent.map((bus) => bus.attributes.fecha)),
        data: fleet.update(
          recent.map(({ attributes: { linea, trayecto, fecha }, geometry: { x: lon, y: lat } }) => {
            const [x, z] = project(lon, lat);
            return { line: linea.trim(), journey: trayecto ?? '', lon, lat, x, z, at: fecha };
          }),
        ),
      };
    },
  };
};
