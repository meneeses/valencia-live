import { useEffect, useRef, type ReactNode } from 'react';
import type { Call } from '../domain/coming.ts';
import { guide } from '../domain/guide.ts';
import type { Journey, Ride } from '../domain/journey.ts';
import { metres } from './format.ts';
import { useMyPlace, useNow, useScreenOn } from './hooks.ts';
import type { Copy } from './i18n.ts';
import { Icon, type IconName } from './Icon.tsx';
import { Plate } from './Plate.tsx';
import { clock } from './SourcesPanel.tsx';
import { Along, Steps } from './Steps.tsx';
import type { TransitData } from './transit-data.ts';

interface Props {
  copy: Copy;
  journey: Journey;
  to: string;
  data: TransitData;
  /** When the bus should come by its own position, for the stop where one waits. */
  seen: (ride: Ride) => number | null;
  onPlace: (place: { x: number; z: number } | null) => void;
  onCentre: () => void;
  /** Starts again from where the visitor is. */
  onAgain: (from: { x: number; z: number } | null) => void;
  onEnd: () => void;
  following: boolean;
  coming: (ride: Ride) => ReactNode;
  calls: (ride: Ride) => Call[];
  onStop: (stop: Call) => void;
  /** The leg that comes now, and whether it is a ride that has begun. */
  onLeg: (leg: number, aboard: boolean) => void;
}

/** A short shake and a note, for who is not looking. iPhones do not shake for a page, so there is the note. */
function nudge(): void {
  navigator.vibrate?.([220, 120, 220]);
  try {
    const context = new AudioContext();
    const note = context.createOscillator();
    const volume = context.createGain();
    note.frequency.value = 880;
    volume.gain.setValueAtTime(0.12, context.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.5);
    note.connect(volume).connect(context.destination);
    note.start();
    note.stop(context.currentTime + 0.5);
    note.onended = () => void context.close();
  } catch {
    // No sound: the words on the screen are still there.
  }
}

/** One thing to do at a time, from the door to the door. */
export function GuidePanel({ copy, journey, to, data, seen, onPlace, onCentre, onAgain, onEnd, following, coming, calls, onStop, onLeg }: Props) {
  const { network } = data;
  const now = useNow(2_000);
  const me = useMyPlace(true);
  useScreenOn(true);
  const reached = useRef(0);
  const state = guide(journey, network, now, me, reached.current);
  reached.current = state.leg;
  const place = useRef(onPlace);
  place.current = onPlace;
  useEffect(() => place.current(me), [me]);
  useEffect(() => () => place.current(null), []);

  const tell = useRef(onLeg);
  tell.current = onLeg;
  useEffect(() => tell.current(state.leg, state.phase === 'ride'), [state.leg, state.phase === 'ride']);

  // Once per leg, and once at the end.
  const call = state.phase === 'there' ? 'there' : state.ready ? `ready${state.leg}` : '';
  useEffect(() => {
    if (call) nudge();
  }, [call]);

  const leg = journey.legs[state.leg];
  const next = journey.legs[state.leg + 1];
  const stopOf = (ride: Ride, index: number) => network.tracks[ride.track]!.stops[index]![1];
  const where = (at: typeof leg, after: typeof next) => (at?.kind === 'bike' ? at.to.name : after?.kind === 'ride' ? stopOf(after, after.board) : after?.kind === 'bike' ? after.from.name : to);
  const minutesTo = (at: number) => Math.round((at - now) / 60_000);

  let icon: IconName = 'done';
  let title = copy.guide.there;
  const facts: string[] = [];
  if (leg?.kind === 'ride') {
    const line = network.lines[leg.lineId]!;
    icon = line.mode === 'bus' ? 'bus' : 'station';
    if (state.phase === 'ride') {
      title = state.ready ? copy.guide.ready : copy.guide.ride(stopOf(leg, leg.leave));
      facts.push(state.ready ? stopOf(leg, leg.leave) : copy.guide.left(state.stopsLeft!), clock(leg.end, false));
      if (!state.ready && state.nextStop) facts.push(copy.guide.nextStop(state.nextStop));
    } else {
      const live = seen(leg);
      title = copy.guide.wait(line.name, leg.towards);
      facts.push(stopOf(leg, leg.board), live ? `${copy.panel.live}: ${copy.guide.inMinutes(minutesTo(live))}` : `${clock(leg.start, false)}, ${copy.guide.inMinutes(minutesTo(leg.start))}`);
    }
  } else if (leg) {
    icon = leg.kind === 'bike' ? 'bikes' : 'walk';
    title = state.phase === 'before' ? copy.guide.leaveAt(clock(journey.start, false)) : (leg.kind === 'bike' ? copy.guide.bike : copy.guide.walk)(where(leg, next));
    if (state.phase === 'before') facts.push(copy.guide.walk(where(leg, next)));
    facts.push(state.metres === null ? metres(leg.metres) : copy.guide.toGo(metres(state.metres)));
    if (next?.kind === 'ride') facts.push(`${network.lines[next.lineId]!.name}: ${clock(next.start, false)}, ${copy.guide.inMinutes(minutesTo(next.start))}`);
  }
  const there = state.phase === 'there';
  return (
    <section className="tile card guide" aria-label={copy.trip.title} data-ready={state.ready} data-there={there} data-following={following}>
      <div className="guide-now" role="status">
        <Icon name={icon} />
        <div>
          <h2>{title}</h2>
          <p>{there ? to : facts.join(', ')}</p>
        </div>
        {leg?.kind === 'ride' && <Plate {...network.lines[leg.lineId]!} />}
      </div>
      {state.overdue && !seen(leg as Ride) && <p className="warning">{copy.guide.overdue}</p>}
      {leg && leg.kind !== 'ride' && leg.path && <Along copy={copy} path={leg.path} />}
      <div className="pair">
        <button type="button" className={there ? 'main' : 'wide'} onClick={onEnd}>
          {there ? copy.guide.done : copy.guide.finish}
        </button>
        {!there && me && (
          <button type="button" className="wide" onClick={onCentre}>
            {copy.guide.centre}
          </button>
        )}
      </div>
      {!there && (
        <>
          <Steps copy={copy} journey={journey} network={network} to={to} now={now} at={state.leg} coming={(ride) => (state.phase === 'ride' && ride === leg ? null : coming(ride))} calls={calls} onStop={onStop} />
          <button type="button" className="link" onClick={() => onAgain(me)}>
            {copy.guide.again}
          </button>
          <p className="source-note">
            {!me && `${copy.guide.noPosition} `}
            {copy.guide.awake}
          </p>
        </>
      )}
    </section>
  );
}
