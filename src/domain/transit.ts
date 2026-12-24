/** Buses, trains and trams, wherever the knowledge about them comes from. */
export type TransitMode = 'bus' | 'commuter' | 'longDistance' | 'metro' | 'tram';

/** Seen by the operator a moment ago, or supposed to be there according to the timetable. */
export type Basis = 'live' | 'timetable';

export interface Vehicle {
  id: string;
  mode: TransitMode;
  basis: Basis;
  /** Key into the lines of src/data/tracks.json, or null when the line is not one of them. */
  lineId: string | null;
  /** What is written on the front: "C6", "95". */
  line: string;
  destination: string | null;
  nextStop: string | null;
  nextStopAt: number | null;
  /** Null when nobody says. Zero means on time. */
  delayMin: number | null;
  motion: Fix | Run;
}

/** One reported position. */
export interface Fix {
  kind: 'fix';
  lon: number;
  lat: number;
  /** When it was there. */
  at: number;
  /** The line it is on and how far along, when the position fits one. */
  track: { id: string; distance: number } | null;
  /** Metres per second between the last two fixes, or null with only one. */
  speed: number | null;
  /** It will not be drawn beyond this point of the track before a new fix says so. */
  until: number | null;
}

/** A trip from the timetable: at each moment, so many metres along the track. */
export interface Run {
  kind: 'run';
  trackId: string;
  /** Arrivals and departures in order, times in epoch milliseconds. */
  keys: [time: number, distance: number][];
}

/**
 * A fix says where a vehicle was. It is carried on at full speed for this long and then slows down,
 * so that it never gets further than twice this. Measured on real buses, going on for longer brings
 * them no closer to where they are seen next.
 */
export const CARRY_ON_MS = 15_000;
/** After this long without news it is taken off the map. */
export const FORGET_MS = 4 * 60_000;

/** Distance along the track at a moment, or null when the vehicle should not be drawn. */
export function distanceAt(motion: Fix | Run, now: number): number | null {
  if (motion.kind === 'run') return runDistance(motion, now);
  if (!motion.track || now - motion.at > FORGET_MS) return null;
  const since = Math.max(0, now - motion.at);
  const over = Math.max(0, since - CARRY_ON_MS);
  const seconds = (since - over + CARRY_ON_MS * (1 - Math.exp(-over / CARRY_ON_MS))) / 1000;
  const distance = motion.track.distance + (motion.speed ?? 0) * seconds;
  return motion.until === null ? distance : Math.min(distance, Math.max(motion.until, motion.track.distance));
}

function runDistance({ keys }: Run, now: number): number | null {
  if (now < keys[0]![0] || now > keys.at(-1)![0]) return null;
  const next = Math.max(1, keys.findIndex(([time]) => time >= now));
  const [fromTime, from] = keys[next - 1]!;
  const [toTime, to] = keys[next]!;
  const t = toTime === fromTime ? 1 : (now - fromTime) / (toTime - fromTime);
  // Trains leave and arrive gently; a constant speed between stops looks like a cursor.
  const eased = t * t * (3 - 2 * t) * 0.7 + t * 0.3;
  return from + (to - from) * eased;
}
