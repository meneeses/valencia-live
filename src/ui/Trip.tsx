import { useEffect, useMemo, useRef, useState } from 'react';
import { minutesInValencia, todayAt } from '../domain/clock.ts';
import { journeys, weave, type Journey, type Ride } from '../domain/journey.ts';
import { stretch } from '../domain/lines.ts';
import { search, type Entry } from '../domain/search.ts';
import { isPublished, type Network } from '../domain/timetable.ts';
import type { Route } from '../scene/transit.ts';
import { metres } from './format.ts';
import { useNow } from './hooks.ts';
import type { Copy } from './i18n.ts';
import { Icon, iconFor } from './Icon.tsx';
import type { LineView } from './Lines.tsx';
import { Plate } from './Plate.tsx';
import { detailOf } from './Search.tsx';
import { clock } from './SourcesPanel.tsx';
import { useTransit } from './transit-data.ts';

/** A point to leave from or to go to. The visitor's own place is called `me`. */
export interface Point {
  name: string;
  x: number;
  z: number;
}

export interface TripView {
  from: Point | null;
  to: Point | null;
}

interface Props {
  copy: Copy;
  view: TripView;
  fixed: readonly Entry[];
  middle: () => { x: number; z: number };
  locate: () => Promise<Point | null>;
  onView: (view: TripView) => void;
  onDraw: (route: Route | null, expected: []) => void;
  onFrame: (points: readonly number[]) => void;
  onLine: (view: LineView) => void;
  onClose: () => void;
}

const WALK_COLOR = '#14306e';

