import { useEffect, useMemo, useRef, useState } from 'react';
import { loadNetwork, loadTimetables } from '../app.ts';
import { withReports } from '../domain/coming.ts';
import { useReports } from './Coming.tsx';
import { around } from '../domain/around.ts';
import { nearest, type Entry } from '../domain/search.ts';
import { departuresFrom, type Departure, type Network, type Timetable } from '../domain/timetable.ts';
import type { Selection } from '../scene/city-scene.ts';
import type { CityState } from '../sources/catalog.ts';
import { factAbout } from './facts.ts';
import { metres } from './format.ts';
import { useNow } from './hooks.ts';
import type { Copy, Lang } from './i18n.ts';
import { Icon, type IconName } from './Icon.tsx';
import type { LineView } from './Lines.tsx';
import { Plate } from './Plate.tsx';
import { useTransit, vehiclesOf } from './transit-data.ts';
import { board, linesNear } from '../domain/lines.ts';
import { areaOf } from './Search.tsx';
import { clock } from './SourcesPanel.tsx';

interface Props {
  copy: Copy;
  lang: Lang;
  state: CityState;
  spot: Entry;
  fixed: readonly Entry[];
  takeFocus: boolean;
  network: Network | null;
  onLine: (view: LineView) => void;
  onGetThere: () => void;
  onGo: (entry: Entry) => void;
  onOpen: (selection: Selection) => void;
  onClose: () => void;
}

const STATION_METRES = 1_500;
const SHOWN = 5;
const WALK_TO_STOP_METRES = 400;
const ON_THE_BOARD = 8;

