import { describe, expect, it } from 'vitest';
import type { FeedState } from '../../src/resilience/feed.ts';
import { compare } from '../../src/resilience/journal.ts';
import type { SourceHealth } from '../../src/resilience/source.ts';

const source = (patch: Partial<SourceHealth> = {}): SourceHealth => ({
  id: 'a', breaker: 'closed', retryAt: null, failures: 0, lastSuccessAt: null, lastFailure: null, latencyMs: null, inFlight: false, ...patch,
});
const failing = (failures: number, retryAt: number | null = null) =>
  source({ failures, retryAt, lastFailure: { at: 0, kind: 'timeout', message: '' } });
const state = (patch: Partial<FeedState<unknown>> = {}): FeedState<unknown> => ({
  id: 'bikes', reading: null, onFallback: false, refreshing: false, sources: [source()], ...patch,
});
const reading = (origin: 'live' | 'held', sourceId = 'a') => ({ data: 1, observedAt: null, sourceId, fetchedAt: 0, origin });

describe('compare', () => {
  it('stays silent when nothing worth telling happened', () => {
    expect(compare(state(), state({ refreshing: true, reading: reading('live') }))).toEqual([]);
  });

  it('reports a failed attempt with its reason and count', () => {
    expect(compare(state({ sources: [failing(1)] }), state({ sources: [failing(2)] }))).toEqual([
      { type: 'attempt-failed', sourceId: 'a', failure: 'timeout', attempt: 2 },
    ]);
  });

  it('reports the breaker opening, and the recovery', () => {
    const open = state({ sources: [failing(3, 10_000)] });
    expect(compare(state({ sources: [failing(2)] }), open).map((event) => event.type)).toEqual(['attempt-failed', 'breaker-opened']);
    expect(compare(open, state())).toEqual([{ type: 'recovered', sourceId: 'a' }]);
  });

  it('reports the switch to a fallback and the switch to held data', () => {
    const live = state({ reading: reading('live') });
    expect(compare(live, state({ onFallback: true, reading: reading('live', 'b') }))).toEqual([{ type: 'fallback', sourceId: 'b' }]);
    expect(compare(live, state({ reading: reading('held') }))).toEqual([{ type: 'holding', feedId: 'bikes' }]);
  });
});
