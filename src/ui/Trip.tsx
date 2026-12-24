import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { loadStreets, type Ways } from '../app.ts';
import { minutesInValencia, todayAt } from '../domain/clock.ts';
import { arrivingBy, cycle, groundOf, journeys, meritsOf, onStreets, weave, weaveBefore, type Journey, type Ride } from '../domain/journey.ts';
import { approachOf, callsOf, metrobusStop, onItsWay, type Approach, type Call, type OnItsWay } from '../domain/coming.ts';
import { isMetrobus, onTheLine, ridesBetween, seenComing, stretch } from '../domain/lines.ts';
import { project, unproject } from '../domain/projection.ts';
import { pointOn, type Track } from '../domain/track.ts';
import { isPublished, type Network } from '../domain/timetable.ts';
import type { Vehicle } from '../domain/transit.ts';
import type { Route } from '../scene/transit.ts';
import type { CityState } from '../sources/catalog.ts';
import { ComingCard, useReports } from './Coming.tsx';
import { GuidePanel } from './Guide.tsx';
import { useNow } from './hooks.ts';
import type { Copy } from './i18n.ts';
import { Icon } from './Icon.tsx';
import type { LineView } from './Lines.tsx';
import { Head } from './Panels.tsx';
import { knownPlaces, PlaceField, type PlaceTools, type Point } from './PlaceField.tsx';
import { Plate } from './Plate.tsx';
import { clock } from './SourcesPanel.tsx';
import { Steps } from './Steps.tsx';
import { useTransit, vehiclesOf, type TransitData } from './transit-data.ts';

export interface TripView {
  from: Point | null;
  to: Point | null;
}

interface Props {
  copy: Copy;
  state: CityState;
  view: TripView;
  tools: PlaceTools;
  onView: (view: TripView) => void;
  onDraw: (route: Route | null, expected: readonly Vehicle[]) => void;
  /** The vehicle that the camera goes with. */
  followed: string | null;
  onFollow: (id: string | null) => void;
  onStop: (stop: { x: number; z: number }) => void;
  onFrame: (points: readonly number[]) => void;
  onLine: (view: LineView) => void;
  onSee: (point: Point) => void;
  onKeep: (which: 'home' | 'work', point: Point) => void;
  onShare: () => void;
  /** Somebody sets out, or is done. */
  onGuide: (on: boolean) => void;
  onPlace: (place: { x: number; z: number } | null) => void;
  onCentre: () => void;
  onClose: () => void;
}

type When = 'now' | 'leave' | 'arrive';

const WALK_COLOR = '#14306e';
const BIKE_COLOR = '#14796b';
/** Without the streets in this time, the walks are straight lines. */
const STREETS_PATIENCE_MS = 6_000;
/** Too early to set out. */
const SOON_MS = 3 * 3_600_000;
const LATER_SHOWN = 3;
/** Nobody knows where the bus of later than this is. */
const WATCH_MS = 75 * 60_000;

const keyOf = ({ legs }: Journey) => legs.map((leg) => (leg.kind === 'ride' ? `${leg.lineId}${leg.start}` : leg.kind)).join();

/** The streets around both ends; null once it is clear that they will not come. */
function useWays(from: Point | null, to: Point | null): Ways | null | undefined {
  const [ways, setWays] = useState<Ways | null>();
  useEffect(() => {
    if (!from || !to) return;
    let gone = false;
    const give = (found: Ways | null) => !gone && setWays((now) => found ?? now ?? null);
    setWays(undefined);
    const timer = setTimeout(() => give(null), STREETS_PATIENCE_MS);
    loadStreets([from, to]).then(give, () => give(null));
    return () => void ((gone = true), clearTimeout(timer));
  }, [from?.x, from?.z, to?.x, to?.z]);
  return ways;
}

