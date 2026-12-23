import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { city, loadNetwork, loadPlaces, memory } from '../app.ts';
import { stationsOf, type Network } from '../domain/timetable.ts';
import { stopsOf } from '../domain/lines.ts';
import type { Vehicle } from '../domain/transit.ts';
import type { Route } from '../scene/transit.ts';
import { todayAt } from '../domain/clock.ts';
import { FEED_IDS } from '../domain/model.ts';
import { summarise } from '../domain/summary.ts';
import { fromHash, isInModel, toHash, type SharedLayer } from '../domain/link.ts';
import { LANDMARKS, TOWN_PLACES, ZONE_PLACES } from '../domain/places.ts';
import { fixedEntries, keysOf, nearest, type Entry, type PlacesFile } from '../domain/search.ts';
import type { CityScene, LayerId, Selection } from '../scene/city-scene.ts';
import { project } from '../domain/projection.ts';
import type { CityState } from '../sources/catalog.ts';
import { About } from './About.tsx';
import { useCity, useMedia, useNow } from './hooks.ts';
import { COPY, type Copy, type Lang } from './i18n.ts';
import { Icon, type IconName } from './Icon.tsx';
import type { LineView } from './Lines.tsx';
import type { Point, TripView } from './Trip.tsx';
import { LightSlider } from './LightSlider.tsx';
import { MapTools } from './MapTools.tsx';
import { Search } from './Search.tsx';
import { SpotCard } from './SpotCard.tsx';
import { clock, hasExpired, Lamp, SourcesPanel } from './SourcesPanel.tsx';
import { Stage } from './Stage.tsx';
import { homeView, playTour } from './tour.ts';

// Needs the street network, which only matters once the 3D scene is there.
const DetailCard = lazy(async () => ({ default: (await import('./DetailCard.tsx')).DetailCard }));
const LinesPanel = lazy(async () => ({ default: (await import('./Lines.tsx')).LinesPanel }));
const TripPanel = lazy(async () => ({ default: (await import('./Trip.tsx')).TripPanel }));

const LAYERS: LayerId[] = ['buses', 'rail', 'bikes', 'traffic', 'air', 'parking'];
const LAYER_ICONS: Record<LayerId, IconName> = { buses: 'bus', rail: 'station', bikes: 'bikes', traffic: 'traffic', air: 'air', parking: 'parking' };
/** The visitor's own position. It is shown to them and left out of the links they share. */
const ME = 'me';

/** What takes the place of the card: the lines, or the way to somewhere. */
type Open = { kind: 'lines'; view: LineView } | { kind: 'trip'; view: TripView };
const isPhone = () => !matchMedia('(min-width: 760px)').matches;

const isPortrait = () => innerWidth < innerHeight;

const firstLang = (): Lang => {
  const asked = new URLSearchParams(location.search).get('lang') ?? memory.get('lang');
  return asked === 'es' ? 'es' : 'en';
};

