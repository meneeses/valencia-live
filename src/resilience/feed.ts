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
  store: ReadingStore;
  /** Last resort for a first visit during a total outage. */
  loadSnapshot: () => Promise<StoredReading<T>>;
}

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
   * source further down the list changes nothing, because nobody is asking it.
   */
  nextRefreshIn(): number {
    const waits = this.#options.sources
      .slice(0, this.#servedBy)
      .map((source) => source.health.retryAt)
      .filter((retryAt) => retryAt !== null)
      .map((retryAt) => Math.max(0, retryAt - Date.now()));
    return Math.min(this.#options.intervalMs, ...waits);
  }

  async #refresh(): Promise<void> {
    this.#update({ refreshing: true });
    for (const [index, source] of this.#options.sources.entries()) {
      try {
        const { data, observedAt } = await source.read();
        const reading = { data, observedAt, sourceId: source.id, fetchedAt: Date.now() };
        this.#servedBy = index;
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
