/**
 * The only server code of the project: a stateless proxy for public services that do not
 * let browsers read them directly (they send no CORS headers).
 *
 *   GET /api/live?feed=cercanias        positions and delays of commuter trains
 *   GET /api/live?feed=cercanias-gtfs   the same trains from the official open feed, no delays
 *   GET /api/live?feed=long-distance    positions and delays of long-distance trains
 *   GET /api/live?feed=warnings         official weather warnings
 *   GET /api/live?feed=notices          what Renfe says about its lines and stations here
 *   GET /api/live?feed=metrobus&stop=3258   the buses that a stop of Metrobús expects
 *
 * It fetches a fixed list of addresses and never one that the caller supplies: a stop is a number and nothing else. The answers are
 * cut down to the area of the model, so a browser downloads two kilobytes instead of 120.
 * It has no imports on purpose: the hosting compiles this one file.
 */
type Fetch = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;

interface Upstream {
  url: string;
  /** Seconds during which every visitor shares one answer. */
  freshFor: number;
  /** Positions: nobody is handed an older answer while a new one is being fetched. */
  moving?: true;
  /** Keeps what the app uses and throws on anything that does not look like the service. */
  trim: (body: string, now: number) => unknown;
  /** One answer for each stop, whose number goes at the end of the address. */
  byStop?: true;
}

const TIMEOUT_MS = 5_000;
const MAX_BYTES = 3_000_000;
/** A little more than the model, so that trains do not appear in the middle of the picture. */
const AREA = { west: -0.75, south: 39.15, east: -0.1, north: 39.85 };
/** The area's coast and first towns; the rest of the community is not in the model. */
const WARNING_ZONES = ['Litoral norte de Valencia', 'Litoral sur de Valencia', 'Interior norte de Valencia'];

/** Commuter lines of València, and the stations around it, by the codes that Renfe uses. */
const OUR_RAILWAY = { route: /^40T\w*?(C\d)$/, stop: /^6[456]\d{3}$/ };
const NOTICE_LENGTH = 700;

const inArea = (lat: unknown, lon: unknown): boolean =>
  typeof lat === 'number' && typeof lon === 'number' && lat > AREA.south && lat < AREA.north && lon > AREA.west && lon < AREA.east;

const pick = (row: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, row[key] ?? null]));

function rows(body: string, key: string): { all: Record<string, unknown>; list: Record<string, any>[] } {
  const all = JSON.parse(body) as Record<string, unknown>;
  const list = all?.[key];
  if (!Array.isArray(list)) throw new Error(`The answer has no ${key}`);
  return { all, list };
}

const TRAIN = ['codTren', 'codLinea', 'retrasoMin', 'codEstAct', 'codEstSig', 'horaLlegadaSigEst', 'codEstDest', 'latitud', 'longitud'] as const;
const LONG_DISTANCE = ['codComercial', 'codProduct', 'codEstSig', 'horaLlegadaSigEst', 'codDestino', 'ultRetraso', 'latitud', 'longitud', 'time'] as const;

const LOADS: Record<string, string> = { BAJA: 'low', MEDIA: 'medium', ALTA: 'high' };
const STOP = /^\d{1,6}$/;
/** Stops whose answers are kept at the same time. */
const KEPT_STOPS = 200;

