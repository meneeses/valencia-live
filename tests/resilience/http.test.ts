import * as v from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttp, type Fetch } from '../../src/resilience/http.ts';
import { Outages } from '../../src/resilience/outage.ts';
import { outcome } from '../helpers.ts';

const Schema = v.object({ station: v.object({ bikes: v.number() }) });
const get = (fetch: Fetch) => createHttp(fetch, 5_000)('https://example.test/', Schema);

describe('createHttp', () => {
  beforeEach(() => void vi.useFakeTimers());

  it('returns the validated payload and drops fields nobody declared', async () => {
    const fetch: Fetch = async () => Response.json({ station: { bikes: 3, colour: 'blue' }, extra: 1 });
    expect(await get(fetch)).toEqual({ station: { bikes: 3 } });
  });

  it('times out and aborts the request', async () => {
    let signal: AbortSignal | undefined;
    const result = outcome(get((_, init) => ((signal = init.signal), new Promise(() => {}))));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toMatchObject({ ok: false, error: { kind: 'timeout' } });
    expect(signal?.aborted).toBe(true);
  });

  it('times out when the body stalls after the headers', async () => {
    const result = outcome(get(async () => new Response(new ReadableStream({ start() {} }))));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toMatchObject({ ok: false, error: { kind: 'timeout' } });
  });

  it('names the field that changed', async () => {
    const fetch: Fetch = async () => Response.json({ station: { bikes: '3' } });
    await expect(get(fetch)).rejects.toMatchObject({ kind: 'schema', message: expect.stringContaining('station.bikes') });
  });

  it('treats an HTML error page with status 200 as a schema failure', async () => {
    await expect(get(async () => new Response('<html>'))).rejects.toMatchObject({ kind: 'schema' });
  });

  it('reads status and Retry-After, in seconds or as a date', async () => {
    const answer = (after: string) => async () => new Response('', { status: 503, headers: { 'retry-after': after } });
    await expect(get(answer('7'))).rejects.toMatchObject({ kind: 'http', status: 503, retryAfterMs: 7_000 });
    vi.setSystemTime('2026-12-23T10:00:00Z');
    await expect(get(answer('Wed, 23 Dec 2026 10:00:30 GMT'))).rejects.toMatchObject({ retryAfterMs: 30_000 });
  });

  it('turns a rejected fetch into a network failure', async () => {
    await expect(get(() => Promise.reject(new TypeError('Failed to fetch')))).rejects.toMatchObject({ kind: 'network' });
  });
});

describe('Outages', () => {
  beforeEach(() => void vi.useFakeTimers());
  const healthy: Fetch = async () => Response.json({ station: { bikes: 3 } });

  it.each([
    ['cut', 'network'],
    ['hang', 'timeout'],
    ['garbage', 'schema'],
  ] as const)('"%s" reaches the real %s path', async (mode, kind) => {
    const outages = new Outages();
    outages.unplug('a', mode);
    const result = outcome(get(outages.wrap('a', healthy)));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toMatchObject({ ok: false, error: { kind } });
  });

  it('affects only the unplugged source, and only until it is plugged in', async () => {
    const outages = new Outages();
    outages.unplug('a', 'cut');
    await expect(get(outages.wrap('b', healthy))).resolves.toBeDefined();
    outages.plugIn('a');
    await expect(get(outages.wrap('a', healthy))).resolves.toBeDefined();
  });
});
