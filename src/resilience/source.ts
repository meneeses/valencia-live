import { CircuitBreaker, type BreakerPolicy, type BreakerState } from './breaker.ts';
import { toSourceError, type FailureKind } from './errors.ts';
import { createHttp, type Fetch, type Http } from './http.ts';
import { retry, type RetryPolicy } from './retry.ts';

/** What an adapter returns: domain data plus the provider's own timestamp, if it gives one. */
export interface Reading<T> {
  data: T;
  observedAt: number | null;
}

/** An adapter: how to get one kind of data from one provider, and nothing about failure. */
export interface SourceAdapter<T> {
  id: string;
  load(http: Http): Promise<Reading<T>>;
}

export interface SourceHealth {
  id: string;
  breaker: BreakerState;
  /** When an open breaker will let the next probe through. */
  retryAt: number | null;
  /** Failures in a row; back to zero on the first success. */
  failures: number;
  lastSuccessAt: number | null;
  lastFailure: { at: number; kind: FailureKind; message: string } | null;
  /** Duration of the last successful load, retries excluded. */
  latencyMs: number | null;
  inFlight: boolean;
}

export interface SourcePolicy {
  timeoutMs: number;
  retry: RetryPolicy;
  breaker: BreakerPolicy;
}

/**
 * Wraps an adapter with every protection, from the inside out: timeout, breaker, retry. The
 * breaker sits inside the retry so that it counts real attempts, and so that a breaker that
 * opens half way through a retry loop ends the loop.
 */
export class Source<T> {
  readonly id: string;
  readonly #load: () => Promise<Reading<T>>;
  readonly #policy: SourcePolicy;
  readonly #breaker: CircuitBreaker;
  readonly #onChange: () => void;
  #lastSuccessAt: number | null = null;
  #lastFailure: SourceHealth['lastFailure'] = null;
  #latencyMs: number | null = null;
  #inFlight = false;

  constructor(adapter: SourceAdapter<T>, fetch: Fetch, policy: SourcePolicy, onChange: () => void = () => {}) {
    const http = createHttp(fetch, policy.timeoutMs);
    this.id = adapter.id;
    this.#load = () => adapter.load(http);
    this.#policy = policy;
    this.#breaker = new CircuitBreaker(policy.breaker);
    this.#onChange = onChange;
  }

  get health(): SourceHealth {
    return {
      id: this.id,
      breaker: this.#breaker.state,
      retryAt: this.#breaker.retryAt,
      failures: this.#breaker.failures,
      lastSuccessAt: this.#lastSuccessAt,
      lastFailure: this.#lastFailure,
      latencyMs: this.#latencyMs,
      inFlight: this.#inFlight,
    };
  }

  async read(): Promise<Reading<T>> {
    this.#inFlight = true;
    this.#onChange();
    try {
      return await retry(() => this.#breaker.run(() => this.#attempt()), this.#policy.retry);
    } finally {
      this.#inFlight = false;
      this.#onChange();
    }
  }

  allowProbe(): void {
    this.#breaker.allowProbe();
    this.#onChange();
  }

  async #attempt(): Promise<Reading<T>> {
    const startedAt = performance.now();
    try {
      const reading = await this.#load();
      this.#latencyMs = Math.round(performance.now() - startedAt);
      this.#lastSuccessAt = Date.now();
      return reading;
    } catch (cause) {
      const error = toSourceError(cause);
      this.#lastFailure = { at: Date.now(), kind: error.kind, message: error.message };
      // Let the panel show each failed attempt, not only the end of the loop.
      queueMicrotask(this.#onChange);
      throw error;
    }
  }
}
