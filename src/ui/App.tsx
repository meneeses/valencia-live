import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { city } from '../app.ts';
import { todayAt } from '../domain/clock.ts';
import { FEED_IDS } from '../domain/model.ts';
import { summarise } from '../domain/summary.ts';
import { TOWNS, ZONES } from '../domain/zones.ts';
import type { CityScene, LayerId, Selection } from '../scene/city-scene.ts';
import { project } from '../domain/projection.ts';
import type { CityState } from '../sources/catalog.ts';
import { About } from './About.tsx';
import { useCity, useMedia, useNow } from './hooks.ts';
import { COPY, type Copy, type Lang } from './i18n.ts';
import { LightSlider } from './LightSlider.tsx';
import { clock, Lamp, SourcesPanel } from './SourcesPanel.tsx';
import { Stage } from './Stage.tsx';
import { homeView, playTour } from './tour.ts';

// Needs the street network, which only matters once the 3D scene is there.
const DetailCard = lazy(async () => ({ default: (await import('./DetailCard.tsx')).DetailCard }));

const LAYERS: LayerId[] = ['buses', 'rail', 'bikes', 'traffic', 'air', 'parking'];
const isPortrait = () => innerWidth < innerHeight;

const firstLang = (): Lang => {
  const asked = new URLSearchParams(location.search).get('lang') ?? readPreference('lang');
  return asked === 'es' ? 'es' : 'en';
};

export function App() {
  const [lang, setLang] = useState<Lang>(firstLang);
  const copy = COPY[lang];
  const state = useCity();
  const now = useNow(15_000);
  const wide = useMedia('(min-width: 1180px) and (min-height: 600px)');

  const [chosenLight, setChosenLight] = useState<number | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<LayerId>>(new Set());
  const [selection, setSelection] = useState<Selection | null>(null);
  const [panelChoice, setPanelChoice] = useState<boolean | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [outside, setOutside] = useState(false);
  const [following, setFollowing] = useState(false);
  const [ready, setReady] = useState(false);
  const scene = useRef<CityScene | null>(null);
  const panelOpen = panelChoice ?? wide;

  useEffect(() => city.start(document), []);
  // The open panel covers the right side, so the middle of the picture moves to the left.
  useEffect(() => scene.current?.setInset(wide && panelOpen ? 340 : 0), [wide, panelOpen, ready]);
  useEffect(() => {
    document.documentElement.lang = lang;
    savePreference('lang', lang);
  }, [lang]);

  const onReady = useCallback((ready: CityScene) => {
    scene.current = ready;
    setReady(true);
    const skip = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('notour');
    if (skip) ready.rig.view = homeView(isPortrait());
    else void playTour(ready, isPortrait(), setTourStep);
  }, []);

  const endTour = () => {
    scene.current?.rig.stop();
    void scene.current?.fly(homeView(isPortrait()), 1.4);
  };

  const pick = useCallback((next: Selection | null) => {
    setSelection(next);
    setFollowing(false);
    if (next && !matchMedia('(min-width: 760px)').matches) setPanelChoice(false);
  }, []);

  const follow = (id: string | null) => {
    setFollowing(id !== null);
    if (id === null) scene.current?.stopFollowing();
    else scene.current?.follow(id, () => setFollowing(false));
  };

  const goTo = (name: string): boolean => {
    const town = TOWNS.find((t) => t.name === name);
    if (town) {
      const [x, z] = project(town.lon, town.lat);
      void scene.current?.fly({ x, z, distance: town.rank === 1 ? 2400 : 1700, from: scene.current.rig.view.from, pitch: 30 }, 2.4);
      setSelection(null);
      return true;
    }
    const zone = ZONES.find((z) => z.name === name);
    if (zone) {
      const [x, z] = project(zone.lon, zone.lat);
      void scene.current?.fly({ x, z, distance: 1500, from: scene.current.rig.view.from, pitch: 36 }, 1.8);
      setSelection(null);
      return true;
    }
    for (const layer of ['bikes', 'parking', 'air', 'traffic'] as const) {
      const match = state[layer].reading?.data.find((place) => place.name === name);
      if (!match) continue;
      const next = { layer, id: match.id };
      setSelection(next);
      scene.current?.focus(next);
      return true;
    }
    return false;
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
        onReady={onReady}
        onFailed={() => setFailed(true)}
        onSelect={pick}
        onUserMove={() => setTourStep(null)}
        onLeaveCity={setOutside}
      />
      {!ready && <p className="loading" role="status">{failed ? copy.mapFailed : copy.loading}</p>}

      <main className="overlay" data-panel={panelOpen} data-card={selection !== null}>
        <Headline copy={copy} state={state} />

        <nav className="corner">
          <Finder copy={copy} state={state} onGo={goTo} />
          <button type="button" className="chip sources-chip" aria-expanded={panelOpen} onClick={() => setPanelChoice(!panelOpen)}>
            <Lamp tone={liveFeeds === 0 ? 'bad' : troubled || liveFeeds < feedIds.length ? 'warn' : 'good'} />
            <span>{copy.panel.title}</span> <b>{liveFeeds}/{feedIds.length}</b>
          </button>
          <button type="button" className="chip" onClick={() => setAboutOpen(true)}>
            {copy.about.open}
          </button>
          <button type="button" className="chip" lang={lang === 'en' ? 'es' : 'en'} onClick={() => setLang(lang === 'en' ? 'es' : 'en')}>
            {copy.otherLang}
          </button>
        </nav>

        {panelOpen && <SourcesPanel copy={copy} state={state} onClose={() => setPanelChoice(false)} />}
        <Suspense>
          {selection && <DetailCard copy={copy} state={state} selection={selection} following={following} onFollow={follow} onClose={() => pick(null)} />}
        </Suspense>

        {tourStep !== null && (
          <div className="caption" role="status">
            <p key={tourStep}>{copy.tour.steps[tourStep]}</p>
            <button type="button" className="chip" onClick={endTour}>
              {copy.tour.skip}
            </button>
          </div>
        )}

        <footer className="tools">
          {outside && tourStep === null && <p className="outside" role="status">{copy.outside}</p>}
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
            setSelection(null);
            if (scene.current) void playTour(scene.current, isPortrait(), setTourStep);
          }}
        />
      )}
    </>
  );
}

