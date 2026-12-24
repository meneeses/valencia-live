import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { KeptPlace, Kept } from '../domain/kept.ts';
import { nearbyStops } from '../domain/nearby.ts';
import { summarise } from '../domain/summary.ts';
import type { LayerId } from '../scene/city-scene.ts';
import type { CityState } from '../sources/catalog.ts';
import { metres } from './format.ts';
import { useNow } from './hooks.ts';
import { LANGUAGE_NAMES, type Copy, type Lang } from './i18n.ts';
import { Icon, type IconName } from './Icon.tsx';
import type { LineView } from './Lines.tsx';
import { PlaceField, type PlaceTools, type Point } from './PlaceField.tsx';
import { Plate } from './Plate.tsx';
import { clock, Lamp } from './SourcesPanel.tsx';
import { useTransit, vehiclesOf } from './transit-data.ts';

export function Head({ copy, title, onClose, children }: { copy: Copy; title: ReactNode; onClose: () => void; children?: ReactNode }) {
  return (
    <header>
      <h2>{title}</h2>
      <span className="head-tools">
        {children}
        <button type="button" className="quiet" onClick={onClose} aria-label={copy.close}>
          ×
        </button>
      </span>
    </header>
  );
}

// ---- what leaves near here ---------------------------------------------------------------

interface NearProps {
  copy: Copy;
  state: CityState;
  at: Point | null;
  tools: PlaceTools;
  onAt: (at: Point) => void;
  onLine: (view: LineView) => void;
  onClose: () => void;
}

