import * as v from 'valibot';
import type { Weather } from '../domain/model.ts';
import type { SourceAdapter } from '../resilience/source.ts';
import { cityLayerUrl, keepRecent, pointsOf } from './arcgis.ts';

const MAX_AGE_MS = 3 * 60 * 60_000;
const MS_TO_KMH = 3.6;

const FIELDS = ['nombre', 'fecha_carg', 'viento_dir', 'viento_vel', 'temperatur', 'humedad_re', 'precipitac'] as const;
const Points = pointsOf(
  v.object({
    nombre: v.string(),
    fecha_carg: v.number(),
    viento_dir: v.nullable(v.number()),
    viento_vel: v.nullable(v.number()),
    temperatur: v.pipe(v.number(), v.minValue(-20), v.maxValue(55)),
    humedad_re: v.number(),
    precipitac: v.nullable(v.number()),
  }),
);

/** Five municipal stations summed up in one line. Medians, so one bad sensor cannot win. */
export const weatherFromCity = (): SourceAdapter<Weather> => ({
  id: 'weather-city',
  async load(http) {
    const { features } = await http(cityLayerUrl('MedioAmbiente/MapServer/157', FIELDS, { geometry: true }), Points);
    const rows = keepRecent(features.map((f) => f.properties), (row) => row.fecha_carg, MAX_AGE_MS);
    const winds = rows.flatMap((row) =>
      row.viento_dir === null || row.viento_vel === null ? [] : { from: row.viento_dir, speed: row.viento_vel },
    );
    return {
      observedAt: Math.max(...rows.map((row) => row.fecha_carg)),
      data: {
        method: 'measured',
        temperatureC: median(rows.map((row) => row.temperatur)),
        humidityPct: median(rows.map((row) => row.humedad_re)),
        windKmh: winds.length ? median(winds.map((wind) => wind.speed)) * MS_TO_KMH : 0,
        windFromDeg: meanDirection(winds),
        rainMm: Math.max(0, ...rows.map((row) => row.precipitac ?? 0)),
      },
    };
  },
});

export function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Averages directions as vectors: the mean of 350 and 10 degrees is 0, not 180. */
export function meanDirection(winds: { from: number; speed: number }[]): number {
  let east = 0;
  let north = 0;
  for (const { from, speed } of winds) {
    east += speed * Math.sin((from * Math.PI) / 180);
    north += speed * Math.cos((from * Math.PI) / 180);
  }
  return ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
}