function Headline({ copy, state }: { copy: Copy; state: CityState }) {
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
        <label key={layer} title={legend}>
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
          <i data-layer={layer} aria-hidden="true" />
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

/** Everything that can be clicked on the map can also be reached from here with a keyboard. */
function Finder({ copy, state, onGo }: { copy: Copy; state: CityState; onGo: (name: string) => boolean }) {
  const [text, setText] = useState('');
  const { bikes, parking, air, traffic } = state;
  const names = useMemo(() => {
    const places = [bikes, parking, air, traffic].flatMap((feed) => feed.reading?.data.map((place) => place.name) ?? []);
    return [...new Set([...TOWNS.map((town) => town.name), ...ZONES.map((zone) => zone.name), ...places])];
  }, [bikes.reading, parking.reading, air.reading, traffic.reading]);
  const go = (name: string) => {
    if (onGo(name)) setText('');
  };
  return (
    <form
      className="finder"
      onSubmit={(event) => {
        event.preventDefault();
        const wanted = text.trim().toLocaleLowerCase('es');
        const match = names.find((name) => name.toLocaleLowerCase('es').includes(wanted));
        if (wanted && match) go(match);
      }}
    >
      <input
        list="places"
        value={text}
        placeholder={copy.goToShort}
        aria-label={copy.goTo}
        onChange={(event) => {
          setText(event.target.value);
          // Picking from the list fires a change with a complete name.
          if (names.includes(event.target.value) && !(event.nativeEvent as InputEvent).data) go(event.target.value);
        }}
      />
      <datalist id="places">
        {names.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </form>
  );
}

function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(`valencia-live:${key}`);
  } catch {
    return null;
  }
}

function savePreference(key: string, value: string): void {
  try {
    localStorage.setItem(`valencia-live:${key}`, value);
  } catch {
    // Not remembered, not a problem.
  }
}