export function App() {
  const [lang, setLang] = useState<Lang>(firstLang);
  const copy = COPY[lang];
  const state = useCity();
  const now = useNow(15_000);
  const roomy = useMedia('(min-width: 760px)');
  const wide = useMedia('(min-width: 1180px) and (min-height: 600px)');

  const [chosenLight, setChosenLight] = useState<number | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<LayerId>>(new Set());
  const [selection, setSelection] = useState<Selection | null>(null);
  const [spot, setSpot] = useState<Entry | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [places, setPlaces] = useState<PlacesFile | 'loading' | null>(null);
  const [network, setNetwork] = useState<Network | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [note, setNote] = useState('');
  const [aboutOpen, setAboutOpen] = useState(false);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [outside, setOutside] = useState(false);
  const [following, setFollowing] = useState<'above' | 'riding' | null>(null);
  const [focusCard, setFocusCard] = useState(false);
  const [ready, setReady] = useState(false);
  const scene = useRef<CityScene | null>(null);
  const fixed = useMemo(
    () => [...(network ? transitEntries(network, copy) : []), ...fixedEntries(LANDMARKS, TOWN_PLACES, ZONE_PLACES, network ? stationsOf(network) : [], typeof places === 'object' ? places : null)],
    [network, copy, places],
  );
  const known = useRef(fixed);
  known.current = fixed;

  useEffect(() => city.start(document), []);
  useEffect(() => {
    // Without them the search still finds everything else.
    loadNetwork().then(setNetwork, () => {});
  }, []);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(''), 5_000);
    return () => clearTimeout(timer);
  }, [note]);
  // What is open covers a part of the picture, so its middle moves to where it can be seen.
  const cardOpen = selection !== null || spot !== null || open !== null;
  useEffect(() => scene.current?.setInset((wide && panelOpen ? 340 : 0) - (wide && open ? 400 : 0), !roomy && cardOpen ? innerHeight * (open && !following ? 0.5 : 0.3) : 0), [wide, roomy, panelOpen, cardOpen, open !== null, following !== null, ready]);
  useEffect(() => {
    document.documentElement.lang = lang;
    memory.set('lang', lang);
  }, [lang]);

  const onReady = useCallback((ready: CityScene) => {
    scene.current = ready;
    setReady(true);
    const shared = fromHash(location.hash);
    if (shared) {
      ready.rig.view = shared.view;
      if (shared.line) setOpen({ kind: 'lines', view: { id: shared.line } });
      else if (shared.open) setSelection(shared.open);
      else if (shared.pin) setSpot(entryAt(known.current, shared.pin));
      return;
    }
    const skip = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('notour');
    if (skip) ready.rig.view = homeView(isPortrait());
    else void playTour(ready, isPortrait(), setTourStep);
  }, []);

  const endTour = () => {
    scene.current?.rig.stop();
    void scene.current?.fly(homeView(isPortrait()), 1.4);
  };

  const wantPlaces = useCallback(() => {
    setPlaces((now) => now ?? 'loading');
    loadPlaces().then(setPlaces, () => setPlaces(null));
  }, []);

  const vehicles = useRef<readonly Vehicle[]>([]);
  vehicles.current = [state.buses, state.trains, state.longDistance, state.metro].flatMap(({ reading }) => reading?.data ?? []);
  const expected = useRef<readonly Vehicle[]>([]);

  const draw = useCallback((route: Route | null, more: readonly Vehicle[]) => {
    expected.current = more;
    scene.current?.setRoute(route);
    scene.current?.setExpected(more);
  }, []);
  const frame = useCallback((points: readonly number[]) => scene.current?.frame(points), []);

  const pick = useCallback((next: Selection | null, byKeyboard = false) => {
    // A bus of the line that is open belongs to its panel. Anything else takes the panel's place.
    const line = next && [...vehicles.current, ...expected.current].find(({ id }) => id === next.id)?.lineId;
    setOpen((now) => (now?.kind === 'lines' && now.view.id && line === now.view.id ? now : null));
    setSelection(next);
    setSpot(null);
    setFocusCard(byKeyboard);
    setFollowing(null);
    if (next && isPhone()) setPanelOpen(false);
  }, []);

  const follow = (id: string | null, ride = false) => {
    setFollowing(id === null ? null : ride ? 'riding' : 'above');
    if (id === null) scene.current?.stopFollowing();
    else scene.current?.follow(id, () => setFollowing(null), ride);
  };

  useEffect(() => {
    if (open === null) draw(null, []);
  }, [open === null, draw]);

  /** Shows the lines, one line, or the way to a place. A vehicle of the same line stays chosen. */
  const show = (next: Open) => {
    const line = next.kind === 'lines' ? next.view.id : null;
    const keeps = selection && line && [...vehicles.current, ...expected.current].some(({ id, lineId }) => id === selection.id && lineId === line);
    if (!keeps) (setSelection(null), setFollowing(null));
    if (next.kind === 'trip' && !places) wantPlaces();
    if (line?.startsWith('bus') && hidden.has('buses')) setHidden(new Set([...hidden].filter((layer) => layer !== 'buses')));
    if (line && !line.startsWith('bus') && hidden.has('rail')) setHidden(new Set([...hidden].filter((layer) => layer !== 'rail')));
    setTourStep(null);
    setSpot(null);
    setOpen(next);
    if (isPhone()) setPanelOpen(false);
  };
  const showLine = (view: LineView) => show({ kind: 'lines', view });
  const showTrip = (to: Point | null) => show({ kind: 'trip', view: { from: null, to } });

  const followFromLine = (vehicle: Vehicle | null, ride = false) => {
    if (!vehicle) return (follow(null), setSelection(null));
    setSelection({ layer: vehicle.mode === 'bus' ? 'buses' : 'rail', id: vehicle.id });
    follow(vehicle.id, ride);
  };

  const showSpot = (entry: Entry, byKeyboard = false) => {
    pick(null, byKeyboard);
    setSpot(entry);
    if (isPhone()) setPanelOpen(false);
  };

  const fromMap = useCallback(() => scene.current?.rig.view ?? { x: 0, z: 0 }, []);

  const goTo = (entry: Entry): void => {
    const at = scene.current;
    if (entry.line) return showLine({ id: entry.line });
    if (entry.ref) {
      pick(entry.ref, true);
      if (entry.at) void at?.fly({ ...entry.at, distance: entry.distance, from: at.rig.view.from, pitch: 34 }, 1.8);
      else at?.focus(entry.ref);
      return;
    }
    showSpot(entry, true);
    void at?.fly({ ...entry.at!, distance: entry.distance, from: entry.from ?? at.rig.view.from, pitch: entry.distance < 1_100 ? 28 : 32 }, 2.2);
  };

  /** The first tap on the ground puts away what is open; the next one asks about that spot. */
  const onGround = (x: number, z: number) => {
    // A long look at a line is not lost by touching the map beside it.
    if (open) return;
    if (selection || spot || tourStep !== null) return pick(null);
    if (!isInModel(x, z)) return;
    showSpot(entryAt(known.current, { x, z }));
    if (!places) wantPlaces();
  };

  /** Where the visitor is, or null with the reason on the screen. */
  const locate = (): Promise<Point | null> =>
    new Promise((resolve) => {
      const give = (note: string, point: Point | null = null) => (setNote(note), resolve(point));
      if (!('geolocation' in navigator)) return give(copy.near.refused);
      setNote(copy.near.asking);
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          const [x, z] = project(coords.longitude, coords.latitude);
          if (isInModel(x, z)) give('', { name: copy.near.you, x, z });
          else give(copy.near.outside);
        },
        () => give(copy.near.refused),
        { timeout: 10_000, maximumAge: 60_000 },
      );
    });
  const nearMe = async () => {
    const me = await locate();
    if (me) goTo({ name: me.name, group: 'poi', kind: ME, at: { x: me.x, z: me.z }, distance: 520, keys: [] });
  };

  const share = async () => {
    const view = scene.current?.rig.view;
    if (!view) return;
    const fixedThing = selection && selection.layer !== 'buses' && selection.layer !== 'rail' ? { layer: selection.layer as SharedLayer, id: selection.id } : null;
    const hash = toHash({ view, ...(fixedThing && { open: fixedThing }), ...(spot?.at && spot.kind !== ME && { pin: spot.at }), ...(open?.kind === 'lines' && open.view.id && { line: open.view.id }) });
    history.replaceState(null, '', hash);
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: document.title, url: location.href });
      else {
        await navigator.clipboard.writeText(location.href);
        setNote(copy.share.done);
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setNote(copy.share.failed);
    }
  };

  const closeCard = () => {
    pick(null);
    document.querySelector('canvas')?.focus({ preventScroll: true });
  };

  const lightAt = chosenLight === null ? now : todayAt(chosenLight, now);
  const feedIds = FEED_IDS.filter((id) => state[id].sources.length > 0);
  const liveFeeds = feedIds.filter((id) => state[id].reading?.origin === 'live').length;
  const troubled = feedIds.some((id) => state[id].onFallback || (state[id].reading && state[id].reading.origin !== 'live'));

  return (
    <>
      <Stage
        copy={copy}
        lightAt={lightAt}
        hidden={hidden}
        selection={selection}
        pin={spot?.at ?? (open?.kind === 'trip' ? open.view.to : null)}
        onGround={onGround}
        onReady={onReady}
        onFailed={() => setFailed(true)}
        onSelect={pick}
        onUserMove={() => setTourStep(null)}
        onLeaveCity={setOutside}
      />
      {!ready && <p className="loading" role="status">{failed ? copy.mapFailed : copy.loading}</p>}

      <main className="overlay" data-panel={panelOpen} data-card={cardOpen} data-open={open !== null}>
        <Headline copy={copy} state={state}>
          <Search copy={copy} lang={lang} state={state} fixed={fixed} loading={places === 'loading'} onOpen={wantPlaces} from={fromMap} onGo={goTo} onNearMe={() => void nearMe()} />
          <div className="ways-in">
            <button type="button" aria-pressed={open?.kind === 'lines'} onClick={() => (open?.kind === 'lines' ? pick(null) : showLine({ id: null }))}>
              <Icon name="bus" /> {copy.lines.open}
            </button>
            <button type="button" aria-pressed={open?.kind === 'trip'} onClick={() => (open?.kind === 'trip' ? pick(null) : showTrip(spot?.at ? { name: spot.name || copy.spot.here, ...spot.at } : null))}>
              <Icon name="route" /> {copy.trip.title}
            </button>
          </div>
        </Headline>

        <nav className="corner">
          <button type="button" className="chip sources-chip" aria-expanded={panelOpen} onClick={() => setPanelOpen(!panelOpen)}>
            <Lamp tone={liveFeeds === 0 ? 'bad' : troubled || liveFeeds < feedIds.length ? 'warn' : 'good'} />
            <span>{copy.panel.title}</span> <b>{liveFeeds}/{feedIds.length}</b>
          </button>
          <button type="button" className="chip" onClick={() => void share()} aria-label={copy.share.open} title={copy.share.open}>
            <Icon name="share" />
          </button>
          <button type="button" className="chip" onClick={() => setAboutOpen(true)}>
            {copy.about.open}
          </button>
          <button type="button" className="chip" lang={lang === 'en' ? 'es' : 'en'} onClick={() => setLang(lang === 'en' ? 'es' : 'en')}>
            {copy.otherLang}
          </button>
        </nav>

        {panelOpen && <SourcesPanel copy={copy} state={state} onClose={() => setPanelOpen(false)} />}
        <Suspense>
          {open?.kind === 'lines' && (
            <LinesPanel
              copy={copy}
              state={state}
              view={open.view}
              chosen={selection?.id ?? null}
              following={following}
              onView={showLine}
              onVehicle={followFromLine}
              onDraw={draw}
              onFrame={frame}
              onStop={({ x, z }) => (follow(null), void scene.current?.fly({ x, z, distance: 420, from: scene.current.rig.view.from, pitch: 40 }, 1.6))}
              onGetThere={({ name, x, z }) => showTrip({ name, x, z })}
              onClose={closeCard}
            />
          )}
          {open?.kind === 'trip' && (
            <TripPanel copy={copy} view={open.view} fixed={fixed} middle={fromMap} locate={locate} onView={(view) => setOpen({ kind: 'trip', view })} onDraw={draw} onFrame={frame} onLine={showLine} onClose={closeCard} />
          )}
          {selection && !open && <DetailCard onLine={showLine} copy={copy} state={state} selection={selection} following={following} onFollow={follow} takeFocus={focusCard} onClose={closeCard} />}
        </Suspense>
        {spot && <SpotCard copy={copy} lang={lang} state={state} spot={spot} fixed={fixed} takeFocus={focusCard} network={network} onLine={showLine} onGetThere={() => showTrip({ name: spot.name || copy.spot.here, ...spot.at! })} onGo={goTo} onOpen={(next) => (pick(next, true), scene.current?.focus(next))} onClose={closeCard} />}
        {ready && scene.current && <MapTools copy={copy} scene={scene.current} onNearMe={() => void nearMe()} onHome={() => (pick(null), endTour())} />}

        {tourStep !== null && (
          <div className="caption" role="status">
            <p key={tourStep}>{copy.tour.steps[tourStep]}</p>
            <button type="button" className="chip" onClick={endTour}>
              {copy.tour.skip}
            </button>
          </div>
        )}

        <footer className="tools">
          {note && <p className="outside" role="status">{note}</p>}
          {outside && !note && !open && tourStep === null && <p className="outside" role="status">{copy.outside}</p>}
          <Layers copy={copy} hidden={hidden} buses={state.buses.reading?.data.length ?? 0} onChange={setHidden} />
          <LightSlider copy={copy} now={now} chosen={chosenLight} onChange={setChosenLight} />
        </footer>
        <p className="credits">
          © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://www.openmaptiles.org/">OpenMapTiles</a>,{' '}
          <a href="https://opendata.vlci.valencia.es">Ajuntament de València</a> (CC BY 4.0), EMT, <a href="https://data.renfe.com">Renfe</a>, FGV, © AEMET, JCDecaux, <a href="https://citybik.es">CityBikes</a>,{' '}
          <a href="https://open-meteo.com">Open-Meteo</a>. <a href="https://devmeneses.com">João Meneses</a>
        </p>
      </main>

      {aboutOpen && (
        <About
          copy={copy}
          onClose={() => setAboutOpen(false)}
          onTour={() => {
            setAboutOpen(false);
            pick(null);
            if (scene.current) void playTour(scene.current, isPortrait(), setTourStep);
          }}
        />
      )}
    </>
  );
}

