/**
 * Saves one real answer from every provider: trimmed ones as test fixtures, and the full set,
 * already normalised, as the dated snapshot that the app falls back to on a first visit during
 * an outage. Run by hand: npm run capture, or npm run capture -- buses trains for some feeds only,
 * which leaves the snapshot alone.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Fetch } from '../src/resilience/http.ts';
import { createHttp } from '../src/resilience/http.ts';
import { createSpecs, isTimetable } from '../src/sources/catalog.ts';
import { nodeFetch, nodeSpecs } from './lib/node-specs.ts';

const KEEP_ROWS = 14;
/** Never in the snapshot: see the type in src/sources/catalog.ts. */
const TRANSIT = new Set(['buses', 'trains', 'longDistance', 'metro', 'warnings', 'notices']);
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

const only = process.argv.slice(2);
const snapshot: Record<string, unknown> = {};
for (const [feedId, spec] of Object.entries(createSpecs(nodeSpecs))) {
  if (only.length && !only.includes(feedId)) continue;
  for (const [index, adapter] of spec.adapters.entries()) {
    // The timetables are files of ours, and the tests read them directly.
    if (isTimetable(adapter.id)) continue;
    const answers: Record<string, unknown> = {};
    const recordingFetch: Fetch = async (url, init) => {
      const response = await nodeFetch(url, init);
      answers[url] = trim(await response.clone().json());
      return response;
    };
    const reading = await adapter.load(createHttp(recordingFetch, 20_000));
    writeFileSync(
      `${FIXTURES}/${adapter.id}.json`,
      `${JSON.stringify({ capturedAt: new Date().toISOString(), answers }, null, 1)}\n`,
    );
    if (index === 0 && !TRANSIT.has(feedId)) snapshot[feedId] = { ...reading, sourceId: adapter.id, fetchedAt: Date.now() };
    console.log(adapter.id, Array.isArray(reading.data) ? `${reading.data.length} rows` : 'ok');
  }
}
if (only.length === 0) writeFileSync('src/data/snapshot.json', `${JSON.stringify(snapshot)}\n`);
