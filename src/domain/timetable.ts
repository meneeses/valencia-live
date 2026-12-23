import { pointOn, type Track } from './track.ts';
import type { Run, TransitMode, Vehicle } from './transit.ts';

/** The packed timetable written by scripts/transit-build.mjs. */
export interface Timetable {
  source: string;
  /** First and last day that the operator has published, as yyyymmdd. */
  from: string;
  to: string;
  /** Runs that share stops and timings. `stops` are indices into the track, `times` seconds from the start: arrive, leave, arrive... */
  patterns: { track: string; headsign: string; stops: number[]; times: number[] }[];
  /** Lists of runs: pattern, start in seconds of the service day, and the train's number if it has one. */
  services: (readonly [pattern: number, start: number, number?: number])[][];
  days: Record<string, number[]>;
}

export interface Network {
  lines: Record<string, { name: string; mode: TransitMode; color: string }>;
  tracks: Record<string, Track>;
  /** Station names by the codes that live trains use. */
  stations: Record<string, string>;
}

const LOCAL = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Madrid',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function madridParts(now: number) {
  const parts = Object.fromEntries(LOCAL.formatToParts(now).map(({ type, value }) => [type, value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second) };
}

/** What a clock in Valencia said, as an instant. The Renfe service writes its times like this. */
export function fromMadridClock(text: string): number {
  const asUtc = Date.parse(`${text.slice(0, 19)}Z`);
  const offsetAt = (instant: number) => {
    const { year, month, day, hour, minute, second } = madridParts(instant);
    return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(instant / 1000) * 1000;
  };
  return asUtc - offsetAt(asUtc - offsetAt(asUtc));
}

/**
 * Service days begin twelve hours before noon, by definition of the format. That is midnight,
 * except on the two nights a year when the clocks change.
 */
function serviceDay(now: number, daysBack: number): { key: string; start: number } {
  const { year, month, day } = madridParts(now);
  const key = new Date(Date.UTC(year, month - 1, day - daysBack)).toISOString().slice(0, 10);
  return { key: key.replaceAll('-', ''), start: fromMadridClock(`${key}T12:00:00`) - 12 * 3_600_000 };
}

/** The operator publishes a few weeks or months. After that nobody knows, and we do not guess. */
export function isPublished(timetable: Timetable, now: number): boolean {
  const today = serviceDay(now, 0).key;
  return today >= timetable.from && today <= timetable.to;
}

/**
 * Every run that is under way at some moment between `now` and `now + windowMs`. Yesterday's
 * service is looked at too: a train at 25:10 belongs to the day before.
 */
export function runsAt(timetable: Timetable, network: Network, now: number, windowMs: number): Vehicle[] {
  const vehicles: Vehicle[] = [];
  for (const daysBack of [1, 0]) {
    const { key, start: dayStart } = serviceDay(now, daysBack);
    for (const service of timetable.days[key] ?? []) {
      for (const [patternIndex, start, number] of timetable.services[service]!) {
        const pattern = timetable.patterns[patternIndex]!;
        const begins = dayStart + start * 1000;
        const ends = begins + pattern.times.at(-1)! * 1000;
        if (begins > now + windowMs || ends < now) continue;
        const track = network.tracks[pattern.track];
        const line = track && network.lines[track.line];
        if (!track || !line) continue;
        const keys: Run['keys'] = pattern.stops.flatMap((stop, i) => {
          const distance = track.stops[stop]![2];
          return [pattern.times[i * 2]!, pattern.times[i * 2 + 1]!].map((seconds): [number, number] => [begins + seconds * 1000, distance]);
        });
        vehicles.push({
          id: number ? `${line.name}-${number}` : `${pattern.track}-${patternIndex}-${start}-${daysBack}`,
          mode: line.mode,
          basis: 'timetable',
          lineId: track.line,
          line: line.name,
          destination: pattern.headsign || null,
          nextStop: null,
          nextStopAt: null,
          delayMin: null,
          motion: { kind: 'run', trackId: pattern.track, keys },
        });
      }
    }
  }
  return vehicles;
}

/** Which stop a scheduled vehicle reaches next, and when. */
export function nextOnRun({ keys, trackId }: Run, network: Network, now: number): { name: string; at: number } | null {
  const next = keys.find(([time]) => time > now);
  const stop = next && network.tracks[trackId]?.stops.find(([, , distance]) => distance === next[1]);
  return next && stop ? { name: stop[1], at: next[0] } : null;
}

const SAME_STATION_METRES = 1_500;

/** Every railway, metro and tram stop once, with its place on the map. Bus stops are too many to be useful. */
export function stationsOf({ tracks, lines }: Network): { name: string; x: number; z: number }[] {
  const stations = new Map<string, { name: string; x: number; z: number }>();
  for (const track of Object.values(tracks)) {
    const mode = lines[track.line]?.mode;
    if (!mode || mode === 'bus') continue;
    for (const [, stop, at] of track.stops) {
      const { x, z } = pointOn(track, at);
      const other = stations.get(stop);
      // A street and a town can share a name: "Sagunt" is a tram stop in the city as well.
      const name = other && Math.hypot(other.x - x, other.z - z) > SAME_STATION_METRES ? `${stop} (${mode === 'metro' || mode === 'tram' ? 'Metrovalencia' : 'Renfe'})` : stop;
      if (!stations.has(name)) stations.set(name, { name, x, z });
    }
  }
  return [...stations.values()];
}
