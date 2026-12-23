import type { ChunkEntry } from './region-model.ts';

export interface Eye {
  /** Where the camera is and what it looks at, on the ground. */
  eye: { x: number; z: number };
  target: { x: number; z: number };
  /** Metres between the two, height included. */
  distance: number;
}

/** From higher up than this, the outline of the region is all there is to see. */
export const DETAIL_BELOW = 13_000;

/**
 * Which chunks deserve their full detail, the most urgent first: those around what the camera
 * looks at, and those between it and the horizon, but never what lies behind it.
 */
export function chooseChunks(chunks: readonly ChunkEntry[], chunkMetres: number, { eye, target, distance }: Eye, limit: number): ChunkEntry[] {
  if (distance > DETAIL_BELOW) return [];
  const length = Math.hypot(target.x - eye.x, target.z - eye.z) || 1;
  const [aheadX, aheadZ] = [(target.x - eye.x) / length, (target.z - eye.z) / length];
  const reach = Math.min(6_000, 1_800 + distance * 0.9);
  const reachAhead = reach + Math.min(3_000, length * 0.6);

  return chunks
    .map((chunk) => {
      const x = (chunk.column + 0.5) * chunkMetres - target.x;
      const z = (chunk.row + 0.5) * chunkMetres - target.z;
      const ahead = x * aheadX + z * aheadZ;
      const aside = Math.abs(x * aheadZ - z * aheadX);
      // Something behind the camera, half a chunk of margin included.
      const behind = ahead < -length - chunkMetres * 0.7;
      const far = Math.hypot(ahead > 0 ? ahead * (reach / reachAhead) : ahead, aside);
      return { chunk, far: behind ? Infinity : far };
    })
    .filter(({ far }) => far < reach)
    .sort((a, b) => a.far - b.far)
    .slice(0, limit)
    .map(({ chunk }) => chunk);
}

/** What to throw away: the farthest of what is loaded and no longer wanted, once there is too much. */
export function chooseEvictions(loaded: readonly string[], wanted: ReadonlySet<string>, keep: number, farness: (key: string) => number): string[] {
  const spare = loaded.filter((key) => !wanted.has(key)).sort((a, b) => farness(b) - farness(a));
  return spare.slice(0, Math.max(0, loaded.length - keep));
}
