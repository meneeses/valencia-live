import { useEffect, useState, useSyncExternalStore } from 'react';
import { city } from '../app.ts';
import { isInModel } from '../domain/link.ts';
import { FEED_IDS } from '../domain/model.ts';
import { project } from '../domain/projection.ts';
import type { CityState } from '../sources/catalog.ts';

const subscribeAll = (listener: () => void) => {
  const stops = FEED_IDS.map((id) => city.feeds[id].subscribe(listener));
  return () => stops.forEach((stop) => stop());
};

let last: CityState | null = null;

/** One object for all feeds, replaced only when one of them has changed. */
function readAll(): CityState {
  const { feeds } = city;
  if (last && FEED_IDS.every((id) => last![id] === city.feeds[id].state)) return last;
  const next: CityState = {
    bikes: feeds.bikes.state,
    traffic: feeds.traffic.state,
    flow: feeds.flow.state,
    air: feeds.air.state,
    weather: feeds.weather.state,
    parking: feeds.parking.state,
    buses: feeds.buses.state,
    trains: feeds.trains.state,
    longDistance: feeds.longDistance.state,
    metro: feeds.metro.state,
    warnings: feeds.warnings.state,
    notices: feeds.notices.state,
  };
  last = next;
  return next;
}

export const useCity = (): CityState => useSyncExternalStore(subscribeAll, readAll);

/** The current time, refreshed every second, for ages and countdowns. */
export function useNow(everyMs = 1_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const media = matchMedia(query);
      media.addEventListener('change', listener);
      return () => media.removeEventListener('change', listener);
    },
    () => matchMedia(query).matches,
  );
}

/** A position with a wider margin than this says nothing about streets. In a tunnel phones give those. */
const EXACT_METRES = 120;
/** Without news for this long, nobody knows where the phone is. */
const STALE_MS = 25_000;

/** Where the visitor is while `on`, or null when that is not known at this moment. */
export function useMyPlace(on: boolean): { x: number; z: number } | null {
  const [place, setPlace] = useState<{ x: number; z: number } | null>(null);
  useEffect(() => {
    if (!on || !('geolocation' in navigator)) return;
    let stale = 0;
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        const [x, z] = project(coords.longitude, coords.latitude);
        if (coords.accuracy > EXACT_METRES || !isInModel(x, z)) return;
        clearTimeout(stale);
        stale = window.setTimeout(() => setPlace(null), STALE_MS);
        setPlace({ x, z });
      },
      () => setPlace(null),
      { enableHighAccuracy: true, maximumAge: 4_000 },
    );
    return () => (navigator.geolocation.clearWatch(watch), clearTimeout(stale), setPlace(null));
  }, [on]);
  return place;
}

/** Keeps the screen on while `on`, where the browser can. The lock is lost when the page is hidden, so it is taken again. */
export function useScreenOn(on: boolean): void {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let over = false;
    const take = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(
        (taken) => (over ? void taken.release() : void (lock = taken)),
        () => {}, // Low battery, usually. The panel says that the screen should stay on.
      );
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', take);
      void lock?.release();
    };
  }, [on]);
}
