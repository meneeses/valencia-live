import * as v from 'valibot';
import type { CarPark } from '../domain/model.ts';
import { tidyName } from '../domain/text.ts';
import type { SourceAdapter } from '../resilience/source.ts';
import { cityLayerUrl, keepRecent, pointsOf } from './arcgis.ts';

/** The working car parks update every minute or two; the others stopped months or years ago. */
const MAX_AGE_MS = 60 * 60_000;

const FIELDS = ['objectid', 'nombre', 'plazastota', 'plazaslibr', 'ultima_mod'] as const;
const Points = pointsOf(
  v.object({
    objectid: v.number(),
    nombre: v.string(),
    plazastota: v.number(),
    plazaslibr: v.number(),
    ultima_mod: v.nullable(v.number()),
  }),
);

/**
 * The layer lists 25 car parks but only some still report. The rest keep a negative count or
 * a plausible one with an ancient date ("0 free", eight months old), so both are checked.
 */
export const parkingFromCity = (): SourceAdapter<CarPark[]> => ({
  id: 'parking-city',
  async load(http) {
    const { features } = await http(cityLayerUrl('Trafico/MapServer/194', FIELDS, { geometry: true }), Points);
    const reporting = features.filter(({ properties: p }) => p.plazaslibr >= 0 && p.plazastota > 0);
    const recent = keepRecent(reporting, (f) => f.properties.ultima_mod ?? 0, MAX_AGE_MS);
    return {
      observedAt: Math.max(...recent.map((f) => f.properties.ultima_mod ?? 0)),
      data: recent.map(({ geometry, properties: p }) => ({
        id: String(p.objectid),
        name: tidyName(p.nombre),
        lon: geometry.coordinates[0],
        lat: geometry.coordinates[1],
        totalSpaces: p.plazastota,
        freeSpaces: Math.min(p.plazaslibr, p.plazastota),
      })),
    };
  },
});
