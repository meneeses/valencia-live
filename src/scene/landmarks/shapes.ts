import { BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, Group, Vector3 } from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/** What a surface is made of: its colour, how it glows at night, and the pattern drawn on it. */
export interface Finish {
  color: string;
  glow: string;
  strength: number;
  pattern: 'plain' | 'glass' | 'ashlar' | 'mosaic' | 'ribbed';
}

export const PATTERNS: Finish['pattern'][] = ['plain', 'glass', 'ashlar', 'mosaic', 'ribbed'];

export const FINISH = {
  white: { color: '#fbf8f0', glow: '#bfd0ff', strength: 0.34, pattern: 'plain' },
  glass: { color: '#6d97ab', glow: '#ffb860', strength: 0.6, pattern: 'glass' },
  blue: { color: '#24519f', glow: '#2450c8', strength: 0.5, pattern: 'mosaic' },
  dome: { color: '#2b62b8', glow: '#2450c8', strength: 0.35, pattern: 'mosaic' },
  stone: { color: '#d8c8ac', glow: '#ffa852', strength: 0.5, pattern: 'ashlar' },
  ruin: { color: '#c6b394', glow: '#ff9c48', strength: 0.55, pattern: 'ashlar' },
  brick: { color: '#c98a5e', glow: '#ffa050', strength: 0.35, pattern: 'plain' },
  roof: { color: '#b9b4a8', glow: '#ffd9a0', strength: 0.18, pattern: 'ribbed' },
  tile: { color: '#b8623c', glow: '#ff9040', strength: 0.08, pattern: 'ribbed' },
  seatsOrange: { color: '#e8762a', glow: '#ff9040', strength: 0.1, pattern: 'ribbed' },
  seatsWhite: { color: '#efe9dd', glow: '#ffffff', strength: 0.1, pattern: 'ribbed' },
  concrete: { color: '#d8d2c6', glow: '#ff9a50', strength: 0.25, pattern: 'ribbed' },
  sand: { color: '#e2c08a', glow: '#ffd090', strength: 0.3, pattern: 'plain' },
  grassLight: { color: '#8db56a', glow: '#d8ffd0', strength: 0.25, pattern: 'plain' },
  grassDark: { color: '#7ba55b', glow: '#d8ffd0', strength: 0.22, pattern: 'plain' },
} satisfies Record<string, Finish>;

export type FinishName = keyof typeof FINISH;

/** Collects pieces of different finishes and turns them into one mesh's worth of geometry. */
export class Builder {
  readonly #pieces: BufferGeometry[] = [];

  /** Turned by `axis` degrees from east towards south, then set down at x, y, z. */
  add(finish: FinishName, geometry: BufferGeometry, x = 0, z = 0, axis = 0, y = 0): this {
    // Round where it curves, sharp where it is cut.
    const piece = toCreasedNormals(bare(geometry), 0.62).rotateY(-rad(axis)).translate(x, y, z);
    const { color, glow, strength, pattern } = FINISH[finish] as Finish;
    const paint = new Color(color);
    const lamp = new Color(glow).multiplyScalar(strength);
    const count = piece.getAttribute('position').count;
    fill(piece, 'paint', count, [paint.r, paint.g, paint.b, PATTERNS.indexOf(pattern)]);
    fill(piece, 'lamp', count, [lamp.r, lamp.g, lamp.b]);
    this.#pieces.push(piece);
    return this;
  }

  finish(): BufferGeometry {
    const merged = mergeGeometries(this.#pieces);
    for (const piece of this.#pieces) piece.dispose();
    return merged;
  }
}

function fill(geometry: BufferGeometry, name: string, count: number, value: number[]): void {
  const array = new Float32Array(count * value.length);
  for (let i = 0; i < count; i++) array.set(value, i * value.length);
  geometry.setAttribute(name, new BufferAttribute(array, value.length));
}

export const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** A box that stands on the ground. */
export const block = (length: number, height: number, width: number): BufferGeometry => new BoxGeometry(length, height, width).translate(0, height / 2, 0);

/** A round or many-sided tower that stands on the ground. */
export const tower = (radius: number, height: number, sides: number, top = radius): BufferGeometry =>
  new CylinderGeometry(top, radius, height, sides).translate(0, height / 2, 0);

/** Merlons around the top of a tower. */
export function crown(radius: number, count: number, size: number): BufferGeometry {
  return mergeGeometries(
    Array.from({ length: count }, (_, i) => bare(block(size, size * 1.5, size * 0.8)).translate(0, 0, radius).rotateY((i / count) * Math.PI * 2)),
  );
}

export function beam(from: Vector3, to: Vector3, thickness: number, depth = thickness): BufferGeometry {
  const holder = new Group();
  holder.position.copy(from).lerp(to, 0.5);
  holder.lookAt(to);
  holder.updateMatrix();
  return new BoxGeometry(thickness, depth, from.distanceTo(to)).applyMatrix4(holder.matrix);
}

export function surface(columns: number, rows: number, at: (u: number, v: number) => [number, number, number]): BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= columns; i++) {
    for (let j = 0; j <= rows; j++) {
      positions.push(...at(i / columns, j / rows));
      if (i === columns || j === rows) continue;
      const a = i * (rows + 1) + j;
      const b = a + rows + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3)).setIndex(indices);
}

/** Half an almond: pointed at both ends, open below. `from` and `to` cut a strip out of it. */
export function shell({ length, width, height, from = 0, to = 1 }: { length: number; width: number; height: number; from?: number; to?: number }): BufferGeometry {
  return surface(64, 28, (u, v) => {
    const along = u * 2 - 1;
    const angle = Math.PI * (from + (to - from) * v);
    const taper = (1 - along ** 2) ** 0.75;
    return [(along * length) / 2, Math.sin(angle) * height * taper ** 0.8, (Math.cos(angle) * width * taper) / 2];
  });
}

/** A thin arch across, on the ground at both ends. */
export function arch(span: number, height: number, thickness: number, steps = 9): BufferGeometry {
  const point = (t: number) => new Vector3(0, Math.sin(Math.PI * t) * height, (t - 0.5) * span);
  return mergeGeometries(Array.from({ length: steps }, (_, i) => bare(beam(point(i / steps), point((i + 1) / steps), thickness))));
}

/** A barrel roof along x. */
export const vault = (length: number, span: number, height: number, foot = 0): BufferGeometry =>
  surface(1, 12, (u, v) => [(u - 0.5) * length, foot + Math.sin(Math.PI * v) ** 0.8 * (height - foot), (v - 0.5) * span]);

/** A roof with two slopes along x, closed at the ends. */
export function gable(length: number, span: number, low: number, high: number): BufferGeometry {
  const [l, s] = [length / 2, span / 2];
  const corners = { a: [-l, low, -s], b: [l, low, -s], c: [l, low, s], d: [-l, low, s], e: [-l, high, 0], f: [l, high, 0] };
  const { a, b, c, d, e, f } = corners;
  const faces = [a, e, f, a, f, b, d, c, f, d, f, e, a, d, e, b, f, c];
  return new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from(faces.flat()), 3));
}

/** Only positions, no index: what flat shading needs, and what lets the pieces be merged. */
export function bare(geometry: BufferGeometry): BufferGeometry {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(plain.attributes)) if (name !== 'position') plain.deleteAttribute(name);
  return plain;
}
