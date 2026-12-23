/**
 * Asks every real provider once and says whether our adapters still understand it.
 *   npm run check:live
 * Not part of the tests: it needs the network, and a provider having a bad day is not a bug.
 */
import { createHttp } from '../src/resilience/http.ts';
import { toSourceError } from '../src/resilience/errors.ts';
import { createSpecs } from '../src/sources/catalog.ts';
import { nodeFetch, nodeSpecs } from './lib/node-specs.ts';

let failures = 0;
for (const [feedId, spec] of Object.entries(createSpecs(nodeSpecs))) {
  for (const adapter of spec.adapters) {
    const startedAt = performance.now();
    let report: string;
    try {
      const { data, observedAt } = await adapter.load(createHttp(nodeFetch, 15_000));
      const size = Array.isArray(data) ? `${data.length} rows` : 'one reading';
      const age = observedAt === null ? 'no timestamp' : `${Math.round((Date.now() - observedAt) / 1000)} s old`;
      report = `ok      ${size}, ${age}`;
    } catch (cause) {
      const error = toSourceError(cause);
      failures += 1;
      report = `FAILED  ${error.kind}: ${error.message}`;
    }
    const ms = `${Math.round(performance.now() - startedAt)} ms`;
    console.log(`${feedId.padEnd(13)}${adapter.id.padEnd(20)}${ms.padStart(8)}  ${report}`);
  }
}
process.exitCode = failures > 0 ? 1 : 0;
