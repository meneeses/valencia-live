import { useEffect, useState, useSyncExternalStore } from 'react';
import { city } from '../app.ts';
import { FEED_IDS } from '../domain/model.ts';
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
