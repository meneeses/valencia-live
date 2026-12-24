import type { Spot } from './journey.ts';

/** One square of streets, as scripts/streets-build.mjs writes it: differences from the number before. */
export interface StreetSquare {
  names: string[];
  nodes: number[];
  edges: number[];
}

export interface StreetIndex {
  squares: string[];
  /** Where to go in, by the name of the station: x, z, x, z... */
  doors: Record<string, number[]>;
}

export const SQUARE_METRES = 4_000;

/** The squares that touch a box, by the names of their files. */
export function squaresIn(index: StreetIndex, box: { left: number; right: number; top: number; bottom: number }): string[] {
  return index.squares.filter((key) => {
    const [x, z] = key.split('_').map((n) => Number(n) * SQUARE_METRES) as [number, number];
    // A street belongs to the square where it begins, so a little of it is in the next one.
    return x <= box.right + 150 && x + SQUARE_METRES >= box.left - 150 && z <= box.bottom + 150 && z + SQUARE_METRES >= box.top - 150;
  });
}

export type Pace = 'walk' | 'bike';
/** What a metre feels like on a street, on a way for pedestrians, on a bike lane and on a big road. */
const EFFORT: Record<Pace, readonly number[]> = {
  walk: [1, 1, 1.15, 1.05],
  bike: [1.15, 1.7, 1, 1.45],
};
/** Doors, parks and squares are not on a street, but near one. */
const TO_STREET_METRES = 220;
const CELL = 60;

interface Edge {
  a: number;
  b: number;
  kind: number;
  name: string | null;
  metres: number;
  /** The whole line, ends included: x, z, x, z... */
  points: number[];
}

interface Hold {
  edge: number;
  /** Metres from the beginning of the edge. */
  along: number;
  /** Metres between the place and the street. */
  off: number;
  x: number;
  z: number;
}

/** A stretch of a walk along one street. */
export interface Along {
  name: string | null;
  metres: number;
  /** Which way to turn into it, seen by who walks. Null for the first one. */
  turn: 'left' | 'right' | 'ahead' | null;
}

export interface Path {
  metres: number;
  points: number[];
  along: Along[];
}

/** The streets of the squares that have been loaded, as a web to walk or cycle on. */
export class Streets {
  readonly #x: number[] = [];
  readonly #z: number[] = [];
  readonly #links: number[][] = [];
  readonly #edges: Edge[] = [];
  readonly #cells = new Map<number, number[]>();

