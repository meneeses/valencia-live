import { useEffect, useMemo, useState } from 'react';
import { loadStopReports } from '../app.ts';
import { metrobusStop, reportedAt, type OnItsWay, type Reported, type StopReports } from '../domain/coming.ts';
import type { Network } from '../domain/timetable.ts';
import type { TransitMode } from '../domain/transit.ts';
import type { Copy } from './i18n.ts';
import { clock } from './SourcesPanel.tsx';
import { Icon } from './Icon.tsx';

const ASK_EVERY_MS = 10_000;
/** Older than this it says nothing about where a bus is. */
const STALE_MS = 90_000;
const NOTHING: Reported[] = [];

/** What Metrobús says at one of its stops, asked again while somebody looks. Empty for any other stop. */
export function useReports(stopId: string | null, network: Network | null): Reported[] {
  const number = stopId && metrobusStop(stopId);
  const [answer, setAnswer] = useState<{ stop: string; said: StopReports } | null>(null);
  useEffect(() => {
    if (!number) return;
    let gone = false;
    const ask = () => {
      setAnswer((now) => (now && Date.now() - now.said.at > STALE_MS ? null : now));
      if (document.visibilityState !== 'visible') return;
      loadStopReports(number).then(
        (said) => !gone && said && setAnswer({ stop: number, said }),
        () => {}, // The next one may arrive. Until then the timetable speaks.
      );
    };
    ask();
    const timer = setInterval(ask, ASK_EVERY_MS);
    document.addEventListener('visibilitychange', ask);
    return () => ((gone = true), clearInterval(timer), document.removeEventListener('visibilitychange', ask));
  }, [number]);
  return useMemo(() => (answer && network && answer.stop === number ? reportedAt(answer.said, stopId!, network) : NOTHING), [answer, network, stopId, number]);
}

interface Props {
  copy: Copy;
  coming: OnItsWay;
  /** When the timetable has the bus of the trip here. */
  planned: number;
  mode: TransitMode;
  now: number;
  following: boolean;
  onShow: () => void;
  onFollow: (on: boolean) => void;
}

/** The bus that one waits for: how long, how far, how full, and which stops it still makes. */
export function ComingCard({ copy, coming, planned, mode, now, following, onShow, onFollow }: Props) {
  const { live, load, which, vehicle, approach, at } = coming;
  const minutes = Math.max(0, Math.round((at - now) / 60_000));
  const stops = approach?.stops ?? [];
  return (
    <div className="coming" data-live={live}>
      <p className="coming-when">
        <Icon name={mode === 'bus' ? 'bus' : 'station'} />
        <b>{minutes === 0 ? copy.coming.here : copy.coming.reaches(minutes)}</b>
        <span className="basis" data-basis={live ? 'live' : 'timetable'}>{live ? copy.panel.live : copy.panel.timetable}</span>
      </p>
      {(stops.length > 0 || load) && (
        <p>
          {[stops.length > 1 && copy.coming.away(stops.length), stops.length === 1 && copy.coming.yours, load && copy.coming.load[load]].filter(Boolean).join('. ')}
        </p>
      )}
      {which !== 'planned' && <p>{copy.coming[which](clock(planned, false))}</p>}
      {stops.length > 1 && (
        <details>
          <summary>{copy.coming.before}</summary>
          <ol className="calls">
            {stops.map(({ id, name }, i) => (
              <li key={`${id}${i}`} data-mine={i === stops.length - 1}>{name}</li>
            ))}
          </ol>
        </details>
      )}
      {vehicle ? (
        <div className="pair">
          <button type="button" className="wide" onClick={onShow}>{copy.coming.show}</button>
          <button type="button" className="wide" aria-pressed={following} onClick={() => onFollow(!following)}>{following ? copy.card.unfollow : copy.card.follow}</button>
        </div>
      ) : (
        <small>{copy.coming.nowhere}</small>
      )}
      {!live && <small>{copy.coming.planned}</small>}
    </div>
  );
}


