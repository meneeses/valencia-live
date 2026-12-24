import { readFileSync } from 'node:fs';
import { fromMadridClock, type Network, type Timetable } from '../src/domain/timetable.ts';
import type { Fetch } from '../src/resilience/http.ts';
import type { ReadingStore, StoredReading } from '../src/resilience/store.ts';

export interface Fixture {
  capturedAt: string;
  answers: Record<string, any>;
}

export const readFixture = (sourceId: string): Fixture =>
  JSON.parse(readFileSync(new URL(`./fixtures/${sourceId}.json`, import.meta.url), 'utf8'));

const readJson = (path: string) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

/** The real lines and tracks that ship with the app. */
export const network: Network = readJson('src/data/tracks.json');
export const loadNetwork = async () => network;
export const readTimetable = (name: 'metro' | 'trains' | 'bus' | 'metrobus'): Timetable => readJson(`src/data/transit/${name}.json`);

/**
 * An ordinary working day that all of these timetables cover: the one from Tuesday to Thursday with
 * the most runs. They are renewed every few weeks, so no test may count on a date of its own.
 */
export function workingDay(...timetables: Timetable[]): string {
  const runs = (day: string) => timetables.reduce((sum, { days, services }) => sum + days[day]!.reduce((n, service) => n + services[service]!.length, 0), 0);
  const [day] = Object.keys(timetables[0]!.days)
    .filter((key) => timetables.every(({ days }) => days[key]?.length) && [2, 3, 4].includes(new Date(isoDay(key)).getUTCDay()))
    .sort((a, b) => runs(b) - runs(a));
  if (!day) throw new Error('The timetables have no working day in common');
  return isoDay(day);
}

const isoDay = (key: string) => `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6)}`;

/** An instant of that day, by the clock in Valencia. */
export const onDay = (day: string, time: string) => fromMadridClock(`${day}T${time}:00`);

/** The timetable as if it had been published for another day, to go with answers recorded then. */
export function movedTo(timetable: Timetable, day: string): Timetable {
  const key = day.replaceAll('-', '');
  return { ...timetable, from: key, to: key, days: { [key]: timetable.days[workingDay(timetable).replaceAll('-', '')]! } };
}

/** Answers from the recorded payloads; any URL that was not recorded is a test failure. */
export const replay =
  (fixture: Fixture): Fetch =>
  async (url) => {
    if (!(url in fixture.answers)) throw new Error(`Not recorded: ${url}`);
    return Response.json(fixture.answers[url]);
  };

export function memoryStore(): ReadingStore & { entries: Map<string, StoredReading<unknown>> } {
  const entries = new Map<string, StoredReading<unknown>>();
  return {
    entries,
    get: <T>(id: string) => (entries.get(id) as StoredReading<T> | undefined) ?? null,
    set: (id, reading) => void entries.set(id, reading),
  };
}

/** Settles without an unhandled rejection while fake timers advance. */
export const outcome = <T>(promise: Promise<T>) =>
  promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
