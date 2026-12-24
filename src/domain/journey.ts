import { startsBetween } from './lines.ts';
import type { Path, Reach, Streets } from './streets.ts';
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
  /** The streets to take, once somebody has looked them up. */
  path?: Path;
}

export interface Dock extends Spot {
  id: string;
  name: string;
}

/** On a bike of the city, from one station to another. */
export interface Cycle {
  kind: 'bike';
  from: Dock & { bikes: number };
  to: Dock & { freeDocks: number };
  metres: number;
  start: number;
  end: number;
  path?: Path;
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

export type Leg = Walk | Ride | Cycle;

export interface Journey {
  legs: Leg[];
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
/** Whoever wants to walk less gets off nearer. */
const SHORT_WALK_METRES = 350;
const MOST_WALK_METRES = 2_600;
const HORIZON_MS = 4 * 3_600_000;
const MOST_RIDES = 3;

const walkMetres = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z) * DETOUR;
const walkMs = (metres: number) => (metres / WALK_MS) * 1000;

interface Stop extends Spot {
  /** Where one can go in, for stations that are under the ground. */
  doors: Spot[];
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

export function weave(tables: readonly Timetable[], network: Network, now: number, doors: Record<string, readonly number[]> = {}): Web {
  const stops: Stop[] = [];
  const numbers = new Map<string, number>();
  const ways: Way[] = [];
  tables.forEach((table, operator) => {
    const starts = new Map<number, number[]>();
    for (const { index, begins } of startsBetween(table, now - 3 * 3_600_000, now + HORIZON_MS)) starts.set(index, [...(starts.get(index) ?? []), begins]);
    for (const [index, list] of starts) {
      const pattern = table.patterns[index]!;
      const track = network.tracks[pattern.track]!;
      const { mode } = network.lines[track.line]!;
      ways.push({
        lineId: track.line,
        track: pattern.track,
        towards: pattern.headsign || track.stops[pattern.stops.at(-1)!]![1],
        places: pattern.stops,
        stops: pattern.stops.map((place) => {
          const [id, name, at] = track.stops[place]!;
          const key = `${operator}:${id}`;
          if (!numbers.has(key)) {
            const { x, z } = pointOn(track, at);
            const own = mode === 'metro' || mode === 'tram' ? (doors[name] ?? []) : [];
            numbers.set(key, stops.push({ x, z, near: [], doors: pairs(own) }) - 1);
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

const pairs = (flat: readonly number[]): Spot[] => flat.flatMap((x, i) => (i % 2 ? [] : [{ x, z: flat[i + 1]! }]));

/** How far each stop is from where one leaves and from where one goes, and by which door. */
export interface Footing {
  from: (Foot | null)[];
  to: (Foot | null)[];
  /** All the way on foot. */
  direct: number | null;
}
interface Foot {
  metres: number;
  at: Spot;
}

/** By the streets when they are known, and with a straight line and a margin when they are not. */
export function footing({ stops }: Web, from: Spot, to: Spot, ground: { from: Reach; to: Reach } | null, reach = TO_STOP_METRES): Footing {
  const measure = (place: Spot, streets: Reach | undefined) =>
    stops.map((stop): Foot | null => {
      let best: Foot | null = null;
      for (const at of stop.doors.length ? stop.doors : [stop]) {
        if (Math.hypot(at.x - place.x, at.z - place.z) > reach) continue;
        const metres = streets ? streets.metresTo(at) : walkMetres(place, at);
        if (metres !== null && metres <= reach * DETOUR && (!best || metres < best.metres)) best = { metres, at };
      }
      return best;
    });
  const direct = ground ? ground.from.metresTo(to) : walkMetres(from, to);
  return { from: measure(from, ground?.from), to: measure(to, ground?.to), direct: direct !== null && direct <= MOST_WALK_METRES ? direct : null };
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
export function plan({ stops, ways }: Web, from: Spot, to: Spot, now: number, feetTo: Footing = footing({ stops, ways }, from, to, null)): Journey[] {
  const found: Journey[] = [];
  let goal = Infinity;
  if (feetTo.direct !== null) {
    const end = now + walkMs(feetTo.direct);
    found.push({ legs: [{ kind: 'walk', from, to, metres: feetTo.direct, start: now, end }], start: now, end });
    goal = end;
  }
  const best = new Array<number>(stops.length).fill(Infinity);
  // `rides[n]` is how a stop was reached by vehicle, `feet[n]` by walking on from another one.
  const rides: Map<number, Reached>[] = [new Map()];
  const feet: Map<number, Reached>[] = [new Map()];
  feetTo.from.forEach((foot, i) => {
    if (!foot) return;
    const at = now + walkMs(foot.metres);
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
      const foot = feetTo.to[stop];
      if (!foot) continue;
      const end = at + walkMs(foot.metres);
      // One more change has to be worth it.
      if (end < goal - (found.length ? 3 * 60_000 : 0) && (last === null || end < goal)) [goal, last] = [end, stop];
    }
    if (last !== null) found.push(trace(last, round));
    if (ridden.size === 0) break;
  }
  return found;

  function trace(stop: number, round: number): Journey {
    const legs: Leg[] = [];
    const arrived = rides[round]!.get(stop)!.at;
    const { metres: out, at: exit } = feetTo.to[stop]!;
    legs.push({ kind: 'walk', from: exit, to, metres: out, start: arrived, end: arrived + walkMs(out) });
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
    const { metres, at: entrance } = feetTo.from[here]!;
    const first = legs[0]!.start;
    legs.unshift({ kind: 'walk', from, to: entrance, metres, start: first - walkMs(metres), end: first });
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

const isRide = ({ legs }: Journey) => legs.some(({ kind }) => kind === 'ride');
const ridesIn = ({ legs }: Journey) => legs.filter(({ kind }) => kind === 'ride').length;

/** The streets around both ends, when they have been loaded. */
export type Ground = (reach: number) => { from: Reach; to: Reach };

export const groundOf = (streets: Streets, from: Spot, to: Spot): Ground => {
  const known = new Map<number, { from: Reach; to: Reach }>();
  return (reach) => {
    if (!known.has(reach)) known.set(reach, { from: streets.from(from, reach), to: streets.from(to, reach) });
    return known.get(reach)!;
  };
};

/** Close by first. Where no stop is near, further. */
function plannerFor(web: Web, from: Spot, to: Spot, ground: Ground | null) {
  const feet = (reach: number) => footing(web, from, to, ground?.(Math.max(MOST_WALK_METRES, reach * DETOUR)) ?? null, reach);
  let near = feet(TO_STOP_METRES);
  if (!near.from.some(Boolean) || !near.to.some(Boolean)) near = feet(LONG_WALK_METRES);
  const less = feet(SHORT_WALK_METRES);
  return {
    at: (now: number) => plan(web, from, to, now, near),
    further: (now: number) => plan(web, from, to, now, feet(LONG_WALK_METRES)),
    lazy: (now: number) => plan(web, from, to, now, less),
  };
}

/** Takes out what nobody would choose, and what is the same twice. */
function worthwhile(all: readonly Journey[]): Journey[] {
  const seen = new Set<string>();
  const onFoot = (one: Journey) => walkedIn(one) + 250;
  return all
    // Leaving earlier to arrive at the same time is not a choice worth showing, unless it saves legs.
    .filter((one) => !all.some((other) => other !== one && ridesIn(other) > 0 && ridesIn(other) <= ridesIn(one) && walkedIn(other) < onFoot(one) && other.start >= one.start && other.end <= one.end && (other.start > one.start || other.end < one.end)))
    .filter(({ legs }) => {
      const key = legs.map((leg) => (leg.kind === 'ride' ? `${leg.lineId}${leg.start}` : '')).join();
      return !seen.has(key) && seen.add(key);
    });
}

/** What to offer: the quickest ways now, one with less to walk, and the same question again for whoever misses the first one. */
export function journeys(web: Web, from: Spot, to: Spot, now: number, most = 4, ground: Ground | null = null): Journey[] {
  const planner = plannerFor(web, from, to, ground);
  let first = planner.at(now);
  if (!first.length) first = planner.further(now);
  const quickest = first.filter(isRide).toSorted((a, b) => a.end - b.end)[0];
  const later = quickest ? planner.at(quickest.start + 60_000).filter(isRide) : [];
  return worthwhile([...first, ...later, ...planner.lazy(now).filter(isRide)])
    .sort((a, b) => a.end - b.end)
    .slice(0, most);
}

const LOOK_BACK_MS = 3 * 3_600_000;

/** The other question: when to leave at the latest to be there at `by`. The web has to be woven for some hours before. */
export function arrivingBy(web: Web, from: Spot, to: Spot, by: number, most = 4, ground: Ground | null = null): Journey[] {
  const planner = plannerFor(web, from, to, ground);
  const inTime = (now: number, end: number) => planner.at(now).filter((one) => isRide(one) && one.end <= end);
  const found: Journey[] = [];
  const onFoot = planner.at(by - LOOK_BACK_MS).find((one) => !isRide(one));
  if (onFoot) found.push(moved(onFoot, by - onFoot.end));
  let [last, end] = [by, by];
  while (found.length < most) {
    // Leaving later never means arriving sooner, so the last moment can be found by halving.
    let [good, bad] = [by - LOOK_BACK_MS, last];
    let best = inTime(good, end);
    if (best.length === 0) break;
    while (bad - good > 45_000) {
      const middle = (good + bad) / 2;
      const there = inTime(middle, end);
      if (there.length) [good, best] = [middle, there];
      else bad = middle;
    }
    found.push(...best);
    // The one before: it has to be there before this one is.
    last = Math.max(...best.map(({ start }) => start));
    end = Math.min(...best.map((one) => one.end)) - 1;
  }
  return worthwhile(found).sort((a, b) => b.start - a.start).slice(0, most);
}

const moved = ({ legs, start, end }: Journey, ms: number): Journey => ({ legs: legs.map((leg) => ({ ...leg, start: leg.start + ms, end: leg.end + ms })), start: start + ms, end: end + ms });

/** From some hours before, for `arrivingBy`. */
export const weaveBefore = (tables: readonly Timetable[], network: Network, by: number, doors?: Record<string, readonly number[]>): Web => weave(tables, network, by - LOOK_BACK_MS, doors);

export const walkedIn = ({ legs }: Journey): number => legs.reduce((sum, leg) => sum + (leg.kind === 'walk' ? leg.metres : 0), 0);

export type Merit = 'quickest' | 'lessWalking' | 'noChange';

/** What each one is good for, when it is better at something than the first. */
export function meritsOf(list: readonly Journey[], by: 'soon' | 'late' = 'soon'): (Merit | null)[] {
  if (list.length < 2) return list.map(() => null);
  const riding = list.filter(isRide);
  const best = (some: readonly Journey[]) => some.toSorted((a, b) => (by === 'soon' ? a.end - b.end : b.start - a.start))[0];
  const [first, quickest] = [best(list), best(riding)];
  if (!quickest) return list.map((one) => (one === first ? 'quickest' : null));
  const least = riding.toSorted((a, b) => walkedIn(a) - walkedIn(b))[0]!;
  const direct = ridesIn(quickest) > 1 ? riding.find((one) => ridesIn(one) === 1) : undefined;
  return list.map((one) => (one === first ? 'quickest' : one === direct ? 'noChange' : one === least && walkedIn(quickest) - walkedIn(one) > 200 ? 'lessWalking' : null));
}

// ---- by bike -----------------------------------------------------------------------------

export interface BikeDock extends Dock {
  bikes: number;
  freeDocks: number;
}

const BIKE_MS = 3.7;
/** To take a bike out and to put it back. */
const UNLOCK_MS = 90_000;
const LOCK_MS = 45_000;
const TO_DOCK_METRES = 800;
const MOST_BIKE_METRES = 9_000;
/** One bike left is often a broken one, or gone on arrival. */
const ENOUGH = 2;

/** With a bike of the city, if there is one to take near here and a free dock near there at this moment. */
export function cycle(docks: readonly BikeDock[], from: Spot, to: Spot, now: number, streets: Streets | null = null): Journey | null {
  if (walkMetres(from, to) < 1_100) return null;
  const [out, back] = [from, to].map((place) => streets?.from(place, TO_DOCK_METRES * DETOUR) ?? null);
  const around = (place: Spot, reach: Reach | null | undefined, fits: (dock: BikeDock) => boolean) =>
    docks
      .filter((dock) => fits(dock) && Math.hypot(dock.x - place.x, dock.z - place.z) < TO_DOCK_METRES)
      .flatMap((dock) => {
        const metres = reach ? reach.metresTo(dock) : walkMetres(place, dock);
        return metres === null ? [] : [{ dock, metres }];
      })
      .sort((a, b) => a.metres - b.metres)
      .slice(0, 4);
  const [starts, ends] = [around(from, out, ({ bikes }) => bikes >= ENOUGH), around(to, back, ({ freeDocks }) => freeDocks >= ENOUGH)];
  let best: { a: (typeof starts)[number]; b: (typeof ends)[number]; metres: number; time: number } | null = null;
  for (const a of starts) {
    const riding = streets && ends.length ? streets.from(a.dock, MOST_BIKE_METRES, 'bike') : null;
    for (const b of ends) {
      if (a.dock.id === b.dock.id) continue;
      const metres = riding ? riding.metresTo(b.dock) : walkMetres(a.dock, b.dock);
      if (metres === null || metres > MOST_BIKE_METRES) continue;
      const time = walkMs(a.metres + b.metres) + (metres / BIKE_MS) * 1000;
      if (!best || time < best.time) best = { a, b, metres, time };
    }
    // One look at the streets is enough: the nearest station is nearly always the right one.
    if (best && streets) break;
  }
  if (!best) return null;
  const { a, b, metres } = best;
  const taken = now + walkMs(a.metres);
  const parked = taken + UNLOCK_MS + (metres / BIKE_MS) * 1000 + LOCK_MS;
  const end = parked + walkMs(b.metres);
  return {
    legs: [
      { kind: 'walk', from, to: a.dock, metres: a.metres, start: now, end: taken },
      { kind: 'bike', from: a.dock, to: b.dock, metres, start: taken, end: parked },
      { kind: 'walk', from: b.dock, to, metres: b.metres, start: parked, end },
    ],
    start: now,
    end,
  };
}

/** The same journey with the streets of its walks. What has no streets keeps its straight line. */
export function onStreets(journey: Journey, streets: Streets): Journey {
  return {
    ...journey,
    legs: journey.legs.map((leg) => {
      if (leg.kind === 'ride') return leg;
      const path = streets.from(leg.from, leg.metres * 1.5 + 300, leg.kind).pathTo(leg.to);
      return path && path.metres < leg.metres * 1.8 + 200 ? { ...leg, path } : leg;
    }),
  };
}