  constructor(squares: readonly StreetSquare[]) {
    const known = new Map<string, number>();
    for (const { names, nodes, edges } of squares) {
      const own: number[] = [];
      for (let i = 0, x = 0, z = 0; i < nodes.length; i += 2) {
        x += nodes[i]!;
        z += nodes[i + 1]!;
        const key = `${x} ${z}`;
        let node = known.get(key);
        if (node === undefined) {
          node = this.#x.push(x) - 1;
          this.#z.push(z);
          this.#links.push([]);
          known.set(key, node);
        }
        own.push(node);
      }
      for (let i = 0, from = 0; i < edges.length; ) {
        from += edges[i]!;
        const [a, b] = [own[from]!, own[from + edges[i + 1]!]!];
        const [kind, name, metres, count] = [edges[i + 2]!, edges[i + 3]!, edges[i + 4]!, edges[i + 5]!];
        i += 6;
        let [x, z] = [this.#x[a]!, this.#z[a]!];
        const points = [x, z];
        for (let k = 0; k < count; k++, i += 2) points.push((x += edges[i]!), (z += edges[i + 1]!));
        points.push(this.#x[b]!, this.#z[b]!);
        const id = this.#edges.push({ a, b, kind, name: name ? names[name - 1]! : null, metres, points }) - 1;
        this.#links[a]!.push(id);
        this.#links[b]!.push(id);
        this.#file(id, points);
      }
    }
  }

  #file(id: number, points: number[]): void {
    for (let i = 2; i < points.length; i += 2) {
      const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
      for (let x = Math.floor(Math.min(ax, bx) / CELL); x <= Math.floor(Math.max(ax, bx) / CELL); x++) {
        for (let z = Math.floor(Math.min(az, bz) / CELL); z <= Math.floor(Math.max(az, bz) / CELL); z++) {
          const key = x * 100_003 + z;
          const cell = this.#cells.get(key);
          if (!cell) this.#cells.set(key, [id]);
          else if (cell.at(-1) !== id) cell.push(id);
        }
      }
    }
  }

  /** The nearest point of a street, or null in the middle of nowhere. */
  #hold({ x, z }: Spot): Hold | null {
    let best: Hold | null = null;
    const [cx, cz] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    for (let ring = 0; ring <= Math.ceil(TO_STREET_METRES / CELL); ring++) {
      // Whatever is further out than this ring cannot be nearer than what has been found.
      if (best && best.off < (ring - 1) * CELL) break;
      for (let i = -ring; i <= ring; i++) {
        for (let j = -ring; j <= ring; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          for (const edge of this.#cells.get((cx + i) * 100_003 + cz + j) ?? []) {
            const held = holdOn(this.#edges[edge]!, edge, x, z);
            if (held.off <= TO_STREET_METRES && (!best || held.off < best.off)) best = held;
          }
        }
      }
    }
    return best;
  }

  /** Everywhere within so many metres of a place. The answer is asked for distances and ways. */
  from(spot: Spot, limit: number, pace: Pace = 'walk'): Reach {
    const start = this.#hold(spot);
    const cost = new Map<number, number>();
    const metres = new Map<number, number>();
    const via = new Map<number, number>();
    if (start) {
      const effort = EFFORT[pace];
      const heap = new Heap();
      const edge = this.#edges[start.edge]!;
      const open = (node: number, spent: number, walked: number, by: number) => {
        if (spent >= (cost.get(node) ?? Infinity)) return;
        cost.set(node, spent);
        metres.set(node, walked);
        via.set(node, by);
        heap.push(node, spent);
      };
      const first = effort[edge.kind]!;
      open(edge.a, start.off + start.along * first, start.off + start.along, -1);
      open(edge.b, start.off + (edge.metres - start.along) * first, start.off + edge.metres - start.along, -1);
      for (let next = heap.pop(); next; next = heap.pop()) {
        const [node, spent] = next;
        if (spent > cost.get(node)!) continue;
        if (metres.get(node)! > limit) continue;
        for (const id of this.#links[node]!) {
          const { a, b, kind, metres: long } = this.#edges[id]!;
          open(a === node ? b : a, spent + long * effort[kind]!, metres.get(node)! + long, id);
        }
      }
    }

    const finish = (to: Spot) => {
      const end = start && this.#hold(to);
      if (!start || !end) return null;
      const { a, b, metres: long } = this.#edges[end.edge]!;
      const ways: { node: number | null; far: number }[] = [
        { node: a, far: (metres.get(a) ?? Infinity) + end.along },
        { node: b, far: (metres.get(b) ?? Infinity) + long - end.along },
      ];
      if (end.edge === start.edge) ways.push({ node: null, far: start.off + Math.abs(end.along - start.along) });
      const best = ways.sort((p, q) => p.far - q.far)[0]!;
      return best.far === Infinity ? null : { end, node: best.node, metres: best.far + end.off };
    };

    return {
      metresTo: (to) => {
        const found = finish(to);
        return found && found.metres <= limit ? found.metres : null;
      },
      pathTo: (to) => {
        const found = finish(to);
        if (!start || !found) return null;
        const { end, node } = found;
        const parts: { edge: Edge; points: number[]; metres: number }[] = [];
        if (node === null) {
          const edge = this.#edges[start.edge]!;
          parts.push({ edge, points: cut(edge, start.along, end.along), metres: Math.abs(end.along - start.along) });
        } else {
          const last = this.#edges[end.edge]!;
          parts.push({ edge: last, points: cut(last, last.a === node ? 0 : last.metres, end.along), metres: last.a === node ? end.along : last.metres - end.along });
          let here = node;
          for (let id = via.get(here)!; id !== -1; id = via.get(here)!) {
            const edge = this.#edges[id]!;
            const forward = edge.b === here;
            parts.unshift({ edge, points: forward ? edge.points : reversed(edge.points), metres: edge.metres });
            here = forward ? edge.a : edge.b;
          }
          const first = this.#edges[start.edge]!;
          parts.unshift({ edge: first, points: cut(first, start.along, first.a === here ? 0 : first.metres), metres: first.a === here ? start.along : first.metres - start.along });
        }
        const points = [spot.x, spot.z];
        for (const part of parts) add(points, part.points);
        add(points, [to.x, to.z]);
        return { metres: found.metres, points, along: streetsOf(parts) };
      },
    };
  }
}

export interface Reach {
  /** Null when it is further than the limit, or nowhere near a street. */
  metresTo: (to: Spot) => number | null;
  pathTo: (to: Spot) => Path | null;
}

function holdOn({ points, metres }: Edge, edge: number, x: number, z: number): Hold {
  const best: Hold = { edge, along: 0, off: Infinity, x, z };
  let [run, total] = [0, 0];
  for (let i = 2; i < points.length; i += 2) {
    const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    const [dx, dz] = [bx - ax, bz - az];
    const long = Math.hypot(dx, dz);
    const t = long ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (long * long))) : 0;
    const off = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (off < best.off) Object.assign(best, { off, along: run + long * t, x: ax + dx * t, z: az + dz * t });
    run += long;
  }
  total = run;
  // The drawn line is a little shorter than the street, which has lost its smallest bends.
  if (total > 0) best.along = (best.along / total) * metres;
  return best;
}