/** A place on the map and what is around it at this moment. */
export function SpotCard({ copy, lang, state, spot, fixed, takeFocus, network, onLine, onGetThere, onGo, onOpen, onClose }: Props) {
  const at = spot.at!;
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (takeFocus) box.current?.focus({ preventScroll: true });
  }, [takeFocus, spot]);

  const { bikes, parking, air } = state;
  const here = useMemo(
    () => around({ bikes: bikes.reading?.data ?? [], parking: parking.reading?.data ?? [], air: air.reading?.data ?? [] }, at),
    [at, bikes.reading, parking.reading, air.reading],
  );
  const station = useMemo(() => (spot.group === 'station' ? null : nearest(fixed.filter(({ group }) => group === 'station'), at, STATION_METRES)), [fixed, spot, at]);
  const close = useMemo(() => (network ? linesNear(network, at, WALK_TO_STOP_METRES).filter(({ line }) => network.lines[line]!.mode !== 'longDistance') : []), [network, at]);
  const area = areaOf(at);
  const what = (spot.kind && copy.search.kindNames[spot.kind]) || (spot.name ? copy.search.groups[spot.group] : null);
  const fact = factAbout(spot.name, lang);

  const rows: { key: string; icon: IconName; name: string; value: string; far: number; open: () => void }[] = [
    ...here.bikes.map(({ what: place, metres: far }) => ({ key: `b${place.id}`, icon: 'bikes' as const, name: place.name, value: copy.search.bikes(place.bikes), far, open: () => onOpen({ layer: 'bikes', id: place.id }) })),
    ...(station?.at ? [{ key: 's', icon: 'station' as const, name: station.name, value: '', far: Math.hypot(station.at.x - at.x, station.at.z - at.z), open: () => onGo(station) }] : []),
    ...here.parking.map(({ what: place, metres: far }) => ({ key: 'p', icon: 'parking' as const, name: place.name, value: copy.search.free(place.freeSpaces), far, open: () => onOpen({ layer: 'parking', id: place.id }) })),
    ...here.air.map(({ what: place, metres: far }) => ({ key: 'a', icon: 'air' as const, name: place.name, value: copy.airLevel[place.level], far, open: () => onOpen({ layer: 'air', id: place.id }) })),
  ];
  return (
    <section ref={box} tabIndex={-1} className="tile card spot" aria-label={spot.name || copy.spot.here} onKeyDown={(event) => event.key === 'Escape' && onClose()}>
      <header>
        <h2>
          {spot.name || copy.spot.here}
          <small>{[what, spot.name === area ? null : area].filter(Boolean).join(', ')}</small>
        </h2>
        <button type="button" className="quiet" onClick={onClose} aria-label={copy.close}>
          ×
        </button>
      </header>
      {fact && <p className="fact">{fact}</p>}
      <button type="button" className="wide go" onClick={onGetThere}>
        <Icon name="route" /> {copy.trip.title}
      </button>
      {spot.group === 'busstop' && spot.stop && <StopBoard copy={copy} state={state} stop={spot.stop} onLine={onLine} />}
      {spot.group !== 'busstop' && spot.stop && <Departures copy={copy} station={{ stop: spot.stop, ...at }} />}
      {spot.group !== 'busstop' && close.length > 0 && network && (
        <>
          <h3>{copy.lines.stopLines}</h3>
          <ul className="plates">
            {close.map(({ line, stop, metres: far }) => (
              <li key={line}>
                <button type="button" onClick={() => onLine({ id: line, stop: stop.id })} title={`${stop.name}, ${metres(far)}`} aria-label={`${copy.search.groups.line} ${network.lines[line]!.name}, ${stop.name}, ${metres(far)}`}>
                  <Plate {...network.lines[line]!} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>{copy.spot.around}</h3>
      {rows.length === 0 ? (
        <p className="nothing">{copy.spot.nothing}</p>
      ) : (
        <ul className="rows">
          {rows.map(({ key, icon, name, value, far, open }) => (
            <li key={key}>
              <button type="button" onClick={open}>
                <Icon name={icon} />
                <span>{name}</span>
                <b>{value}</b>
                <small>{metres(far)}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What comes to a bus stop next, whatever its line. */
function StopBoard({ copy, state, stop, onLine }: { copy: Copy; state: CityState; stop: string; onLine: (view: LineView) => void }) {
  const now = useNow(10_000);
  const data = useTransit();
  const beat = Math.floor(now / 15_000);
  const reports = useReports(stop, data && data !== 'failed' ? data.network : null);
  const coming = useMemo(() => (data && data !== 'failed' ? withReports(board(data.lines, data.network, stop, vehiclesOf(state), beat * 15_000, 90 * 60_000), reports, data.lines, data.network).slice(0, ON_THE_BOARD) : null), [data, stop, state.buses.reading, reports, beat]);
  return (
    <>
      <h3>{copy.spot.departures}</h3>
      {!coming?.length ? (
        <p className="nothing">{coming ? copy.spot.noDepartures : data === 'failed' ? copy.spot.departuresFailed : copy.lines.loading}</p>
      ) : (
        <ul className="departures">
          {coming.map(({ line, towards, at, live }) => {
            const minutes = Math.max(0, Math.round((at - now) / 60_000));
            return (
              <li key={`${line.id}${towards}${at}`}>
                <button type="button" onClick={() => onLine({ id: line.id, stop, towards })}>
                  <Plate {...line} />
                  <span>{towards}</span>
                  <b data-live={live} title={live ? copy.panel.live : copy.panel.timetable}>{minutes < 60 ? copy.spot.inMinutes(minutes) : clock(at, false)}</b>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="source-note">{copy.spot.byTimetable}</p>
    </>
  );
}

function Departures({ copy, station }: { copy: Copy; station: { stop: string; x: number; z: number } }) {
  const now = useNow(10_000);
  const [data, setData] = useState<{ network: Network; tables: Timetable[] } | 'failed' | null>(null);
  useEffect(() => {
    let gone = false;
    Promise.all([loadNetwork(), loadTimetables()]).then(
      ([network, tables]) => !gone && setData({ network, tables }),
      () => !gone && setData('failed'),
    );
    return () => void (gone = true);
  }, []);
  const minute = Math.floor(now / 60_000);
  const { stop, x, z } = station;
  const next = useMemo((): Departure[] | null => {
    if (!data || data === 'failed') return null;
    return data.tables
      .flatMap((table) => departuresFrom(table, data.network, { stop, x, z }, minute * 60_000))
      .sort((a, b) => a.at - b.at)
      .slice(0, SHOWN);
  }, [data, stop, x, z, minute]);

  if (data === null) return null;
  return (
    <>
      <h3>{copy.spot.departures}</h3>
      {!next?.length ? (
        <p className="nothing">{next ? copy.spot.noDepartures : copy.spot.departuresFailed}</p>
      ) : (
        <ul className="departures">
          {next.map(({ line, color, destination, at }) => {
            const minutes = Math.max(0, Math.round((at - now) / 60_000));
            return (
              <li key={`${line}${destination}${at}`}>
                <span className="plate" style={{ borderColor: color }}>{line}</span>
                <span>{destination}</span>
                <b>{minutes < 60 ? copy.spot.inMinutes(minutes) : clock(at, false)}</b>
              </li>
            );
          })}
        </ul>
      )}
      <p className="source-note">{copy.spot.byTimetable}</p>
    </>
  );
}