/** From one place to another by bus, metro, tram, train and bike. Worked out here, on the device. */
export function TripPanel(props: Props) {
  const { copy, state, view, tools, onView, onDraw, onFrame, onClose, onGuide } = props;
  const { from, to } = view;
  const data = useTransit();
  const ways = useWays(from, to);
  const now = useNow(10_000);
  const [when, setWhen] = useState<When>('now');
  const [time, setTime] = useState(() => clock(Date.now(), false));
  const [picked, setPicked] = useState<Journey | null>(null);
  const [going, setGoing] = useState(false);
  const ready = data && data !== 'failed' && ways !== undefined ? data : null;

  // While somebody reads one of the options, the list behind it stays as it was.
  const minute = useRef(0);
  if (!picked) minute.current = Math.floor(now / 60_000);
  const base = minute.current * 60_000;
  const at = useMemo(() => {
    if (when === 'now') return base;
    const [hours, minutes] = time.split(':').map(Number);
    const wanted = hours! * 60 + minutes!;
    // A time that is over today is one of tomorrow.
    return todayAt(wanted, base) + (wanted < minutesInValencia(base) - 5 ? 86_400_000 : 0);
  }, [base, when, time]);
  const running = ready?.tables.some((table) => isPublished(table, at)) ?? false;
  const already = from !== null && to !== null && Math.hypot(from.x - to.x, from.z - to.z) < 40;

  const ground = useMemo(() => (ways && from && to ? groundOf(ways.streets, from, to) : null), [ways, from, to]);
  const web = useMemo(() => {
    if (!ready || !from || !to) return null;
    return (when === 'arrive' ? weaveBefore : weave)(ready.tables, ready.network, at, ways?.doors);
  }, [ready, ways, at, when, from !== null && to !== null]);
  const byTransit = useMemo(() => (web && from && to && !already ? (when === 'arrive' ? arrivingBy : journeys)(web, from, to, at, 4, ground) : []), [web, from, to, at, when, ground, already]);
  const bikes = state.bikes.reading?.origin === 'live' ? state.bikes.reading.data : null;
  const byBike = useMemo(() => {
    if (when !== 'now' || !bikes || !from || !to || already || !ready) return null;
    const docks = bikes.map(({ id, name, lon, lat, bikes: free, freeDocks }) => {
      const [x, z] = project(lon, lat);
      return { id, name, x, z, bikes: free, freeDocks };
    });
    return cycle(docks, from, to, at, ways?.streets ?? null);
  }, [when, bikes, from, to, already, ready, at, ways]);
  const found = useMemo(() => {
    const all = byBike ? [...byTransit, byBike] : byTransit;
    return when === 'arrive' ? all : all.toSorted((a, b) => a.end - b.end);
  }, [byTransit, byBike, when]);
  const merits = useMemo(() => meritsOf(found, when === 'arrive' ? 'late' : 'soon'), [found, when]);

  const end = () => (setGoing(false), setProgress({ leg: 0, aboard: false }), onGuide(false));
  useEffect(() => {
    setPicked(null);
    end();
  }, [from, to, when, time]);
  useEffect(() => () => onGuide(false), []);

  const shown = picked ?? found[0];
  const onWay = useMemo(() => (shown && ways ? onStreets(shown, ways.streets) : shown), [shown, ways]);
  // The ride that comes next: the first one, and once on board the one after it.
  const [progress, setProgress] = useState({ leg: 0, aboard: false });
  const awaited = picked && onWay ? onWay.legs.find((leg, i): leg is Ride => leg.kind === 'ride' && i >= progress.leg && !(progress.aboard && i === progress.leg)) : undefined;
  const ride = awaited && awaited.start - now < WATCH_MS ? awaited : undefined;
  const network = data && data !== 'failed' ? data.network : null;
  const board = ride && network ? network.tracks[ride.track]!.stops[ride.board]![0] : null;
  const reports = useReports(board, network);
  const beat = Math.floor(now / 10_000);
  const coming = useMemo((): OnItsWay | null => {
    const line = ride && data && data !== 'failed' && data.lines.find(({ id }) => id === ride.lineId);
    if (!line || !network || !onWay) return null;
    const at = Date.now();
    const place = onWay.legs.indexOf(ride);
    const before = onWay.legs[place - 1];
    // Under way, the walk has begun. After another ride one gets there when that one ends, and not before.
    const walk = !going && before ? before.end - before.start : 0;
    const reachable = place - progress.leg > 1 && onWay.legs.slice(0, place).some(({ kind }) => kind === 'ride') ? before!.end : at + walk;
    return onItsWay(ride, line, network, onTheLine(line, network, vehiclesOf(state), at), reports, at, reachable);
  }, [ride, data, network, onWay, going, progress, reports, state.buses.reading, state.trains.reading, state.metro.reading, beat]);
  const { followed, onFollow } = props;
  // Whoever has got on, or looks at something else, has no more use for it.
  useEffect(() => () => onFollow(null), [board]);

  const plain = useMemo(() => (onWay && data && data !== 'failed' ? drawn(onWay, data.network) : null), [onWay, data]);
  const route = useMemo(() => (plain && coming?.approach && ride && network ? withApproach(plain, coming.approach, network.lines[ride.lineId]!.color) : plain), [plain, coming, ride, network]);
  const reported = useMemo(() => new Set(vehiclesOf(state).map(({ id }) => id)), [state]);
  useEffect(() => onDraw(route, coming?.vehicle && !reported.has(coming.vehicle.id) ? [coming.vehicle] : []), [onDraw, route, coming, reported]);
  const frame = useRef(onFrame);
  frame.current = onFrame;
  const lastFrame = useRef('');
  useEffect(() => {
    if (!from || !to || !route) return;
    // A new minute brings new times, and that is no reason to move the map.
    const key = `${from.x} ${from.z} ${to.x} ${to.z} ${picked ? keyOf(picked) : ''}`;
    if (key === lastFrame.current) return;
    lastFrame.current = key;
    frame.current(plain!.stretches.flatMap(({ points }) => points));
  }, [route, from, to, picked]);

  const lineOf = (ride: Ride) => ready?.lines.find(({ id }) => id === ride.lineId);
  const seen = (one: Ride): number | null => {
    if (one === ride && coming) return coming.live ? coming.at : null;
    const line = lineOf(one);
    if (!line || !ready || line.mode !== 'bus') return null;
    const { stops } = ready.network.tracks[one.track]!;
    // The one of this trip, not the one before it.
    return seenComing(line, ready.network, stops[one.board]![0], stops[one.leave]![0], vehiclesOf(state), Date.now()).map(({ at: when }) => when).filter((when) => Math.abs(when - one.start) < 6 * 60_000).sort((a, b) => Math.abs(a - one.start) - Math.abs(b - one.start))[0] ?? null;
  };
  const stopsOf = (one: Ride): Call[] => {
    const line = lineOf(one);
    return line && ready ? callsOf(one, line, ready.network) : [];
  };
  const card = (one: Ride) => {
    if (one !== ride || !coming || !ready) return one === ride && isMetrobus(one.lineId) && metrobusStop(board!) ? <small className="coming-none">{copy.coming.none}</small> : null;
    const { vehicle } = coming;
    return (
      <ComingCard
        copy={copy}
        coming={coming}
        planned={one.start}
        mode={ready.network.lines[one.lineId]!.mode}
        now={now}
        following={vehicle !== null && followed === vehicle.id}
        onShow={() => {
          onFollow(null);
          const here = vehicle && approachOf(vehicle, board!, ready.network, Date.now());
          if (here) onFrame(here.points);
          else if (vehicle?.motion.kind === 'fix') {
            const [x, z] = project(vehicle.motion.lon, vehicle.motion.lat);
            props.onStop({ x, z });
          }
        }}
        onFollow={(on) => onFollow(on && vehicle ? vehicle.id : null)}
      />
    );
  };

  if (going && onWay && ready && to) {
    return (
      <GuidePanel
        copy={copy}
        journey={onWay}
        to={to.name}
        data={ready}
        seen={seen}
        onPlace={props.onPlace}
        onCentre={props.onCentre}
        onAgain={(me) => (end(), setPicked(null), setWhen('now'), onView({ from: me ? { name: copy.near.you, ...me, me: true } : null, to }))}
        onEnd={() => (end(), setPicked(null))}
        following={followed !== null}
        coming={card}
        calls={stopsOf}
        onStop={props.onStop}
        onLeg={(leg, aboard) => setProgress((was) => (was.leg === leg && was.aboard === aboard ? was : { leg, aboard }))}
      />
    );
  }
  if (picked && onWay && ready && to && from) {
    return <Detail {...props} journey={onWay} from={from} to={to} data={ready} now={now} seen={seen} following={followed !== null} card={card} calls={stopsOf} onBack={() => setPicked(null)} onStart={() => (setGoing(true), onGuide(true))} />;
  }
  const known = knownPlaces(copy, tools.kept).filter(({ point }) => !to || Math.hypot(point.x - to.x, point.z - to.z) > 30);
  return (
    <section className="tile card lines trip" aria-label={copy.trip.title}>
      <Head copy={copy} title={copy.trip.title} onClose={onClose} />
      <div className="ends">
        <PlaceField copy={copy} label={copy.trip.from} value={from} tools={tools} not={to} onPick={(point) => onView({ from: point, to })} />
        <PlaceField copy={copy} label={copy.trip.to} value={to} tools={tools} not={from} autoFocus={!to} onPick={(point) => onView({ from, to: point })} />
        <button type="button" className="swap" aria-label={copy.trip.swap} title={copy.trip.swap} onClick={() => onView({ from: to, to: from })}>
          <Icon name="swap" />
        </button>
      </div>

      {!from && to && (
        <div className="where-from">
          <button type="button" className="main" onClick={() => void tools.locate().then((point) => point && onView({ from: point, to }))}>
            <Icon name="near" /> {copy.trip.useMe}
          </button>
          {known.length > 0 && (
            <ul className="chips">
              {known.map(({ icon, label, point }) => (
                <li key={`${icon}${point.x}`}>
                  <button type="button" onClick={() => onView({ from: point, to })}>
                    <Icon name={icon} /> {label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {to && (
        <button type="button" className="link see-place" onClick={() => props.onSee(to)}>
          {copy.trip.see}
        </button>
      )}

      {from && to && (
        <div className="when" role="group" aria-label={copy.trip.when}>
          {(['now', 'leave', 'arrive'] as const).map((one) => (
            <button key={one} type="button" aria-pressed={when === one} onClick={() => setWhen(one)}>
              {{ now: copy.trip.now, leave: copy.trip.at, arrive: copy.trip.by }[one]}
            </button>
          ))}
          {when !== 'now' && <input type="time" aria-label={copy.trip.time} value={time} onChange={(event) => event.target.value && setTime(event.target.value)} />}
        </div>
      )}

      {data === 'failed' && <p className="nothing" role="status">{copy.spot.departuresFailed}</p>}
      {from && to && data !== 'failed' && !ready && <p className="nothing" role="status">{copy.trip.searching}</p>}
      {already && <p className="nothing">{copy.trip.already}</p>}
      {from && to && ready && !running && <p className="warning">{copy.trip.ended}</p>}
      {from && to && ready && running && !already && found.length === 0 && <p className="nothing" role="status">{when === 'arrive' ? copy.trip.late : copy.trip.none}</p>}
      <ol className="journeys">
        {found.map((one, i) => (
          <li key={keyOf(one)}>
            <button type="button" onClick={() => setPicked(one)}>
              <b>{copy.trip.minutes(Math.max(1, Math.round((one.end - one.start) / 60_000)))}</b>
              <span className="legs">
                {one.legs.map((leg, k) =>
                  leg.kind === 'ride' ? <Plate key={k} {...ready!.network.lines[leg.lineId]!} /> : leg.kind === 'bike' ? <Icon key={k} name="bikes" /> : one.legs.length === 1 || leg.metres > 250 ? <Icon key={k} name="walk" /> : null,
                )}
                <small>
                  {[merits[i] && copy.trip.merits[merits[i]], labelOf(copy, one)].filter(Boolean).join(', ')}
                </small>
              </span>
              <time>{clock(one.start, false)} – {clock(one.end, false)}</time>
            </button>
          </li>
        ))}
      </ol>
      {found.length > 0 && <p className="source-note">{copy.trip.note}</p>}
    </section>
  );
}

function labelOf(copy: Copy, { legs }: Journey): string | null {
  if (legs.length === 1) return copy.trip.onFoot;
  const bike = legs.find((leg) => leg.kind === 'bike');
  return bike ? copy.trip.byBike(bike.from.bikes) : null;
}

interface DetailProps extends Props {
  journey: Journey;
  from: Point;
  to: Point;
  data: TransitData;
  now: number;
  seen: (ride: Ride) => number | null;
  following: boolean;
  card: (ride: Ride) => ReactNode;
  calls: (ride: Ride) => Call[];
  onBack: () => void;
  onStart: () => void;
}

/** One of the options, whole: what to do, what if it is missed, and what the railway says about it. */
function Detail({ copy, state, tools, journey, from, to, data, now, seen, following, card, calls, onStop, onLine, onKeep, onSee, onShare, onBack, onStart, onClose }: DetailProps) {
  const { network } = data;
  const first = journey.legs.find((leg) => leg.kind === 'ride');
  const later = useMemo(() => {
    const line = first && data.lines.find(({ id }) => id === first.lineId);
    if (!first || !line) return [];
    const { stops } = network.tracks[first.track]!;
    return ridesBetween(line, network, stops[first.board]![0], stops[first.leave]![0], first.start + 60_000, first.start + 2 * 3_600_000).slice(0, LATER_SHOWN);
  }, [first, data, network]);
  const said = useMemo(() => {
    const rides = journey.legs.filter((leg) => leg.kind === 'ride' && network.lines[leg.lineId]!.mode === 'commuter') as Ride[];
    const lines = rides.map(({ lineId }) => network.lines[lineId]!.name);
    const stops = rides.flatMap(({ track, board, leave }) => [board, leave].map((stop) => network.tracks[track]!.stops[stop]![1]));
    return (state.notices.reading?.data ?? []).flatMap((notice) => {
      const about = notice.lines.find((line) => lines.includes(line)) ?? notice.stops.find((stop) => stops.includes(stop));
      return about ? [{ ...notice, about }] : [];
    });
  }, [journey, network, state.notices.reading]);
  const { lat, lon } = unproject(to.x, to.z);
  const start = unproject(from.x, from.z);
  const maps = `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}${from.me ? '' : `&origin=${start.lat.toFixed(6)},${start.lon.toFixed(6)}`}&travelmode=${first ? 'transit' : journey.legs.length > 1 ? 'bicycling' : 'walking'}`;
  const known = knownPlaces(copy, tools.kept).some(({ icon, point }) => icon !== 'recent' && Math.hypot(point.x - to.x, point.z - to.z) < 30);
  const valencian = document.documentElement.lang.startsWith('ca');
  return (
    <section className="tile card lines trip" aria-label={to.name} data-following={following}>
      <button type="button" className="link back" onClick={onBack}>
        <Icon name="back" /> {copy.trip.back}
      </button>
      <Head copy={copy} title={copy.trip.minutes(Math.max(1, Math.round((journey.end - journey.start) / 60_000)))} onClose={onClose} />
      <p className="span">{copy.trip.span(clock(journey.start, false), clock(journey.end, false))}</p>
      {said.map(({ id, es, va, about }) => (
        <details key={id} className="official">
          <summary>{copy.trip.notice(about)}</summary>
          <p lang={valencian && va ? 'ca' : 'es'}>{valencian ? (va ?? es) : es}</p>
        </details>
      ))}
      {journey.start - now < SOON_MS && (
        <button type="button" className="main" onClick={onStart}>
          <Icon name="play" /> {copy.trip.start}
        </button>
      )}
      <Steps copy={copy} journey={journey} network={network} to={to.name} now={now} seen={seen} coming={card} calls={calls} onStop={onStop} onLine={onLine} />
      {later.length > 0 && (
        <p className="missed">
          {copy.trip.missed}: <Plate {...network.lines[first!.lineId]!} /> {later.map(({ at }) => clock(at, false)).join(', ')}
        </p>
      )}
      <ul className="more">
        {!known && !to.me && (['home', 'work'] as const).filter((which) => !tools.kept[which]).map((which) => (
          <li key={which}>
            <button type="button" className="link" onClick={() => onKeep(which, to)}>{which === 'home' ? copy.save.asHome : copy.save.asWork}</button>
          </li>
        ))}
        <li><button type="button" className="link" onClick={onShare}>{copy.trip.share}</button></li>
        <li><button type="button" className="link" onClick={() => onSee(to)}>{copy.trip.see}</button></li>
        <li><a href={maps} target="_blank" rel="noreferrer">{copy.trip.maps}</a></li>
      </ul>
      <p className="source-note">{copy.trip.note}</p>
    </section>
  );
}

const spotOn = (track: Track, at: number) => {
  const { x, z } = pointOn(track, at);
  return { x, z };
};

/** The way of the bus to where one waits, dashed: it is still to be driven. */
const withApproach = (route: Route, { points, stops, metres }: Approach, color: string): Route => ({
  ...route,
  id: `${route.id}|${Math.round(metres / 60)}`,
  stretches: [{ points, color, walk: true }, ...route.stretches],
  stops: [...stops.map(({ x, z }) => ({ x, z, color })), ...route.stops],
});

function drawn(journey: Journey, network: Network): Route {
  const stops: Route['stops'] = [];
  const stretches = journey.legs.map((leg): Route['stretches'][number] => {
    if (leg.kind !== 'ride') {
      const points = leg.path?.points ?? [leg.from.x, leg.from.z, leg.to.x, leg.to.z];
      return leg.kind === 'walk' ? { points, color: WALK_COLOR, walk: true } : { points, color: BIKE_COLOR };
    }
    const track = network.tracks[leg.track]!;
    const { color } = network.lines[leg.lineId]!;
    const points = stretch(track, track.stops[leg.board]![2], track.stops[leg.leave]![2]);
    const [first, last] = [track.stops[leg.board]![2], track.stops[leg.leave]![2]];
    for (const [, , at] of track.stops) if (at >= first && at <= last) stops.push({ ...spotOn(track, at), color });
    return { points, color };
  });
  const id = journey.legs.map((leg) => (leg.kind === 'ride' ? `${leg.track}:${leg.board}-${leg.leave}` : `${leg.path ? 's' : ''}${Math.round(leg.from.x)},${Math.round(leg.to.z)}`)).join('|');
  return { id, lines: journey.legs.flatMap((leg) => (leg.kind === 'ride' ? [leg.lineId] : [])), stretches, stops };
}
