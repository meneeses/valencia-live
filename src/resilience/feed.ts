import type { Source, SourceHealth } from './source.ts';
import type { ReadingStore, StoredReading } from './store.ts';

/**
 * Where the data on screen came from:
 * - live: the last refresh worked
 * - held: the last refresh failed, or has not finished yet; this is the last good reading
 * - snapshot: nothing was ever received on this device; this is the dated copy in the bundle
 */
export type Origin = 'live' | 'held' | 'snapshot';

export interface FeedReading<T> extends StoredReading<T> {
  origin: Origin;
}

export interface FeedState<T> {
  id: string;
  reading: FeedReading<T> | null;
  /** True when a source other than the first one supplied the current live data. */
  onFallback: boolean;
  refreshing: boolean;
  sources: SourceHealth[];
}

export interface FeedOptions<T> {
  id: string;
  /** In order of preference. The first one that answers wins. */
  sources: Source<T>[];
  intervalMs: number;
  /** Set for what moves: the first source publishes as regularly as a clock, this often. */
  beatMs?: number;
  store: ReadingStore;
  /** Last resort for a first visit during a total outage. */
  loadSnapshot: () => Promise<StoredReading<T>>;
}

/** While the next publication is due, or its rhythm is not known yet, the source is asked this often. */
const RECHECK_MS = 3_000;
/** Asked this much before the expected moment, or a source that gains a little on us would be heard later each time. */
const LEAD_MS = 1_000;
/** After so many beats without anything new, there is no rhythm to follow. One that is skipped now and then is normal. */
const SILENT_BEATS = 2.5;
/** Whoever has not asked for this many beats, as in a hidden tab, may have lost the rhythm. */
const DEAF_BEATS = 1.5;

/**
 * One kind of data, whoever supplies it. Stale-while-revalidate: a stored reading is shown at
 * once, labelled as held, while the refresh runs; a failed refresh never clears the screen.
 */
export class Feed<T> {
  readonly id: string;
  readonly #options: FeedOptions<T>;
  readonly #listeners = new Set<() => void>();
  #state: FeedState<T>;
  #current: Promise<void> | null = null;
  /** Position of the source that answered last; the list's length when none did. */
  #servedBy = 0;
  /** When this device saw something new for the last time, and when it last asked. Its own clock, so a wrong one does no harm. */
  #changedAt = -Infinity;
  #askedAt = -Infinity;
  /** True once that moment is known to be close to the publication itself. */
  #inStep = false;

  constructor(options: FeedOptions<T>) {
    this.id = options.id;
    this.#options = options;
    const stored = options.store.get<T>(options.id);
    this.#state = {
      id: options.id,
      reading: stored && { ...stored, origin: 'held' },
      onFallback: false,
      refreshing: false,
      sources: this.#health(),
    };
  }

  get state(): FeedState<T> {
    return this.#state;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Concurrent callers share one refresh. */
  refresh(): Promise<void> {
    this.#current ??= this.#refresh().finally(() => {
      this.#current = null;
    });
    return this.#current;
  }

  /** Called when a source changed state on its own, so subscribers see fresh health. */
  notify = (): void => this.#update({});

  /**
   * Healthy: the normal interval. When a better source than the current one is broken: as soon
   * as its breaker allows a probe, so the feed returns to its first choice by itself. A broken
   * source further down the list changes nothing, because nobody is asking it. A source with a
   * beat is asked just when it publishes: fresher than asking more often, with fewer requests.
   */
  nextRefreshIn(): number {
    const waits = this.#options.sources
      .slice(0, this.#servedBy)
      .map((source) => source.health.retryAt)
      .filter((retryAt) => retryAt !== null)
      .map((retryAt) => Math.max(0, retryAt - Date.now()));
    return Math.min(this.#untilNextBeat() ?? this.#options.intervalMs, ...waits);
  }

  #untilNextBeat(): number | null {
    const { beatMs } = this.#options;
    if (!beatMs || this.#servedBy !== 0 || this.#state.reading?.observedAt == null) return null;
    const quiet = Date.now() - this.#changedAt;
    if (quiet > beatMs * SILENT_BEATS) return null;
    return this.#inStep ? Math.max(RECHECK_MS, beatMs - LEAD_MS - quiet) : RECHECK_MS;
  }

  #listenForBeat(isNew: boolean): void {
    const { beatMs } = this.#options;
    if (!beatMs) return;
    const now = Date.now();
    const sinceAsked = now - this.#askedAt;
    this.#askedAt = now;
    if (isNew) {
      this.#inStep = sinceAsked < RECHECK_MS * 2 || (this.#inStep && sinceAsked < beatMs * DEAF_BEATS);
      this.#changedAt = now;
    } else if (now - this.#changedAt > beatMs * SILENT_BEATS) this.#inStep = false;
  }

  async #refresh(): Promise<void> {
    this.#update({ refreshing: true });
    for (const [index, source] of this.#options.sources.entries()) {
      try {
        const { data, observedAt } = await source.read();
        const reading = { data, observedAt, sourceId: source.id, fetchedAt: Date.now() };
        this.#servedBy = index;
        this.#listenForBeat(index === 0 && observedAt !== this.#state.reading?.observedAt);
        this.#options.store.set(this.id, reading);
        this.#update({ reading: { ...reading, origin: 'live' }, onFallback: index > 0, refreshing: false });
        return;
      } catch {
        // The source has recorded the reason in its health. Try the next one.
      }
    }
    this.#servedBy = this.#options.sources.length;
    this.#update({ reading: await this.#lastResort(), onFallback: false, refreshing: false });
  }

  async #lastResort(): Promise<FeedReading<T> | null> {
    const { reading } = this.#state;
    if (reading) return reading.origin === 'live' ? { ...reading, origin: 'held' } : reading;
    try {
      return { ...(await this.#options.loadSnapshot()), origin: 'snapshot' };
    } catch {
      return null;
    }
  }

  #health(): SourceHealth[] {
    return this.#options.sources.map((source) => source.health);
  }

  #update(patch: Partial<FeedState<T>>): void {
    this.#state = { ...this.#state, ...patch, sources: this.#health() };
    for (const listener of this.#listeners) listener();
  }
}
