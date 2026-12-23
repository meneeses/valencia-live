import { startsBetween } from './lines.ts';
import type { Network, Timetable } from './timetable.ts';
import { pointOn } from './track.ts';

export interface Spot {
  x: number;
  z: number;
}

export interface Walk {
  kind: 'walk';
  from: Spot;
  to: Spot;
  metres: number;
  start: number;
  end: number;
}

export interface Ride {
  kind: 'ride';
  lineId: string;
  track: string;
  towards: string;
  /** Places in the list of stops of the track. */
  board: number;
  leave: number;
  stops: number;
  start: number;
  end: number;
}

export interface Journey {
  legs: (Walk | Ride)[];
  start: number;
  end: number;
}

/** People do not walk through houses: this much longer than the straight line, at 4.5 km/h. */
const DETOUR = 1.3;
const WALK_MS = 1.25;
const TO_STOP_METRES = 900;
/** For places with no stop as near as that. */
const LONG_WALK_METRES = 2_400;
const BETWEEN_STOPS_METRES = 300;
/** To get off, look around and be there before the next one leaves. */
const CHANGE_MS = 90_000;
const HORIZON_MS = 4 * 3_600_000;
const MOST_RIDES = 3;

const walkMetres = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z) * DETOUR;
const walkMs = (metres: number) => (metres / WALK_MS) * 1000;

interface Stop extends Spot {
  near: { stop: number; metres: number }[];
}

interface Way {
  lineId: string;
  track: string;
  towards: string;
  /** Places in the list of stops of the track, and the same stops in our own numbering. */
  places: number[];
  stops: number[];
  /** Milliseconds from the start: arrive, leave, arrive... */
  times: number[];
  starts: number[];
}

/** Stops and runs of all operators in one web. Built for one stretch of time. */
export interface Web {
  stops: Stop[];
  ways: Way[];
}

export function weave(tables: readonly Timetable[], network: Network, now: number): Web {
  const stops: Stop[] = [];
  const numbers = new Map<string, number>();
  const ways: Way[] = [];
  tables.forEach((table, operator) => {
    const starts = new Map<number, number[]>();
    for (const { index, begins } of startsBetween(table, now - 3 * 3_600_000, now + HORIZON_MS)) starts.set(index, [...(starts.get(index) ?? []), begins]);
    for (const [index, list] of starts) {
      const pattern = table.patterns[index]!;
      const track = network.tracks[pattern.track]!;
      ways.push({
        lineId: track.line,
        track: pattern.track,
        towards: pattern.headsign || track.stops[pattern.stops.at(-1)!]![1],
        places: pattern.stops,
        stops: pattern.stops.map((place) => {
          const [id, , at] = track.stops[place]!;
          const key = `${operator}:${id}`;
          if (!numbers.has(key)) {
            const { x, z } = pointOn(track, at);
            numbers.set(key, stops.push({ x, z, near: [] }) - 1);
          }
          return numbers.get(key)!;
        }),
        times: pattern.times.map((seconds) => seconds * 1000),
        starts: list.sort((a, b) => a - b),
      });
    }
  });
  stops.forEach((stop, i) => {
    for (let j = i + 1; j < stops.length; j++) {
      const other = stops[j]!;
      if (Math.abs(other.x - stop.x) > BETWEEN_STOPS_METRES || Math.hypot(other.x - stop.x, other.z - stop.z) > BETWEEN_STOPS_METRES) continue;
      const metres = walkMetres(stop, other);
      stop.near.push({ stop: j, metres });
      other.near.push({ stop: i, metres });
    }
  });
  return { stops, ways };
}

type Step = { by: 'start' } | { by: 'foot'; from: number; metres: number } | { by: 'ride'; way: Way; run: number; board: number; leave: number };
interface Reached {
  at: number;
  step: Step;
}

/**
 * The quickest ways from one place to another, leaving at `now` or later: one for each number
 * of rides, if one more ride gets there clearly sooner. It works in rounds: after round n it
 * knows how soon every stop can be reached with n rides.
 */
