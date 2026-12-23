import * as v from 'valibot';
import type { TrafficFlow } from '../domain/model.ts';
import { tidyName } from '../domain/text.ts';
import type { SourceAdapter } from '../resilience/source.ts';
import { cityLayerUrl, tableOf } from './arcgis.ts';

const Table = tableOf(
  v.object({ idtramo: v.nullable(v.string()), des_tramo: v.nullable(v.string()), lectura: v.nullable(v.number()) }),
);

/** Vehicles per hour counted by the loops under the asphalt. Negative means "no reading". */
export const flowFromCity = (): SourceAdapter<TrafficFlow[]> => ({
  id: 'flow-city',
  async load(http) {
    const url = cityLayerUrl('Trafico/MapServer/188', ['idtramo', 'des_tramo', 'lectura'], { geometry: false });
    const { features } = await http(url, Table);
    return {
      observedAt: null,
      data: features.flatMap(({ attributes: row }) =>
        row.idtramo === null || row.lectura === null || row.lectura < 0
          ? []
          : { id: row.idtramo, name: tidyName(row.des_tramo ?? ''), vehiclesPerHour: row.lectura },
      ),
    };
  },
});
