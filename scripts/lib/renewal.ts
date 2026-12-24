// Whether a timetable that was just built may take the place of the one before it.
import type { Network, Timetable } from '../../src/domain/timetable.ts';

/** Fewer than this share of the lines or trips of before looks like a broken file, not like a new season. */
export const FEWEST_LINES = 0.8;
export const FEWEST_TRIPS = 0.6;

export interface Size {
  /** Lines that have at least one run. */
  lines: string[];
  /** Runs on the busiest day: the periods of two files differ, and with them their totals. */
  trips: number;
}

export function sizeOf({ days, services, patterns }: Timetable, { tracks }: Pick<Network, 'tracks'>): Size {
  const used = new Set(Object.values(days).flat());
  const lines = new Set([...used].flatMap((service) => services[service]!.map(([pattern]) => tracks[patterns[pattern]!.track]!.line)));
  const trips = Math.max(0, ...Object.values(days).map((active) => active.reduce((sum, service) => sum + services[service]!.length, 0)));
  return { lines: [...lines].sort(), trips };
}

/** Everything that speaks against `next`, in words. `today` is yyyymmdd, like the days of the timetable. */
export function problemsWith(next: Timetable, size: Size, before: Size, today: string): string[] {
  const problems: string[] = [];
  if (!next.from || !next.to) return ['it has no days at all'];
  if (next.to < today) problems.push(`it expired on ${next.to}, and today is ${today}`);
  if (next.from > today) problems.push(`it only begins on ${next.from}, and today is ${today}`);
  if (size.lines.length < before.lines.length * FEWEST_LINES) {
    const lost = before.lines.filter((line) => !size.lines.includes(line));
    problems.push(`it has ${size.lines.length} lines and the current one ${before.lines.length}; gone: ${lost.join(', ')}`);
  }
  if (size.trips < before.trips * FEWEST_TRIPS) problems.push(`it has ${size.trips} trips on its busiest day and the current one ${before.trips}`);
  return problems;
}