/** Lines and bus stops, for the search. */
function transitEntries(network: Network, copy: Copy): Entry[] {
  const lines = Object.entries(network.lines).flatMap(([id, line]): Entry[] => {
    if (line.mode === 'longDistance') return [];
    const mode = copy.card.mode[line.mode];
    return [{ name: `${mode} ${line.name}`, group: 'line', at: null, distance: 0, line: id, detail: line.ends?.join(' – ') ?? copy.lines.night, keys: keysOf(line.name, `${mode} ${line.name}`, `linea ${line.name}`, `line ${line.name}`, `${line.mode} ${line.name}`) }];
  });
  const stops = stopsOf(network).flatMap(({ id, name, bus, x, z }): Entry[] => (bus ? [{ name, stop: id, group: 'busstop', at: { x, z }, distance: 360, keys: keysOf(name) }] : []));
  return [...lines, ...stops];
}

/** What is at a point of the map, if it has a name: a landmark, a station, or the place next to it. */
function entryAt(entries: readonly Entry[], at: { x: number; z: number }): Entry {
  const near = (group: Entry['group'], reach: number) => nearest(entries.filter((entry) => entry.group === group), at, reach);
  return near('station', 60) ?? near('landmark', 90) ?? near('busstop', 14) ?? near('poi', 30) ?? { name: '', group: 'poi', at, distance: 420, keys: [] };
}

