import { project, unproject } from './projection.ts';

/** What a shared link opens: a view of the model, and maybe a place or a thing in it. */
export interface Shared {
  view: { x: number; z: number; distance: number; from: number; pitch: number };
  pin?: { x: number; z: number };
  open?: { layer: SharedLayer; id: string };
  /** A bus, metro or train line. */
  line?: string;
  /** The way to a place. Without a beginning it starts where whoever opens it is. */
  trip?: { from: { x: number; z: number } | null; to: { x: number; z: number } };
}

/** Vehicles are not here: by the time a link is opened they are somewhere else. */
const LAYERS = ['bikes', 'traffic', 'air', 'parking'] as const;
export type SharedLayer = (typeof LAYERS)[number];

const degrees = ({ x, z }: { x: number; z: number }) => {
  const { lat, lon } = unproject(x, z);
  return `${lat.toFixed(5)},${lon.toFixed(5)}`;
};

export function toHash({ view, pin, open, line, trip }: Shared): string {
  const from = ((Math.round(view.from) % 360) + 360) % 360;
  return `#@${degrees(view)},${Math.round(view.distance)}m,${from},${Math.round(view.pitch)}${pin ? `&pin=${degrees(pin)}` : ''}${open ? `&open=${open.layer}:${encodeURIComponent(open.id)}` : ''}${line ? `&line=${line}` : ''}${trip ? `&trip=${trip.from ? degrees(trip.from) : ''}~${degrees(trip.to)}` : ''}`;
}

/** Anyone can write a link, so everything in it is checked; what makes no sense is left out. */
export function fromHash(hash: string): Shared | null {
  const [, place = ''] = /^#@([^&]*)/.exec(hash) ?? [];
  const [, lat, lon, distance, from, pitch] = /^(-?[\d.]+),(-?[\d.]+),(\d+)m,(\d+),(\d+)$/.exec(place) ?? [];
  if (!lat || !lon) return null;
  const at = metres(lat, lon);
  if (!at) return null;
  const shared: Shared = { view: { ...at, distance: clamp(Number(distance), 45, 46_000), from: Number(from) % 360, pitch: clamp(Number(pitch), 10, 80) } };
  const [, pinLat, pinLon] = /&pin=(-?[\d.]+),(-?[\d.]+)/.exec(hash) ?? [];
  const pin = pinLat && pinLon ? metres(pinLat, pinLon) : null;
  if (pin) shared.pin = pin;
  const [, line] = /&line=([a-z]+-\w{1,4})(?:&|$)/i.exec(hash) ?? [];
  if (line) shared.line = line;
  const [, start, end] = /&trip=([-\d.,]*)~([-\d.,]+)/.exec(hash) ?? [];
  const to = end && spotIn(end);
  if (to) shared.trip = { from: start ? spotIn(start) : null, to };
  const [, layer, id] = /&open=([a-z]+):([^&]+)/.exec(hash) ?? [];
  const known = LAYERS.find((name) => name === layer);
  if (known && id) {
    try {
      shared.open = { layer: known, id: decodeURIComponent(id) };
    } catch {
      // A broken escape: the view is still good.
    }
  }
  return shared;
}

function spotIn(text: string): { x: number; z: number } | null {
  const [, lat, lon] = /^(-?[\d.]+),(-?[\d.]+)$/.exec(text) ?? [];
  return lat && lon ? metres(lat, lon) : null;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function metres(lat: string, lon: string): { x: number; z: number } | null {
  const [x, z] = project(Number(lon), Number(lat));
  return isInModel(x, z) ? { x, z } : null;
}

/** The part of the region that has been built. */
export const isInModel = (x: number, z: number): boolean => x > -15_500 && x < 14_000 && z > -26_500 && z < 20_500;
