import network from '../data/network.json';
import type { TrafficCount } from './model.ts';

/** Which stretch each counter sits on: first in the flow network, then in the state network. */
export const counters = network.counters as unknown as Record<string, [flow: string | null, state: string | null]>;

/** Mean count of the counters on one reported stretch, or null when it has none. */
export function countOnStretch(stretchId: string, counts: TrafficCount[]): number | null {
  const here = counts.filter((count) => counters[count.id]?.[1] === stretchId);
  if (here.length === 0) return null;
  return here.reduce((sum, count) => sum + count.vehiclesPerHour, 0) / here.length;
}