/** The part of an edge between two distances along it, in that direction. */
function cut({ points, metres }: Edge, from: number, to: number): number[] {
  if (from > to) return reversed(cut({ points, metres } as Edge, to, from));
  const lengths = [0];
  for (let i = 2; i < points.length; i += 2) lengths.push(lengths.at(-1)! + Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!));
  const scale = lengths.at(-1)! / (metres || 1);
  const at = (distance: number): [number, number] => {
    const wanted = distance * scale;
    const i = Math.max(1, lengths.findIndex((run) => run >= wanted));
    const long = lengths[i]! - lengths[i - 1]! || 1;
    const t = Math.min(1, (wanted - lengths[i - 1]!) / long);
    return [points[i * 2 - 2]! + (points[i * 2]! - points[i * 2 - 2]!) * t, points[i * 2 - 1]! + (points[i * 2 + 1]! - points[i * 2 - 1]!) * t];
  };
  const out = at(from);
  const middle = lengths.flatMap((run, i) => (run > from * scale + 0.5 && run < to * scale - 0.5 ? [points[i * 2]!, points[i * 2 + 1]!] : []));
  return [...out, ...middle, ...at(to)];
}

function reversed(points: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = points.length - 2; i >= 0; i -= 2) out.push(points[i]!, points[i + 1]!);
  return out;
}

function add(to: number[], points: readonly number[]): void {
  for (let i = 0; i < points.length; i += 2) {
    const [x, z] = [points[i]!, points[i + 1]!];
    if (Math.hypot(x - to.at(-2)!, z - to.at(-1)!) > 0.5) to.push(x, z);
  }
}

/** Shorter than this a change of street is a crossing or a corner, and nobody needs to hear about it. */
const WORTH_SAYING_METRES = 35;

/** Joins the pieces into streets, as one would tell somebody the way. */
function streetsOf(parts: readonly { edge: Edge; points: number[]; metres: number }[]): Along[] {
  const list: { name: string | null; metres: number; points: number[] }[] = [];
  for (const { edge, points, metres } of parts) {
    if (metres < 0.5) continue;
    const last = list.at(-1);
    if (last && last.name === edge.name) (last.metres += metres), add(last.points, points);
    else list.push({ name: edge.name, metres, points: [...points] });
  }
  const told: typeof list = [];
  for (const one of list) {
    const last = told.at(-1);
    const small = one.metres < WORTH_SAYING_METRES || one.name === null;
    if (last && (last.name === one.name || small)) (last.metres += one.metres), add(last.points, one.points);
    // A few steps to the first street with a name belong to it.
    else if (last && last.metres < WORTH_SAYING_METRES) Object.assign(last, { name: one.name, metres: last.metres + one.metres, points: [...last.points, ...one.points] });
    else told.push(one);
  }
  return told.map(({ name, metres, points }, i) => ({ name, metres, turn: i === 0 ? null : turnBetween(told[i - 1]!.points, points) }));
}

function turnBetween(before: readonly number[], after: readonly number[]): 'left' | 'right' | 'ahead' {
  const [inX, inZ] = heading(reversed(before)).map((n) => -n) as [number, number];
  const [outX, outZ] = heading(after);
  const angle = (Math.atan2(inX * outZ - inZ * outX, inX * outX + inZ * outZ) * 180) / Math.PI;
  // z points south, so a positive turn is to the right.
  return Math.abs(angle) < 35 ? 'ahead' : angle > 0 ? 'right' : 'left';
}

/** Where a line goes in its first metres. */
function heading(points: readonly number[]): [number, number] {
  const [x, z] = [points[0]!, points[1]!];
  let i = 2;
  while (i < points.length - 2 && Math.hypot(points[i]! - x, points[i + 1]! - z) < 15) i += 2;
  return [(points[i] ?? x) - x, (points[i + 1] ?? z) - z];
}

/** The smallest first. */
class Heap {
  readonly #items: [node: number, cost: number][] = [];

  push(node: number, cost: number): void {
    const items = this.#items;
    let i = items.push([node, cost]) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (items[up]![1] <= items[i]![1]) break;
      [items[up], items[i]] = [items[i]!, items[up]!];
      i = up;
    }
  }

  pop(): [node: number, cost: number] | undefined {
    const items = this.#items;
    const top = items[0];
    const last = items.pop();
    if (items.length && last) {
      items[0] = last;
      for (let i = 0; ; ) {
        const [left, right] = [i * 2 + 1, i * 2 + 2];
        let least = i;
        if (left < items.length && items[left]![1] < items[least]![1]) least = left;
        if (right < items.length && items[right]![1] < items[least]![1]) least = right;
        if (least === i) break;
        [items[least], items[i]] = [items[i]!, items[least]!];
        i = least;
      }
    }
    return top;
  }
}
