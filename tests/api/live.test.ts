import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHandler, UPSTREAMS } from '../../api/live.ts';

const FLEET = JSON.stringify({
  fechaActualizacion: '2026-12-23T18:06:43',
  trenes: [
    { codTren: '24350', codLinea: 'C6', retrasoMin: '0', nucleo: '40', latitud: 39.465, longitud: -0.378, accesible: false },
    { codTren: '1', codLinea: 'C1', nucleo: '10', latitud: 40.4, longitud: -3.7 },
    { codTren: '2', codLinea: 'C6', nucleo: '40', latitud: 39.98, longitud: -0.05 },
  ],
});
const ask = (query: string, method = 'GET') => new Request(`https://example.test/api/live${query}`, { method });

describe('the proxy', () => {
  let now = 0;
  beforeEach(() => {
    now = 1_000_000;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());
  const setup = (answer: () => Promise<Response> = async () => new Response(FLEET)) => {
    const upstream = vi.fn((_url: string) => answer());
    return { upstream, handle: createHandler(upstream, () => now) };
  };

  it('passes on the trains of the area, with the fields that the app reads', async () => {
    const { handle, upstream } = setup();
    const response = await handle(ask('?feed=cercanias'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.at).toBe('2026-12-23T18:06:43');
    expect(body.trains).toHaveLength(1);
    expect(body.trains[0]).toMatchObject({ codTren: '24350', codEstSig: null });
    expect(body.trains[0]).not.toHaveProperty('accesible');
    expect(upstream).toHaveBeenCalledWith(UPSTREAMS.cercanias!.url, expect.anything());
  });

  it('lets the hosting share the answer for a few seconds', async () => {
    const response = await setup().handle(ask('?feed=cercanias'));
    expect(response.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=4');
  });

  it('never keeps a position for longer than its time, however many caches it passes', async () => {
    const { handle } = setup();
    await handle(ask('?feed=cercanias'));
    now += 3_000;
    expect((await handle(ask('?feed=cercanias'))).headers.get('cache-control')).toBe('public, max-age=0, s-maxage=1');
  });

  it('asks upstream once for simultaneous and for repeated visitors', async () => {
    const { handle, upstream } = setup();
    await Promise.all([handle(ask('?feed=cercanias')), handle(ask('?feed=cercanias'))]);
    now += 3_000;
    await handle(ask('?feed=cercanias'));
    expect(upstream).toHaveBeenCalledTimes(1);
    now += 2_000;
    await handle(ask('?feed=cercanias'));
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('asks for one stop, by its number and nothing else, and keeps stops apart', async () => {
    const { handle, upstream } = setup(async () => Response.json([]));
    for (const stop of ['', '3258/../x', '3258?x=1', 'abc', '12345678']) expect((await handle(ask(`?feed=metrobus&stop=${encodeURIComponent(stop)}`))).status, stop).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    for (const stop of ['3258', '3255', '3258']) expect((await handle(ask(`?feed=metrobus&stop=${stop}`))).status).toBe(200);
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([`${UPSTREAMS.metrobus!.url}3258`, `${UPSTREAMS.metrobus!.url}3255`]);
  });

  it('never fetches an address from the caller', async () => {
    const { handle, upstream } = setup();
    for (const query of ['?feed=https://evil.test/', '?url=https://evil.test/', '?feed=__proto__', '?feed=constructor', '']) {
      expect((await handle(ask(query))).status, query).toBe(400);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it('only reads', async () => {
    const { handle, upstream } = setup();
    const response = await handle(ask('?feed=cercanias', 'POST'));
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ['an error status', async () => new Response('no', { status: 503 }), 502],
    ['something that is not the feed', async () => new Response('<html>'), 502],
    ['another shape', async () => new Response('{"trenes":7}'), 502],
    ['silence', async () => Promise.reject(new DOMException('late', 'TimeoutError')), 504],
  ])('turns %s into an error of its own, not cached', async (_name, answer, status) => {
    const { handle, upstream } = setup(answer);
    const response = await handle(ask('?feed=cercanias'));
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(JSON.stringify(await response.json())).not.toContain('renfe');
    await handle(ask('?feed=cercanias'));
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('gives the service a deadline', async () => {
    const { handle, upstream } = setup();
    await handle(ask('?feed=cercanias'));
    expect((upstream.mock.calls[0] as unknown as [string, { signal: AbortSignal }])[1].signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps the warnings of the region and drops the others', async () => {
    const item = (title: string) => `<item><title>${title}</title><description>de 18:00</description></item>`;
    const rss = `<rss><channel><title>AEMET</title><lastBuildDate>2026-12-22T22:50:01+00:00</lastBuildDate>${item('Aviso. Nivel rojo. Lluvias. Litoral sur de Valencia')}${item('Aviso. Nivel amarillo. Vientos. Interior norte de Castellón')}</channel></rss>`;
    const response = await setup(async () => new Response(rss)).handle(ask('?feed=warnings'));
    expect(await response.json()).toEqual({
      at: '2026-12-22T22:50:01+00:00',
      warnings: [{ title: 'Aviso. Nivel rojo. Lluvias. Litoral sur de Valencia', description: 'de 18:00' }],
    });
  });

  it('keeps what Renfe says about the lines and stations of the area, in both languages', async () => {
    const alert = (id: string, informedEntity: object[], es: string, ca: string) => ({ id, alert: { activePeriod: [{ start: '1' }], informedEntity, descriptionText: { translation: [{ text: es, language: 'es' }, { text: ca, language: 'ca' }] } } });
    const feed = {
      header: { timestamp: '1798070301' },
      entity: [alert('a', [{ routeId: '40T0001C1' }, { routeId: '40T0002C1' }], 'Obras', 'Obres'), alert('b', [{ stopId: '65000' }], 'Ascensor', 'Ascensor'), alert('c', [{ routeId: '10T0001C1' }, { stopId: '18000' }], 'Madrid', 'Madrid')],
    };
    const response = await setup(async () => Response.json(feed)).handle(ask('?feed=notices'));
    expect(await response.json()).toEqual({
      at: '1798070301',
      notices: [
        { id: 'a', lines: ['C1'], stops: [], es: 'Obras', va: 'Obres', start: '1', end: null },
        { id: 'b', lines: [], stops: ['65000'], es: 'Ascensor', va: 'Ascensor', start: '1', end: null },
      ],
    });
  });
});
