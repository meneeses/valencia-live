import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CircuitBreaker } from '../../src/resilience/breaker.ts';
import { SourceError } from '../../src/resilience/errors.ts';

const POLICY = { failureThreshold: 3, cooldownMs: 10_000, maxCooldownMs: 30_000 };
const fail = () => Promise.reject(new SourceError('network', 'down'));
const succeed = () => Promise.resolve('ok');

describe('CircuitBreaker', () => {
  let breaker: CircuitBreaker;
  const failTimes = async (times: number) => {
    for (let i = 0; i < times; i++) await breaker.run(fail).catch(() => {});
  };

  beforeEach(() => {
    vi.useFakeTimers();
    breaker = new CircuitBreaker(POLICY);
  });

  it('stays closed below the threshold', async () => {
    await failTimes(2);
    expect(breaker.state).toBe('closed');
    expect(breaker.retryAt).toBeNull();
  });

  it('forgets earlier failures after a success', async () => {
    await failTimes(2);
    await breaker.run(succeed);
    await failTimes(2);
    expect(breaker.state).toBe('closed');
  });

  it('opens at the threshold and then refuses without calling', async () => {
    await failTimes(3);
    expect(breaker.state).toBe('open');

    const operation = vi.fn(succeed);
    await expect(breaker.run(operation)).rejects.toMatchObject({ kind: 'breaker-open' });
    expect(operation).not.toHaveBeenCalled();
  });

  it('opens at once on a failure that a retry cannot fix', async () => {
    await breaker.run(() => Promise.reject(new SourceError('schema', 'renamed field'))).catch(() => {});
    expect(breaker.state).toBe('open');
  });

  it('becomes half-open exactly when the cooldown ends', async () => {
    await failTimes(3);
    vi.advanceTimersByTime(9_999);
    expect(breaker.state).toBe('open');
    vi.advanceTimersByTime(1);
    expect(breaker.state).toBe('half-open');
  });

  it('lets a single probe through while half-open', async () => {
    await failTimes(3);
    vi.advanceTimersByTime(10_000);

    let finish!: (value: string) => void;
    const probe = breaker.run(() => new Promise<string>((resolve) => (finish = resolve)));
    await expect(breaker.run(succeed)).rejects.toMatchObject({ kind: 'breaker-open' });

    finish('back');
    await expect(probe).resolves.toBe('back');
    expect(breaker.state).toBe('closed');
  });

  it('doubles the cooldown after each failed probe, up to the maximum', async () => {
    await failTimes(3);
    for (const cooldown of [10_000, 20_000, 30_000, 30_000]) {
      expect(breaker.retryAt).toBe(Date.now() + cooldown);
      vi.advanceTimersByTime(cooldown);
      await failTimes(1);
      expect(breaker.state).toBe('open');
    }
  });

  it('starts again from the short cooldown after a recovery', async () => {
    await failTimes(3);
    vi.advanceTimersByTime(10_000);
    await failTimes(1);
    vi.advanceTimersByTime(20_000);
    await breaker.run(succeed);
    await failTimes(3);
    expect(breaker.retryAt).toBe(Date.now() + 10_000);
  });

  it('can be told to probe early', async () => {
    await failTimes(3);
    breaker.allowProbe();
    expect(breaker.state).toBe('half-open');
    await expect(breaker.run(succeed)).resolves.toBe('ok');
  });
});
