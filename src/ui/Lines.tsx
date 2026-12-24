import { useEffect, useMemo, useRef, useState } from 'react';
import { memory } from '../app.ts';
import { withReports, type Reported } from '../domain/coming.ts';
import { useReports } from './Coming.tsx';
import { board, endsOf, everyMinutes, isMetrobus, nextAtStops, onTheLine, passingsAt, placeOn, stretch, townsOf, type Direction, type Line } from '../domain/lines.ts';
import { pointOn } from '../domain/track.ts';
import type { TransitMode, Vehicle } from '../domain/transit.ts';
import { isPublished } from '../domain/timetable.ts';
import { plain } from '../domain/search.ts';
import type { Route } from '../scene/transit.ts';
import type { CityState } from '../sources/catalog.ts';
import { useNow } from './hooks.ts';
import type { Copy } from './i18n.ts';
import { Icon } from './Icon.tsx';
import { Plate } from './Plate.tsx';
import { clock } from './SourcesPanel.tsx';
import { useTransit, vehiclesOf, type TransitData } from './transit-data.ts';

/** What the panel shows: all lines, or one of them, maybe at one of its stops. */
export interface LineView {
  id: string | null;
  stop?: string;
  /** The end that the traveller goes to, when it is known. */
  towards?: string;
}

interface Props {
  copy: Copy;
  state: CityState;
  view: LineView;
  /** The vehicle that is chosen on the map. */
  chosen: string | null;
  following: 'above' | 'riding' | null;
  onView: (view: LineView) => void;
  onVehicle: (vehicle: Vehicle | null, ride?: boolean) => void;
  /** Puts the line on the map. */
  onDraw: (route: Route | null, expected: Vehicle[]) => void;
  onFrame: (points: readonly number[]) => void;
  onStop: (stop: { name: string; x: number; z: number }) => void;
  onGetThere: (stop: { name: string; x: number; z: number }) => void;
  onClose: () => void;
}

type Kind = TransitMode | 'metrobus';
const KINDS: Kind[] = ['bus', 'metrobus', 'metro', 'tram', 'commuter'];
const kindOf = (line: Line): Kind => (isMetrobus(line.id) ? 'metrobus' : line.mode);

export function LinesPanel(props: Props) {
  const { copy, view, onClose } = props;
  const data = useTransit();
  const line = data && data !== 'failed' && view.id ? data.lines.find(({ id }) => id === view.id) : undefined;
  if (data && data !== 'failed') return line ? <OneLine key={line.id} {...props} data={data} line={line} /> : <AllLines {...props} data={data} />;
  return (
    <section className="tile card lines" aria-label={copy.lines.title}>
      <header>
        <h2>{copy.lines.title}</h2>
        <Close copy={copy} onClose={onClose} />
      </header>
      <p className="nothing" role="status">{data === 'failed' ? copy.spot.departuresFailed : copy.lines.loading}</p>
    </section>
  );
}

const Close = ({ copy, onClose }: { copy: Copy; onClose: () => void }) => (
  <button type="button" className="quiet" onClick={onClose} aria-label={copy.close}>
    ×
  </button>
);

