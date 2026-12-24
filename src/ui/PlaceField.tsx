import { useEffect, useMemo, useRef, useState } from 'react';
import type { Kept } from '../domain/kept.ts';
import { search, type Entry } from '../domain/search.ts';
import type { Copy } from './i18n.ts';
import { Icon, iconFor, type IconName } from './Icon.tsx';
import { detailOf } from './Search.tsx';

/** A point to leave from or to go to. */
export interface Point {
  name: string;
  x: number;
  z: number;
  /** The visitor's own place: shown to them, and left out of the links that they share. */
  me?: boolean;
}

/** Every way to say where: by name, by the phone, by hand on the map, or one of the places that are kept. */
export interface PlaceTools {
  fixed: readonly Entry[];
  middle: () => { x: number; z: number };
  locate: () => Promise<Point | null>;
  aim: () => Promise<Point | null>;
  kept: Kept;
}

export interface KnownPlace {
  icon: IconName;
  label: string;
  point: Point;
}

export const knownPlaces = (copy: Copy, { home, work, recent }: Kept): KnownPlace[] => [
  ...(home ? [{ icon: 'home' as const, label: copy.home.home, point: home }] : []),
  ...(work ? [{ icon: 'work' as const, label: copy.home.work, point: work }] : []),
  ...recent.map((point) => ({ icon: 'recent' as const, label: point.name, point })),
];

const same = (a: Point, b: Point | null | undefined) => b != null && Math.hypot(a.x - b.x, a.z - b.z) < 30;

interface Props {
  copy: Copy;
  label: string;
  value: Point | null;
  tools: PlaceTools;
  autoFocus?: boolean;
  /** The other end of the trip, which is no answer for this one. */
  not?: Point | null;
  onPick: (point: Point) => void;
}

export function PlaceField({ copy, label, value, tools, autoFocus = false, not, onPick }: Props) {
  const { fixed, middle, locate, aim, kept } = tools;
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus && matchMedia('(pointer: fine)').matches) input.current?.focus();
  }, [autoFocus]);
  const typed = text?.trim() ?? '';
  const untouched = !typed || typed === value?.name;
  const hits = useMemo(() => (untouched ? [] : search(fixed, typed, middle(), 6).filter(({ entry }) => entry.at)), [typed, untouched, fixed, middle]);
  useEffect(() => setActive(0), [typed]);
  const done = (point: Point | null) => {
    setText(null);
    input.current?.blur();
    if (point) onPick(point);
  };
  const ask = (question: () => Promise<Point | null>) => {
    done(null);
    void question().then((point) => point && onPick(point));
  };
  const id = `place-${label.replace(/\W+/g, '')}`;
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
            else if (event.key === 'Enter' && hits[active]) (event.preventDefault(), done({ name: hits[active].entry.name, ...hits[active].entry.at! }));
            else if (event.key === 'Escape' && text !== null) (event.stopPropagation(), setText(null), input.current?.blur());
          }}
        />
      </label>
      {text !== null && (
        <div className="results" onMouseDown={(event) => event.preventDefault()}>
          <ul id={id} role="listbox" aria-label={copy.search.results}>
            {untouched && (
              <>
                <li role="option" aria-selected={false} onClick={() => ask(locate)}>
                  <Icon name="near" />
                  <span className="hit-name">{copy.trip.useMe}</span>
                </li>
                <li role="option" aria-selected={false} onClick={() => ask(aim)}>
                  <Icon name="pin" />
                  <span className="hit-name">{copy.aim.open}</span>
                </li>
                {knownPlaces(copy, kept)
                  .filter(({ point }) => !same(point, not) && !same(point, value))
                  .map(({ icon, label: name, point }) => (
                    <li key={`${icon}${point.x}`} role="option" aria-selected={false} onClick={() => done(point)}>
                      <Icon name={icon} />
                      <span className="hit-name">
                        {name}
                        {name !== point.name && <small>{point.name}</small>}
                      </span>
                    </li>
                  ))}
              </>
            )}
            {hits.map(({ entry }, i) => (
              <li key={`${entry.group}${entry.name}${entry.at!.x}`} id={`${id}-${i}`} role="option" aria-selected={i === active} onClick={() => done({ name: entry.name, ...entry.at! })} onMouseMove={() => i !== active && setActive(i)}>
                <Icon name={iconFor(entry)} />
                <span className="hit-name">
                  {entry.name}
                  <small>{detailOf(copy, entry)}</small>
                </span>
              </li>
            ))}
          </ul>
          {!untouched && hits.length === 0 && <p>{copy.search.nothing(typed)}</p>}
        </div>
      )}
    </div>
  );
}