/** From one place to another by bus, metro, tram and train. Worked out here, on the device. */
export function TripPanel({ copy, view, fixed, middle, locate, onView, onDraw, onFrame, onLine, onClose }: Props) {
  const { from, to } = view;
  const data = useTransit();
  const now = useNow(20_000);
  const minute = Math.floor(now / 60_000);
  const [leave, setLeave] = useState<string | null>(null);
  const [chosen, setChosen] = useState(0);
  const ready = data && data !== 'failed' ? data : null;

  const at = useMemo(() => {
    const base = minute * 60_000;
    if (!leave) return base;
    const [hours, minutes] = leave.split(':').map(Number);
    const wanted = hours! * 60 + minutes!;
    // A time that is over today is one of tomorrow.
    return todayAt(wanted, base) + (wanted < minutesInValencia(base) - 5 ? 86_400_000 : 0);
  }, [minute, leave]);
  const running = ready?.tables.filter((table) => isPublished(table, at)) ?? [];
  const web = useMemo(() => (ready && from && to ? weave(ready.tables, ready.network, at) : null), [ready, at, from !== null && to !== null]);
  const found = useMemo(() => (web && from && to ? journeys(web, from, to, at) : []), [web, from, to, at]);
  const journey = found[Math.min(chosen, found.length - 1)];
  useEffect(() => setChosen(0), [from, to, leave]);

  const route = useMemo(() => (journey && ready ? drawn(journey, ready.network) : null), [journey, ready]);
  useEffect(() => onDraw(route, []), [onDraw, route]);
  const frame = useRef(onFrame);
  frame.current = onFrame;
  const lastFrame = useRef('');
  useEffect(() => {
    if (!route || !from || !to) return;
    // A new minute brings new times, and that is no reason to move the map.
    const key = `${from.x} ${from.z} ${to.x} ${to.z} ${chosen}`;
    if (key === lastFrame.current) return;
    lastFrame.current = key;
    frame.current(route.stretches.flatMap(({ points }) => points));
  }, [route, from, to, chosen]);

  return (
    <section className="tile card lines trip" aria-label={copy.trip.title}>
      <header>
        <h2>{copy.trip.title}</h2>
        <button type="button" className="quiet" onClick={onClose} aria-label={copy.close}>
          ×
        </button>
      </header>
      <div className="ends">
        <PlaceField copy={copy} label={copy.trip.from} value={from} fixed={fixed} middle={middle} locate={locate} autoFocus={!from && to !== null} onPick={(point) => onView({ from: point, to })} />
        <PlaceField copy={copy} label={copy.trip.to} value={to} fixed={fixed} middle={middle} locate={locate} autoFocus={!to} onPick={(point) => onView({ from, to: point })} />
        <button type="button" className="swap" aria-label={copy.trip.swap} title={copy.trip.swap} onClick={() => onView({ from: to, to: from })}>
          <Icon name="swap" />
        </button>
      </div>
      <div className="when">
        <button type="button" aria-pressed={leave === null} onClick={() => setLeave(null)}>{copy.trip.now}</button>
        <label data-on={leave !== null}>
          {copy.trip.at} <input type="time" value={leave ?? clock(minute * 60_000, false)} onChange={(event) => setLeave(event.target.value || null)} />
        </label>
      </div>

      {data === 'failed' && <p className="nothing" role="status">{copy.spot.departuresFailed}</p>}
      {from && to && !data && <p className="nothing" role="status">{copy.lines.loading}</p>}
      {from && to && ready && running.length === 0 && <p className="warning">{copy.trip.ended}</p>}
      {from && to && ready && running.length > 0 && found.length === 0 && <p className="nothing" role="status">{copy.trip.none}</p>}
      {!(from && to) && <p className="nothing">{copy.trip.hint}</p>}
      <ol className="journeys">
        {found.map((one, i) => {
          const open = one === journey;
          return (
            <li key={one.legs.map((leg) => (leg.kind === 'ride' ? `${leg.lineId}${leg.start}` : 'w')).join()} data-open={open}>
              <button type="button" aria-expanded={open} onClick={() => setChosen(i)}>
                <b>{copy.trip.minutes(Math.max(1, Math.round((one.end - one.start) / 60_000)))}</b>
                <span className="legs">
                  {one.legs.map((leg, k) =>
                    leg.kind === 'ride' ? <Plate key={k} {...ready!.network.lines[leg.lineId]!} /> : one.legs.length === 1 || leg.metres > 250 ? <Icon key={k} name="walk" /> : null,
                  )}
                </span>
                <time>{clock(one.start, false)} – {clock(one.end, false)}</time>
              </button>
              {open && <Steps copy={copy} journey={one} network={ready!.network} to={to!} now={now} onLine={onLine} />}
            </li>
          );
        })}
      </ol>
      {found.length > 0 && <p className="source-note">{copy.trip.note}</p>}
    </section>
  );
}

