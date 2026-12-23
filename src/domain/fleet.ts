import { ahead, lengthOf, nextStop, snap } from './track.ts';
import type { Network } from './timetable.ts';
import type { Fix, Vehicle } from './transit.ts';

/** A bus somewhere, as the operator reports it: with no hint of which bus it is. */
export interface BusReport {
  line: string;
  /** "Universitats - Hosp. Dr.Peset": from and to. */
  journey: string;
  lon: number;
  lat: number;
  x: number;
  z: number;
  at: number;
}

interface Known {
  id: string;
  report: BusReport;
  /** Places on the line that fit the report. Two when both sides of a street belong to it. */
  options: number[];
  speed: number | null;
}

const ON_LINE_METRES = 55;
const TOP_SPEED = 20;
const USUAL_SPEED = 4;
/** Positions wobble: a bus that seems to go back this far is standing still. */
const WOBBLE = 45;

/**
 * Gives buses an identity. The city's layer renumbers every bus on every refresh, so a new list
 * has to be matched with the previous one: same line, and a place that the bus could have
 * reached along its route in the time between the two fixes. That also settles which side of
 * the street it is on, which a single position cannot tell.
 */
export class BusFleet {
  readonly #network: Network;
  #known: Known[] = [];
  #serial = 0;

  constructor(network: Network) {
    this.#network = network;
  }

  update(reports: BusReport[]): Vehicle[] {
    const next: Known[] = [];
    for (const line of new Set(reports.map((report) => report.line))) {
      next.push(...this.#match(line, reports.filter((report) => report.line === line)));
    }
    this.#known = next;
    return next.map((known) => this.#vehicle(known));
  }

  #match(line: string, reports: BusReport[]): Known[] {
    const track = this.#network.tracks[`bus-${line}.0`];
    const before = this.#known.filter((known) => known.report.line === line);
    const pairs: { cost: number; report: BusReport; old: Known; at: number | null; speed: number | null }[] = [];
    const options = new Map(reports.map((report) => [report, track ? snap(track, report.x, report.z, ON_LINE_METRES).slice(0, 3) : []]));

    for (const report of reports) {
      for (const old of before) {
        const seconds = (report.at - old.report.at) / 1000;
        const straight = Math.hypot(report.x - old.report.x, report.z - old.report.z);
        if (seconds < 0 || straight > TOP_SPEED * seconds + WOBBLE) continue;
        const turned = report.journey === old.report.journey ? 0 : 60;
        const places = options.get(report)!;
        if (!track || places.length === 0 || old.options.length === 0) {
          pairs.push({ cost: straight + turned, report, old, at: null, speed: null });
          continue;
        }
        for (const { at, off } of places) {
          for (const from of old.options) {
            const moved = ahead(track, from, at);
            if (moved < -WOBBLE || moved > TOP_SPEED * seconds + WOBBLE) continue;
            const expected = (old.speed ?? USUAL_SPEED) * seconds;
            const speed = seconds > 0 ? Math.min(TOP_SPEED, Math.max(0, moved) / seconds) : old.speed;
            pairs.push({ cost: Math.abs(moved - expected) + off + turned, report, old, at, speed });
          }
        }
      }
    }

    const matched = new Map<BusReport, Known>();
    const taken = new Set<Known>();
    for (const { report, old, at, speed } of pairs.sort((a, b) => a.cost - b.cost)) {
      if (matched.has(report) || taken.has(old)) continue;
      taken.add(old);
      // Standing still says nothing about the side of the street: both stay possible.
      const settled = at !== null && (speed ?? 0) > 0.5;
      const places = options.get(report)!.map((option) => option.at);
      matched.set(report, { id: old.id, report, options: settled ? [at] : old.options.length === 1 && at !== null ? [at] : places, speed });
    }
    return reports.map((report) => matched.get(report) ?? { id: `bus-${++this.#serial}`, report, options: options.get(report)!.map(({ at }) => at), speed: null });
  }

  #vehicle({ id, report, options, speed }: Known): Vehicle {
    const trackId = `bus-${report.line}.0`;
    const track = this.#network.tracks[trackId];
    const at = options[0];
    const certain = options.length === 1 && speed !== null;
    const stop = track && at !== undefined && certain ? nextStop(track, at) : null;
    const motion: Fix = {
      kind: 'fix',
      lon: report.lon,
      lat: report.lat,
      at: report.at,
      track: track && at !== undefined ? { id: trackId, distance: at } : null,
      speed: certain ? speed : null,
      until: track && stop && at !== undefined ? at + ((stop.at - at + lengthOf(track)) % lengthOf(track)) : null,
    };
    return {
      id,
      mode: 'bus',
      basis: 'live',
      lineId: this.#network.lines[`bus-${report.line}`] ? `bus-${report.line}` : null,
      line: report.line,
      destination: report.journey.split(' - ').at(-1)?.trim() || null,
      nextStop: stop?.name ?? null,
      nextStopAt: null,
      delayMin: null,
      motion,
    };
  }
}

const TRAIN_ON_LINE_METRES = 260;

/**
 * Puts a train on one of the tracks it may be on, facing its next station. Position reports are
 * rounded and stations are wide, so the search is generous.
 */
export function placeTrain(
  network: Network,
  trackIds: readonly string[],
  position: { x: number; z: number },
  nextStationId: string | null,
): { id: string; distance: number; nextAt: number | null } | null {
  let best: { id: string; distance: number; nextAt: number | null; cost: number } | null = null;
  for (const id of trackIds) {
    const track = network.tracks[id];
    if (!track) continue;
    const next = track.stops.find(([stop]) => stop === nextStationId)?.[2] ?? null;
    for (const { at, off } of snap(track, position.x, position.z, TRAIN_ON_LINE_METRES)) {
      // On the right track the next station lies ahead, and the nearer the likelier.
      const gap = next === null ? 40_000 : next - at < -150 ? 90_000 : Math.abs(next - at);
      const cost = off + gap * 0.1;
      if (!best || cost < best.cost) best = { id, distance: at, nextAt: next !== null && next >= at - 150 ? Math.max(next, at) : null, cost };
    }
  }
  return best && { id: best.id, distance: best.distance, nextAt: best.nextAt };
}

/** The speed that gets it to the next station when it says it will arrive. */
export function speedTowards(distance: number, nextAt: number | null, seenAt: number, arrivesAt: number | null, topSpeed: number): number | null {
  if (nextAt === null || arrivesAt === null) return null;
  const seconds = (arrivesAt - seenAt) / 1000;
  return seconds < 15 ? 0 : Math.min(topSpeed, (nextAt - distance) / seconds);
}

