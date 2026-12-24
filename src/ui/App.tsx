import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { city, loadNetwork, loadPlaces, loadTerreta, memory } from '../app.ts';
import { stationsOf, type Network } from '../domain/timetable.ts';
import { isMetrobus, stopsOf } from '../domain/lines.ts';
import type { Vehicle } from '../domain/transit.ts';
import type { Route } from '../scene/transit.ts';
import { todayAt } from '../domain/clock.ts';
import { readKept, wentTo, type Kept, type KeptPlace } from '../domain/kept.ts';
import { FEED_IDS } from '../domain/model.ts';
import { fromHash, isInModel, toHash, type SharedLayer } from '../domain/link.ts';
import { LANDMARKS, TOWN_PLACES, ZONE_PLACES } from '../domain/places.ts';
import { fixedEntries, keysOf, nearest, type Entry, type PlacesFile } from '../domain/search.ts';
import { closest, spotsOf, type CitySpot, type SpotKind, type TerretaFile } from '../domain/terreta.ts';
import type { CityScene, LayerId, Selection } from '../scene/city-scene.ts';
import { project } from '../domain/projection.ts';
import type { CityState } from '../sources/catalog.ts';
import { About } from './About.tsx';
import { useCity, useMedia, useNow } from './hooks.ts';
import { COPY, LOCALES, type Copy, type Lang } from './i18n.ts';
import { Icon } from './Icon.tsx';
import type { LineView } from './Lines.tsx';
import { LightSlider } from './LightSlider.tsx';
import { MapTools } from './MapTools.tsx';
import { CityPanel, Menu, NearPanel, SavePanel } from './Panels.tsx';
import type { PlaceTools, Point } from './PlaceField.tsx';
import { Search } from './Search.tsx';
import { SpotCard } from './SpotCard.tsx';
import { clock, hasExpired, SourcesPanel } from './SourcesPanel.tsx';
import { Stage } from './Stage.tsx';
import { TerretaPanel, type TerretaView } from './Terreta.tsx';
import { homeView, playTour } from './tour.ts';
import type { TripView } from './Trip.tsx';

// Needs the street network, which only matters once the 3D scene is there.
const DetailCard = lazy(async () => ({ default: (await import('./DetailCard.tsx')).DetailCard }));
const LinesPanel = lazy(async () => ({ default: (await import('./Lines.tsx')).LinesPanel }));
const TripPanel = lazy(async () => ({ default: (await import('./Trip.tsx')).TripPanel }));


/** On the way to somewhere these are in the way. */
const NOT_ON_THE_WAY: LayerId[] = ['bikes', 'traffic', 'air', 'parking'];
/** The colours of the dots, as in the panel. */
const MARK_COLORS: Record<SpotKind, string> = { falles: '#d2461e', fonts: '#1b6fe0', banys: '#0f7f73', refugis: '#5b3a78' };

/** What takes the place of the card: the lines, or the way to somewhere. */
type Open = { kind: 'lines'; view: LineView } | { kind: 'trip'; view: TripView } | { kind: 'near'; at: Point | null } | { kind: 'save'; which: 'home' | 'work' } | { kind: 'terreta'; view: TerretaView };
type Side = 'sources' | 'city';
const isPhone = () => !matchMedia('(min-width: 760px)').matches;

const isPortrait = () => innerWidth < innerHeight;

