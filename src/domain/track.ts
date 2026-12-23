/** Where a line runs. Distances are metres from its first point; `points` is a flat x, z list. */
export interface Track {
  line: string;
  /** Buses go round: the end of the line is its beginning. */
  loop?: boolean;
  points: number[];
  /** Id, name and distance along the line. */
  stops: [id: string, name: string, at: number][];
}

export interface OnTrack {
  x: number;
  z: number;
  /** Unit vector in the direction of travel. */
  dx: number;
  dz: number;
}

export interface Snap {
  at: number;
  /** Metres between the point and the line. */
  off: number;
}

const lengths = new WeakMap<Track, number[]>();

function runningLength(track: Track): number[] {
  let list = lengths.get(track);
  if (!list) {
    list = [0];
    const { points } = track;
    for (let i = 2; i < points.length; i += 2) {
      list.push(list.at(-1)! + Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!));
    }
    lengths.set(track, list);
  }
  return list;
}

export const lengthOf = (track: Track): number => runningLength(track).at(-1)!;

/** The place at a distance along the line. Past the ends it stays at the end, or goes round. */
export function pointOn(track: Track, distance: number): OnTrack {
  const run = runningLength(track);
  const total = run.at(-1)!;
  const at = track.loop ? ((distance % total) + total) % total : Math.min(total, Math.max(0, distance));
  let low = 1;
  let high = run.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (run[middle]! < at) low = middle + 1;
    else high = middle;
  }
  const { points } = track;
  const [ax, az, bx, bz] = [points[low * 2 - 2]!, points[low * 2 - 1]!, points[low * 2]!, points[low * 2 + 1]!];
  const span = run[low]! - run[low - 1]! || 1;
  const t = (at - run[low - 1]!) / span;
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / span, dz: (bz - az) / span };
}

/**
 * Every place where the line passes near a point, best first. Often there are two: a bus loop
 * uses both sides of the same street, once on the way out and once on the way back.
 */
export function snap(track: Track, x: number, z: number, within: number): Snap[] {
  const run = runningLength(track);
  const { points } = track;
  const found: Snap[] = [];
  let current: Snap | null = null;
  for (let i = 1; i < run.length; i++) {
    const [ax, az, bx, bz] = [points[i * 2 - 2]!, points[i * 2 - 1]!, points[i * 2]!, points[i * 2 + 1]!];
    const [dx, dz] = [bx - ax, bz - az];
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    const off = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (off > within) {
      current = null;
      continue;
    }
    const at = run[i - 1]! + (run[i]! - run[i - 1]!) * t;
    // One pass along the point counts once, at its closest.
    if (!current) found.push((current = { at, off }));
    else if (off < current.off) Object.assign(current, { at, off });
  }
  return found.sort((a, b) => a.off - b.off);
}

/** How far ahead `to` is from `from`. Negative when it lies behind, on a line that does not go round. */
export function ahead(track: Track, from: number, to: number): number {
  if (!track.loop) return to - from;
  const total = lengthOf(track);
  const forward = (((to - from) % total) + total) % total;
  // Just behind on a loop is a small step back, not a whole lap.
  return forward > total - 250 ? forward - total : forward;
}

/** The first stop after a distance along the line. */
export function nextStop(track: Track, at: number): { id: string; name: string; at: number } | null {
  const next = track.stops.find(([, , distance]) => distance > at + 1) ?? (track.loop ? track.stops[0] : undefined);
  return next ? { id: next[0], name: next[1], at: next[2] } : null;
}

