import type { AirReading, BikeStation, CarPark, Place } from './model.ts';
import { project } from './projection.ts';

export interface Near<T> {
  what: T;
  /** In a straight line. */
  metres: number;
}

/** Further than this it is no longer "around here". */
export const WALK_METRES = 1_200;
/** One air station speaks for a wider area. */
export const AIR_METRES = 3_000;

export function closest<T>(things: readonly T[], at: { x: number; z: number }, where: (thing: T) => readonly [x: number, z: number], reach: number, count = 1): Near<T>[] {
  return things
    .map((what) => {
      const [x, z] = where(what);
      return { what, metres: Math.hypot(x - at.x, z - at.z) };
    })
    .filter(({ metres }) => metres <= reach)
    .sort((a, b) => a.metres - b.metres)
    .slice(0, count);
}

const placeAt = ({ lon, lat }: Place) => project(lon, lat);

/** What helps someone who stands here: a bike to take, a dock to leave one, a space for the car, the air. */
export function around(data: { bikes?: readonly BikeStation[]; parking?: readonly CarPark[]; air?: readonly AirReading[] }, at: { x: number; z: number }) {
  return {
    bikes: closest((data.bikes ?? []).filter(({ bikes }) => bikes > 0), at, placeAt, WALK_METRES, 2),
    docks: closest((data.bikes ?? []).filter(({ freeDocks }) => freeDocks > 0), at, placeAt, WALK_METRES),
    parking: closest((data.parking ?? []).filter(({ freeSpaces }) => freeSpaces > 0), at, placeAt, WALK_METRES),
    air: closest(data.air ?? [], at, placeAt, AIR_METRES),
  };
}
