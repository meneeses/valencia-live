import { countOnStretch } from '../domain/network.ts';
import type { FeedReading } from '../resilience/feed.ts';
import type { Selection } from '../scene/city-scene.ts';
import type { CityState } from '../sources/catalog.ts';
import { useNow } from './hooks.ts';
import type { Copy } from './i18n.ts';
import { clock } from './SourcesPanel.tsx';

export function DetailCard({ copy, state, selection, onClose }: { copy: Copy; state: CityState; selection: Selection; onClose: () => void }) {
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
