import * as v from 'valibot';
import type { TrafficCount } from '../domain/model.ts';
import type { SourceAdapter } from '../resilience/source.ts';
import { cityLayerUrl, keepRecent, tableOf } from './arcgis.ts';

/** Counters report every minute or two; the ones silent for longer than this are broken. */
const MAX_AGE_MS = 45 * 60_000;

const Table = tableOf(
  v.object({ idpm: v.nullable(v.number()), ih: v.nullable(v.number()), fecha_actualizacion: v.nullable(v.number()) }),
);

/**
 * The induction loops under the asphalt, in vehicles per hour. The city also publishes these
 * counts already grouped by street (layer 188), but that layer has no timestamp and its numbers
 * never moved while we watched it. This one says when each value was taken.
 */
export const flowFromCity = (): SourceAdapter<TrafficCount[]> => ({
  id: 'flow-city',
  async load(http) {
    const url = cityLayerUrl('Trafico/MapServer/208', ['idpm', 'ih', 'fecha_actualizacion'], { geometry: false });
    const { features } = await http(url, Table);
    const counting = features.flatMap(({ attributes: { idpm, ih, fecha_actualizacion } }) =>
      idpm === null || ih === null || ih < 0 || fecha_actualizacion === null
        ? []
        : { id: String(idpm), vehiclesPerHour: ih, measuredAt: fecha_actualizacion },
    );
    const recent = keepRecent(counting, (counter) => counter.measuredAt, MAX_AGE_MS);
    return {
      observedAt: Math.max(...recent.map((counter) => counter.measuredAt)),
      data: recent.map(({ id, vehiclesPerHour }) => ({ id, vehiclesPerHour })),
    };
  },
});
