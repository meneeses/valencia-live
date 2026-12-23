import type { Fetch } from './http.ts';

/** How an unplugged source misbehaves. Each one exercises a different path in the real code. */
export type OutageMode = 'cut' | 'hang' | 'garbage';

/**
 * The plug switches. The failure is injected in place of the network, below the timeout, the
 * retry and the breaker, so none of them can tell a pulled plug from a real outage.
 */
export class Outages {
  readonly #active = new Map<string, OutageMode>();

  unplug(sourceId: string, mode: OutageMode): void {
    this.#active.set(sourceId, mode);
  }

  plugIn(sourceId: string): void {
    this.#active.delete(sourceId);
  }

  modeOf(sourceId: string): OutageMode | null {
    return this.#active.get(sourceId) ?? null;
  }

  wrap(sourceId: string, fetch: Fetch): Fetch {
    return async (url, init) => {
      switch (this.modeOf(sourceId)) {
        case 'cut':
          throw new TypeError('Failed to fetch');
        case 'hang':
          return new Promise((_, reject) => {
            init.signal.addEventListener('abort', () => reject(init.signal.reason));
          });
        case 'garbage':
          return Response.json({ message: 'We have moved to a new API version' });
        case null:
          return fetch(url, init);
      }
    };
  }
}
