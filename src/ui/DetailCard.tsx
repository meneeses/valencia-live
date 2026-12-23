import { useEffect, useRef } from 'react';
import { countOnStretch } from '../domain/network.ts';
import type { FeedReading } from '../resilience/feed.ts';
import type { Selection } from '../scene/city-scene.ts';
import type { CityState } from '../sources/catalog.ts';
import { nextOnRun } from '../domain/timetable.ts';
import tracks from '../data/tracks.json';
import type { Network } from '../domain/timetable.ts';
import { FORGET_MS, type Vehicle } from '../domain/transit.ts';
import { useNow } from './hooks.ts';
import type { Copy } from './i18n.ts';
import type { LineView } from './Lines.tsx';
import { clock } from './SourcesPanel.tsx';

const network = tracks as unknown as Network;

interface Props {
  copy: Copy;
  state: CityState;
  selection: Selection;
  following: 'above' | 'riding' | null;
  /** Opened with the keyboard: the focus goes to the card, and Escape brings it back. */
  takeFocus: boolean;
  onFollow: (id: string | null, ride?: boolean) => void;
  onLine: (view: LineView) => void;
  onClose: () => void;
}

export function DetailCard(props: Props) {
  const { layer, id } = props.selection;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.takeFocus) (box.current?.querySelector<HTMLElement>('.wide') ?? box.current?.querySelector('button'))?.focus();
  }, [props.takeFocus, layer, id]);
  return (
    <div ref={box} className="card-box" onKeyDown={(event) => event.key === 'Escape' && props.onClose()}>
      {layer === 'buses' || layer === 'rail' ? <VehicleCard {...props} /> : <PlaceCard {...props} />}
    </div>
  );
}

function VehicleCard({ copy, state, selection, following, onFollow, onLine, onClose }: Props) {
  const now = useNow();
  const found = findVehicle(state, selection.id);
  const last = useRef(found);
  if (found) last.current = found;
  // Kept on screen when it stops reporting: a card that vanishes by itself looks like a fault.
  const { vehicle, reading } = found ?? last.current ?? {};
  if (!vehicle || !reading || vehicle.id !== selection.id) return null;
  const { motion } = vehicle;
  const gone = !found || (motion.kind === 'fix' ? now - motion.at > FORGET_MS : now > motion.keys.at(-1)![0]);
  const scheduled = motion.kind === 'run' ? nextOnRun(motion, network, now) : null;
  const next = scheduled?.name ?? vehicle.nextStop;
  const nextAt = scheduled?.at ?? vehicle.nextStopAt;
  const delay = vehicle.delayMin;
  const color = vehicle.lineId ? network.lines[vehicle.lineId]?.color : undefined;
  return (
    <section className="tile card" aria-label={`${copy.card.mode[vehicle.mode]} ${vehicle.line}`}>
      <header>
        <h2 className="vehicle">
          <span className="plate" style={{ borderColor: color }}>{vehicle.line}</span>
          <span>
            {copy.card.mode[vehicle.mode]}
            {vehicle.destination && <small>{copy.card.towards(vehicle.destination)}</small>}
          </span>
        </h2>
        <button type="button" className="quiet" onClick={onClose} aria-label={copy.close}>
          ×
        </button>
      </header>
      {gone ? (
        <p>{copy.card.gone}</p>
      ) : (
        <>
          {next && (
            <p className="next">
              <span>{copy.card.next}</span> {nextAt && nextAt > now - 60_000 ? copy.card.nextAt(next, clock(nextAt, false)) : next}
            </p>
          )}
          {vehicle.basis === 'live' && vehicle.mode !== 'bus' && (
            <p className="delay" data-late={(delay ?? 0) >= 3}>
              {delay === null ? copy.card.delayUnknown : delay > 0 ? copy.card.late(delay) : delay < 0 ? copy.card.early(-delay) : copy.card.onTime}
            </p>
          )}
          <div className="pair">
            <button type="button" className="wide" aria-pressed={following === 'above'} onClick={() => onFollow(following === 'above' ? null : vehicle.id)}>
              {following === 'above' ? copy.card.unfollow : copy.card.follow}
            </button>
            <button type="button" className="wide" aria-pressed={following === 'riding'} onClick={() => onFollow(following === 'riding' ? null : vehicle.id, true)}>
              {following === 'riding' ? copy.card.unfollow : copy.card.ride}
            </button>
          </div>
        </>
      )}
      {vehicle.lineId && vehicle.mode !== 'longDistance' && (
        <button type="button" className="link see-line" onClick={() => onLine({ id: vehicle.lineId, ...(vehicle.destination && { towards: vehicle.destination }) })}>
          {copy.lines.see(vehicle.line)}
        </button>
      )}
      <p className="origin" data-origin={reading.origin}>
        <b className="basis" data-basis={vehicle.basis}>{vehicle.basis === 'live' ? copy.panel.live : copy.panel.timetable}</b> {copy.sources[reading.sourceId]}
        <small>{motion.kind === 'fix' ? copy.card.seen(copy.age((now - motion.at) / 1000)) : copy.card.scheduled}</small>
      </p>
    </section>
  );
}

