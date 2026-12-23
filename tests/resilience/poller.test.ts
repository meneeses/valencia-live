import { beforeEach, describe, expect, it, vi } from 'vitest';
import { poll } from '../../src/resilience/poller.ts';

function fakePage() {
  const listeners = new Set<() => void>();
  const page = {
    hidden: false,
    addEventListener: (_: string, listener: () => void) => void listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => void listeners.delete(listener),
    setHidden(hidden: boolean) {
      page.hidden = hidden;
      listeners.forEach((listener) => listener());
    },
  };
  return page;
}

describe('poll', () => {
  beforeEach(() => void vi.useFakeTimers());

  it('refreshes at once and then at the pace the feed asks for', async () => {
    const waits = [10_000, 60_000];
    const feed = { refresh: vi.fn(async () => {}), nextRefreshIn: () => waits.shift() ?? 60_000 };
    const poller = poll(feed, fakePage());
    await vi.advanceTimersByTimeAsync(0);
    expect(feed.refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(feed.refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(feed.refresh).toHaveBeenCalledTimes(2);
    poller.stop();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(feed.refresh).toHaveBeenCalledTimes(2);
  });

  it('makes no requests while the tab is hidden and catches up once when it returns', async () => {
    const page = fakePage();
    const feed = { refresh: vi.fn(async () => {}), nextRefreshIn: () => 60_000 };
    poll(feed, page);
    await vi.advanceTimersByTimeAsync(0);
    page.setHidden(true);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(feed.refresh).toHaveBeenCalledTimes(1);
    page.setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(feed.refresh).toHaveBeenCalledTimes(2);
  });

  it('keeps the original time when the tab comes back early', async () => {
    const page = fakePage();
    const feed = { refresh: vi.fn(async () => {}), nextRefreshIn: () => 60_000 };
    poll(feed, page);
    await vi.advanceTimersByTimeAsync(20_000);
    page.setHidden(true);
    page.setHidden(false);
    await vi.advanceTimersByTimeAsync(39_000);
    expect(feed.refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(feed.refresh).toHaveBeenCalledTimes(2);
  });

  it('never overlaps refreshes, even when woken during one', async () => {
    let running = 0;
    let most = 0;
    const feed = {
      refresh: vi.fn(async () => {
        most = Math.max(most, ++running);
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        running--;
      }),
      nextRefreshIn: () => 60_000,
    };
    const poller = poll(feed, fakePage());
    await vi.advanceTimersByTimeAsync(1_000);
    poller.wake();
    await vi.advanceTimersByTimeAsync(4_100);
    expect(feed.refresh).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
  });

  it('does not spin when the feed is due immediately', async () => {
    const feed = { refresh: vi.fn(async () => {}), nextRefreshIn: () => 0 };
    poll(feed, fakePage());
    await vi.advanceTimersByTimeAsync(5_500);
    expect(feed.refresh.mock.calls.length).toBeLessThanOrEqual(6);
  });
});
