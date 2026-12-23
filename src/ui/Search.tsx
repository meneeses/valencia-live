import { useEffect, useMemo, useRef, useState } from 'react';
import { memory } from '../app.ts';
import { closest } from '../domain/around.ts';
import { TOWN_PLACES, ZONE_PLACES } from '../domain/places.ts';
import { project } from '../domain/projection.ts';
import { keysOf, search, type Entry, type Hit } from '../domain/search.ts';
import type { CityState } from '../sources/catalog.ts';
import { factAbout, WORTH_SEEING } from './facts.ts';
import { metres } from './format.ts';
import type { Copy, Lang } from './i18n.ts';
import { Icon, iconFor } from './Icon.tsx';

interface Props {
  copy: Copy;
  lang: Lang;
  state: CityState;
  fixed: readonly Entry[];
  /** The names of streets and places are still on their way. */
  loading: boolean;
  /** Somebody is about to search. */
  onOpen: () => void;
  /** Where the map looks at, to say what is near. */
  from: () => { x: number; z: number };
  onGo: (entry: Entry) => void;
  onNearMe: () => void;
}

const LIMIT = 9;
const KEPT = 4;
const AREAS = [...TOWN_PLACES, ...ZONE_PLACES];

/** The town or neighbourhood that a place belongs to, roughly. */
export const areaOf = (at: { x: number; z: number }): string => closest(AREAS, at, ({ lon, lat }) => project(lon, lat), Infinity)[0]!.what.name;

