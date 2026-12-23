import { describe, expect, it } from 'vitest';
import { createLocalStore } from '../../src/resilience/store.ts';

const READING = { data: [1, 2], observedAt: null, sourceId: 'a', fetchedAt: 5 };

function fakeStorage(initial: Record<string, string> = {}) {
  const entries = new Map(Object.entries(initial));
  return {
    entries,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
  };
}

describe('createLocalStore', () => {
  it('returns what it stored', () => {
    const store = createLocalStore(fakeStorage());
    store.set('bikes', READING);
    expect(store.get('bikes')).toEqual(READING);
  });

  it.each(['{broken', '"text"', '{"data":1}', 'null'])('ignores an unusable entry: %s', (entry) => {
    expect(createLocalStore(fakeStorage({ 'valencia-live:v1:bikes': entry })).get('bikes')).toBeNull();
  });

  it('survives storage that is missing or full', () => {
    const full = { getItem: () => null, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } };
    expect(() => createLocalStore(full).set('bikes', READING)).not.toThrow();
    expect(createLocalStore(undefined).get('bikes')).toBeNull();
  });
});