/** Asked for in the link, chosen before, or the first one of the browser that the app speaks. */
const firstLang = (): Lang => {
  const asked = new URLSearchParams(location.search).get('lang') ?? memory.get('lang');
  if (asked && asked in COPY) return asked as Lang;
  for (const language of navigator.languages) {
    if (/^ca\b/i.test(language)) return 'va';
    if (/^es\b/i.test(language)) return 'es';
    if (/^en\b/i.test(language)) return 'en';
  }
  return 'en';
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
  const [side, setSide] = useState<Side | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [kept, setKept] = useState<Kept>(() => readKept(memory.get('kept')));
  const [guiding, setGuiding] = useState(false);
  /** Waits for a touch on the map. */
  const [aiming, setAiming] = useState<((point: Point | null) => void) | null>(null);
  const [places, setPlaces] = useState<PlacesFile | 'loading' | null>(null);
  const [network, setNetwork] = useState<Network | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [terreta, setTerreta] = useState<TerretaFile | 'failed' | null>(null);
  const [note, setNote] = useState('');
  const [aboutOpen, setAboutOpen] = useState(false);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [outside, setOutside] = useState(false);
  const [following, setFollowing] = useState<'above' | 'riding' | null>(null);
  const [followed, setFollowed] = useState<string | null>(null);
  const [focusCard, setFocusCard] = useState(false);
  const [ready, setReady] = useState(false);
  const scene = useRef<CityScene | null>(null);
  const fixed = useMemo(
    () => [...(network ? transitEntries(network, copy) : []), ...fixedEntries(LANDMARKS, TOWN_PLACES, ZONE_PLACES, network ? stationsOf(network) : [], typeof places === 'object' ? places : null)],
    [network, copy, places],
  );
  const keep = (next: Kept) => {
    setKept(next);
    memory.set('kept', JSON.stringify(next));
  };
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
  useEffect(() => scene.current?.setInset((wide && side ? 340 : 0) - (wide && open ? 400 : 0), !roomy && cardOpen && !aiming ? innerHeight * (!open || following ? 0.3 : open.kind === 'trip' && !guiding ? 0.66 : 0.5) : 0), [guiding, open?.kind, wide, roomy, side !== null, aiming !== null, cardOpen, open !== null, following !== null, ready]);
  useEffect(() => {
    document.documentElement.lang = LOCALES[lang];
    document.title = COPY[lang].title;
    memory.set('lang', lang);
  }, [lang]);

  const onReady = useCallback((ready: CityScene) => {
    scene.current = ready;
    setReady(true);
    const shared = fromHash(location.hash);
    if (shared) {
      ready.rig.view = shared.view;
      if (shared.trip) {
        const named = (at: { x: number; z: number }): Point => ({ name: entryAt(known.current, at).name || COPY[firstLang()].spot.here, ...at });
        setOpen({ kind: 'trip', view: { from: shared.trip.from && named(shared.trip.from), to: named(shared.trip.to) } });
      } else if (shared.line) setOpen({ kind: 'lines', view: { id: shared.line } });
      else if (shared.open) setSelection(shared.open);
      else if (shared.pin) setSpot(entryAt(known.current, shared.pin));
      return;
    }
    // Once is a welcome. Every time is in the way of who wants to catch a bus.
    const seen = memory.get('seen') !== null;
    memory.set('seen', '1');
    const skip = seen || matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('notour');
    if (skip) ready.rig.view = homeView(isPortrait());
    else void playTour(ready, isPortrait(), setTourStep);
  }, []);

  const goHome = () => {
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

  const tripOpen = useRef(false);
  tripOpen.current = open?.kind === 'trip';
  const followRef = useRef<(id: string | null) => void>(() => {});
  const pick = useCallback((next: Selection | null, byKeyboard = false) => {
    // A bus of the line that is open belongs to its panel. Anything else takes the panel's place.
    // The bus that somebody waits for is a part of their trip.
    if (tripOpen.current && next && expected.current.some(({ id }) => id === next.id)) return followRef.current(next.id);
    const line = next && [...vehicles.current, ...expected.current].find(({ id }) => id === next.id)?.lineId;
    setOpen((now) => (now?.kind === 'lines' && now.view.id && line === now.view.id ? now : null));
    setSelection(next);
    setSpot(null);
    setFocusCard(byKeyboard);
    setFollowing(null);
    if (next && isPhone()) setSide(null);
  }, []);

  const follow = (id: string | null, ride = false) => {
    setFollowing(id === null ? null : ride ? 'riding' : 'above');
    setFollowed(id);
    if (id === null) scene.current?.stopFollowing();
    else scene.current?.follow(id, () => (setFollowing(null), setFollowed(null)), ride);
  };
  followRef.current = follow;

  useEffect(() => {
    if (open === null) draw(null, []);
  }, [open === null, draw]);

  /** Shows the lines, one line, or the way to a place. A vehicle of the same line stays chosen. */
  const show = (next: Open) => {
    const line = next.kind === 'lines' ? next.view.id : null;
    const keeps = selection && line && [...vehicles.current, ...expected.current].some(({ id, lineId }) => id === selection.id && lineId === line);
    if (!keeps) (setSelection(null), setFollowing(null));
    const isBus = line !== null && (line.startsWith('bus-') || isMetrobus(line));
    if (next.kind === 'trip' && !places) wantPlaces();
    if (isBus && hidden.has('buses')) setHidden(new Set([...hidden].filter((layer) => layer !== 'buses')));
    if (line && !isBus && hidden.has('rail')) setHidden(new Set([...hidden].filter((layer) => layer !== 'rail')));
    setTourStep(null);
    setSpot(null);
    setOpen(next);
    if (isPhone()) setSide(null);
  };
  const showLine = (view: LineView) => show({ kind: 'lines', view });

  /** The way to a place. Whoever has said yes to the location before starts from where they are. */
  const showTrip = (to: Point | null) => {
    show({ kind: 'trip', view: { from: null, to } });
    if (to) void allowed().then((yes) => (yes ? locate() : null)).then((from) => from && setOpen((now) => (now?.kind === 'trip' && now.view.to === to && !now.view.from ? { kind: 'trip', view: { from, to } } : now)));
  };
  const goal = open?.kind === 'trip' && !open.view.to?.me ? open.view.to : null;
  useEffect(() => {
    if (goal) keep(wentTo(kept, goal));
  }, [goal]);
  const goKept = (which: 'home' | 'work') => {
    const place = kept[which];
    if (place) return showTrip(place);
    if (!places) wantPlaces();
    show({ kind: 'save', which });
  };
  const savePlace = (which: 'home' | 'work', place: KeptPlace | null) => {
    keep({ ...kept, [which]: place, recent: kept.recent.filter((one) => !place || Math.hypot(one.x - place.x, one.z - place.z) > 30) });
    if (place) setNote(copy.save.done);
  };
  const showNear = async () => {
    if (!places) wantPlaces();
    show({ kind: 'near', at: null });
    const at = await locate();
    if (!at) return;
    setOpen((now) => (now?.kind === 'near' ? { kind: 'near', at } : now));
    lookAt(at, 620);
  };
  const spotKind = open?.kind === 'terreta' ? open.view.kind : null;
  const spots = useMemo(() => (terreta === 'failed' ? terreta : terreta && spotKind ? spotsOf(terreta, spotKind) : null), [terreta, spotKind]);
  useEffect(() => scene.current?.setMarks(Array.isArray(spots) ? spots : [], spotKind ? MARK_COLORS[spotKind] : ''), [spots, spotKind]);
  const showTerreta = () => {
    show({ kind: 'terreta', view: { kind: null, chosen: null, at: fromMap() } });
    if (typeof terreta !== 'object' || !terreta) loadTerreta().then(setTerreta, () => setTerreta('failed'));
  };
  const showKind = async (kind: SpotKind | null) => {
    if (open?.kind !== 'terreta') return;
    const { x, z } = fromMap();
    setOpen({ kind: 'terreta', view: { kind, chosen: null, at: { x, z } } });
    if (!kind) return;
    // Who has said yes to the location before sees what is near them. Nobody is asked just to look around.
    const me = (await allowed()) ? await locate() : null;
    if (me) setOpen((now) => (now?.kind === 'terreta' && now.view.kind === kind && !now.view.chosen ? { kind: 'terreta', view: { ...now.view, at: me } } : now));
    lookAt(me ?? { x, z }, 2_200);
  };
  const chooseSpot = (chosen: CitySpot) => {
    setOpen((now) => (now?.kind === 'terreta' ? { kind: 'terreta', view: { ...now.view, chosen } } : now));
    lookAt(chosen, 700);
  };
  const lookAt = (at: { x: number; z: number }, distance: number) => {
    const rig = scene.current?.rig;
    if (rig) void scene.current?.fly({ ...at, distance, from: rig.view.from, pitch: 42 }, 1.6);
  };

  const showStop = ({ x, z }: { x: number; z: number }) => (follow(null), void scene.current?.fly({ x, z, distance: 420, from: scene.current.rig.view.from, pitch: 40 }, 1.6));

  const followFromLine = (vehicle: Vehicle | null, ride = false) => {
    if (!vehicle) return (follow(null), setSelection(null));
    setSelection({ layer: vehicle.mode === 'bus' ? 'buses' : 'rail', id: vehicle.id });
    follow(vehicle.id, ride);
  };

  const showSpot = (entry: Entry, byKeyboard = false) => {
    pick(null, byKeyboard);
    setSpot(entry);
    if (isPhone()) setSide(null);
  };

  const fromMapDistance = () => scene.current?.rig.view.distance ?? 1_000;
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
    // Whoever names a place wants to get there. A stop is where one waits, so it says what comes.
    if (entry.at && entry.group !== 'busstop') {
      showTrip({ name: entry.name, ...entry.at });
      void at?.fly({ ...entry.at, distance: Math.max(900, entry.distance), from: at.rig.view.from, pitch: 36 }, 1.8);
      return;
    }
    showSpot(entry, true);
    void at?.fly({ ...entry.at!, distance: entry.distance, from: entry.from ?? at.rig.view.from, pitch: entry.distance < 1_100 ? 28 : 32 }, 2.2);
  };

  /** The first tap on the ground puts away what is open; the next one asks about that spot. */
  const onGround = (x: number, z: number) => {
    if (aiming) {
      if (!isInModel(x, z)) return;
      const { name } = entryAt(known.current, { x, z });
      return aiming({ name: name || copy.spot.here, x, z });
    }
    if (open?.kind === 'terreta' && Array.isArray(spots)) {
      const [hit] = closest(spots, { x, z }, 1, Math.max(25, fromMapDistance() * 0.03));
      if (hit) return chooseSpot(hit);
    }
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
          if (isInModel(x, z)) (scene.current?.setMe({ x, z }), give('', { name: copy.near.you, x, z, me: true }));
          else give(copy.near.outside);
        },
        () => give(copy.near.refused),
        { timeout: 10_000, maximumAge: 60_000 },
      );
    });
  const nearMe = async () => {
    const me = await locate();
    if (me) lookAt(me, 520);
  };
  const aim = (): Promise<Point | null> =>
    new Promise((resolve) => {
      setSide(null);
      setAiming(() => (point: Point | null) => {
        setAiming(null);
        resolve(point);
      });
    });
  useEffect(() => {
    if (!aiming) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && aiming(null);
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [aiming]);
  const tools: PlaceTools = { fixed, middle: fromMap, locate, aim, kept };

  // On the way the map goes along, until somebody drags it to look at something else.
  const goesAlong = useRef(true);
  const lastCentre = useRef<{ x: number; z: number } | null>(null);
  const lastPlace = useRef<{ x: number; z: number } | null>(null);
  const centre = (at: { x: number; z: number }) => {
    lastCentre.current = at;
    lookAt(at, 480);
  };
  const onPlace = useCallback((at: { x: number; z: number } | null) => {
    lastPlace.current = at;
    if (!at) return;
    scene.current?.setMe(at);
    const before = lastCentre.current;
    if (goesAlong.current && (!before || Math.hypot(at.x - before.x, at.z - before.z) > 15)) centre(at);
  }, []);
  const onGuide = useCallback((on: boolean) => {
    setGuiding(on);
    goesAlong.current = true;
    lastCentre.current = null;
  }, []);

  const share = async () => {
    const view = scene.current?.rig.view;
    if (!view) return;
    const fixedThing = selection && selection.layer !== 'buses' && selection.layer !== 'rail' ? { layer: selection.layer as SharedLayer, id: selection.id } : null;
    const hash = toHash({ view, ...(fixedThing && { open: fixedThing }), ...(spot?.at && { pin: spot.at }), ...(open?.kind === 'trip' && open.view.to && { trip: { from: open.view.from && !open.view.from.me ? open.view.from : null, to: open.view.to } }), ...(open?.kind === 'lines' && open.view.id && { line: open.view.id }) });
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

  const quiet = (open?.kind === 'trip' || open?.kind === 'lines') && side !== 'city';
  const shownHidden = useMemo(() => (spotKind ? new Set<LayerId>([...NOT_ON_THE_WAY, 'buses', 'rail']) : quiet ? new Set([...hidden, ...NOT_ON_THE_WAY]) : hidden), [quiet, hidden, spotKind]);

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
        hidden={shownHidden}
        selection={selection}
        pin={spot?.at ?? (open?.kind === 'trip' ? open.view.to : open?.kind === 'terreta' ? open.view.chosen : null)}
        onGround={onGround}
        onReady={onReady}
        onFailed={() => setFailed(true)}
        onSelect={(next, byKeyboard) => aiming || pick(next, byKeyboard)}
        onUserMove={() => (setTourStep(null), (goesAlong.current = false))}
        onLeaveCity={setOutside}
      />
      {!ready && <p className="loading" role="status">{failed ? copy.mapFailed : copy.loading}</p>}

      <main className="overlay" data-side={side} data-card={cardOpen} data-open={open !== null} data-kind={open?.kind} data-guiding={guiding} data-aiming={aiming !== null}>
        <header className="tile headline">
          <div className="title">
            <h1>València</h1>
            <Badge copy={copy} state={state} />
            <button type="button" className="quiet menu-button" aria-expanded={menuOpen} aria-label={copy.menu.open} title={copy.menu.open} onClick={() => setMenuOpen(!menuOpen)}>
              <Icon name="menu" />
            </button>
          </div>
          {menuOpen && (
            <Menu
              copy={copy}
              lang={lang}
              kept={kept}
              sources={{ live: liveFeeds, all: feedIds.length, tone: liveFeeds === 0 ? 'bad' : troubled || liveFeeds < feedIds.length ? 'warn' : 'good' }}
              onLang={setLang}
              onPlace={(which) => (places || wantPlaces(), show({ kind: 'save', which }))}
              onSources={() => (isPhone() && pick(null), setSide('sources'))}
              onShare={() => void share()}
              onStart={() => (pick(null), goHome())}
              onTour={() => (pick(null), scene.current && void playTour(scene.current, isPortrait(), setTourStep))}
              onAbout={() => setAboutOpen(true)}
              onClose={() => setMenuOpen(false)}
            />
          )}
          <Search copy={copy} lang={lang} state={state} fixed={fixed} kept={kept} loading={places === 'loading'} onOpen={wantPlaces} from={fromMap} onGo={goTo} onNearMe={() => void showNear()} />
          <div className="ways-in" role="group" aria-label={copy.home.label}>
            {(['home', 'work'] as const).map((which) => (
              <button key={which} type="button" onClick={() => goKept(which)}>
                <Icon name={which} /> <span>{copy.home[which]}</span>
              </button>
            ))}
            <button type="button" aria-pressed={open?.kind === 'near'} onClick={() => (open?.kind === 'near' ? pick(null) : void showNear())}>
              <Icon name="near" /> <span>{copy.home.near}</span>
            </button>
            <button type="button" aria-pressed={open?.kind === 'lines'} onClick={() => (open?.kind === 'lines' ? pick(null) : showLine({ id: null }))}>
              <Icon name="bus" /> <span>{copy.home.lines}</span>
            </button>
            <button type="button" aria-pressed={open?.kind === 'terreta'} onClick={() => (open?.kind === 'terreta' ? pick(null) : showTerreta())}>
              <Icon name="terreta" /> <span>{copy.home.terreta}</span>
            </button>
          </div>
          <Status copy={copy} state={state} />
        </header>

        {side === 'sources' && <SourcesPanel copy={copy} state={state} onClose={() => setSide(null)} />}
        {side === 'city' && (
          <CityPanel copy={copy} state={state} hidden={hidden} onHidden={setHidden} onClose={() => setSide(null)}>
            <LightSlider copy={copy} now={now} chosen={chosenLight} onChange={setChosenLight} />
          </CityPanel>
        )}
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
              onStop={showStop}
              onGetThere={({ name, x, z }) => showTrip({ name, x, z })}
              onClose={closeCard}
            />
          )}
          {open?.kind === 'trip' && (
            <TripPanel
              copy={copy}
              state={state}
              view={open.view}
              tools={tools}
              onView={(view) => setOpen({ kind: 'trip', view })}
              onDraw={draw}
              onFrame={frame}
              onLine={showLine}
              onSee={({ name, x, z }) => {
                const entry = entryAt(known.current, { x, z });
                showSpot({ ...entry, name: name || entry.name, at: { x, z } });
                lookAt({ x, z }, 700);
              }}
              onKeep={savePlace}
              onShare={() => void share()}
              onGuide={onGuide}
              followed={following ? followed : null}
              onFollow={follow}
              onStop={showStop}
              onPlace={onPlace}
              onCentre={() => {
                goesAlong.current = true;
                if (lastPlace.current) centre(lastPlace.current);
              }}
              onClose={closeCard}
            />
          )}
          {open?.kind === 'near' && <NearPanel copy={copy} state={state} at={open.at} tools={tools} onAt={(at) => (setOpen({ kind: 'near', at }), lookAt(at, 620))} onLine={showLine} onClose={closeCard} />}
          {open?.kind === 'terreta' && <TerretaPanel copy={copy} lang={lang} view={open.view} spots={spots} year={typeof terreta === 'object' && terreta ? terreta.year : 0} onKind={(kind) => void showKind(kind)} onChoose={chooseSpot} onGetThere={showTrip} onClose={closeCard} />}
          {open?.kind === 'save' && <SavePanel copy={copy} which={open.which} kept={kept[open.which]} tools={tools} onSave={(place) => (savePlace(open.which, place), pick(null))} onClose={closeCard} />}
          {selection && !open && <DetailCard onLine={showLine} copy={copy} state={state} selection={selection} following={following} onFollow={follow} takeFocus={focusCard} onClose={closeCard} />}
        </Suspense>
        {spot && <SpotCard copy={copy} lang={lang} state={state} spot={spot} fixed={fixed} takeFocus={focusCard} network={network} onLine={showLine} onGetThere={() => showTrip({ name: spot.name || copy.spot.here, ...spot.at! })} onGo={goTo} onOpen={(next) => (pick(next, true), scene.current?.focus(next))} onClose={closeCard} />}
        {ready && scene.current && <MapTools copy={copy} scene={scene.current} onNearMe={() => void nearMe()} city={side === 'city'} onCity={() => (isPhone() && pick(null), setSide(side === 'city' ? null : 'city'))} />}

        {tourStep !== null && (
          <div className="caption" role="status">
            <p key={tourStep}>{copy.tour.steps[tourStep]}</p>
            <button type="button" className="chip" onClick={goHome}>
              {copy.tour.skip}
            </button>
          </div>
        )}

        <footer className="tools">
          {aiming && (
            <p className="outside aim" role="status">
              {copy.aim.now}
              <button type="button" onClick={() => aiming(null)}>{copy.aim.cancel}</button>
            </p>
          )}
          {note && <p className="outside" role="status">{note}</p>}
          {outside && !note && !open && tourStep === null && <p className="outside" role="status">{copy.outside}</p>}
        </footer>
        <p className="credits">
          © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://www.openmaptiles.org/">OpenMapTiles</a>,{' '}
          <a href="https://opendata.vlci.valencia.es">Ajuntament de València</a> (CC BY 4.0), EMT, <a href="https://metgovalencia.com">Metrobús</a>, <a href="https://data.renfe.com">Renfe</a>, FGV, © AEMET, JCDecaux, <a href="https://citybik.es">CityBikes</a>,{' '}
          <a href="https://open-meteo.com">Open-Meteo</a>. <a href="https://devmeneses.com">João Meneses</a>
        </p>
      </main>

      {aboutOpen && <About copy={copy} onClose={() => setAboutOpen(false)} />}
    </>
  );
}