function findVehicle(state: CityState, id: string): { vehicle: Vehicle; reading: FeedReading<unknown> } | null {
  for (const { reading } of [state.buses, state.trains, state.longDistance, state.metro]) {
    const vehicle = reading?.data.find((candidate) => candidate.id === id);
    if (reading && vehicle) return { vehicle, reading };
  }
  return null;
}

function PlaceCard({ copy, state, selection, onClose }: Props) {
  const now = useNow();
  const content = describe(copy, state, selection);
  if (!content) return null;
  const { reading } = content;
  return (
    <section className="tile card" aria-label={content.name} aria-live="polite">
      <header>
        <h2>{content.name}</h2>
        <button type="button" className="quiet" onClick={onClose} aria-label={copy.close}>
          ×
        </button>
      </header>
      {content.body}
      <p className="origin" data-origin={reading.origin}>
        {copy.sources[reading.sourceId]}
        {', '}
        {reading.origin === 'snapshot' ? copy.panel.snapshot : copy.age((now - reading.fetchedAt) / 1000)}
        {content.note && <small>{content.note}</small>}
      </p>
    </section>
  );
}

function describe(copy: Copy, state: CityState, { layer, id }: Selection): { name: string; body: React.ReactNode; note?: string; reading: FeedReading<unknown> } | null {
  if (layer === 'bikes') {
    const { reading } = state.bikes;
    const station = reading?.data.find((s) => s.id === id);
    if (!reading || !station) return null;
    const capacity = station.bikes + station.freeDocks;
    return {
      name: station.name,
      reading,
      body: (
        <>
          <div className="figures">
            <Figure value={station.bikes} label={copy.card.bikes} />
            <Figure value={station.freeDocks} label={copy.card.docks} />
          </div>
          <div className="docks" aria-hidden="true">
            {Array.from({ length: capacity }, (_, i) => (
              <i key={i} data-full={i < station.bikes} />
            ))}
          </div>
          {station.bikes === 0 && <p>{copy.card.noBikes}</p>}
        </>
      ),
    };
  }
  if (layer === 'traffic') {
    const { reading } = state.traffic;
    const segment = reading?.data.find((s) => s.id === id);
    if (!reading || !segment) return null;
    const count = countOnStretch(id, state.flow.reading?.data ?? []);
    return {
      name: segment.name,
      reading,
      note: copy.card.noTimestamp,
      body: (
        <>
          <p className="state" data-traffic={segment.state}>
            {copy.trafficState[segment.state]}
          </p>
          {count !== null && (
            <div className="figures">
              <Figure value={Math.round(count)} label={copy.card.vehicles} />
            </div>
          )}
        </>
      ),
    };
  }
  if (layer === 'air') {
    const { reading } = state.air;
    const station = reading?.data.find((s) => s.id === id);
    if (!reading || !station) return null;
    const pollutants = [
      ['NO₂', station.no2],
      ['PM10', station.pm10],
      ['PM2.5', station.pm25],
      ['O₃', station.o3],
    ] as const;
    return {
      name: station.name,
      reading,
      note: `${copy.card[station.method]}. ${reading.observedAt ? copy.card.measuredAt(clock(reading.observedAt, false)) : ''}`,
      body: (
        <>
          <p className="state" data-air={station.level}>
            {copy.airLevel[station.level]}
          </p>
          <dl className="pollutants">
            {pollutants.map(([name, value]) =>
              value === null ? null : (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>
                    {Math.round(value)} <small>µg/m³</small>
                  </dd>
                </div>
              ),
            )}
          </dl>
        </>
      ),
    };
  }
  const { reading } = state.parking;
  const park = reading?.data.find((p) => p.id === id);
  if (!reading || !park) return null;
  return { name: park.name, reading, body: <div className="figures"><Figure value={park.freeSpaces} label={copy.card.freeSpaces(park.totalSpaces)} /></div> };
}

const Figure = ({ value, label }: { value: number; label: string }) => (
  <p className="figure">
    <strong>{value}</strong> {label}
  </p>
);
