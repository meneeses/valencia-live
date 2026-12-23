import { readFileSync } from 'node:fs';
import type { Fetch } from '../src/resilience/http.ts';
import type { ReadingStore, StoredReading } from '../src/resilience/store.ts';

export interface Fixture {
  capturedAt: string;
  answers: Record<string, any>;
}

export const readFixture = (sourceId: string): Fixture =>
  JSON.parse(readFileSync(new URL(`./fixtures/${sourceId}.json`, import.meta.url), 'utf8'));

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
