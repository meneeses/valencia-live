import { useEffect, useState } from 'react';
import { loadAllTimetables, loadNetwork } from '../app.ts';
import { linesOf, type Line } from '../domain/lines.ts';
import type { Network, Timetable } from '../domain/timetable.ts';
import type { Vehicle } from '../domain/transit.ts';
import type { CityState } from '../sources/catalog.ts';

export interface TransitData {
  network: Network;
  tables: Timetable[];
  lines: Line[];
}

let ready: TransitData | null = null;

/** Lines, stops and timetables of every operator, or how it went. `wanted` puts off the download. */
export function useTransit(wanted = true): TransitData | 'failed' | null {
  const [data, setData] = useState<TransitData | 'failed' | null>(ready);
  useEffect(() => {
    if (!wanted || ready) return;
    let gone = false;
    Promise.all([loadNetwork(), loadAllTimetables()]).then(
      ([network, tables]) => {
        ready ??= { network, tables, lines: linesOf(tables, network) };
        if (!gone) setData(ready);
      },
      () => !gone && setData('failed'),
    );
    return () => void (gone = true);
  }, [wanted]);
  return data;
}

/** Everything that moves on a line and is on the map already. */
export const vehiclesOf = ({ buses, trains, longDistance, metro }: CityState): Vehicle[] => [
  ...(buses.reading?.data ?? []),
  ...(trains.reading?.data ?? []),
  ...(longDistance.reading?.data ?? []),
  ...(metro.reading?.data ?? []),
];
