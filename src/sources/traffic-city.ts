import * as v from 'valibot';
import type { TrafficSegment, TrafficState } from '../domain/model.ts';
import { tidyName } from '../domain/text.ts';
import type { SourceAdapter } from '../resilience/source.ts';
import { cityLayerUrl, tableOf } from './arcgis.ts';

/** Codes from the layer's own legend; 5 to 9 repeat 0 to 4 for underpasses. */
const STATES: readonly TrafficState[] = ['fluid', 'dense', 'jammed', 'closed', 'unknown'];
const SEVERITY: Record<TrafficState, number> = { unknown: 0, fluid: 1, dense: 2, jammed: 3, closed: 4 };

const Table = tableOf(
  v.object({
    idtramo: v.nullable(v.number()),
    denominacion: v.nullable(v.string()),
    estado: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(9))),
  }),
);

export const trafficFromCity = (): SourceAdapter<TrafficSegment[]> => ({
  id: 'traffic-city',
  async load(http) {
    const url = cityLayerUrl('Trafico/MapServer/192', ['idtramo', 'denominacion', 'estado'], { geometry: false });
    const { features } = await http(url, Table);

    // Some stretches appear in several rows. The worst state wins: it is the useful one.
    const byId = new Map<string, TrafficSegment>();
    for (const { attributes: row } of features) {
      if (row.idtramo === null) continue;
      const id = String(row.idtramo);
      const state = row.estado === null ? 'unknown' : STATES[row.estado % 5]!;
      const known = byId.get(id);
      if (known && SEVERITY[known.state] >= SEVERITY[state]) continue;
      byId.set(id, { id, name: tidyName(row.denominacion ?? ''), state });
    }
    // The layer carries no timestamp, so we cannot claim to know when it was measured.
    return { data: [...byId.values()], observedAt: null };
  },
});