function Headline({ copy, state, children }: { copy: Copy; state: CityState; children: React.ReactNode }) {
  const { bikes, traffic, air, weather } = state;
  const text = useMemo(
    () => copy.summary(summarise({ bikes: bikes.reading?.data, traffic: traffic.reading?.data, air: air.reading?.data })),
    [copy, bikes.reading, traffic.reading, air.reading],
  );
  const warning = warningFor(copy, state);
  const badge = FEED_IDS.some((id) => state[id].reading?.origin === 'live') ? 'tagline' : warning ? 'notLive' : 'joining';
  const tried = FEED_IDS.every((id) => !state[id].refreshing);
  return (
    <header className="tile headline">
      <h1>
        València <em data-badge={badge}>{copy[badge]}</em>
      </h1>
      {children}
      <div role="status">
        {warning && <p className="warning">{warning}</p>}
        <p className="summary">{text || (tried ? copy.noData : copy.connecting)}</p>
      </div>
      <Warnings copy={copy} state={state} />
      {weather.reading && <p className="weather">{copy.weather(weather.reading.data.temperatureC, weather.reading.data.windKmh)}</p>}
    </header>
  );
}

/** Repeats the official warnings, plainly: what, where, until when, and where to read more. */
function Warnings({ copy, state }: { copy: Copy; state: CityState }) {
  const now = useNow(60_000);
  const inForce = state.warnings.reading?.data.filter((warning) => warning.to > now).slice(0, 2) ?? [];
  return inForce.map((warning) => (
    <p key={`${warning.zone}${warning.phenomenon}${warning.from}`} className="official" data-level={warning.level}>
      {copy.warning(copy.warningLevel[warning.level], warning.phenomenon, warning.zone, longDate(warning.to, document.documentElement.lang))}{' '}
      <a href="https://www.aemet.es/es/eltiempo/prediccion/avisos?k=val">{copy.warningMore}</a>
    </p>
  ));
}

