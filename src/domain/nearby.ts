import type { Spot } from './journey.ts';
import { liveArrivals, passingsAt, type Direction, type Line } from './lines.ts';
import type { Network } from './timetable.ts';
import { pointOn } from './track.ts';
import type { Vehicle } from './transit.ts';

export interface Leaving {
  line: Line;
  direction: Direction;
  towards: string;
  /** Each platform of a station has its own. */
  stop: string;
  next: { at: number; live: boolean }[];
}

export interface StopNearby extends Spot {
  id: string;
  name: string;
  bus: boolean;
  metres: number;
  leaving: Leaving[];
}

const WINDOW_MS = 75 * 60_000;
const SAME_BUS_MS = 4 * 60_000;
const SHOWN = 3;

/** The stops within a walk and what leaves from them next. Each line and way once, at its nearest stop. */
export function nearbyStops(lines: readonly Line[], network: Network, vehicles: readonly Vehicle[], me: Spot, now: number, reach = 500, most = 14): StopNearby[] {
  const found: { line: Line; direction: Direction; index: number; id: string; name: string; x: number; z: number; metres: number }[] = [];
  for (const line of lines) {
    if (line.unscheduled) continue;
    for (const direction of line.directions) {
      const track = network.tracks[direction.track]!;
      let best: (typeof found)[number] | null = null;
      // Nobody gets on at the last stop.
      direction.stops.slice(0, -1).forEach((stop, index) => {
        const [id, name, at] = track.stops[stop]!;
        const { x, z } = pointOn(track, at);
        const metres = Math.hypot(x - me.x, z - me.z);
        if (metres <= reach && (!best || metres < best.metres)) best = { line, direction, index, id, name, x, z, metres };
      });
      if (best) found.push(best);
    }
  }
  const stops = new Map<string, StopNearby>();
  let rows = 0;
  for (const { line, direction, index, id, name, x, z, metres } of found.sort((a, b) => a.metres - b.metres)) {
    if (rows >= most) break;
    const live = line.mode === 'bus' ? liveArrivals(line, direction, network, vehicles.filter(({ lineId }) => lineId === line.id), index, now) : [];
    const planned = passingsAt(line, direction, network, id, now, now + WINDOW_MS).filter(({ at }) => !live.some((seen) => Math.abs(seen.at - at) < SAME_BUS_MS));
    const next = [...live.map(({ at }) => ({ at, live: true })), ...planned.map(({ at }) => ({ at, live: false }))].sort((a, b) => a.at - b.at).slice(0, SHOWN);
    if (!next.length) continue;
    const bus = line.mode === 'bus';
    const key = bus ? id : name;
    const stop = stops.get(key) ?? { id, name, bus, x, z, metres, leaving: [] };
    stop.leaving.push({ line, direction, stop: id, towards: planned[0]?.towards ?? direction.towards, next });
    stops.set(key, stop);
    rows++;
  }
  for (const { leaving } of stops.values()) leaving.sort((a, b) => a.next[0]!.at - b.next[0]!.at);
  return [...stops.values()];
}