function readFavourites(): string[] {
  try {
    const kept: unknown = JSON.parse(memory.get('lines') ?? '[]');
    return Array.isArray(kept) ? kept.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function AllLines({ copy, data, onView, onClose, onDraw }: Props & { data: TransitData }) {
  const [text, setText] = useState('');
  const [kind, setKind] = useState<Kind | null>(null);
  useEffect(() => onDraw(null, []), [onDraw]);
  const favourites = useMemo(readFavourites, []);
  const wanted = plain(text);
  const words = wanted.split(' ');
  const { tracks } = data.network;
  // Sagunt is a street of Valencia as well, but who types it means the town.
  const inTown = useMemo(() => new Map(data.lines.map((line) => [line.id, townsOf(line, data.network)])), [data]);
  // The name of a stop finds its lines as well: that answers "which one goes to the hospital?". So does a town.
  const stopNames = useMemo(() => new Map(data.lines.map((line) => [line.id, [...inTown.get(line.id)!, ...line.directions.flatMap(({ track, stops }) => stops.map((stop) => tracks[track]!.stops[stop]![1]))]])), [data, inTown, tracks]);
  const shown = data.lines.flatMap((line): { line: Line; via: string | null }[] => {
    if (kind && kindOf(line) !== kind) return [];
    if (!wanted || plain(line.name) === wanted) return [{ line, via: null }];
    if (/^\w?\d+\w?$/.test(wanted)) return plain(line.name).startsWith(wanted) ? [{ line, via: null }] : [];
    const fits = (name: string) => words.every((word) => ` ${plain(name)}`.includes(` ${word}`));
    if (line.directions.some(({ towards }) => fits(towards))) return [{ line, via: null }];
    const via = stopNames.get(line.id)!.find(fits);
    return via ? [{ line, via }] : [];
  });
  const toTown = ({ line, via }: (typeof shown)[number]) => via !== null && inTown.get(line.id)!.includes(via);
  const starred = wanted || kind ? [] : shown.filter(({ line }) => favourites.includes(line.id));
  const groups: [string, typeof shown][] = [
    ...(starred.length ? [[copy.lines.yours, starred] as [string, typeof shown]] : []),
    ...KINDS.map((one): [string, typeof shown] => [copy.lines.kinds[one], shown.filter(({ line }) => kindOf(line) === one)]).sort(([, a], [, b]) => Number(b.some(toTown)) - Number(a.some(toTown))),
  ];
  return (
    <section className="tile card lines" aria-label={copy.lines.title}>
      <header>
        <h2>{copy.lines.title}</h2>
        <Close copy={copy} onClose={onClose} />
      </header>
      <div className="filter">
        <Icon name="search" />
        <input type="search" value={text} placeholder={copy.lines.filter} aria-label={copy.lines.filter} onChange={(event) => setText(event.target.value)} />
      </div>
      <div className="shortcuts" role="group" aria-label={copy.lines.title}>
        {KINDS.map((one) => (
          <button key={one} type="button" aria-pressed={kind === one} onClick={() => setKind(kind === one ? null : one)}>
            {copy.lines.kinds[one]}
          </button>
        ))}
      </div>
      {shown.length === 0 && <p className="nothing">{copy.lines.none}</p>}
      {groups.map(([title, list]) =>
        list.length === 0 ? null : (
          <div key={title}>
            <h3>{title}</h3>
            <ul className="line-list">
              {list.map(({ line, via }) => (
                <li key={line.id}>
                  <button type="button" onClick={() => onView({ id: line.id })}>
                    <Plate {...line} />
                    <span>
                      {via ? copy.lines.stopsAt(via) : null}
                      {via ? <small>{between(copy, line)}</small> : between(copy, line)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ),
      )}
    </section>
  );
}

const between = (copy: Copy, line: Line): string => (line.unscheduled ? copy.lines.night : endsOf(line).join(' – '));

function OneLine({ copy, state, view, chosen, following, onView, onVehicle, onDraw, onFrame, onStop, onGetThere, onClose, data, line }: Props & { data: TransitData; line: Line }) {
  const { network } = data;
  const { tracks } = network;
  const now = useNow(5_000);
  const beat = Math.floor(now / 15_000);
  const minute = Math.floor(now / 60_000);
  const idAt = (one: Direction, stop: number) => tracks[one.track]!.stops[stop]![0];
  const first = () => {
    const own = chosen ? vehiclesOf(state).find(({ id }) => id === chosen) : undefined;
    const taken = own ? line.directions.findIndex((one) => placeOn(one, network, own, Date.now()) !== null) : -1;
    if (!view.stop && taken >= 0) return taken;
    const fits = (one: Direction) => !view.stop || one.stops.some((stop) => idAt(one, stop) === view.stop);
    const named = line.directions.findIndex((one) => fits(one) && view.towards !== undefined && [one.towards, ...one.also].includes(view.towards));
    return Math.max(0, named >= 0 ? named : line.directions.findIndex(fits));
  };
  const [way, setWay] = useState(first);
  const [favourite, setFavourite] = useState(() => readFavourites().includes(line.id));
  useEffect(() => setWay(first()), [view]);
  const direction = line.directions[way] ?? line.directions[0]!;
  const track = tracks[direction.track]!;
  const stops = useMemo(
    () => direction.stops.map((stop) => {
      const [id, name, at] = track.stops[stop]!;
      const { x, z } = pointOn(track, at);
      return { id, name, at, x, z };
    }),
    [direction, track],
  );

  const reports = useReports(view.stop ?? null, network).filter(({ lineId }) => lineId === line.id);
  const seen = reports.flatMap(({ vehicle }) => vehicle ?? []);
  // Metrobús only tells what comes to one stop. While one is open, those are the buses worth drawing.
  const vehicles = useMemo(() => (seen.length ? seen : onTheLine(line, network, vehiclesOf(state), beat * 15_000)), [seen.map(({ id, motion }) => `${id}${motion.kind === 'fix' ? motion.at : ''}`).join(), line, network, state.buses.reading, state.trains.reading, state.longDistance.reading, state.metro.reading, beat]);
  const path = useMemo(() => (line.unscheduled ? track.points : stretch(track, stops[0]!.at, stops.at(-1)!.at)), [line, track, stops]);
  const frame = useRef(onFrame);
  frame.current = onFrame;
  useEffect(() => {
    // Someone who came for one stop, or who is on board already, stays where they are.
    if (!view.stop && !chosen) frame.current(path);
  }, [path]);
  const route = useMemo(
    (): Route => ({ id: `${line.id} ${way}`, lines: [line.id], stretches: [{ points: path, color: line.color }], stops: stops.map(({ x, z }) => ({ x, z, color: line.color })) }),
    [line, way, path, stops],
  );
  const reported = useMemo(() => new Set(vehiclesOf(state).map(({ id }) => id)), [state]);
  useEffect(() => onDraw(route, vehicles.filter(({ id }) => !reported.has(id))), [onDraw, route, vehicles, reported]);

  const next = useMemo(() => nextAtStops(line, direction, network, minute * 60_000), [line, direction, network, minute]);
  const every = useMemo(() => everyMinutes(line, direction, network, minute * 60_000), [line, direction, network, minute]);
  const placed = vehicles
    .map((vehicle) => ({ vehicle, behind: placeOn(direction, network, vehicle, now) }))
    .filter(({ vehicle, behind }) => behind !== null || !line.directions.some((other) => placeOn(other, network, vehicle, now) !== null))
    .sort((a, b) => (b.behind ?? -1) - (a.behind ?? -1));
  const ended = !line.unscheduled && !isPublished(line.table, now);

  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (view.stop) list.current?.querySelector('[data-open="true"]')?.scrollIntoView({ block: 'center' });
  }, [view.stop, way]);

  const star = () => {
    const kept = readFavourites().filter((id) => id !== line.id);
    memory.set('lines', JSON.stringify(favourite ? kept : [...kept, line.id]));
    setFavourite(!favourite);
  };

  return (
    <section className="tile card lines" data-following={following !== null} aria-label={`${copy.card.mode[line.mode]} ${line.name}`} style={{ '--line-color': line.color } as React.CSSProperties}>
      <header>
        <h2 className="vehicle">
          <span className="plate" style={{ borderColor: line.color }}>{line.name}</span>
          <span>
            {copy.card.mode[line.mode]}
            <button type="button" className="link back" onClick={() => onView({ id: null })}>{copy.lines.all}</button>
          </span>
        </h2>
        <span className="head-tools">
          <button type="button" className="quiet star" aria-pressed={favourite} onClick={star} aria-label={copy.lines.keep} title={copy.lines.keep}>
            <Icon name="star" />
          </button>
          <Close copy={copy} onClose={onClose} />
        </span>
      </header>
      {line.unscheduled ? (
        <p className="nothing">{copy.lines.night}</p>
      ) : (
        <div className="ways" role="group" aria-label={copy.lines.direction}>
          {line.directions.map(({ towards }, i) => (
            <button key={towards + i} type="button" aria-pressed={i === way} onClick={() => setWay(i)}>
              {copy.card.towards(towards)}
            </button>
          ))}
        </div>
      )}
      {ended && <p className="warning">{copy.timetableEnded([`${copy.card.mode[line.mode]} ${line.name}`])}</p>}
      {every !== null && <p className="every">{copy.lines.every(every)}</p>}

      {!ended && <h3>{copy.lines.running}</h3>}
      {ended ? null : placed.length === 0 ? (
        <p className="nothing">{copy.lines.nobody}</p>
      ) : (
        <ul className="fleet">
          {placed.map(({ vehicle, behind }) => {
            const mine = chosen === vehicle.id;
            return (
              <li key={vehicle.id} data-chosen={mine}>
                <button type="button" aria-pressed={mine && following !== null} onClick={() => onVehicle(mine && following ? null : vehicle)}>
                  <Icon name={line.mode === 'bus' ? 'bus' : 'station'} />
                  <span>
                    {behind === null ? copy.lines.somewhere : (stops[behind]?.name ?? copy.lines.arriving)}
                    <small>
                      <b className="basis" data-basis={vehicle.basis}>{vehicle.basis === 'live' ? copy.panel.live : copy.panel.timetable}</b>
                      {(vehicle.delayMin ?? 0) > 0 && ` ${copy.card.late(vehicle.delayMin!)}`}
                    </small>
                  </span>
                  <em>{mine && following ? copy.card.unfollow : copy.lines.follow}</em>
                </button>
                {mine && following && (
                  <button type="button" className="wide" aria-pressed={following === 'riding'} onClick={() => onVehicle(vehicle, following !== 'riding')}>
                    {following === 'riding' ? copy.lines.fromAbove : copy.card.ride}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {line.mode === 'bus' && placed.some(({ vehicle }) => vehicle.basis === 'timetable') && <p className="source-note">{isMetrobus(line.id) ? copy.lines.metrobusNote : copy.lines.expectedNote}</p>}

      <h3>{copy.lines.stops(stops.length)}</h3>
      <ol className="strip" ref={list}>
        {stops.map((stop, i) => {
          const here = placed.filter(({ behind }) => behind === i);
          const open = view.stop === stop.id;
          return (
            <li key={`${stop.id}${i}`} data-open={open}>
              {here.map(({ vehicle }) => (
                <i key={vehicle.id} className="mark" data-basis={vehicle.basis} title={vehicle.basis === 'live' ? copy.panel.live : copy.panel.timetable}>
                  <Icon name={line.mode === 'bus' ? 'bus' : 'station'} />
                </i>
              ))}
              <button
                type="button"
                aria-expanded={open}
                onClick={() => {
                  onView(open ? { id: line.id, towards: direction.towards } : { id: line.id, stop: stop.id, towards: direction.towards });
                  if (!open) onStop(stop);
                }}
              >
                <span>{stop.name}</span>
                {next[i] != null && <time>{clock(next[i]!, false)}</time>}
              </button>
              {open && <StopTimes copy={copy} data={data} line={line} direction={direction} stopId={stop.id} vehicles={vehicles} reports={reports} now={now} onGetThere={() => onGetThere(stop)} />}
            </li>
          );
        })}
      </ol>
      {!line.unscheduled && <p className="source-note">{copy.spot.byTimetable}</p>}
    </section>
  );
}

const HOUR = 3_600_000;

function StopTimes({ copy, data, line, direction, stopId, vehicles, reports, now, onGetThere }: { copy: Copy; data: TransitData; line: Line; direction: Direction; stopId: string; vehicles: readonly Vehicle[]; reports: readonly Reported[]; now: number; onGetThere: () => void }) {
  const [wholeDay, setWholeDay] = useState(false);
  const { network } = data;
  const beat = Math.floor(now / 15_000);
  const coming = useMemo(() => {
    const at = beat * 15_000;
    if (line.mode === 'bus') return withReports(board([line], network, stopId, vehicles, at, 6 * HOUR).filter((one) => one.direction === direction), reports, [line], network);
    return passingsAt(line, direction, network, stopId, at, at + 6 * HOUR).map((one) => ({ ...one, live: false, stopsAway: undefined }));
  }, [line, direction, network, stopId, vehicles, reports, beat]);
  const hours = useMemo(() => {
    if (!wholeDay) return [];
    const byHour = new Map<string, string[]>();
    for (const { at } of passingsAt(line, direction, network, stopId, now, now + 24 * HOUR)) {
      const [hour, minutes] = clock(at, false).split(':');
      byHour.set(hour!, [...(byHour.get(hour!) ?? []), minutes!]);
    }
    return [...byHour];
  }, [wholeDay, line, direction, network, stopId]);
  return (
    <div className="stop-times">
      {coming.length === 0 && <p className="nothing">{copy.lines.noMore}</p>}
      <ul>
        {coming.slice(0, 5).map(({ at, live, stopsAway }) => {
          const minutes = Math.max(0, Math.round((at - now) / 60_000));
          return (
            <li key={`${at}${live}`} data-live={live}>
              <b>{minutes < 60 ? copy.spot.inMinutes(minutes) : clock(at, false)}</b>
              <small>{live ? (stopsAway === undefined ? copy.panel.live : copy.lines.seenAway(stopsAway)) : minutes < 60 ? clock(at, false) : ''}</small>
            </li>
          );
        })}
      </ul>
      {hours.length > 0 && (
        <dl className="day">
          {hours.map(([hour, minutes]) => (
            <div key={hour}>
              <dt>{hour}</dt>
              <dd>{minutes.join('  ')}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="links">
        {coming.length > 0 && <button type="button" className="link" aria-expanded={wholeDay} onClick={() => setWholeDay(!wholeDay)}>{wholeDay ? copy.lines.lessTimes : copy.lines.moreTimes}</button>}
        <button type="button" className="link" onClick={onGetThere}>{copy.trip.title}</button>
      </p>
    </div>
  );
}
