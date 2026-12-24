import * as v from 'valibot';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Feed } from '../../src/resilience/feed.ts';
import { poll } from '../../src/resilience/poller.ts';
import { Source } from '../../src/resilience/source.ts';
import { memoryStore } from '../helpers.ts';

const BEAT_MS = 30_000;
const START = Date.parse('2026-12-24T12:00:00Z');
const page = { hidden: false, addEventListener: () => {}, removeEventListener: () => {} };

/** A provider that publishes on the beat, `phase` after the start, until it falls silent. */
function follow(phase: number, silentAfter = Infinity, skipped = -1) {
  const published = () => {
    const beat = Math.floor((Math.min(Date.now(), START + silentAfter) - START - phase) / BEAT_MS);
    return START + phase + (beat === skipped ? beat - 1 : beat) * BEAT_MS;
  };
  let calls = 0;
  const heard = new Map<number, number>();
  const source = new Source(
    { id: 'buses', load: async (http) => ({ data: await http('buses', v.number()), observedAt: published() }) },
    async () => (calls++, Response.json(1)),
    { timeoutMs: 1_000, retry: { attempts: 1, baseDelayMs: 1, maxDelayMs: 1 }, breaker: { failureThreshold: 3, cooldownMs: 10_000, maxCooldownMs: 10_000 } },
    () => {},
  );
  const feed = new Feed({ id: 'buses', sources: [source], intervalMs: 20_000, beatMs: BEAT_MS, store: memoryStore(), loadSnapshot: async () => Promise.reject(new Error('none')) });
  feed.subscribe(() => {
    const at = feed.state.reading?.observedAt;
    if (at && !heard.has(at)) heard.set(at, Date.now() - at);
  });
  const poller = poll(feed, page);
  return { heard, stop: () => poller.stop(), calls: () => calls };
}

describe('a source with a beat', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
  });
  afterEach(() => vi.useRealTimers());

  it.each([0, 7_000, 15_500, 29_000])('is heard seconds after it publishes, wherever its beat falls (%i)', async (phase) => {
    const { heard, stop, calls } = follow(phase);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    stop();
    // The first one was already there when the page opened.
    const late = [...heard.values()].slice(1);
    expect(late.length).toBeGreaterThanOrEqual(19);
    expect(Math.max(...late)).toBeLessThanOrEqual(3_500);
    // Every 20 seconds, as before, would be 30.
    expect(calls()).toBeLessThan(55);
  });

  it('keeps the rhythm when one publication is skipped', async () => {
    const { heard, stop } = follow(7_000, Infinity, 6);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    stop();
    expect(heard.size).toBeGreaterThanOrEqual(19);
    expect(Math.max(...[...heard.values()].slice(1))).toBeLessThanOrEqual(3_500);
  });

  it('goes back to the ordinary interval when nothing new comes any more', async () => {
    const { stop, calls } = follow(5_000, 60_000);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const before = calls();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    stop();
    expect(calls() - before).toBeLessThanOrEqual(31);
  });
});