/** The question of who stands in the street already: what comes, where, and in how many minutes. */
export function NearPanel({ copy, state, at, tools, onAt, onLine, onClose }: NearProps) {
  const data = useTransit();
  const now = useNow(10_000);
  const beat = Math.floor(now / 15_000);
  const ready = data && data !== 'failed' ? data : null;
  const stops = useMemo(
    () => (ready && at ? nearbyStops(ready.lines, ready.network, vehiclesOf(state), at, beat * 15_000) : null),
    [ready, at, state.buses.reading, beat],
  );
  return (
    <section className="tile card near" aria-label={copy.nearby.title}>
      <Head copy={copy} title={at && !at.me ? copy.nearby.around(at.name) : copy.nearby.title} onClose={onClose} />
      {!at && (
        <>
          <p className="nothing" role="status">{copy.near.asking}</p>
          <h3>{copy.nearby.pick}</h3>
          <PlaceField copy={copy} label={copy.trip.from} value={null} tools={tools} onPick={onAt} />
        </>
      )}
      {at && !stops && <p className="nothing" role="status">{data === 'failed' ? copy.spot.departuresFailed : copy.lines.loading}</p>}
      {stops?.length === 0 && <p className="nothing">{copy.nearby.none}</p>}
      {stops?.map(({ id, name, metres: far, leaving }) => (
        <div key={id} className="stop">
          <h3>
            {name} <small>{metres(far)}</small>
          </h3>
          <ul className="departures">
            {leaving.map(({ line, towards, stop, next }) => (
              <li key={`${line.id}${towards}`}>
                <button type="button" onClick={() => onLine({ id: line.id, stop, towards })}>
                  <Plate {...line} />
                  <span>{towards}</span>
                  <span className="times">
                    {next.map(({ at: when, live }, i) => {
                      const minutes = Math.max(0, Math.round((when - now) / 60_000));
                      const text = minutes < 60 ? (i ? String(minutes) : copy.spot.inMinutes(minutes)) : clock(when, false);
                      return i ? <small key={when}>{text}</small> : <b key={when} data-live={live} title={live ? copy.panel.live : copy.panel.timetable}>{text}</b>;
                    })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {stops && stops.length > 0 && <p className="source-note">{copy.spot.byTimetable}</p>}
    </section>
  );
}

// ---- home and work -----------------------------------------------------------------------

export function SavePanel({ copy, which, kept, tools, onSave, onClose }: { copy: Copy; which: 'home' | 'work'; kept: KeptPlace | null; tools: PlaceTools; onSave: (place: KeptPlace | null) => void; onClose: () => void }) {
  return (
    <section className="tile card" aria-label={copy.save[which]}>
      <Head copy={copy} title={copy.save[which]} onClose={onClose} />
      <div className="ends single">
        <PlaceField copy={copy} label={copy.home[which]} value={kept} tools={tools} autoFocus onPick={({ name, x, z }) => onSave({ name: name === copy.near.you ? copy.home[which] : name, x, z })} />
      </div>
      <p className="source-note">{copy.save.note}</p>
      {kept && (
        <button type="button" className="link" onClick={() => onSave(null)}>
          {copy.save.forget}
        </button>
      )}
    </section>
  );
}

// ---- what the map shows ------------------------------------------------------------------

const LAYERS: LayerId[] = ['buses', 'rail', 'bikes', 'traffic', 'air', 'parking'];
const LAYER_ICONS: Record<LayerId, IconName> = { buses: 'bus', rail: 'station', bikes: 'bikes', traffic: 'traffic', air: 'air', parking: 'parking' };

export function CityPanel({ copy, state, hidden, onHidden, onClose, children }: { copy: Copy; state: CityState; hidden: ReadonlySet<LayerId>; onHidden: (hidden: ReadonlySet<LayerId>) => void; onClose: () => void; children: ReactNode }) {
  const { bikes, traffic, air, weather, buses } = state;
  const text = useMemo(() => copy.summary(summarise({ bikes: bikes.reading?.data, traffic: traffic.reading?.data, air: air.reading?.data })), [copy, bikes.reading, traffic.reading, air.reading]);
  return (
    <section className="tile panel city" aria-label={copy.city.title}>
      <Head copy={copy} title={copy.city.title} onClose={onClose} />
      <p className="summary">{text || copy.connecting}</p>
      {weather.reading && <p className="weather">{copy.weather(weather.reading.data.temperatureC, weather.reading.data.windKmh)}</p>}
      <fieldset className="layers">
        <legend>{copy.layers.title}</legend>
        {LAYERS.map((layer) => (
          <label key={layer} data-layer={layer}>
            <input
              type="checkbox"
              checked={!hidden.has(layer)}
              onChange={(event) => {
                const next = new Set(hidden);
                if (event.target.checked) next.delete(layer);
                else next.add(layer);
                onHidden(next);
              }}
            />
            <i aria-hidden="true">
              <Icon name={LAYER_ICONS[layer]} />
            </i>
            <span>
              {copy.layers[layer]}
              <small>{layer === 'buses' ? copy.legend.buses(buses.reading?.data.length ?? 0) : copy.legend[layer]}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {children}
    </section>
  );
}

// ---- the menu ----------------------------------------------------------------------------

interface MenuProps {
  copy: Copy;
  lang: Lang;
  kept: Kept;
  sources: { live: number; all: number; tone: 'good' | 'warn' | 'bad' };
  onLang: (lang: Lang) => void;
  onPlace: (which: 'home' | 'work') => void;
  onSources: () => void;
  onShare: () => void;
  onStart: () => void;
  onTour: () => void;
  onAbout: () => void;
  onClose: () => void;
}

/** Everything that nobody needs on the way to somewhere. */
export function Menu({ copy, lang, kept, sources, onLang, onPlace, onSources, onShare, onStart, onTour, onAbout, onClose }: MenuProps) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => !(event.target instanceof Element && event.target.closest('.menu, .menu-button')) && close.current();
    addEventListener('pointerdown', outside);
    return () => removeEventListener('pointerdown', outside);
  }, []);
  const item = (icon: IconName, text: string, go: () => void, side?: ReactNode) => (
    <li>
      <button type="button" onClick={() => (onClose(), go())}>
        <Icon name={icon} />
        <span>{text}</span>
        {side}
      </button>
    </li>
  );
  return (
    <div ref={box} className="menu" onKeyDown={(event) => event.key === 'Escape' && onClose()}>
      <div className="languages" role="group" aria-label={copy.menu.language}>
        {(Object.keys(LANGUAGE_NAMES) as Lang[]).map((one) => (
          <button key={one} type="button" lang={one === 'va' ? 'ca' : one} aria-pressed={one === lang} onClick={() => onLang(one)}>
            {LANGUAGE_NAMES[one]}
          </button>
        ))}
      </div>
      <ul>
        {(['home', 'work'] as const).map((which) => (
          <li key={which}>
            <button type="button" onClick={() => (onClose(), onPlace(which))}>
              <Icon name={which} />
              <span>
                {copy.home[which]}
                {kept[which] && <small>{kept[which].name}</small>}
              </span>
              <em>{kept[which] ? copy.menu.change : copy.menu.add}</em>
            </button>
          </li>
        ))}
        {item('share', copy.share.open, onShare)}
        {item('landmark', copy.menu.start, onStart)}
        {item('play', copy.tour.replay, onTour)}
        {item('air', copy.panel.title, onSources, <b><Lamp tone={sources.tone} /> {sources.live}/{sources.all}</b>)}
        {item('info', copy.about.title, onAbout)}
      </ul>
    </div>
  );
}
