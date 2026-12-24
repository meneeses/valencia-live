import type { Journey, Leg, Ride, Spot } from './journey.ts';
import { ahead, pointOn, snap } from './track.ts';
import type { Network } from './timetable.ts';

/** Where somebody is on the way. The words for it live in i18n. */
export interface Guide {
  /** The leg that comes now. Never goes back. */
  leg: number;
  phase: 'before' | 'walk' | 'wait' | 'ride' | 'bike' | 'there';
  /** From where one is to the end of the leg, when the position is known. */
  metres: number | null;
  /** On board: how many stops are left, the one to get off at included, and the next one. */
  stopsLeft: number | null;
  nextStop: string | null;
  /** Time to stand up. */
  ready: boolean;
  /** At the stop and it should have come by now. */
  overdue: boolean;
}

/** A phone among houses is often wrong by this much. */
const AT_PLACE_METRES = 45;
const AT_STOP_METRES = 60;
const NEAR_TRACK_METRES = 130;
/** This far along the line nobody is waiting any more. */
const ON_BOARD_METRES = 140;
const OVERDUE_MS = 3 * 60_000;
const READY_MS = 90_000;

const far = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);

/** How far along a ride a position is: 0 where one gets on, 1 where one gets off. Null when it is not on the line. */
function onRide(ride: Ride, network: Network, me: Spot): { gone: number; whole: number } | null {
  const track = network.tracks[ride.track]!;
  const [from, to] = [track.stops[ride.board]![2], track.stops[ride.leave]![2]];
  const whole = ahead(track, from, to);
  const fits = snap(track, me.x, me.z, NEAR_TRACK_METRES)
    .map(({ at }) => ahead(track, from, at))
    .filter((gone) => gone >= -120 && gone <= whole + 120);
  return fits.length ? { gone: fits[0]!, whole } : null;
}

/** Further from the end of a walk than it was at its beginning: they took an earlier one. */
const leftBehind = (walk: Leg, me: Spot) => walk.kind !== 'ride' && far(me, walk.to) > walk.metres + 150;

function isAtEnd(leg: Exclude<Leg, Ride>, next: Leg | undefined, network: Network, me: Spot): boolean {
  if (far(me, leg.to) < AT_PLACE_METRES) return true;
  if (next?.kind === 'ride') {
    // Another door of the station, or the platform itself.
    const track = network.tracks[next.track]!;
    return far(me, pointOn(track, track.stops[next.board]![2])) < AT_STOP_METRES;
  }
  // The middle of a stadium or of a park is not where one arrives: that is where its street ends.
  const points = leg.path?.points;
  return !next && points !== undefined && points.length >= 4 && far(me, { x: points.at(-4)!, z: points.at(-3)! }) < AT_PLACE_METRES;
}

/**
 * One look at the clock and, if there is one, at the position. `reached` is the leg that the last
 * look gave: a journey only goes forward, whatever a jumpy position says.
 */
export function guide(journey: Journey, network: Network, now: number, me: Spot | null, reached = 0): Guide {
  const { legs } = journey;
  let leg = Math.min(reached, legs.length);
  const last = legs.at(-1)!;
  // Whatever happened on the way: who stands at the door is there.
  if (me && last.kind !== 'ride' && isAtEnd(last, undefined, network, me)) leg = legs.length;
  else if (me) {
    // Already on a later vehicle, or past it: the walk to it is over.
    for (let i = legs.length - 1; i > leg; i--) {
      const one = legs[i]!;
      const place = one.kind === 'ride' && (now > one.start - 2 * 60_000 || leftBehind(legs[leg]!, me)) ? onRide(one, network, me) : null;
      if (place && place.gone > ON_BOARD_METRES * 2 && place.gone < place.whole + 60) {
        leg = i;
        break;
      }
    }
    for (; leg < legs.length; leg++) {
      const one = legs[leg]!;
      if (one.kind === 'ride') {
        const track = network.tracks[one.track]!;
        const place = onRide(one, network, me);
        const [, , at] = track.stops[one.leave]!;
        const end = snap(track, me.x, me.z, AT_PLACE_METRES).some((near) => Math.abs(ahead(track, near.at, at)) < AT_PLACE_METRES);
        // Next to the last stop, and it cannot be that the first one is as near.
        if (!(end && place && place.gone > ON_BOARD_METRES)) break;
      } else if (!isAtEnd(one, legs[leg + 1], network, me)) break;
    }
  } else {
    // Under the ground, or without permission: by the timetable.
    while (leg < legs.length && now >= legs[leg]!.end) leg++;
  }

  const one = legs[leg];
  const state: Guide = { leg, phase: 'there', metres: null, stopsLeft: null, nextStop: null, ready: false, overdue: false };
  if (!one) return state;
  if (one.kind !== 'ride') {
    state.phase = leg === 0 && !me && now < journey.start ? 'before' : one.kind;
    if (me) state.metres = Math.min(one.metres, far(me, one.to) * 1.2);
    return state;
  }
  const track = network.tracks[one.track]!;
  const place = me && onRide(one, network, me);
  const aboard = place ? place.gone > ON_BOARD_METRES : !me && now >= one.start;
  if (!aboard) {
    state.phase = 'wait';
    state.overdue = now > one.start + OVERDUE_MS;
    if (me) state.metres = far(me, legs[leg - 1]?.kind === 'walk' ? (legs[leg - 1] as Exclude<Leg, Ride>).to : me);
    return state;
  }
  state.phase = 'ride';
  const from = track.stops[one.board]![2];
  // Without a position, the share of the time that has gone by is a fair guess.
  const gone = place ? place.gone : ahead(track, from, track.stops[one.leave]![2]) * Math.min(1, (now - one.start) / (one.end - one.start || 1));
  const count = (((one.leave - one.board) % track.stops.length) + track.stops.length) % track.stops.length;
  const left = Array.from({ length: count }, (_, i) => track.stops[(one.board + i + 1) % track.stops.length]!).filter(([, , at]) => ahead(track, from, at) > gone + 25);
  state.stopsLeft = Math.max(1, Math.min(left.length, one.stops));
  state.nextStop = (left[0] ?? track.stops[one.leave]!)[1];
  state.ready = state.stopsLeft === 1 || (!place && one.end - now < READY_MS);
  return state;
}
