import { serviceDay, runsAt, isPublished, type Network, type Timetable } from './timetable.ts';
import { ahead, pointOn, type Track } from './track.ts';
import { project } from './projection.ts';
import { TOWNS } from './zones.ts';
import { distanceAt, FORGET_MS, type TransitMode, type Vehicle } from './transit.ts';

/** One way along a line, with the variants that share most of it. */
export interface Direction {
  /** Where most of its runs end. */
  towards: string;
  /** Other ends, for lines that branch or turn back early. */
  also: string[];
  track: string;
  /** The stops of its longest regular run, as places in the list of the track. */
  stops: number[];
  /** Which patterns of the timetable go this way. */
  patterns: number[];
}

export interface Line {
  id: string;
  name: string;
  mode: TransitMode;
  color: string;
  table: Timetable;
  directions: Direction[];
  /** The night buses: their route is public, their hours are not. */
  unscheduled?: true;
}

const NO_TIMETABLE: Timetable = { source: '', from: '', to: '', patterns: [], services: [], days: {} };
const MODE_ORDER: TransitMode[] = ['bus', 'metro', 'tram', 'commuter', 'longDistance'];

/** The yellow buses that join Valencia with the towns around it. The others are the city's own. */
export const isMetrobus = (lineId: string | null): boolean => lineId?.startsWith('metrobus-') ?? false;

/** Two runs go the same way when two stops that both make come in the same order. */
function sameWay(a: readonly string[], b: readonly string[]): boolean | null {
  const places = a.map((stop) => b.indexOf(stop)).filter((place) => place >= 0);
  return places.length < 2 ? null : places.at(-1)! > places[0]!;
}

/**
 * The last day of each line, where that is long before the last day of the file. The companies in
 * one file do not all publish equally far ahead, and a line without days must not look like one
 * without buses. Lines that only run at weekends end a few days early, and that means nothing.
 */
function earlyEnds(table: Timetable, network: Network): Map<string, string> {
  const linesIn = table.services.map((runs) => new Set(runs.map(([pattern]) => network.tracks[table.patterns[pattern]!.track]?.line)));
  const last = new Map<string, string>();
  for (const [day, services] of Object.entries(table.days)) for (const service of services) for (const line of linesIn[service]!) if (line && day > (last.get(line) ?? '')) last.set(line, day);
  const end = Date.parse(iso(table.to));
  return new Map([...last].filter(([, day]) => end - Date.parse(iso(day)) > 10 * 86_400_000));
}

