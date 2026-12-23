import * as v from 'valibot';
import type { AirLevel, AirReading } from '../domain/model.ts';
import type { SourceAdapter } from '../resilience/source.ts';
import { cityLayerUrl, keepRecent, pointsOf } from './arcgis.ts';

/** The city's names for the six bands of the European index. */
const LEVELS: Record<string, AirLevel> = {
  buena: 1,
  'razonablemente buena': 2,
  regular: 3,
  desfavorable: 4,
  'muy desfavorable': 5,
  'extremadamente desfavorable': 6,
};

/** Hourly values, published some 40 minutes after the hour. */
const MAX_AGE_MS = 4 * 60 * 60_000;

const pollutant = v.nullable(v.number());
const FIELDS = ['objectid', 'nombre', 'no2', 'pm10', 'pm25', 'o3', 'fecha_carg', 'calidad_am'] as const;
const Points = pointsOf(
  v.object({
    objectid: v.number(),
    nombre: v.string(),
    no2: pollutant,
    pm10: pollutant,
    pm25: pollutant,
    o3: pollutant,
    fecha_carg: v.number(),
    calidad_am: v.nullable(v.string()),
  }),
);

export const airFromCity = (): SourceAdapter<AirReading[]> => ({
  id: 'air-city',
  async load(http) {
    const { features } = await http(cityLayerUrl('MedioAmbiente/MapServer/156', FIELDS, { geometry: true }), Points);
    const recent = keepRecent(features, (f) => f.properties.fecha_carg, MAX_AGE_MS);
    return {
      observedAt: Math.max(...recent.map((f) => f.properties.fecha_carg)),
      data: recent.flatMap(({ geometry, properties: p }) => {
        const level = LEVELS[(p.calidad_am ?? '').trim().toLowerCase()];
        if (!level) return [];
        const [lon, lat] = geometry.coordinates;
        const { no2, pm10, pm25, o3 } = p;
        return { id: String(p.objectid), name: p.nombre, lon, lat, level, method: 'measured' as const, no2, pm10, pm25, o3 };
      }),
    };
  },
});