/** Everything that can be touched on the map can also be found from here, with a keyboard too. */
export function Search({ copy, lang, state, fixed, loading, onOpen, from, onGo, onNearMe }: Props) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<string[]>(readRecent);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const live = useLiveEntries(copy, state);
  const entries = useMemo(() => [...live, ...fixed], [live, fixed]);

  const typed = text.trim();
  const hits = useMemo((): Hit[] => {
    if (!open) return [];
    if (typed) return search(entries, typed, from(), LIMIT);
    const known = (name: string) => fixed.find((entry) => entry.name === name);
    const [again, sights] = [recent, WORTH_SEEING.filter((name) => !recent.includes(name))].map((names) => names.flatMap((name) => known(name) ?? []));
    return [...again!, ...sights!].map((entry) => ({ entry, metres: null }));
  }, [open, typed, entries, fixed, recent, from]);

  useEffect(() => setActive(typed && hits.length ? 0 : -1), [typed, hits.length]);
  useEffect(() => {
    box.current?.querySelector(`#hit-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const busy = event.target instanceof HTMLElement && event.target.closest('input:not([type=range], [type=checkbox], [type=radio]), textarea, dialog');
      if (event.key !== '/' || busy || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      input.current?.focus();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const close = () => {
    setOpen(false);
    setText('');
    input.current?.blur();
  };
  const go = ({ entry }: Hit) => {
    if (entry.group !== 'vehicle' && entry.group !== 'line' && !entry.ref) {
      const next = [entry.name, ...recent.filter((name) => name !== entry.name)].slice(0, KEPT);
      setRecent(next);
      memory.set('recent', JSON.stringify(next));
    }
    close();
    onGo(entry);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && hits.length) {
      event.preventDefault();
      setActive((at) => (at + step + hits.length) % hits.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const hit = hits[active] ?? (typed ? hits[0] : undefined);
      if (hit) go(hit);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (text) setText('');
      else close();
    }
  };

  const nothing = typed !== '' && hits.length === 0;
  return (
    <div ref={box} className="search" data-open={open} onBlur={(event) => !box.current?.contains(event.relatedTarget) && setOpen(false)}>
      <div className="search-box">
        <Icon name="search" />
        <input
          ref={input}
          type="text"
          role="combobox"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          value={text}
          placeholder={copy.search.placeholder}
          aria-label={copy.search.label}
          aria-expanded={open}
          aria-controls="hits"
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `hit-${active}` : undefined}
          onFocus={() => (setOpen(true), onOpen())}
          onChange={(event) => (setText(event.target.value), setOpen(true))}
          onKeyDown={onKeyDown}
        />
        {text ? (
          <button type="button" className="quiet" aria-label={copy.search.clear} onClick={() => (setText(''), input.current?.focus())}>
            ×
          </button>
        ) : (
          <kbd aria-hidden="true">/</kbd>
        )}
      </div>
      {open && (
        // Without this a click would take the focus away before it arrives.
        <div className="results" onMouseDown={(event) => event.preventDefault()}>
          {!typed && (
            <div className="shortcuts">
              <button type="button" className="near-me" onClick={() => (close(), onNearMe())}>
                <Icon name="near" /> {copy.search.nearMe}
              </button>
              {copy.search.kinds.map((word) => (
                <button key={word} type="button" onClick={() => (setText(word), input.current?.focus())}>
                  {word}
                </button>
              ))}
            </div>
          )}
          <ul id="hits" role="listbox" aria-label={copy.search.results}>
            {hits.map((hit, i) => {
              const { entry } = hit;
              const again = !typed && i < recent.length && recent.includes(entry.name);
              return (
                <li key={`${entry.group}${entry.name}${entry.ref?.id ?? ''}${entry.at?.x ?? ''}`} id={`hit-${i}`} role="option" aria-selected={i === active} onClick={() => go(hit)} onMouseMove={() => i !== active && setActive(i)}>
                  <Icon name={again ? 'recent' : iconFor(entry)} />
                  <span className="hit-name">
                    {entry.name}
                    <small>{(!typed && factAbout(entry.name, lang)) || detailOf(copy, entry)}</small>
                  </span>
                  <span className="hit-side">
                    {entry.ref && entry.detail && entry.group !== 'vehicle' && <b>{entry.detail}</b>}
                    {hit.metres !== null && <small>{metres(hit.metres)}</small>}
                  </span>
                </li>
              );
            })}
          </ul>
          {nothing && <p>{loading ? copy.search.loading : copy.search.nothing(typed)}</p>}
        </div>
      )}
      <p className="visually-hidden" role="status">
        {open && typed ? (nothing ? (loading ? copy.search.loading : copy.search.nothing(typed)) : copy.search.count(hits.length)) : ''}
      </p>
    </div>
  );
}

export function detailOf(copy: Copy, entry: Entry): string {
  if (entry.group === 'vehicle' || entry.group === 'line') return entry.detail ?? '';
  const what = (entry.kind && copy.search.kindNames[entry.kind]) || copy.search.groups[entry.group];
  if (!entry.at || entry.group === 'town' || entry.group === 'zone') return what;
  return `${what}, ${areaOf(entry.at)}`;
}

/** What has data at this moment: stations of all sorts, and every vehicle that is under way. */
function useLiveEntries(copy: Copy, state: CityState): Entry[] {
  const { bikes, parking, air, traffic, buses, trains, longDistance, metro } = state;
  return useMemo(() => {
    const placed = (place: { lon: number; lat: number }) => {
      const [x, z] = project(place.lon, place.lat);
      return { x, z };
    };
    const vehicles = [...(buses.reading?.data ?? []), ...(trains.reading?.data ?? []), ...(longDistance.reading?.data ?? []), ...(metro.reading?.data ?? [])];
    return [
      ...vehicles.map((vehicle): Entry => {
        const name = `${copy.card.mode[vehicle.mode]} ${vehicle.line}`;
        return {
          name,
          group: 'vehicle',
          at: null,
          distance: 0,
          ref: { layer: vehicle.mode === 'bus' ? 'buses' : 'rail', id: vehicle.id },
          detail: [vehicle.destination && copy.card.towards(vehicle.destination), vehicle.basis === 'live' ? copy.panel.live : copy.panel.timetable].filter(Boolean).join(', '),
          keys: keysOf(vehicle.line, name, copy.card.mode[vehicle.mode], `${vehicle.mode} ${vehicle.line}`),
        };
      }),
      ...(bikes.reading?.data ?? []).map((station): Entry => ({ name: station.name, group: 'bikes', at: placed(station), distance: 420, ref: { layer: 'bikes', id: station.id }, detail: copy.search.bikes(station.bikes), keys: keysOf(station.name) })),
      ...(parking.reading?.data ?? []).map((park): Entry => ({ name: park.name, group: 'parking', at: placed(park), distance: 480, ref: { layer: 'parking', id: park.id }, detail: copy.search.free(park.freeSpaces), keys: keysOf(park.name) })),
      ...(air.reading?.data ?? []).map((station): Entry => ({ name: station.name, group: 'air', at: placed(station), distance: 700, ref: { layer: 'air', id: station.id }, detail: copy.airLevel[station.level], keys: keysOf(station.name) })),
      ...(traffic.reading?.data ?? []).map((street): Entry => ({ name: street.name, group: 'traffic', at: null, distance: 700, ref: { layer: 'traffic', id: street.id }, detail: copy.trafficState[street.state], keys: keysOf(street.name) })),
    ];
  }, [copy, bikes.reading, parking.reading, air.reading, traffic.reading, buses.reading, trains.reading, longDistance.reading, metro.reading]);
}

function readRecent(): string[] {
  try {
    const kept: unknown = JSON.parse(memory.get('recent') ?? '[]');
    return Array.isArray(kept) ? kept.filter((name) => typeof name === 'string').slice(0, KEPT) : [];
  } catch {
    return [];
  }
}
