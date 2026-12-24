import type { Ride } from './journey.ts';
import { seenComing, type Coming, type Line } from './lines.ts';
import { project } from './projection.ts';
import type { Network } from './timetable.ts';
import { ahead, nextStop, pointOn, snap, type Track } from './track.ts';
import { distanceAt, type Vehicle } from './transit.ts';

export type Load = 'low' | 'medium' | 'high';

/** What Metrobús says at one stop: every bus that it expects there. */
export interface StopReports {
  /** When it said so. */
  at: number;
  lines: { line: string; towards: string; buses: { id: string; minutes: number; load: Load | null; lat: number | null; lon: number | null; next: string | null; left: string | null }[] }[];
}

/** A bus on its way to a stop, as Metrobús reports it. */
export interface Reported {
  stopId: string;
  lineId: string;
  towards: string;
  at: number;
  load: Load | null;
  /** When its run left the first stop, "13:00". */
  left: string | null;
  /** Null when it is announced without a position. */
  vehicle: Vehicle | null;
}

/** The vehicle that somebody waits for. */
export interface OnItsWay {
  at: number;
  live: boolean;
  load: Load | null;
  /** The one of the trip, or another that passes before it, or the first one after it when it is not announced. */
  which: 'planned' | 'earlier' | 'later';
  vehicle: Vehicle | null;
  approach: Approach | null;
}

export interface Approach {
  /** The stops that it still makes, the one where somebody waits last. */
  stops: { id: string; name: string; x: number; z: number }[];
  /** The road that is left, as flat coordinates. */
  points: number[];
  metres: number;
}

const ON_ROAD_METRES = 90;
/** Nothing here drives faster than this. A position that would need it belongs to another run. */
const TOP_SPEED = 28;
const PASSED_METRES = 60;
/** Slower than walking for this long: it is not on its way here yet, but passes by on another round. */
const LONG_MINUTES = 8;

/** Metrobús numbers its stops as its timetable does; the letter keeps them apart from those of EMT. */
export const metrobusStop = (id: string): string | null => /^m(\d{1,6})$/.exec(id)?.[1] ?? null;

function lineIdOf(name: string, network: Network): string | null {
  // The timetable says 161 where the stops say 161A.
  return [name, name.replace(/A$/, '')].map((one) => `metrobus-${one}`).find((id) => id in network.lines) ?? null;
}

/** How far it still is to a stop of its track, at the first pass from here. */
function metresTo(track: Track, from: number, stopId: string): number | null {
  const left = track.stops.filter(([id]) => id === stopId).map(([, , at]) => ahead(track, from, at)).filter((metres) => metres >= -PASSED_METRES);
  return left.length ? Math.max(0, Math.min(...left)) : null;
}

/** The buses that a stop expects, each on its road where the position allows it. */
export function reportedAt({ at, lines }: StopReports, stopId: string, network: Network): Reported[] {
  const seen = new Set<string>();
  return lines
    .flatMap(({ line, towards, buses }) => {
      const lineId = lineIdOf(line, network);
      return lineId ? buses.map((bus) => ({ ...bus, lineId, towards, arrives: at + bus.minutes * 60_000 })) : [];
    })
    .sort((a, b) => a.arrives - b.arrives)
    .flatMap(({ id, minutes, load, lat, lon, next, left, lineId, towards, arrives }): Reported[] => {
      const own = `${lineId} ${id}`;
      // The same bus an hour later is its next round, and nobody waits for that one here.
      if (seen.has(own)) return [];
      seen.add(own);
      if (lat === null || lon === null) return [{ stopId, lineId, towards, at: arrives, load, left, vehicle: null }];
      const [x, z] = project(lon, lat);
      const places = Object.entries(network.tracks)
        .filter(([, track]) => track.line === lineId && track.stops.some(([stop]) => stop === stopId))
        .flatMap(([track, road]) =>
          snap(road, x, z, ON_ROAD_METRES).flatMap(({ at: distance, off }) => {
            const metres = metresTo(road, distance, stopId);
            if (metres === null || metres / (minutes * 60 + 60) > TOP_SPEED) return [];
            if (minutes > LONG_MINUTES && metres / (minutes * 60) < 1) return [];
            // Both sides of a street fit one position. The stop that it goes to next says which one it is.
            const told = next !== null && nextStop(road, distance)?.id === `m${next}`;
            return [{ track, road, distance, metres, cost: off + (told ? 0 : 500) + metres * 0.001 }];
          }),
        )
        .sort((a, b) => a.cost - b.cost);
      const place = places[0];
      const stop = place ? nextStop(place.road, place.distance) : null;
      return [{
        stopId,
        lineId,
        towards,
        at: arrives,
        load,
        left,
        vehicle: {
          id: `metrobus-seen-${id}`,
          mode: 'bus',
          basis: 'live',
          lineId,
          line: network.lines[lineId]!.name,
          destination: towards,
          nextStop: stop?.name ?? null,
          nextStopAt: null,
          delayMin: null,
          motion: {
            kind: 'fix',
            lon,
            lat,
            at,
            track: place ? { id: place.track, distance: place.distance } : null,
            speed: place ? place.metres / Math.max(45, minutes * 60) : null,
            until: place && stop ? place.distance + Math.max(0, ahead(place.road, place.distance, stop.at)) : null,
          },
        },
      }];
    });
}

