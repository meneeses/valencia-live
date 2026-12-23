import * as v from 'valibot';
import { isPublished, runsAt, type Network, type Timetable } from '../domain/timetable.ts';
import type { Vehicle } from '../domain/transit.ts';
import { SourceError } from '../resilience/errors.ts';
import type { SourceAdapter } from '../resilience/source.ts';

/** Runs that start within this time are included, so that one refresh lasts until the next. */
const LOOK_AHEAD_MS = 5 * 60_000;

/** Only the outside is checked: the file is ours, but the server may answer with something else. */
const File = v.pipe(
  v.looseObject({ from: v.string(), to: v.string(), patterns: v.array(v.any()), services: v.array(v.any()), days: v.record(v.string(), v.array(v.number())) }),
  v.transform((file) => file as unknown as Timetable),
);

/**
 * Where trains should be. It is published once and ships with the app, yet it goes through the
 * same door as the live sources: it can fail to load, and it can run out.
 */
const fromTimetable = (id: string, url: string, loadNetwork: () => Promise<Network>): SourceAdapter<Vehicle[]> => ({
  id,
  async load(http) {
    // Asked for every time, so that its plug works like the others. The browser's cache pays.
    const [timetable, network] = await Promise.all([http(url, File), loadNetwork()]);
    const now = Date.now();
    if (!isPublished(timetable, now)) throw new SourceError('outdated', `The timetable covers ${timetable.from} to ${timetable.to}`);
    return { observedAt: null, data: runsAt(timetable, network, now, LOOK_AHEAD_MS) };
  },
});

export const trainsFromTimetable = (base: string, loadNetwork: () => Promise<Network>) => fromTimetable('trains-timetable', `${base}transit/trains.json`, loadNetwork);
export const metroFromTimetable = (base: string, loadNetwork: () => Promise<Network>) => fromTimetable('metro-timetable', `${base}transit/metro.json`, loadNetwork);