function Steps({ copy, journey, network, to, now, onLine }: { copy: Copy; journey: Journey; network: Network; to: Point; now: number; onLine: (view: LineView) => void }) {
  const stopOf = (ride: Ride, place: number) => network.tracks[ride.track]!.stops[place]!;
  return (
    <ol className="steps">
      {journey.legs.map((leg, i) => {
        if (leg.kind === 'walk') {
          const next = journey.legs[i + 1];
          const where = next?.kind === 'ride' ? stopOf(next, next.board)[1] : to.name;
          return leg.metres < 25 ? null : (
            <li key={i}>
              <Icon name="walk" />
              <span>{copy.trip.walk(metres(leg.metres), where)}</span>
            </li>
          );
        }
        const line = network.lines[leg.lineId]!;
        const [boardId, boardName] = stopOf(leg, leg.board);
        const minutes = Math.round((leg.start - now) / 60_000);
        return (
          <li key={i}>
            <Icon name={line.mode === 'bus' ? 'bus' : 'station'} />
            <span>
              <strong>
                {clock(leg.start, false)} <Plate {...line} /> {copy.card.towards(leg.towards)}
              </strong>
              {copy.trip.board(boardName)}{minutes >= 0 && minutes < 60 ? `, ${copy.trip.leavesIn(minutes)}` : ''}
              <br />
              {copy.trip.leave(stopOf(leg, leg.leave)[1], clock(leg.end, false), leg.stops)}
              <button type="button" className="link" onClick={() => onLine({ id: leg.lineId, stop: boardId, towards: leg.towards })}>{copy.trip.seeLine}</button>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function drawn(journey: Journey, network: Network): Route {
  const stops: Route['stops'] = [];
  const stretches = journey.legs.map((leg): Route['stretches'][number] => {
    if (leg.kind === 'walk') return { points: [leg.from.x, leg.from.z, leg.to.x, leg.to.z], color: WALK_COLOR, walk: true };
    const track = network.tracks[leg.track]!;
    const { color } = network.lines[leg.lineId]!;
    const points = stretch(track, track.stops[leg.board]![2], track.stops[leg.leave]![2]);
    stops.push({ x: points[0]!, z: points[1]!, color }, { x: points.at(-2)!, z: points.at(-1)!, color });
    return { points, color };
  });
  const id = journey.legs.map((leg) => (leg.kind === 'ride' ? `${leg.track}:${leg.board}-${leg.leave}` : `${Math.round(leg.from.x)},${Math.round(leg.to.z)}`)).join('|');
  return { id, lines: journey.legs.flatMap((leg) => (leg.kind === 'ride' ? [leg.lineId] : [])), stretches, stops };
}

function PlaceField({ copy, label, value, fixed, middle, locate, autoFocus, onPick }: { copy: Copy; label: string; value: Point | null; fixed: readonly Entry[]; middle: () => { x: number; z: number }; locate: () => Promise<Point | null>; autoFocus: boolean; onPick: (point: Point | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus && matchMedia('(pointer: fine)').matches) input.current?.focus();
  }, [autoFocus]);
  const typed = text?.trim() ?? '';
  const hits = useMemo(() => (typed ? search(fixed, typed, middle(), 6).filter(({ entry }) => entry.at) : []), [typed, fixed, middle]);
  useEffect(() => setActive(0), [typed]);
  const take = (entry: Entry) => {
    setText(null);
    input.current?.blur();
    onPick({ name: entry.name, ...entry.at! });
  };
  const id = `place-${label}`;
  return (
    <div className="place-field" onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setText(null)}>
      <label>
        <small>{label}</small>
        <input
          ref={input}
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-expanded={text !== null}
          aria-controls={id}
          aria-activedescendant={hits.length ? `${id}-${active}` : undefined}
          value={text ?? value?.name ?? ''}
          placeholder={copy.trip.placeholder}
          onFocus={(event) => (setText(value?.name ?? ''), event.target.select())}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (step && hits.length) (event.preventDefault(), setActive((active + step + hits.length) % hits.length));
            else if (event.key === 'Enter' && hits[active]) (event.preventDefault(), take(hits[active].entry));
            else if (event.key === 'Escape' && text !== null) (event.stopPropagation(), setText(null), input.current?.blur());
          }}
        />
      </label>
      {text !== null && (
        <div className="results" onMouseDown={(event) => event.preventDefault()}>
          {(!typed || typed === value?.name) && (
            <div className="shortcuts">
              <button
                type="button"
                className="near-me"
                onClick={() => {
                  input.current?.blur();
                  void locate().then((point) => point && onPick(point));
                }}
              >
                <Icon name="near" /> {copy.trip.me}
              </button>
            </div>
          )}
          <ul id={id} role="listbox" aria-label={copy.search.results}>
            {hits.map(({ entry }, i) => (
              <li key={`${entry.group}${entry.name}${entry.at!.x}`} id={`${id}-${i}`} role="option" aria-selected={i === active} onClick={() => take(entry)} onMouseMove={() => i !== active && setActive(i)}>
                <Icon name={iconFor(entry)} />
                <span className="hit-name">
                  {entry.name}
                  <small>{detailOf(copy, entry)}</small>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
