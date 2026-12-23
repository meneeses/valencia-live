/**
 * Saves one real answer from every provider: trimmed ones as test fixtures, and the full set,
 * already normalised, as the dated snapshot that the app falls back to on a first visit during
 * an outage. Run by hand: npm run capture
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Fetch } from '../src/resilience/http.ts';
import { createHttp } from '../src/resilience/http.ts';
import { createSpecs } from '../src/sources/catalog.ts';

const KEEP_ROWS = 14;
const FIXTURES = 'tests/fixtures';
mkdirSync(FIXTURES, { recursive: true });

/** Shortens every long list of rows but keeps the shape, and the odd rows at both ends. */
function trim(value: unknown): unknown {
  if (Array.isArray(value)) {
    const half = KEEP_ROWS / 2;
    const rows = value.length > KEEP_ROWS ? [...value.slice(0, half), ...value.slice(-half)] : value;
    return rows.map(trim);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, trim(inner)]));
  }
  return value;
}

const snapshot: Record<string, unknown> = {};
for (const [feedId, spec] of Object.entries(createSpecs())) {
  for (const [index, adapter] of spec.adapters.entries()) {
    const answers: Record<string, unknown> = {};
    const recordingFetch: Fetch = async (url, init) => {
      const response = await fetch(url, init);
      answers[url] = trim(await response.clone().json());
      return response;
    };
    const reading = await adapter.load(createHttp(recordingFetch, 20_000));
    writeFileSync(
      `${FIXTURES}/${adapter.id}.json`,
      `${JSON.stringify({ capturedAt: new Date().toISOString(), answers }, null, 1)}\n`,
    );
    if (index === 0) snapshot[feedId] = { ...reading, sourceId: adapter.id, fetchedAt: Date.now() };
    console.log(adapter.id, Array.isArray(reading.data) ? `${reading.data.length} rows` : 'ok');
  }
}
mkdirSync('src/data', { recursive: true });
writeFileSync('src/data/snapshot.json', `${JSON.stringify(snapshot)}\n`);
