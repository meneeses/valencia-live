import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SourceError } from '../../src/resilience/errors.ts';
import { backoffDelay, retry } from '../../src/resilience/retry.ts';
import { outcome } from '../helpers.ts';

const POLICY = { attempts: 3, baseDelayMs: 1_000, maxDelayMs: 5_000 };
const down = () => new SourceError('network', 'down');

describe('backoffDelay', () => {
  it('doubles, is capped, and keeps at least half of the delay', () => {
    const lowest = [1, 2, 3, 4, 5].map((attempt) => backoffDelay(attempt, POLICY, () => 0));
    const highest = [1, 2, 3, 4, 5].map((attempt) => backoffDelay(attempt, POLICY, () => 1));
    expect(lowest).toEqual([500, 1_000, 2_000, 2_500, 2_500]);
    expect(highest).toEqual([1_000, 2_000, 4_000, 5_000, 5_000]);
  });
});

describe('retry', () => {
  beforeEach(() => void vi.useFakeTimers());

  it('waits the backoff between tries and returns the first success', async () => {
    const operation = vi.fn().mockRejectedValueOnce(down()).mockRejectedValueOnce(down()).mockResolvedValue('ok');
    const result = outcome(retry(operation, POLICY, () => 1));

    await vi.advanceTimersByTimeAsync(999);
    expect(operation).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(operation).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(operation).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ ok: true, value: 'ok' });
  });

  it('gives up after the last try with the last error', async () => {
    const operation = vi.fn().mockImplementation(() => Promise.reject(down()));
    const result = outcome(retry(operation, POLICY));
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({ ok: false, error: { kind: 'network' } });
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it.each([
    new SourceError('schema', 'renamed field'),
    new SourceError('http', 'HTTP 404', { status: 404 }),
    new SourceError('breaker-open', 'open'),
  ])('does not repeat a call that would fail the same way: $message', async (error) => {
    const operation = vi.fn().mockRejectedValue(error);
    await expect(retry(operation, POLICY)).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('honours Retry-After when it is longer than the backoff', async () => {
    const busy = new SourceError('http', 'HTTP 429', { status: 429, retryAfterMs: 4_000 });
    const operation = vi.fn().mockRejectedValueOnce(busy).mockResolvedValue('ok');
    const result = outcome(retry(operation, POLICY));
    await vi.advanceTimersByTimeAsync(3_999);
    expect(operation).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({ ok: true });
  });

  it('stops when the server asks for more time than the policy allows', async () => {
    const busy = new SourceError('http', 'HTTP 503', { status: 503, retryAfterMs: 60_000 });
    const operation = vi.fn().mockRejectedValue(busy);
    await expect(retry(operation, POLICY)).rejects.toBe(busy);
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
