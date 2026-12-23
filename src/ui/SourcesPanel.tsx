import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { city, journal } from '../app.ts';
import { FEED_IDS, type FeedId } from '../domain/model.ts';
import type { FeedState } from '../resilience/feed.ts';
import type { JournalEntry } from '../resilience/journal.ts';
import type { OutageMode } from '../resilience/outage.ts';
import type { SourceHealth } from '../resilience/source.ts';
import { isTimetable, type CityState } from '../sources/catalog.ts';
import { useNow } from './hooks.ts';
import type { Copy } from './i18n.ts';

const MODES: OutageMode[] = ['cut', 'hang', 'garbage'];
type Tone = 'good' | 'warn' | 'bad' | 'idle' | 'plan';

export function SourcesPanel({ copy, state, onClose }: { copy: Copy; state: CityState; onClose: () => void }) {
  const now = useNow();
  const [mode, setMode] = useState<OutageMode>('cut');
  const [, repaint] = useState(0);
  const entries = useSyncExternalStore(journal.subscribe, () => journal.entries);
  const sourceIds = FEED_IDS.flatMap((id) => state[id].sources.map((source) => source.id));
  const pulled = sourceIds.filter((id) => city.outageOf(id) !== null).length;

  const toggle = (sourceId: string, plugIn: boolean) => {
    if (plugIn) city.plugIn(sourceId);
    else city.unplug(sourceId, mode);
    repaint((n) => n + 1);
  };
  const changeMode = (next: OutageMode) => {
    setMode(next);
    for (const id of sourceIds) if (city.outageOf(id)) city.unplug(id, next);
  };

  return (
    <section className="tile panel" aria-labelledby="sources-title">
      <header>
        <h2 id="sources-title">{copy.panel.title}</h2>
        <button type="button" className="quiet" onClick={onClose} aria-label={copy.panel.close}>
          ×
        </button>
      </header>
      <p className="intro">{copy.panel.intro}</p>

      <ul className="feeds">
        {FEED_IDS.filter((id) => state[id].sources.length > 0).map((id) => (
          <FeedRow key={id} id={id} feed={state[id]} copy={copy} now={now} onToggle={toggle} />
        ))}
      </ul>

      <fieldset className="modes">
        <legend>{copy.panel.failBy}</legend>
        {MODES.map((option) => (
          <label key={option}>
            <input type="radio" name="mode" checked={mode === option} onChange={() => changeMode(option)} />
            <span>{copy.panel.modes[option]}</span>
          </label>
        ))}
      </fieldset>
      <button type="button" className="wide" onClick={() => sourceIds.forEach((id) => toggle(id, pulled > 0))}>
        {pulled > 0 ? copy.panel.allOn : copy.panel.allOff}
      </button>

      <h3>{copy.panel.log}</h3>
      {entries.length === 0 ? (
        <p className="log-empty">{copy.panel.logEmpty}</p>
      ) : (
        <ol className="log">
          {entries.slice(-7).toReversed().map((entry) => (
            <li key={entry.key} data-type={entry.type}>
              <time>{clock(entry.at)}</time> {describe(entry, copy)}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export const hasExpired = (source: SourceHealth): boolean => source.lastFailure?.kind === 'expired' && source.failures > 0;

interface RowProps {
  id: FeedId;
  feed: FeedState<unknown>;
  copy: Copy;
  now: number;
  onToggle: (sourceId: string, plugIn: boolean) => void;
}

function FeedRow({ id, feed, copy, now, onToggle }: RowProps) {
  const { reading } = feed;
  const only = feed.sources.length === 1 ? feed.sources[0]! : null;
  // What a finished timetable said on its last day is of no use to anyone today.
  const ended = reading?.origin !== 'live' && feed.sources.some(hasExpired);
  const tone: Tone = !reading ? 'idle' : reading.origin !== 'live' ? 'bad' : feed.onFallback ? 'warn' : isTimetable(reading.sourceId) ? 'plan' : 'good';
  const age = reading && reading.origin !== 'snapshot' ? copy.age((now - (reading.observedAt ?? reading.fetchedAt)) / 1000) : null;
  return (
    <li className="feed">
      <div className="feed-head" title={only ? copy.sources[only.id] : undefined}>
        <Lamp tone={tone} />
        <strong>{copy.feeds[id]}</strong>
        {only && only.retryAt === null && only.latencyMs !== null && <span className="feed-latency">{copy.panel.answeredIn(only.latencyMs)}</span>}
        <span className="feed-age" data-origin={reading?.origin} title={copy.panel.ageHint}>
          {ended ? copy.panel.nothing : reading ? (reading.origin === 'live' ? (isTimetable(reading.sourceId) ? copy.panel.timetable : age) : [copy.panel[reading.origin], age].filter(Boolean).join(', ')) : copy.panel.waiting}
        </span>
        {only && <Plug source={only} copy={copy} feedName={copy.feeds[id]} onToggle={onToggle} />}
      </div>
      {feed.sources.map((source, index) => {
        // A feed with one healthy source says it all in its own line.
        if (only && only.failures === 0 && only.retryAt === null) return null;
        const serving = reading?.origin === 'live' && reading.sourceId === source.id;
        const standby = !serving && reading?.origin === 'live' && !feed.onFallback && index > 0;
        return (
          <SourceRow key={source.id} source={source} copy={copy} now={now} serving={serving} standby={standby}>
            {!only && <Plug source={source} copy={copy} feedName={copy.feeds[id]} onToggle={onToggle} />}
          </SourceRow>
        );
      })}
    </li>
  );
}

interface SourceRowProps {
  source: SourceHealth;
  copy: Copy;
  now: number;
  serving: boolean;
  standby: boolean;
  children: ReactNode;
}

function SourceRow({ source, copy, now, serving, standby, children }: SourceRowProps) {
  const name = copy.sources[source.id] ?? source.id;
  const outage = city.outageOf(source.id);
  const open = source.retryAt !== null;

  const expired = hasExpired(source);

  let status: string;
  if (standby && !source.inFlight) status = copy.panel.standby;
  else if (expired) status = copy.panel.expired;
  else if (open) {
    const seconds = Math.ceil((source.retryAt! - now) / 1000);
    status = copy.panel.breakerOpen(source.inFlight ? 0 : Math.max(0, seconds));
  } else if (source.failures > 0) status = copy.panel.trying(source.failures);
  else if (source.latencyMs !== null) status = copy.panel.answeredIn(source.latencyMs);
  else status = copy.panel.asking;

  return (
    <div className="source" data-serving={serving} data-broken={open && !standby}>
      <span className="source-name">{name}</span>
      <span className="source-status">
        {status}
        {open && !standby && !outage && !expired && (
          <button type="button" className="link" onClick={() => city.probe(source.id)}>
            {copy.panel.tryNow}
          </button>
        )}
      </span>
      {children}
    </div>
  );
}

interface PlugProps {
  source: SourceHealth;
  copy: Copy;
  feedName: string;
  onToggle: (sourceId: string, plugIn: boolean) => void;
}

function Plug({ source, copy, feedName, onToggle }: PlugProps) {
  const pluggedIn = city.outageOf(source.id) === null;
  return (
    <button
      type="button"
      role="switch"
      className="plug"
      aria-checked={pluggedIn}
      aria-label={copy.panel.plugged(copy.sources[source.id] ?? source.id, feedName)}
      onClick={() => onToggle(source.id, !pluggedIn)}
    >
      <svg viewBox="0 0 44 20" aria-hidden="true">
        <path className="cable" d="M0 10h9" />
        <rect className="body" x="8" y="4" width="11" height="12" rx="3" />
        <path className="pins" d="M19 7.5h5M19 12.5h5" />
        <path className="socket" d="M37 3h-6a3 3 0 0 0-3 3v8a3 3 0 0 0 3 3h6zM37 10h7" />
      </svg>
    </button>
  );
}

export const Lamp = ({ tone }: { tone: Tone }) => <span className="lamp" data-tone={tone} aria-hidden="true" />;

function describe(entry: JournalEntry, copy: Copy): string {
  const name = (id: string) => {
    const feed = FEED_IDS.find((feedId) => id.startsWith(`${feedId}-`));
    return `${feed ? `${copy.feeds[feed]}, ` : ''}${copy.sources[id] ?? id}`;
  };
  switch (entry.type) {
    case 'attempt-failed':
      return copy.log.failed(name(entry.sourceId), copy.failures[entry.failure], entry.attempt);
    case 'breaker-opened':
      return copy.log.opened(name(entry.sourceId));
    case 'recovered':
      return copy.log.recovered(name(entry.sourceId));
    case 'fallback':
      return copy.log.fallback(name(entry.sourceId));
    case 'holding':
      return copy.log.holding(copy.feeds[entry.feedId as FeedId]);
  }
}

export const clock = (timeMs: number, seconds = true): string =>
  new Date(timeMs).toLocaleTimeString('es-ES', {
    timeZone: 'Europe/Madrid',
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds && { second: '2-digit' }),
  });
