export interface Pollable {
  refresh(): Promise<void>;
  nextRefreshIn(): number;
}

/** The parts of `document` the poller needs, so that tests can fake them. */
export interface PageVisibility {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface Poller {
  stop(): void;
  /** Refreshes as soon as possible and carries on from there. */
  wake(): void;
}

/** A breaker that is due right now must not turn into a tight loop. */
const MIN_DELAY_MS = 1_000;

/**
 * Refreshes one feed for as long as someone is looking. A hidden tab makes no requests; when
 * it comes back, an overdue refresh runs at once and a pending one keeps its original time.
 * The next refresh is scheduled after the previous one ends, so slow answers never pile up.
 */
export function poll(feed: Pollable, page: PageVisibility): Poller {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dueAt = 0;
  let running = false;
  let wakeRequested = false;
  let stopped = false;

  const schedule = () => {
    clearTimeout(timer);
    if (stopped || page.hidden || running) return;
    timer = setTimeout(run, Math.max(0, dueAt - Date.now()));
  };

  const run = async () => {
    running = true;
    await feed.refresh();
    running = false;
    dueAt = wakeRequested ? 0 : Date.now() + Math.max(MIN_DELAY_MS, feed.nextRefreshIn());
    wakeRequested = false;
    schedule();
  };

  page.addEventListener('visibilitychange', schedule);
  schedule();

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      page.removeEventListener('visibilitychange', schedule);
    },
    wake() {
      wakeRequested = running;
      dueAt = 0;
      schedule();
    },
  };
}