export const UPSTREAMS: Record<string, Upstream> = {
  metrobus: {
    url: 'https://api.softoursistemas.com/metrobus/estimacion/ocupacion/',
    freshFor: 8,
    moving: true,
    byStop: true,
    trim(body, now) {
      const list = JSON.parse(body) as Record<string, any>[];
      if (!Array.isArray(list)) throw new Error('The answer is not a list');
      const lines = list.map(({ line, route, estimations }) => ({
        line: String(line),
        towards: String(route ?? ''),
        buses: (estimations as Record<string, any>[]).flatMap(({ vehicleId, minutesToArrival: minutes, ocupacion, almex }) => {
          if (typeof minutes !== 'number' || !(minutes >= 0)) return [];
          const [lat, lon] = [Number(almex?.latitude), Number(almex?.longitude)];
          const known = inArea(lat, lon);
          // The name of a run ends in the time at which it left: "…Lectivos1300_1_Inv…".
          const left = /([0-2]\d)([0-5]\d)_\d+_Inv/.exec(almex?.['trip-id'] ?? '');
          return [{ id: String(vehicleId), minutes, load: LOADS[ocupacion] ?? null, lat: known ? lat : null, lon: known ? lon : null, next: STOP.test(almex?.DestgtfsStopCode ?? '') ? almex.DestgtfsStopCode : null, left: left && `${left[1]}:${left[2]}` }];
        }),
      }));
      return { at: now, lines };
    },
  },
  cercanias: {
    url: 'https://tiempo-real.renfe.com/renfe-visor/flota.json',
    freshFor: 4,
    moving: true,
    trim(body) {
      const { all, list } = rows(body, 'trenes');
      return { at: all.fechaActualizacion ?? null, trains: list.filter((t) => t.nucleo === '40' && inArea(t.latitud, t.longitud)).map((t) => pick(t, TRAIN)) };
    },
  },
  'cercanias-gtfs': {
    url: 'https://gtfsrt.renfe.com/vehicle_positions.json',
    freshFor: 4,
    moving: true,
    trim(body) {
      const { all, list } = rows(body, 'entity');
      const trains = list.flatMap(({ vehicle }) => {
        const { latitude, longitude } = vehicle?.position ?? {};
        if (!inArea(latitude, longitude)) return [];
        return [{ tripId: vehicle.trip?.tripId ?? null, stopId: vehicle.stopId ?? null, latitude, longitude, timestamp: vehicle.timestamp ?? null }];
      });
      return { at: (all.header as { timestamp?: string } | undefined)?.timestamp ?? null, trains };
    },
  },
  'long-distance': {
    url: 'https://tiempo-real.renfe.com/renfe-visor/flotaLD.json',
    freshFor: 4,
    moving: true,
    trim(body) {
      const { all, list } = rows(body, 'trenes');
      return { at: all.fechaActualizacion ?? null, trains: list.filter((t) => inArea(t.latitud, t.longitud)).map((t) => pick(t, LONG_DISTANCE)) };
    },
  },
  notices: {
    url: 'https://gtfsrt.renfe.com/alerts.json',
    freshFor: 180,
    trim(body) {
      const { all, list } = rows(body, 'entity');
      const notices = list.flatMap(({ id, alert }) => {
        const about: Record<string, string>[] = alert?.informedEntity ?? [];
        const lines = [...new Set(about.flatMap(({ routeId }) => OUR_RAILWAY.route.exec(routeId ?? '')?.[1] ?? []))];
        const stops = [...new Set(about.flatMap(({ stopId }) => (OUR_RAILWAY.stop.test(stopId ?? '') ? [stopId] : [])))];
        const texts: Record<string, string>[] = alert?.descriptionText?.translation ?? [];
        const said = (language: string) => texts.find((one) => one.language === language)?.text?.trim().slice(0, NOTICE_LENGTH) ?? null;
        if ((!lines.length && !stops.length) || !(said('es') ?? texts[0]?.text)) return [];
        const { start = null, end = null } = alert.activePeriod?.[0] ?? {};
        return [{ id, lines, stops, es: said('es') ?? texts[0]!.text!.slice(0, NOTICE_LENGTH), va: said('ca') ?? texts[1]?.text?.trim().slice(0, NOTICE_LENGTH) ?? null, start, end }];
      });
      return { at: (all.header as { timestamp?: string } | undefined)?.timestamp ?? null, notices };
    },
  },
  warnings: {
    url: 'https://www.aemet.es/documentos_d/eltiempo/prediccion/avisos/rss/CAP_AFAC77_RSS.xml',
    freshFor: 300,
    trim(body) {
      if (!body.includes('<rss')) throw new Error('The answer is not RSS');
      const text = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1]?.trim() ?? '';
      const items = [...body.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => ({ title: text(item!, 'title'), description: text(item!, 'description') }));
      return { at: text(body, 'lastBuildDate') || null, warnings: items.filter(({ title }) => WARNING_ZONES.some((zone) => title.endsWith(zone))) };
    },
  },
};

const reply = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', ...headers },
  });

/** The same function runs on the hosting and inside `vite dev` and `vite preview`. */
export function createHandler(fetch: Fetch, now: () => number = Date.now): (request: Request) => Promise<Response> {
  // The hosting's cache is the one that counts. This one covers the seconds in between and
  // makes simultaneous visitors share a request.
  const kept = new Map<string, { at: number; answer: Promise<string> }>();

  const load = async (url: string, trim: Upstream['trim']): Promise<string> => {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json, application/xml', 'user-agent': 'valencia-live' } });
    if (!response.ok) throw new Error(`The service answered ${response.status}`);
    const body = await response.text();
    if (body.length > MAX_BYTES) throw new Error('The answer is too long');
    return JSON.stringify(trim(body, now()));
  };

  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return reply(405, { error: 'Only GET' }, { allow: 'GET, HEAD' });
    const asked = new URL(request.url, 'http://localhost').searchParams;
    const feed = asked.get('feed') ?? '';
    const upstream = Object.hasOwn(UPSTREAMS, feed) ? UPSTREAMS[feed]! : null;
    if (!upstream) return reply(400, { error: 'Unknown feed', feeds: Object.keys(UPSTREAMS) });

    const stop = upstream.byStop ? (asked.get('stop') ?? '') : '';
    if (upstream.byStop && !STOP.test(stop)) return reply(400, { error: 'Which stop?' });

    const key = feed + stop;
    let entry = kept.get(key);
    if (!entry || now() - entry.at > upstream.freshFor * 1000) {
      entry = { at: now(), answer: load(upstream.url + stop, upstream.trim) };
      kept.delete(key);
      kept.set(key, entry);
      if (kept.size > KEPT_STOPS) kept.delete(kept.keys().next().value!);
      // A failure is reported to those who asked together, and never remembered.
      entry.answer.catch(() => kept.delete(key));
    }
    try {
      const body = await entry.answer;
      // What is left of its time, or the two caches in a row would double it.
      const left = Math.max(1, Math.ceil(upstream.freshFor - (now() - entry.at) / 1000));
      return new Response(request.method === 'HEAD' ? null : body, {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'x-content-type-options': 'nosniff',
          'cache-control': `public, max-age=0, s-maxage=${left}${upstream.moving ? '' : `, stale-while-revalidate=${upstream.freshFor * 2}`}`,
        },
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      // The reason goes to the log. The caller only needs to know whose fault it is.
      console.warn(`live ${feed}: ${error instanceof Error ? error.message : String(error)}`);
      return reply(timedOut ? 504 : 502, { error: timedOut ? 'The service did not answer in time' : 'The service failed' });
    }
  };
}

export const GET = createHandler((url, init) => fetch(url, init));