/** Says out loud when the summary rests on something other than live data. */
function warningFor(copy: Copy, state: CityState): string | null {
  const ended = (['trains', 'metro'] as const).filter((id) => state[id].reading?.origin !== 'live' && state[id].sources.some(hasExpired));
  if (ended.length > 0) return copy.timetableEnded(ended.map((id) => copy.feeds[id]));

  const shown = (['bikes', 'traffic', 'air'] as const).filter((id) => state[id].reading);
  const snapshot = shown.find((id) => state[id].reading!.origin === 'snapshot');
  if (snapshot) return copy.snapshotOf(longDate(state[snapshot].reading!.fetchedAt, document.documentElement.lang));

  // On arrival the stored reading is shown while the first request runs: that is not a failure yet.
  const held = shown.filter((id) => state[id].reading!.origin === 'held' && state[id].sources.some((source) => source.lastFailure));
  if (held.length === 0) return null;
  const oldest = Math.min(...held.map((id) => state[id].reading!.fetchedAt));
  return copy.heldSince(held.map((id) => copy.feeds[id]), sinceWhen(oldest, document.documentElement.lang));
}

/** A bare hour is only honest while it is recent. */
const sinceWhen = (timeMs: number, lang: string) => (Date.now() - timeMs < 12 * 3_600_000 ? clock(timeMs, false) : longDate(timeMs, lang));

const longDate = (timeMs: number, lang: string) =>
  new Date(timeMs).toLocaleString(lang === 'es' ? 'es-ES' : 'en-GB', { timeZone: 'Europe/Madrid', dateStyle: 'long', timeStyle: 'short' });

function Layers({ copy, hidden, buses, onChange }: { copy: Copy; hidden: ReadonlySet<LayerId>; buses: number; onChange: (hidden: ReadonlySet<LayerId>) => void }) {
  return (
    <fieldset className="tile layers">
      <legend className="visually-hidden">{copy.layers.title}</legend>
      {LAYERS.map((layer) => {
        const legend = layer === 'buses' ? copy.legend.buses(buses) : copy.legend[layer];
        return (
        <label key={layer} title={legend} data-layer={layer}>
          <input
            type="checkbox"
            checked={!hidden.has(layer)}
            onChange={(event) => {
              const next = new Set(hidden);
              if (event.target.checked) next.delete(layer);
              else next.add(layer);
              onChange(next);
            }}
          />
          <i aria-hidden="true">
            <Icon name={LAYER_ICONS[layer]} />
          </i>
          <span>
            {copy.layers[layer]}
            <small>{legend}</small>
          </span>
        </label>
        );
      })}
    </fieldset>
  );
}
