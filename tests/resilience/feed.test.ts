import * as v from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Feed } from '../../src/resilience/feed.ts';
import { Source, type SourceAdapter, type SourcePolicy } from '../../src/resilience/source.ts';
import { memoryStore } from '../helpers.ts';

const POLICY: SourcePolicy = {
  timeoutMs: 1_000,
  retry: { attempts: 3, baseDelayMs: 100, maxDelayMs: 400 },
  breaker: { failureThreshold: 3, cooldownMs: 10_000, maxCooldownMs: 40_000 },
};
const INTERVAL_MS = 60_000;
const START = Date.parse('2026-12-23T12:00:00Z');

/** Two providers of one number, each with a switch. */
function setup(store = memoryStore()) {
  const up = { first: true, second: true };
  const calls = { first: 0, second: 0 };
  const adapter = (id: 'first' | 'second'): SourceAdapter<string> => ({
    id,
    load: async (http) => ({ data: `from ${id}`, observedAt: (await http(id, v.number())) * 0 }),
  });
  const source = (id: 'first' | 'second') =>
    new Source(
      adapter(id),
      async () => {
        calls[id] += 1;
        if (!up[id]) throw new TypeError('Failed to fetch');
        return Response.json(1);
      },
      POLICY,
      () => feed.notify(),
    );
  const loadSnapshot = vi.fn(async () => ({ data: 'from bundle', observedAt: null, sourceId: 'first', fetchedAt: 42 }));
  const feed: Feed<string> = new Feed({
    id: 'number',
    sources: [source('first'), source('second')],
    intervalMs: INTERVAL_MS,
    store,
    loadSnapshot,
  });
  const refresh = async () => {
    const done = feed.refresh();
    await vi.advanceTimersByTimeAsync(5_000);
    await done;
  };
  return { feed, up, calls, refresh, store, loadSnapshot };
}

describe('Feed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
  });

  it('uses the first source and leaves the second alone', async () => {
    const { feed, calls, refresh } = setup();
    await refresh();
    expect(feed.state).toMatchObject({ onFallback: false, reading: { data: 'from first', origin: 'live' } });
    expect(calls).toEqual({ first: 1, second: 0 });
    expect(feed.nextRefreshIn()).toBe(INTERVAL_MS);
  });

  it('falls back when the first source dies, and opens its breaker', async () => {
    const { feed, up, calls, refresh } = setup();
    up.first = false;
    await refresh();
    expect(feed.state).toMatchObject({ onFallback: true, reading: { data: 'from second', origin: 'live' } });
    expect(feed.state.sources[0]).toMatchObject({ breaker: 'open', failures: 3, lastFailure: { kind: 'network' } });
    expect(calls).toEqual({ first: 3, second: 1 });
  });

  it('does not touch a source whose breaker is open', async () => {
    const { up, calls, refresh } = setup();
    up.first = false;
    await refresh();
    await refresh();
    expect(calls).toEqual({ first: 3, second: 2 });
  });

  it('asks to be refreshed when the breaker is due, and then returns to the first source', async () => {
    const { feed, up, refresh } = setup();
    up.first = false;
    await refresh();
    const wait = feed.nextRefreshIn();
    expect(wait).toBeLessThanOrEqual(10_000);

    up.first = true;
    await vi.advanceTimersByTimeAsync(wait);
    await refresh();
    expect(feed.state).toMatchObject({ onFallback: false, reading: { data: 'from first', origin: 'live' } });
    expect(feed.state.sources[0]).toMatchObject({ breaker: 'closed', failures: 0 });
    expect(feed.nextRefreshIn()).toBe(INTERVAL_MS);
  });

  it('keeps the last good reading, with its original time, when everything is down', async () => {
    const { feed, up, refresh } = setup();
    await refresh();
    const { fetchedAt } = feed.state.reading!;

    up.first = up.second = false;
    await vi.advanceTimersByTimeAsync(600_000);
    await refresh();
    expect(feed.state.reading).toEqual({
      data: 'from first',
      observedAt: 0,
      sourceId: 'first',
      fetchedAt,
      origin: 'held',
    });
  });

  it('starts from the stored reading, labelled as held until the refresh succeeds', async () => {
    const store = memoryStore();
    store.set('number', { data: 'yesterday', observedAt: null, sourceId: 'first', fetchedAt: START - 86_400_000 });
    const { feed, refresh } = setup(store);
    expect(feed.state.reading).toMatchObject({ data: 'yesterday', origin: 'held' });
    await refresh();
    expect(feed.state.reading).toMatchObject({ data: 'from first', origin: 'live' });
    expect(store.entries.get('number')).toMatchObject({ data: 'from first' });
  });

  it('shows the bundled snapshot only when nothing was ever received, and does not store it', async () => {
    const { feed, up, refresh, store, loadSnapshot } = setup();
    up.first = up.second = false;
    await refresh();
    expect(feed.state.reading).toMatchObject({ data: 'from bundle', origin: 'snapshot', fetchedAt: 42 });
    expect(store.entries.size).toBe(0);
    await refresh();
    expect(feed.state.reading).toMatchObject({ origin: 'snapshot' });
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
  });

  it('shares one refresh between concurrent callers', async () => {
    const { feed, calls } = setup();
    await Promise.all([feed.refresh(), feed.refresh(), feed.refresh()]);
    expect(calls.first).toBe(1);
  });

  it('tells subscribers about every failed attempt, not only the result', async () => {
    const { feed, up, refresh } = setup();
    const failures = new Set<number>();
    const unsubscribe = feed.subscribe(() => failures.add(feed.state.sources[0]!.failures));
    up.first = false;
    await refresh();
    unsubscribe();
    expect([...failures]).toEqual([0, 1, 2, 3]);
  });
});
