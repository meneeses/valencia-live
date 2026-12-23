import { SourceError, toSourceError } from './errors.ts';

export type BreakerState = 'closed' | 'open' | 'half-open';

export interface BreakerPolicy {
  /** Consecutive transient failures that open the breaker. */
  failureThreshold: number;
  /** How long it stays open before letting one probe through. */
  cooldownMs: number;
  /** Every failed probe doubles the cooldown, up to this. */
  maxCooldownMs: number;
}

/**
 *            failures >= threshold,
 *            or a permanent one            cooldown over
 *   closed ------------------------> open -------------------------> half-open
 *     ^                               ^          (next call is a probe)   |
 *     |                               +------------- probe fails ---------+
 *     +--------------------------------------------- probe succeeds ------+
 *
 * The state is derived from the clock when it is read, so there is no timer to leak.
 */
export class CircuitBreaker {
  readonly #policy: BreakerPolicy;
  #failures = 0;
  #failedProbes = 0;
  #openedAt: number | null = null;
  #probing = false;

  constructor(policy: BreakerPolicy) {
    this.#policy = policy;
  }

  get state(): BreakerState {
    if (this.#openedAt === null) return 'closed';
    return Date.now() >= this.retryAt! ? 'half-open' : 'open';
  }

  /** When the next probe is allowed, or null while the breaker is closed. */
  get retryAt(): number | null {
    if (this.#openedAt === null) return null;
    const cooldown = this.#policy.cooldownMs * 2 ** this.#failedProbes;
    return this.#openedAt + Math.min(cooldown, this.#policy.maxCooldownMs);
  }

  get failures(): number {
    return this.#failures;
  }

  async run<T>(operation: () => Promise<T>): Promise<T> {
    const state = this.state;
    if (state === 'open' || (state === 'half-open' && this.#probing)) {
      throw new SourceError('breaker-open', 'Circuit breaker is open');
    }

    this.#probing = state === 'half-open';
    try {
      const result = await operation();
      this.#close();
      return result;
    } catch (error) {
      this.#recordFailure(toSourceError(error), state === 'half-open');
      throw error;
    } finally {
      this.#probing = false;
    }
  }

  /** Skips the rest of the cooldown: the next call is a probe. */
  allowProbe(): void {
    if (this.#openedAt !== null) this.#openedAt = Number.NEGATIVE_INFINITY;
  }

  #close(): void {
    this.#failures = 0;
    this.#failedProbes = 0;
    this.#openedAt = null;
  }

  /**
   * Failures that a retry cannot fix open the breaker at once: a changed schema does not need
   * to be seen three times to be believed.
   */
  #recordFailure(error: SourceError, wasProbe: boolean): void {
    this.#failures += 1;
    if (wasProbe) this.#failedProbes += 1;
    if (wasProbe || !error.retryable || this.#failures >= this.#policy.failureThreshold) this.#openedAt = Date.now();
  }
}
