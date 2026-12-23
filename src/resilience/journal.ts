import type { Feed, FeedState } from './feed.ts';
import type { FailureKind } from './errors.ts';

/** What happened to the sources, in order, for the people who like to watch. */
export type JournalEvent =
  | { type: 'attempt-failed'; sourceId: string; failure: FailureKind; attempt: number }
  | { type: 'breaker-opened'; sourceId: string; retryAt: number }
  | { type: 'recovered'; sourceId: string }
  | { type: 'fallback'; sourceId: string }
  | { type: 'holding'; feedId: string };

export type JournalEntry = JournalEvent & { at: number; key: number };

const MAX_ENTRIES = 40;

/** Turns state changes into events by comparing each feed's state with its previous one. */
export class Journal {
  #entries: readonly JournalEntry[] = [];
  #nextKey = 0;
  readonly #listeners = new Set<() => void>();

  constructor(feeds: Iterable<Feed<unknown>>) {
    for (const feed of feeds) {
      let previous = feed.state;
      feed.subscribe(() => {
        const next = feed.state;
        const events = compare(previous, next);
        previous = next;
        if (events.length) this.#append(events);
      });
    }
  }

  get entries(): readonly JournalEntry[] {
    return this.#entries;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #append(events: JournalEvent[]): void {
    const stamped = events.map((event) => ({ ...event, at: Date.now(), key: this.#nextKey++ }));
    this.#entries = [...this.#entries, ...stamped].slice(-MAX_ENTRIES);
    for (const listener of this.#listeners) listener();
  }
}

export function compare(before: FeedState<unknown>, after: FeedState<unknown>): JournalEvent[] {
  const events: JournalEvent[] = [];
  for (const [index, source] of after.sources.entries()) {
    const old = before.sources[index]!;
    if (source.failures > old.failures && source.lastFailure) {
      events.push({ type: 'attempt-failed', sourceId: source.id, failure: source.lastFailure.kind, attempt: source.failures });
    }
    if (source.retryAt !== null && source.failures > old.failures) {
      events.push({ type: 'breaker-opened', sourceId: source.id, retryAt: source.retryAt });
    }
    if (old.retryAt !== null && source.retryAt === null) events.push({ type: 'recovered', sourceId: source.id });
  }
  if (after.onFallback && !before.onFallback && after.reading) {
    events.push({ type: 'fallback', sourceId: after.reading.sourceId });
  }
  if (before.reading?.origin === 'live' && after.reading?.origin === 'held') {
    events.push({ type: 'holding', feedId: after.id });
  }
  return events;
}
