import { toSourceError } from './errors.ts';

export interface RetryPolicy {
  /** Total tries, the first one included. */
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

/**
 * Exponential backoff with equal jitter: half of the delay is fixed and half is random. The
 * fixed half guarantees the server some rest; the random half stops every open tab from
 * coming back at the same instant after an outage.
 */
export function backoffDelay(attempt: number, policy: RetryPolicy, random: () => number = Math.random): number {
  const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
  return ceiling / 2 + (ceiling / 2) * random();
}

export async function retry<T>(
  operation: () => Promise<T>,
  policy: RetryPolicy,
  random: () => number = Math.random,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (cause) {
      const error = toSourceError(cause);
      if (!error.retryable || attempt >= policy.attempts) throw error;

      const delay = Math.max(backoffDelay(attempt, policy, random), error.retryAfterMs ?? 0);
      // The server asked for a longer rest than we are willing to block for: leave it alone
      // and let the next scheduled refresh try.
      if (delay > policy.maxDelayMs) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