/** Whether the browser gives the position without a question. */
const allowed = async (): Promise<boolean> => {
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted';
  } catch {
    return false;
  }
};

/** Lines and bus stops, for the search. */
function transitEntries(network: Network, copy: Copy): Entry[] {
  const lines = Object.entries(network.lines).flatMap(([id, line]): Entry[] => {
    if (line.mode === 'longDistance') return [];
    const mode = copy.card.mode[line.mode];
    return [{ name: `${mode} ${line.name}`, group: 'line', at: null, distance: 0, line: id, detail: line.ends?.join(' – ') ?? copy.lines.night, keys: keysOf(line.name, `${mode} ${line.name}`, `linea ${line.name}`, `line ${line.name}`, `${line.mode} ${line.name}`, ...(isMetrobus(id) ? [`metrobus ${line.name}`] : [])) }];
  });
  const stops = stopsOf(network).flatMap(({ id, name, bus, x, z }): Entry[] => (bus ? [{ name, stop: id, group: 'busstop', at: { x, z }, distance: 360, keys: keysOf(name) }] : []));
  return [...lines, ...stops];
}

/** What is at a point of the map, if it has a name: a landmark, a station, or the place next to it. */
function entryAt(entries: readonly Entry[], at: { x: number; z: number }): Entry {
  const near = (group: Entry['group'], reach: number) => nearest(entries.filter((entry) => entry.group === group), at, reach);
  return near('station', 60) ?? near('landmark', 90) ?? near('busstop', 14) ?? near('poi', 30) ?? { name: '', group: 'poi', at, distance: 420, keys: [] };
}

/** Whether what is on the map comes from now. */
function Badge({ copy, state }: { copy: Copy; state: CityState }) {
  const badge = FEED_IDS.some((id) => state[id].reading?.origin === 'live') ? 'tagline' : warningFor(copy, state) ? 'notLive' : 'joining';
  return <em data-badge={badge}>{copy[badge]}</em>;
}

/** Only what somebody has to know before they go: old data, and the official weather warnings. */
function Status({ copy, state }: { copy: Copy; state: CityState }) {
  const warning = warningFor(copy, state);
  return (
    <div className="status">
      <div role="status">{warning && <p className="warning">{warning}</p>}</div>
      <Warnings copy={copy} state={state} />
    </div>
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
  new Date(timeMs).toLocaleString(lang, { timeZone: 'Europe/Madrid', dateStyle: 'long', timeStyle: 'short' });