export function plan({ stops, ways }: Web, from: Spot, to: Spot, now: number, reach = TO_STOP_METRES): Journey[] {
  const straight = walkMetres(from, to);
  const found: Journey[] = [];
  let goal = Infinity;
  if (straight < 2_600) {
    const end = now + walkMs(straight);
    found.push({ legs: [{ kind: 'walk', from, to, metres: straight, start: now, end }], start: now, end });
    goal = end;
  }
  const best = new Array<number>(stops.length).fill(Infinity);
  // `rides[n]` is how a stop was reached by vehicle, `feet[n]` by walking on from another one.
  const rides: Map<number, Reached>[] = [new Map()];
  const feet: Map<number, Reached>[] = [new Map()];
  stops.forEach((stop, i) => {
    if (Math.hypot(stop.x - from.x, stop.z - from.z) > reach) return;
    const at = now + walkMs(walkMetres(from, stop));
    rides[0]!.set(i, { at, step: { by: 'start' } });
    best[i] = at;
  });

  for (let round = 1; round <= MOST_RIDES; round++) {
    const before = (stop: number): number => Math.min(rides[round - 1]!.get(stop)?.at ?? Infinity, feet[round - 1]!.get(stop)?.at ?? Infinity);
    const ridden = new Map<number, Reached>();
    rides.push(ridden);
    for (const way of ways) {
      let run: number | null = null;
      let board = 0;
      for (let i = 0; i < way.stops.length; i++) {
        const stop = way.stops[i]!;
        if (run !== null) {
          const at = run + way.times[i * 2]!;
          if (at < best[stop]! && at < goal) {
            best[stop] = at;
            ridden.set(stop, { at, step: { by: 'ride', way, run, board, leave: i } });
          }
        }
        const ready = before(stop) + (round > 1 ? CHANGE_MS : 0);
        const leaves = way.times[i * 2 + 1]!;
        if (ready < Infinity && (run === null || ready < run + leaves)) {
          const next = firstFrom(way.starts, ready - leaves);
          if (next !== null && (run === null || next < run)) [run, board] = [next, i];
        }
      }
    }
    const walked = new Map<number, Reached>();
    feet.push(walked);
    for (const [stop, { at }] of ridden) {
      for (const { stop: other, metres } of stops[stop]!.near) {
        const there = at + walkMs(metres);
        if (there >= best[other]!) continue;
        best[other] = there;
        walked.set(other, { at: there, step: { by: 'foot', from: stop, metres } });
      }
    }
    let last: number | null = null;
    for (const [stop, { at }] of ridden) {
      const spot = stops[stop]!;
      if (Math.hypot(spot.x - to.x, spot.z - to.z) > reach) continue;
      const end = at + walkMs(walkMetres(spot, to));
      // One more change has to be worth it.
      if (end < goal - (found.length ? 3 * 60_000 : 0) && (last === null || end < goal)) [goal, last] = [end, stop];
    }
    if (last !== null) found.push(trace(last, round));
    if (ridden.size === 0) break;
  }
  return found;

  function trace(stop: number, round: number): Journey {
    const legs: (Walk | Ride)[] = [];
    const arrived = rides[round]!.get(stop)!.at;
    const out = walkMetres(stops[stop]!, to);
    legs.push({ kind: 'walk', from: stops[stop]!, to, metres: out, start: arrived, end: arrived + walkMs(out) });
    let here = stop;
    let reached: Reached = rides[round]!.get(stop)!;
    for (;;) {
      const { step } = reached;
      if (step.by === 'start') break;
      if (step.by === 'foot') {
        legs.unshift({ kind: 'walk', from: stops[step.from]!, to: stops[here]!, metres: step.metres, start: reached.at - walkMs(step.metres), end: reached.at });
        here = step.from;
        reached = rides[round]!.get(here)!;
        continue;
      }
      const { way, run, board, leave } = step;
      legs.unshift({
        kind: 'ride', lineId: way.lineId, track: way.track, towards: way.towards, board: way.places[board]!, leave: way.places[leave]!, stops: leave - board,
        start: run + way.times[board * 2 + 1]!, end: run + way.times[leave * 2]!,
      });
      here = way.stops[board]!;
      round--;
      const [byRide, onFoot] = [rides[round]!.get(here), feet[round]!.get(here)];
      reached = !byRide || (onFoot && onFoot.at < byRide.at) ? onFoot! : byRide;
    }
    // No need to leave home before the first one comes.
    const metres = walkMetres(from, stops[here]!);
    const first = legs[0]!.start;
    legs.unshift({ kind: 'walk', from, to: stops[here]!, metres, start: first - walkMs(metres), end: first });
    return { legs, start: legs[0]!.start, end: legs.at(-1)!.end };
  }
}

function firstFrom(sorted: readonly number[], from: number): number | null {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! < from) low = middle + 1;
    else high = middle;
  }
  return sorted[low] ?? null;
}

/** What to offer: the quickest ways now, and the same question again for whoever misses the first one. */
export function journeys(web: Web, from: Spot, to: Spot, now: number, most = 4): Journey[] {
  const isRide = ({ legs }: Journey) => legs.some(({ kind }) => kind === 'ride');
  let reach = TO_STOP_METRES;
  let first = plan(web, from, to, now);
  if (!first.length) first = plan(web, from, to, now, (reach = LONG_WALK_METRES));
  const riding = first.filter(isRide);
  const quickest = riding.toSorted((a, b) => a.end - b.end)[0];
  const later = quickest ? plan(web, from, to, quickest.start + 60_000, reach).filter(isRide) : [];
  const seen = new Set<string>();
  const all = [...first, ...later];
  const rides = ({ legs }: Journey) => legs.filter(({ kind }) => kind === 'ride').length;
  return all
    // Leaving earlier to arrive at the same time is not a choice worth showing.
    .filter((one) => !all.some((other) => other !== one && rides(other) > 0 && rides(other) <= rides(one) && other.start > one.start && other.end <= one.end))
    .filter(({ legs }) => {
      const key = legs.map((leg) => (leg.kind === 'ride' ? `${leg.lineId}${leg.start}` : '')).join();
      return !seen.has(key) && seen.add(key);
    })
    .sort((a, b) => a.end - b.end)
    .slice(0, most);
}
