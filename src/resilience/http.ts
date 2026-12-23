import * as v from 'valibot';
import { SourceError, toSourceError } from './errors.ts';

export type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

/** What an adapter gets to talk to the outside world. */
export type Http = <Schema extends v.GenericSchema>(url: string, schema: Schema) => Promise<v.InferOutput<Schema>>;

/**
 * GET + timeout + validation. The timeout covers the body as well as the headers, because a
 * server that stalls half way through a payload is as dead as one that never answers.
 */
export function createHttp(fetch: Fetch, timeoutMs: number): Http {
  return async (url, schema) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new SourceError('timeout', `No answer in ${timeoutMs} ms`));
        controller.abort();
      }, timeoutMs);
    });
    try {
      return await Promise.race([deadline, getJson(fetch, url, schema, controller.signal)]);
    } catch (error) {
      throw toSourceError(error);
    } finally {
      clearTimeout(timer);
    }
  };
}

async function getJson<Schema extends v.GenericSchema>(
  fetch: Fetch,
  url: string,
  schema: Schema,
  signal: AbortSignal,
): Promise<v.InferOutput<Schema>> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new SourceError('http', `HTTP ${response.status}`, {
      status: response.status,
      retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
    });
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (cause) {
    if (signal.aborted) throw cause;
    throw new SourceError('schema', 'The answer is not JSON', { cause });
  }

  const result = v.safeParse(schema, payload);
  if (!result.success) {
    const issue = result.issues[0];
    throw new SourceError('schema', `${v.getDotPath(issue) ?? 'payload'}: ${issue.message}`);
  }
  return result.output;
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}