/** Every line with its two directions. */
export function linesOf(tables: readonly Timetable[], network: Network): Line[] {
  const lines: Line[] = [];
  for (const table of tables) {
    const runs = new Array<number>(table.patterns.length).fill(0);
    for (const service of table.services) for (const [pattern] of service) runs[pattern]!++;
    const byLine = new Map<string, number[]>();
    table.patterns.forEach(({ track }, i) => {
      const id = network.tracks[track]?.line;
      if (id) byLine.set(id, [...(byLine.get(id) ?? []), i]);
    });
    const early = earlyEnds(table, network);
    for (const [id, patterns] of byLine) {
      const line = network.lines[id];
      if (!line) continue;
      const groups: { patterns: number[]; ids: string[] }[] = [];
      for (const i of patterns.sort((a, b) => runs[b]! - runs[a]!)) {
        const { track, stops } = table.patterns[i]!;
        const ids = stops.map((stop) => network.tracks[track]!.stops[stop]![0]);
        // The first two groups are the two ways. A way with nothing in common with either is one more.
        const end = endOf(table, network, i);
        const home =
          groups.find((group) => sameWay(group.ids, ids) === true) ??
          // A fast train can skip all the stops that would tell; then its destination does.
          groups.find((group) => sameWay(group.ids, ids) === null && group.patterns.some((other) => endOf(table, network, other) === end));
        if (home) {
          home.patterns.push(i);
          if (ids.length > home.ids.length) home.ids = ids;
        } else groups.push({ patterns: [i], ids });
      }
      const directions = groups.map(({ patterns: mine }): Direction => {
        const total = mine.reduce((sum, i) => sum + runs[i]!, 0);
        const ends = new Map<string, number>();
        for (const i of mine) ends.set(endOf(table, network, i), (ends.get(endOf(table, network, i)) ?? 0) + runs[i]!);
        const [towards, ...also] = [...ends].sort((a, b) => b[1] - a[1]).map(([name]) => name);
        const regular = mine.filter((i) => runs[i]! >= total * 0.12);
        const whole = regular.sort((a, b) => table.patterns[b]!.stops.length - table.patterns[a]!.stops.length)[0] ?? mine[0]!;
        return { towards: towards!, also, track: table.patterns[whole]!.track, stops: table.patterns[whole]!.stops, patterns: mine };
      });
      const most = Math.max(...directions.map(({ patterns: mine }) => mine.reduce((sum, i) => sum + runs[i]!, 0)));
      // One odd run a week is not a direction of its own.
      lines.push({ id, ...line, table: early.has(id) ? { ...table, to: early.get(id)! } : table, directions: directions.filter(({ patterns: mine }) => mine.reduce((sum, i) => sum + runs[i]!, 0) >= most * 0.05) });
    }
  }
  const known = new Set(lines.map(({ id }) => id));
  for (const [track, { line, stops }] of Object.entries(network.tracks)) {
    if (known.has(line) || network.lines[line]?.mode !== 'bus' || stops.length < 2) continue;
    known.add(line);
    lines.push({ id: line, ...network.lines[line], table: NO_TIMETABLE, unscheduled: true, directions: [{ towards: '', also: [], track, stops: stops.map((_, i) => i), patterns: [] }] });
  }
  const number = (name: string) => (/^\d/.test(name) ? parseInt(name, 10) : /^N/.test(name) ? 2_000 + parseInt(name.slice(1), 10) : 1_000);
  return lines.sort((a, b) => MODE_ORDER.indexOf(a.mode) - MODE_ORDER.indexOf(b.mode) || number(a.name) - number(b.name) || a.name.localeCompare(b.name));
}

/** The two places that a line runs between, for its name. */
export function endsOf({ directions: [first, ...others] }: Pick<Line, 'directions'>): string[] {
  if (!first?.towards) return [];
  const other = others.find(({ towards }) => towards !== first.towards && !first.also.includes(towards)) ?? others[0];
  return other && other.towards !== first.towards ? [first.towards, other.towards] : [first.towards];
}

function endOf(table: Timetable, network: Network, index: number): string {
  const { headsign, stops, track } = table.patterns[index]!;
  return headsign || network.tracks[track]!.stops[stops.at(-1)!]![1];
}

export interface Passing {
  at: number;
  towards: string;
}

/** Every time that a line passes a stop between two moments, by the timetable. */
export function passingsAt({ table }: Line, direction: Direction, network: Network, stopId: string, from: number, to: number): Passing[] {
  const offsets = new Map<number, number>();
  for (const i of direction.patterns) {
    const { stops, times, track } = table.patterns[i]!;
    const place = stops.findIndex((stop) => network.tracks[track]!.stops[stop]![0] === stopId);
    if (place >= 0 && place < stops.length - 1) offsets.set(i, times[place * 2 + 1]!);
  }
  const found = new Map<number, Passing>();
  for (const { index, begins } of startsBetween(table, from - 5 * 3_600_000, to)) {
    const offset = offsets.get(index);
    if (offset === undefined) continue;
    const at = begins + offset * 1000;
    if (at >= from && at <= to) found.set(at, { at, towards: endOf(table, network, index) });
  }
  return [...found.values()].sort((a, b) => a.at - b.at);
}

/** The next time at every stop of a direction, or null where nothing comes within `windowMs`. */
export function nextAtStops(line: Line, direction: Direction, network: Network, now: number, windowMs = 3 * 3_600_000): (number | null)[] {
  const ids = direction.stops.map((stop) => network.tracks[direction.track]!.stops[stop]![0]);
  const place = new Map(ids.map((id, i) => [id, i]));
  const next = new Array<number | null>(ids.length).fill(null);
  const mine = new Set(direction.patterns);
  for (const { index, begins } of startsBetween(line.table, now - 5 * 3_600_000, now + windowMs)) {
    if (!mine.has(index)) continue;
    const { stops, times, track } = line.table.patterns[index]!;
    stops.forEach((stop, i) => {
      const where = place.get(network.tracks[track]!.stops[stop]![0]);
      const at = begins + times[i * 2 + 1]! * 1000;
      if (where !== undefined && at >= now && at <= now + windowMs && at < (next[where] ?? Infinity)) next[where] = at;
    });
  }
  return next;
}

