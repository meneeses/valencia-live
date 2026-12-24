import { useMemo } from 'react';
import { closest, festes, SPOT_KINDS, TRIBUNAL, wordOf, type CitySpot, type SpotKind } from '../domain/terreta.ts';
import { metres } from './format.ts';
import { useNow } from './hooks.ts';
import type { Copy, Lang } from './i18n.ts';
import { Icon } from './Icon.tsx';
import { Head } from './Panels.tsx';
import type { Point } from './PlaceField.tsx';

export interface TerretaView {
  kind: SpotKind | null;
  chosen: CitySpot | null;
  /** Nearest to here: the visitor, or the middle of the map. */
  at: { x: number; z: number; me?: boolean };
}

interface Props {
  copy: Copy;
  lang: Lang;
  view: TerretaView;
  spots: readonly CitySpot[] | 'failed' | null;
  year: number;
  onKind: (kind: SpotKind | null) => void;
  onChoose: (spot: CitySpot) => void;
  onGetThere: (to: Point) => void;
  onClose: () => void;
}

/** The city for those who live it: what is coming, the falles, and a fountain when one needs it. */
export function TerretaPanel({ copy, lang, view, spots, year, onKind, onChoose, onGetThere, onClose }: Props) {
  const { terreta } = copy;
  const now = useNow(60_000);
  const [next, ...later] = useMemo(() => festes(now, 4), [Math.floor(now / 600_000)]);
  const [word, es, en] = wordOf(now);
  const { kind, chosen, at } = view;
  const list = useMemo(() => (Array.isArray(spots) ? closest(spots as CitySpot[], at, 12) : []), [spots, at]);
  const date = (first: string, last = first) => {
    const format = new Intl.DateTimeFormat(document.documentElement.lang, { day: 'numeric', month: 'long', timeZone: 'UTC' });
    return first === last ? format.format(Date.parse(first)) : format.formatRange(Date.parse(first), Date.parse(last));
  };
  const nameOf = (spot: CitySpot) => spot.name || terreta.one[spot.kind];
  return (
    <section className="tile card terreta" aria-label={terreta.title}>
      <Head copy={copy} title={terreta.title} onClose={onClose} />
      {chosen ? (
        <div className="chosen">
          <h3>{nameOf(chosen)}</h3>
          {chosen.motto && <p>«{chosen.motto}», {terreta.motto(year, chosen.artist)}</p>}
          <p className="source-note">{chosen.founded ? terreta.since(chosen.founded) : terreta.one[chosen.kind]}</p>
          <button type="button" className="main" onClick={() => onGetThere({ name: nameOf(chosen), x: chosen.x, z: chosen.z })}>
            <Icon name="route" /> {copy.trip.title}
          </button>
        </div>
      ) : (
        !kind && next && (
          <div className="festa">
            <p className="count">{next.days === 0 ? terreta.now : terreta.days(next.days)}</p>
            <h3>{terreta.festes[next.id][0]}</h3>
            <p>{terreta.festes[next.id][1]}</p>
            <button type="button" className="link" onClick={() => onGetThere(next.at)}>
              {date(next.first, next.last)}, {next.at.name}
            </button>
          </div>
        )
      )}
      <h3>{terreta.find}</h3>
      <div className="chips">
        {SPOT_KINDS.map((one) => (
          <button key={one} type="button" aria-pressed={one === kind} onClick={() => onKind(one === kind ? null : one)}>
            <i data-kind={one} aria-hidden="true" /> {terreta.kinds[one]}
          </button>
        ))}
      </div>
      {kind && !spots && <p className="nothing" role="status">{copy.lines.loading}</p>}
      {kind && spots === 'failed' && <p className="nothing">{terreta.failed}</p>}
      {kind && list.length > 0 && (
        <>
          <p className="source-note">{terreta.about[kind]} {at.me ? terreta.fromYou : terreta.fromMap}</p>
          <ul className="spots">
            {list.map((spot) => (
              <li key={spot.id}>
                <button type="button" aria-pressed={spot.id === chosen?.id} onClick={() => onChoose(spot)}>
                  <span>{nameOf(spot)}</span>
                  <small>{metres(spot.metres)}</small>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {!kind && (
        <>
          <h3>{terreta.later}</h3>
          <ul className="spots">
            {later.map(({ id, first, last, at: where }) => (
              <li key={`${id}${first}`}>
                <button type="button" onClick={() => onGetThere(where)}>
                  <span>{terreta.festes[id][0]}</span>
                  <small>{date(first, last)}</small>
                </button>
              </li>
            ))}
          </ul>
          <h3>{terreta.water}</h3>
          <p>
            {terreta.tribunal}{' '}
            <button type="button" className="link" onClick={() => onGetThere(TRIBUNAL)}>
              {copy.trip.title}
            </button>
          </p>
          <h3>{terreta.word}</h3>
          <p className="word">
            <b lang="ca">{word}</b> {lang === 'en' ? en : es}
          </p>
          <p className="source-note">{terreta.note}</p>
        </>
      )}
    </section>
  );
}