/** What lies between a vehicle and a stop. Null when it has passed, or when nobody knows where it is. */
export function approachOf(vehicle: Vehicle, stopId: string, network: Network, now: number): Approach | null {
  const { motion } = vehicle;
  const track = network.tracks[(motion.kind === 'run' ? motion.trackId : motion.track?.id) ?? ''];
  const from = distanceAt(motion, now);
  if (!track || from === null) return null;
  const metres = metresTo(track, from, stopId);
  if (metres === null) return null;
  const stops = track.stops
    .map(([id, name, at]) => ({ id, name, at, left: ahead(track, from, at) }))
    .filter(({ id, left }) => (left > 5 && left < metres - 1) || (id === stopId && Math.abs(Math.max(0, left) - metres) < 1))
    .sort((a, b) => a.left - b.left)
    .map(({ id, name, at }) => ({ id, name, x: pointOn(track, at).x, z: pointOn(track, at).z }));
  return { stops, points: roadFrom(track, from, metres), metres };
}

/** So many metres of a track from a place on, over the end of a round if need be. */
function roadFrom(track: Track, from: number, metres: number): number[] {
  const { points } = track;
  const bends: { x: number; z: number; left: number }[] = [];
  let run = 0;
  for (let i = 0; i < points.length; i += 2) {
    if (i) run += Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!);
    const left = ahead(track, from, run);
    if (left > 1 && left < metres - 1) bends.push({ x: points[i]!, z: points[i + 1]!, left });
  }
  const [start, end] = [pointOn(track, from), pointOn(track, from + metres)];
  return [start, ...bends.sort((a, b) => a.left - b.left), end].flatMap(({ x, z }) => [x, z]);
}

const SAME_RUN_MS = 6 * 60_000;
/** A bus that comes this long before or after the one of the trip still says something about it. */
const NEARBY_MS = 25 * 60_000;
const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' });

/** The run of the timetable that fits a ride best, and which of its stops the ride begins and ends at. */
function runOf(ride: Ride, line: Line) {
  const length = (ride.end - ride.start) / 1000;
  return line.table.patterns
    .filter(({ track }) => track === ride.track)
    .map(({ stops, times }) => ({ stops, times, on: stops.indexOf(ride.board), off: stops.indexOf(ride.leave) }))
    .filter(({ on, off }) => on >= 0 && off > on)
    .map((one) => ({ ...one, wrong: Math.abs(one.times[one.off * 2]! - one.times[one.on * 2 + 1]! - length) }))
    .sort((a, b) => a.wrong - b.wrong)[0];
}

/**
 * What to look out for at the stop: the first bus that is seen on its way there and that the traveller
 * can still reach, which may be a late one from before. Else the one that the timetable expects.
 */