/** Runs that start between two moments, each with its pattern. */
export function* startsBetween(table: Timetable, from: number, to: number): Generator<{ index: number; begins: number }> {
  if (table.patterns.length === 0 || !isPublished(table, Math.min(to, Math.max(from, Date.parse(iso(table.from)))))) return;
  for (const daysBack of [1, 0]) {
    const { key, start: dayStart } = serviceDay(to, daysBack);
    for (const service of table.days[key] ?? []) {
      for (const [index, start] of table.services[service]!) {
        const begins = dayStart + start * 1000;
        if (begins >= from && begins <= to) yield { index, begins };
      }
    }
  }
}
const iso = (day: string) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T12:00:00Z`;

const SAME_VEHICLE_METRES = 900;

/**
 * What is on a line at this moment. Few buses report where they are, so the runs that the
 * timetable expects fill in, except next to one that does report: that is likely the same bus.
 */
export function onTheLine(line: Line, network: Network, live: readonly Vehicle[], now: number): Vehicle[] {
  const seen = live.filter((vehicle) => vehicle.lineId === line.id && (vehicle.motion.kind === 'run' || now - vehicle.motion.at < FORGET_MS));
  // The metro has only a timetable, and its trains are in the list already.
  if (line.mode !== 'bus') return seen;
  const places = seen.flatMap(({ motion }) => (motion.kind === 'fix' && motion.track ? [motion.track] : []));
  const expected = isPublished(line.table, now)
    ? runsAt(line.table, network, now, 0, line.id).filter(({ motion }) => {
        if (motion.kind !== 'run') return false;
        const track = network.tracks[motion.trackId]!;
        const at = distanceAt(motion, now);
        return at !== null && !places.some(({ id, distance }) => id === motion.trackId && Math.abs(ahead(track, distance, at)) < SAME_VEHICLE_METRES);
      })
    : [];
  return [...seen, ...expected];
}

/** Whether a vehicle is on this way of the line, and how many of its stops lie behind it. */
export function placeOn(direction: Direction, network: Network, vehicle: Vehicle, now: number): number | null {
  const track = network.tracks[direction.track]!;
  const { motion } = vehicle;
  const own = motion.kind === 'run' ? motion.trackId : motion.track?.id;
  const at = distanceAt(motion, now);
  if (at === null || !own) return null;
  // One position says where a bus is, and not on which side of the street.
  if (motion.kind === 'fix' && motion.speed === null && track.loop) return null;
  if (own === direction.track) {
    const metres = direction.stops.map((stop) => track.stops[stop]![2]);
    if (at < metres[0]! - 30 || at > metres.at(-1)! + 30) return null;
    return metres.filter((stop) => stop <= at).length;
  }
  if (motion.kind !== 'run') return null;
  // Another variant: count by the names of the stops that it has passed.
  const other = network.tracks[own]!;
  const ids = direction.stops.map((stop) => track.stops[stop]![0]);
  const calls = motion.keys.flatMap(([time, distance]) => {
    const stop = other.stops.find(([, , metres]) => metres === distance);
    return stop ? [{ time, place: ids.indexOf(stop[0]) }] : [];
  });
  const known = calls.filter(({ place }) => place >= 0);
  if (known.length < 2 || known.at(-1)!.place < known[0]!.place) return null;
  const passed = known.filter(({ time }) => time <= now).at(-1);
  return passed ? passed.place + 1 : 0;
}

export interface Arrival {
  vehicle: Vehicle;
  at: number;
  stopsAway: number;
}

/** When the buses that report their position should reach a stop: from where they are, at the pace of the timetable. */
export function liveArrivals(line: Line, direction: Direction, network: Network, vehicles: readonly Vehicle[], stopIndex: number, now: number): Arrival[] {
  const track = network.tracks[direction.track]!;
  const pattern = line.table.patterns.find(({ track: own, stops }) => own === direction.track && stops.join() === direction.stops.join());
  if (!pattern) return [];
  const profile = direction.stops.map((stop, i): [metres: number, seconds: number] => [track.stops[stop]![2], pattern.times[i * 2]!]);
  const target = profile[stopIndex]!;
  return vehicles
    .flatMap((vehicle): Arrival[] => {
      if (vehicle.basis !== 'live' || vehicle.motion.kind !== 'fix' || vehicle.motion.track?.id !== direction.track) return [];
      const behind = placeOn(direction, network, vehicle, now);
      const at = distanceAt(vehicle.motion, now);
      if (behind === null || at === null || behind > stopIndex) return [];
      return [{ vehicle, at: now + Math.max(0, target[1] - secondsAt(profile, at)) * 1000, stopsAway: stopIndex - behind + 1 }];
    })
    .sort((a, b) => a.at - b.at);
}

function secondsAt(profile: readonly (readonly [number, number])[], metres: number): number {
  const next = profile.findIndex(([stop]) => stop > metres);
  if (next <= 0) return next === 0 ? profile[0]![1] : profile.at(-1)![1];
  const [[a, from], [b, to]] = [profile[next - 1]!, profile[next]!];
  return from + ((to - from) * (metres - a)) / (b - a || 1);
}

/** When a line goes from one of its stops to another. A run that ends before the second one does not count. */
export function ridesBetween({ table }: Line, network: Network, board: string, leave: string, from: number, to: number): { at: number; arrives: number }[] {
  const times = new Map<number, [number, number]>();
  table.patterns.forEach(({ stops, times: own, track }, i) => {
    const ids = stops.map((stop) => network.tracks[track]!.stops[stop]![0]);
    const first = ids.indexOf(board);
    const last = ids.indexOf(leave, first + 1);
    if (first >= 0 && last > 0) times.set(i, [own[first * 2 + 1]!, own[last * 2]!]);
  });
  const found = new Map<number, number>();
  for (const { index, begins } of startsBetween(table, from - 5 * 3_600_000, to)) {
    const own = times.get(index);
    if (!own) continue;
    const at = begins + own[0] * 1000;
    if (at >= from && at <= to) found.set(at, begins + own[1] * 1000);
  }
  return [...found].map(([at, arrives]) => ({ at, arrives })).sort((a, b) => a.at - b.at);
}

/** The bus that somebody waits for, seen on its way: when it should reach the stop by its own position. */
export function seenComing(line: Line, network: Network, board: string, leave: string, vehicles: readonly Vehicle[], now: number): Arrival[] {
  const mine = vehicles.filter(({ lineId }) => lineId === line.id);
  return line.directions.flatMap((direction) => {
    const ids = direction.stops.map((stop) => network.tracks[direction.track]!.stops[stop]![0]);
    const index = ids.indexOf(board);
    return index >= 0 && ids.indexOf(leave, index + 1) > 0 ? liveArrivals(line, direction, network, mine, index, now) : [];
  });
}

/** The part of a track between two of its stops, as flat coordinates. */
export function stretch(track: Track, from: number, to: number): number[] {
  const start = pointOn(track, from);
  const end = pointOn(track, to);
  const out = [start.x, start.z];
  let run = 0;
  for (let i = 2; i < track.points.length; i += 2) {
    run += Math.hypot(track.points[i]! - track.points[i - 2]!, track.points[i + 1]! - track.points[i - 1]!);
    if (run > from + 1 && run < to - 1) out.push(track.points[i]!, track.points[i + 1]!);
  }
  out.push(end.x, end.z);
  return out;
}

export interface Stop {
  /** Bus stops have a number; stations go by their name. */
  id: string;
  name: string;
  bus: boolean;
  x: number;
  z: number;
  /** Ids of the lines that stop there. */
  lines: string[];
}

const stopLists = new WeakMap<Network, Stop[]>();

/** Every stop of every line once. */
export function stopsOf(network: Network): Stop[] {
  let list = stopLists.get(network);
  if (list) return list;
  const stops = new Map<string, Stop>();
  for (const track of Object.values(network.tracks)) {
    const mode = network.lines[track.line]?.mode;
    if (!mode) continue;
    const bus = mode === 'bus';
    for (const [id, name, at] of track.stops) {
      const { x, z } = pointOn(track, at);
      const key = bus ? id : `${id} ${mode === 'commuter' || mode === 'longDistance' ? 'rail' : 'metro'}`;
      const known = stops.get(key) ?? { id, name, bus, x, z, lines: [] };
      if (!known.lines.includes(track.line)) known.lines.push(track.line);
      stops.set(key, known);
    }
  }
  stopLists.set(network, (list = [...stops.values()]));
  return list;
}

const CENTRES = TOWNS.map(({ name, lon, lat }) => ({ name, at: project(lon, lat) }));

/** The towns where a line stops. The signs at the stops only name streets. */
export function townsOf({ directions }: Pick<Line, 'directions'>, network: Network): string[] {
  const towns = new Set<string>();
  for (const { track, stops } of directions) {
    for (const stop of stops) {
      const { x, z } = pointOn(network.tracks[track]!, network.tracks[track]!.stops[stop]![2]);
      const [nearest] = CENTRES.map(({ name, at }) => ({ name, metres: Math.hypot(at[0] - x, at[1] - z) })).sort((a, b) => a.metres - b.metres);
      if (nearest!.metres < 1_500) towns.add(nearest!.name);
    }
  }
  return [...towns];
}

export interface NearLine {
  line: string;
  stop: Stop;
  metres: number;
}

/** The lines within walking distance, each with its nearest stop. */
export function linesNear(network: Network, at: { x: number; z: number }, reach: number): NearLine[] {
  const best = new Map<string, NearLine>();
  for (const stop of stopsOf(network)) {
    const metres = Math.hypot(stop.x - at.x, stop.z - at.z);
    if (metres > reach) continue;
    for (const line of stop.lines) if (metres < (best.get(line)?.metres ?? Infinity)) best.set(line, { line, stop, metres });
  }
  return [...best.values()].sort((a, b) => a.metres - b.metres);
}

export interface Coming {
  line: Line;
  direction: Direction;
  towards: string;
  at: number;
  /** Seen on its way here, and not just expected. */
  live: boolean;
  stopsAway?: number;
}

/** Everything that comes to a bus stop: buses on their way that report, then what the timetable says. */
export function board(lines: readonly Line[], network: Network, stopId: string, vehicles: readonly Vehicle[], now: number, windowMs: number): Coming[] {
  const coming: Coming[] = [];
  for (const line of lines) {
    if (line.mode !== 'bus') continue;
    for (const direction of line.directions) {
      const index = direction.stops.findIndex((stop) => network.tracks[direction.track]!.stops[stop]![0] === stopId);
      const live = index < 0 ? [] : liveArrivals(line, direction, network, vehicles.filter(({ lineId }) => lineId === line.id), index, now);
      coming.push(...live.map(({ at, stopsAway }) => ({ line, direction, towards: direction.towards, at, stopsAway, live: true })));
      // A bus that is seen a few minutes away is one of those that the timetable expects.
      const expected = passingsAt(line, direction, network, stopId, now, now + windowMs).filter(({ at }) => !live.some((seen) => Math.abs(seen.at - at) < SAME_BUS_MS));
      coming.push(...expected.map(({ at, towards }) => ({ line, direction, towards, at, live: false })));
    }
  }
  return coming.sort((a, b) => a.at - b.at);
}
const SAME_BUS_MS = 4 * 60_000;

/** Minutes between one and the next around this time, or null when it does not come often enough to say. */
export function everyMinutes(line: Line, direction: Direction, network: Network, now: number): number | null {
  const first = network.tracks[direction.track]!.stops[direction.stops[0]!]![0];
  const times = passingsAt(line, direction, network, first, now - 45 * 60_000, now + 75 * 60_000).map(({ at }) => at);
  if (times.length < 4) return null;
  const gaps = times.slice(1).map((at, i) => at - times[i]!).sort((a, b) => a - b);
  return Math.max(1, Math.round(gaps[gaps.length >> 1]! / 60_000));
}
