import type { ReactNode } from 'react';
import type { Call } from '../domain/coming.ts';
import type { Journey, Ride } from '../domain/journey.ts';
import type { Path } from '../domain/streets.ts';
import type { Network } from '../domain/timetable.ts';
import { metres } from './format.ts';
import type { Copy } from './i18n.ts';
import { Icon } from './Icon.tsx';
import type { LineView } from './Lines.tsx';
import { Plate } from './Plate.tsx';
import { clock } from './SourcesPanel.tsx';

/** The names of the streets, in the order in which one walks them. */
export function Along({ copy, path }: { copy: Copy; path: Path }) {
  const streets = path.along.filter(({ name, metres: far }) => name || far > 60);
  if (!streets.some(({ name }) => name)) return null;
  return (
    <ol className="along">
      {streets.map(({ name, metres: far, turn }, i) => (
        <li key={i}>
          {name ?? copy.trip.unnamed}
          <small>
            {turn ? `${copy.trip.turns[turn]}, ` : ''}
            {metres(far)}
          </small>
        </li>
      ))}
    </ol>
  );
}

interface Props {
  copy: Copy;
  journey: Journey;
  network: Network;
  to: string;
  now: number;
  /** The leg that comes now, for who is on the way. */
  at?: number;
  seen?: (ride: Ride) => number | null;
  onLine?: (view: LineView) => void;
  /** What to say about the vehicle of a ride, under it. */
  coming?: (ride: Ride) => ReactNode;
  calls?: (ride: Ride) => Call[];
  onStop?: (stop: Call) => void;
}

export function Steps({ copy, journey, network, to, now, at, seen, onLine, coming, calls, onStop }: Props) {
  const stopOf = (ride: Ride, place: number) => network.tracks[ride.track]!.stops[place]!;
  return (
    <ol className="steps">
      {journey.legs.map((leg, i) => {
        const when = at === undefined ? undefined : i < at ? 'done' : i === at ? 'now' : 'next';
        if (leg.kind === 'walk') {
          const next = journey.legs[i + 1];
          const where = next?.kind === 'ride' ? stopOf(next, next.board)[1] : next?.kind === 'bike' ? next.from.name : to;
          return leg.metres < 25 ? null : (
            <li key={i} data-when={when}>
              <Icon name={when === 'done' ? 'done' : 'walk'} />
              <div>
                {copy.trip.walk(metres(leg.metres), where)}
                {leg.path && at === undefined && leg.path.along.some(({ name }) => name) && (
                  <details>
                    <summary>{copy.trip.streets}</summary>
                    <Along copy={copy} path={leg.path} />
                  </details>
                )}
              </div>
            </li>
          );
        }
        if (leg.kind === 'bike') {
          return (
            <li key={i} data-when={when}>
              <Icon name={when === 'done' ? 'done' : 'bikes'} />
              <div>
                <strong>{copy.trip.takeBike(leg.from.name, leg.from.bikes)}</strong>
                {copy.trip.cycle(metres(leg.metres))}
                <br />
                {copy.trip.leaveBike(leg.to.name, leg.to.freeDocks)}
              </div>
            </li>
          );
        }
        const line = network.lines[leg.lineId]!;
        const [boardId, boardName] = stopOf(leg, leg.board);
        const minutes = Math.round((leg.start - now) / 60_000);
        const live = seen?.(leg);
        const bus = when === 'done' ? null : coming?.(leg);
        const stops = when === 'done' ? [] : (calls?.(leg) ?? []);
        return (
          <li key={i} data-when={when}>
            <Icon name={when === 'done' ? 'done' : line.mode === 'bus' ? 'bus' : 'station'} />
            <div>
              <div>
                <strong>
                  {clock(leg.start, false)} <Plate {...line} /> {copy.card.towards(leg.towards)}
                </strong>
                {copy.trip.board(boardName)}
                {minutes >= 0 && minutes < 60 ? `, ${copy.trip.leavesIn(minutes)}` : ''}
                {live && !bus && <span className="seen">{copy.trip.live(clock(live, false))}</span>}
                <br />
                {copy.trip.leave(stopOf(leg, leg.leave)[1], clock(leg.end, false), leg.stops)}
                {onLine && (
                  <button type="button" className="link" onClick={() => onLine({ id: leg.lineId, stop: boardId, towards: leg.towards })}>
                    {copy.trip.seeLine}
                  </button>
                )}
              </div>
              {bus}
              {stops.length > 2 && (
                <details>
                  <summary>{copy.coming.along(stops.length)}</summary>
                  <ol className="calls">
                    {stops.map((stop, k) => (
                      <li key={`${stop.id}${k}`} data-mine={k === 0 || k === stops.length - 1}>
                        <button type="button" onClick={() => onStop?.(stop)}>{stop.name}</button>
                        {stop.at !== null && <time>{clock(stop.at, false)}</time>}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
