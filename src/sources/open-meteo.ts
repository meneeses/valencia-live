import * as v from 'valibot';
import type { AirLevel, AirReading, Weather } from '../domain/model.ts';
import type { SourceAdapter } from '../resilience/source.ts';

/**
 * The stand-in for the city's own stations. These are model estimates for the area, not
 * measurements, and the domain model says so in `method` so that the UI can say so too.
 */
const CENTRE = { lat: 39.47, lon: -0.376 };
const COMMON = `latitude=${CENTRE.lat}&longitude=${CENTRE.lon}&timeformat=unixtime`;

const AirPayload = v.object({
  current: v.object({
    time: v.number(),
    european_aqi: v.pipe(v.number(), v.minValue(0)),
    pm10: v.number(),
    pm2_5: v.number(),
    nitrogen_dioxide: v.number(),
    ozone: v.number(),
  }),
});

/** 0-20 good, 20-40 fair, 40-60 moderate, 60-80 poor, 80-100 very poor, above that extreme. */
export const levelFromEuropeanIndex = (index: number): AirLevel =>
  Math.min(6, Math.max(1, Math.ceil(index / 20))) as AirLevel;

export const airFromOpenMeteo = (): SourceAdapter<AirReading[]> => ({
  id: 'air-open-meteo',
  async load(http) {
    const { current } = await http(
      `https://air-quality-api.open-meteo.com/v1/air-quality?${COMMON}&current=european_aqi,pm10,pm2_5,nitrogen_dioxide,ozone`,
      AirPayload,
    );
    return {
      observedAt: current.time * 1000,
      data: [
        {
          id: 'model',
          name: 'València',
          ...CENTRE,
          level: levelFromEuropeanIndex(current.european_aqi),
          method: 'modelled',
          no2: current.nitrogen_dioxide,
          pm10: current.pm10,
          pm25: current.pm2_5,
          o3: current.ozone,
        },
      ],
    };
  },
});

const WeatherPayload = v.object({
  current: v.object({
    time: v.number(),
    temperature_2m: v.number(),
    relative_humidity_2m: v.number(),
    wind_speed_10m: v.number(),
    wind_direction_10m: v.number(),
    precipitation: v.number(),
  }),
});

export const weatherFromOpenMeteo = (): SourceAdapter<Weather> => ({
  id: 'weather-open-meteo',
  async load(http) {
    const { current } = await http(
      `https://api.open-meteo.com/v1/forecast?${COMMON}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,precipitation`,
      WeatherPayload,
    );
    return {
      observedAt: current.time * 1000,
      data: {
        method: 'modelled',
        temperatureC: current.temperature_2m,
        humidityPct: current.relative_humidity_2m,
        windKmh: current.wind_speed_10m,
        windFromDeg: current.wind_direction_10m,
        rainMm: current.precipitation,
      },
    };
  },
});
