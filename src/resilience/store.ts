import type { Reading } from './source.ts';

export interface StoredReading<T> extends Reading<T> {
  sourceId: string;
  fetchedAt: number;
}

export interface ReadingStore {
  get<T>(feedId: string): StoredReading<T> | null;
  set<T>(feedId: string, reading: StoredReading<T>): void;
}

/** Bump when the domain model changes: old entries are then ignored instead of misread. */
const VERSION = 1;

/**
 * Last good readings, kept across visits. Persistence is a bonus: private windows, full disks
 * and hand-edited entries all degrade to "nothing stored", never to an exception.
 */
export function createLocalStore(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined): ReadingStore {
  const key = (feedId: string) => `valencia-live:v${VERSION}:${feedId}`;
  return {
    get<T>(feedId: string) {
      try {
        const entry: unknown = JSON.parse(storage?.getItem(key(feedId)) ?? 'null');
        return isStoredReading<T>(entry) ? entry : null;
      } catch {
        return null;
      }
    },
    set(feedId, reading) {
      try {
        storage?.setItem(key(feedId), JSON.stringify(reading));
      } catch {
        // Quota or privacy mode: the reading still lives in memory for this visit.
      }
    },
  };
}

function isStoredReading<T>(value: unknown): value is StoredReading<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'data' in value &&
    'fetchedAt' in value &&
    typeof value.fetchedAt === 'number' &&
    'sourceId' in value &&
    typeof value.sourceId === 'string'
  );
}