export function onItsWay(ride: Ride, line: Line, network: Network, vehicles: readonly Vehicle[], reported: readonly Reported[], now: number, reachable = now): OnItsWay | null {
  const { stops } = network.tracks[ride.track]!;
  const [board, , boardAt] = stops[ride.board]!;
  const leave = stops[ride.leave]![0];
  const run = runOf(ride, line);
  const left = run && CLOCK.format(ride.start - run.times[run.on * 2 + 1]! * 1000);
  const isPlanned = (one: { at: number; left?: string | null }) => Math.abs(one.at - ride.start) <= SAME_RUN_MS || (one.left != null && one.left === left && one.at > ride.start);
  const first = <T extends { at: number; left?: string | null }>(list: readonly T[]): T | undefined =>
    list.filter((one) => one.at > reachable - 60_000 && (isPlanned(one) || Math.abs(one.at - ride.start) < NEARBY_MS)).sort((a, b) => a.at - b.at)[0];
  const which = (one: { at: number; left?: string | null }) => (isPlanned(one) ? 'planned' : one.at < ride.start ? 'earlier' : 'later');
  const goesThere = ({ motion }: Vehicle) => motion.kind !== 'fix' || !motion.track || network.tracks[motion.track.id]!.stops.some(([id]) => id === leave);

  const told = first(reported.filter(({ lineId, vehicle }) => lineId === ride.lineId && (!vehicle || goesThere(vehicle))));
  if (told) return { at: told.at, live: true, load: told.load, which: which(told), vehicle: told.vehicle, approach: told.vehicle && approachOf(told.vehicle, board, network, now) };
  const seen = line.mode === 'bus' ? first(seenComing(line, network, board, leave, vehicles, now)) : undefined;
  if (seen) return { at: seen.at, live: true, load: null, which: which(seen), vehicle: seen.vehicle, approach: approachOf(seen.vehicle, board, network, now) };
  const planned = vehicles.find(
    ({ lineId, motion }) => lineId === ride.lineId && motion.kind === 'run' && motion.trackId === ride.track && motion.keys.some(([time, distance]) => distance === boardAt && Math.abs(time - ride.start) < 60_000),
  );
  return planned && ride.start > now ? { at: ride.start, live: false, load: null, which: 'planned', vehicle: planned, approach: approachOf(planned, board, network, now) } : null;
}

export interface Call {
  id: string;
  name: string;
  x: number;
  z: number;
  at: number | null;
}

/** Every stop of a ride, from the one where one gets on to the one where one gets off. */
export function callsOf(ride: Ride, line: Line, network: Network): Call[] {
  const track = network.tracks[ride.track]!;
  const pattern = runOf(ride, line);
  if (!pattern) return [];
  const { stops, times, on, off, wrong } = pattern;
  return stops.slice(on, off + 1).map((stop, i) => {
    const [id, name, at] = track.stops[stop]!;
    const { x, z } = pointOn(track, at);
    return { id, name, x, z, at: wrong > 60 ? null : ride.start + (i ? times[(on + i) * 2]! - times[on * 2 + 1]! : 0) * 1000 };
  });
}

/** A board with what the stop itself says. Where it speaks of a line, the timetable is silent until after its last bus. */
export function withReports(board: readonly Coming[], reported: readonly Reported[], lines: readonly Line[], network: Network): Coming[] {
  const until = new Map<string, number>();
  for (const { lineId, at } of reported) until.set(lineId, Math.max(at, until.get(lineId) ?? 0));
  const told = reported.flatMap(({ lineId, towards, at, stopId, vehicle }): Coming[] => {
    const line = lines.find(({ id }) => id === lineId);
    const stops = vehicle && approachOf(vehicle, stopId, network, vehicle.motion.kind === 'fix' ? vehicle.motion.at : at)?.stops.length;
    return line ? [{ line, direction: line.directions[0]!, towards, at, live: true, ...(stops && { stopsAway: stops }) }] : [];
  });
  return [...told, ...board.filter(({ line, at }) => at > (until.get(line.id) ?? -Infinity) + 4 * 60_000)].sort((a, b) => a.at - b.at);
}
