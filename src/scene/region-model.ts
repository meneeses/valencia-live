import earcut from 'earcut';
import { drape } from './drape.ts';
import { FLAT, GABLED, GROUND_LAYERS, HIPPED, isWater, LAND, MELTED, ROAD_WIDTHS, SHED } from './format.ts';

/** Coordinates are half metres from the middle of the piece, so that 16 bits are enough. */
export const METRES_PER_UNIT = 0.5;

export interface Surface {
  positions: Int16Array | Float32Array;
  /** Per vertex: which layer of src/scene/format.ts it belongs to. */
  kinds: Uint8Array;
  indices: Uint32Array;
}

export interface Roads {
  positions: Float32Array;
  /** Per vertex: road kind, side of the strip (-1 or 1), metres along it. */
  strip: Float32Array;
  indices: Uint32Array;
}

/** Ground cut along the folds of the hills. Same meaning as above, plus height and direction. */
export interface OnSlopes {
  land: Surface & { normals: Float32Array } | null;
  water: Surface & { normals: Float32Array } | null;
  roads: Roads & { normals: Float32Array } | null;
}

export interface Buildings {
  positions: Int16Array;
  /** Per vertex: a random byte per building, 255 on the roof line or 0 at the foot, height in metres, kind of roof. */
  traits: Uint8Array;
  /** Metres along the outline, for whatever is drawn on the walls. */
  runs: Float32Array;
  indices: Uint32Array;
}

/** Geometry ready for the GPU, built off the main thread. */
export interface Piece {
  /** Middle of the piece, in metres. */
  x: number;
  z: number;
  land: Surface;
  water: Surface;
  roads: Roads;
  /** The part of all three that lies on a hill. */
  slopes: OnSlopes;
}

/** A square of the region in full detail. */
export interface ChunkModel extends Piece {
  key: string;
  buildings: Buildings;
  /** x, z, kind triplets. Kind is group * 4 + height class; see scripts/region-build.mjs. */
  trees: Float32Array;
}

export interface HeightGrid {
  minX: number;
  minZ: number;
  step: number;
  columns: number;
  rows: number;
  values: Float32Array;
}

export interface ChunkEntry {
  key: string;
  /** Position in the grid of chunks. */
  column: number;
  row: number;
  kilobytes: number;
}

/** The whole region in outline, and the list of what can be loaded in detail. */
export interface BaseModel extends Piece {
  build: string;
  chunkMetres: number;
  chunks: ChunkEntry[];
  /** Melted blocks, one set per chunk, to be hidden when the detail arrives. */
  blocks: (Buildings & { key: string; x: number; z: number })[];
  hills: { near: HeightGrid; far: HeightGrid };
}

interface Header {
  version: number;
  x?: number;
  z?: number;
  build?: string;
  chunkMetres?: number;
  chunks?: [number, number, number][];
  near?: Omit<HeightGrid, 'values'>;
  far?: Omit<HeightGrid, 'values'>;
}

const VERSION = 2;

function open(buffer: ArrayBuffer): { header: Header; read: Reader } {
  const headerLength = new DataView(buffer).getUint32(0, true);
  const header: Header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)));
  if (header.version !== VERSION) throw new Error(`Unknown region model version ${header.version}`);
  return { header, read: createReader(new Uint8Array(buffer, 4 + headerLength)) };
}

export function parseChunk(buffer: ArrayBuffer, chunkMetres: number, hills: HeightGrid | null): ChunkModel {
  const { header, read } = open(buffer);
  const x = (header.x! + 0.5) * chunkMetres;
  const z = (header.z! + 0.5) * chunkMetres;
  const half = chunkMetres / 2;
  // An opaque square first: it covers the simplified ground of the base.
  const { land, water } = readGround(read, x, z, [-half, -half, half, -half, half, half, -half, half]);
  const roads = readRoads(read, x, z);
  const buildings = new BuildingWriter(x, z);
  read.polygons(3, (rings, [height, roof, hill]) => buildings.add(rings, height!, roof!, hill!));
  const slopes = onSlopes({ x, z, land, water, roads }, hills);
  return { key: `${header.x}_${header.z}`, x, z, land, water, roads, slopes, buildings: buildings.finish(), trees: Float32Array.from(read.points()) };
}

export function parseBase(buffer: ArrayBuffer): BaseModel {
  const { header, read } = open(buffer);
  const chunkMetres = header.chunkMetres!;
  const { land, water } = readGround(read, 0, 0, null);
  const roads = readRoads(read, 0, 0);
  const cells = new Map<string, { x: number; z: number; writer: BuildingWriter }>();
  read.polygons(3, (rings, [height, , hill]) => {
    const column = Math.floor((rings[0]![0]! * METRES_PER_UNIT) / chunkMetres);
    const row = Math.floor((rings[0]![1]! * METRES_PER_UNIT) / chunkMetres);
    const key = `${column}_${row}`;
    let cell = cells.get(key);
    if (!cell) {
      const [x, z] = [(column + 0.5) * chunkMetres, (row + 0.5) * chunkMetres];
      cells.set(key, (cell = { x, z, writer: new BuildingWriter(x, z) }));
    }
    cell.writer.add(rings, height!, MELTED, hill!);
  });
  read.points();
  const grid = (shape: Omit<HeightGrid, 'values'>): HeightGrid => ({ ...shape, values: Float32Array.from(read.grid()) });
  const near = grid(header.near!);
  return {
    x: 0,
    z: 0,
    land,
    water,
    roads,
    slopes: onSlopes({ x: 0, z: 0, land: withoutScrub(land), water, roads }, near),
    build: header.build!,
    chunkMetres,
    chunks: header.chunks!.map(([column, row, kilobytes]) => ({ key: `${column}_${row}`, column, row, kilobytes })),
    blocks: [...cells].map(([key, { x, z, writer }]) => ({ key, x, z, ...writer.finish() })),
    hills: { near, far: grid(header.far!) },
  };
}

/** Wild ground is what the hills look like already: laying it over them again would be half of all triangles. */
function withoutScrub(land: Surface): Surface {
  const wild = GROUND_LAYERS.indexOf('wild');
  return { ...land, indices: land.indices.filter((_, i) => land.kinds[land.indices[i]!] !== wild) };
}

function onSlopes({ x, z, land, water, roads }: Omit<Piece, 'slopes'>, hills: HeightGrid | null): OnSlopes {
  const surface = ({ positions, kinds, indices }: Surface) => {
    const draped = hills && drape({ positions, values: kinds, valuesPerVertex: 1, indices }, hills, { x, z }, METRES_PER_UNIT);
    return draped && { positions: draped.positions, normals: draped.normals, kinds: Uint8Array.from(draped.values, Math.round), indices: draped.indices };
  };
  const strips = hills && drape({ positions: roads.positions, values: roads.strip, valuesPerVertex: 3, indices: roads.indices }, hills, { x, z }, METRES_PER_UNIT);
  return {
    land: surface(land),
    water: surface(water),
    roads: strips && { positions: strips.positions, normals: strips.normals, strip: strips.values, indices: strips.indices },
  };
}

function readGround(read: Reader, x: number, z: number, square: number[] | null): { land: Surface; water: Surface } {
  const wide = square === null;
  const surfaces = [0, 1].map(() => ({ positions: [] as number[], kinds: [] as number[], indices: [] as number[] }));
  const add = (surface: (typeof surfaces)[number], kind: number, flat: number[], holes: number[]) => {
    const base = surface.kinds.length;
    for (let i = 0; i < flat.length; i += 2) {
      surface.positions.push(flat[i]!, 0, flat[i + 1]!);
      surface.kinds.push(kind);
    }
    for (const index of earcut(flat, holes)) surface.indices.push(base + index);
  };
  if (square) add(surfaces[0]!, LAND, square.map((metres) => metres / METRES_PER_UNIT), []);
  GROUND_LAYERS.forEach((name, kind) => {
    read.polygons(0, (rings) => {
      const { flat, holes } = flatten(rings);
      add(surfaces[isWater(name) ? 1 : 0]!, kind, shifted(flat, x, z), holes);
    });
  });
  const [land, water] = surfaces.map(({ positions, kinds, indices }) => ({
    positions: wide ? Float32Array.from(positions) : Int16Array.from(positions),
    kinds: Uint8Array.from(kinds),
    indices: Uint32Array.from(indices),
  }));
  return { land: land!, water: water! };
}

/** From half metres of the whole region to half metres from the middle of a piece. */
const shifted = (flat: number[], x: number, z: number) => flat.map((value, i) => value - (i % 2 ? z : x) / METRES_PER_UNIT);

function readRoads(read: Reader, x: number, z: number): Roads {
  const positions: number[] = [];
  const strip: number[] = [];
  const indices: number[] = [];
  read.lines((kind, line) => {
    const metres = shifted(line, x, z).map((value) => value * METRES_PER_UNIT);
    let along = 0;
    let vertex = 0;
    pushRibbon(
      metres,
      ROAD_WIDTHS[kind]! / 2,
      (px, pz, side) => {
        const point = vertex++ >> 1;
        if (side > 0 && point) along += Math.hypot(metres[point * 2]! - metres[point * 2 - 2]!, metres[point * 2 + 1]! - metres[point * 2 - 1]!);
        positions.push(px / METRES_PER_UNIT, 0, pz / METRES_PER_UNIT);
        strip.push(kind, side, along);
      },
      indices,
      positions.length / 3,
    );
  });
  return { positions: Float32Array.from(positions), strip: Float32Array.from(strip), indices: Uint32Array.from(indices) };
}

/** Slopes of tiled roofs and of industrial sheds. */
const TILE_PITCH = 0.42;
const SHED_PITCH = 0.14;
/** Flat roofs lie this far below the top of their walls, which leaves a parapet. */
const PARAPET = 2;

class BuildingWriter {
  readonly #x: number;
  readonly #z: number;
  readonly #positions: number[] = [];
  readonly #traits: number[] = [];
  readonly #runs: number[] = [];
  readonly #indices: number[] = [];
  #serial = 0;

  constructor(x: number, z: number) {
    this.#x = x;
    this.#z = z;
    this.#serial = Math.abs(x * 31 + z * 17) & 0xffff;
  }

  /** `height` in half metres, `hill` in metres above the plain. */
  add(rings: number[][], height: number, roof: number, hill: number): void {
    this.#serial = (this.#serial * 1_103_515_245 + 12_345) & 0x7fffffff;
    const seed = (this.#serial >> 16) & 255;
    const { flat, holes } = flatten(rings);
    const points = shifted(flat, this.#x, this.#z);
    // On a slope the downhill side would hang in the air, so the walls start lower.
    const foot = hill > 0 ? (hill - 4) * 2 : 0;
    const top = hill * 2 + height;
    const metresHigh = Math.min(255, Math.round((top - foot) / 2));
    const corners = points.length / 2;
    const vertex = (x: number, y: number, z: number, level: number, run = 0) => {
      this.#runs.push(run);
      this.#positions.push(x, y, z);
      this.#traits.push(seed, level, metresHigh, roof);
      return this.#positions.length / 3 - 1;
    };

    const base = this.#positions.length / 3;
    const { runs, closings } = measureWalls(points, rings);
    const post = (i: number, run: number) => {
      vertex(points[i * 2]!, foot, points[i * 2 + 1]!, 0, run);
      vertex(points[i * 2]!, top, points[i * 2 + 1]!, 255, run);
    };
    runs.forEach((run, i) => post(i, run));
    // The first corner again, for the wall that closes each ring.
    closings.forEach(({ corner, run }) => post(corner, run));
    let start = 0;
    let firstOutward = true;
    for (const [r, ring] of rings.entries()) {
      const count = ring.length / 2;
      const outward = signedArea(ring) > 0 === (start === 0);
      if (start === 0) firstOutward = outward;
      for (let i = 0; i < count; i++) {
        const a = base + (start + i) * 2;
        const b = base + (i + 1 === count ? corners + r : start + i + 1) * 2;
        if (outward) this.#indices.push(a, a + 1, b, b, a + 1, b + 1);
        else this.#indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
      start += count;
    }

    const isRectangle = corners === 4 && holes.length === 0;
    if (isRectangle && (roof === HIPPED || roof === GABLED || roof === SHED)) {
      this.#ridge(points, base, top, roof, firstOutward, vertex);
      return;
    }
    const level = roof === FLAT && height > 10 ? top - PARAPET : top;
    const roofBase = level === top ? null : this.#positions.length / 3;
    if (roofBase !== null) for (let i = 0; i < corners; i++) vertex(points[i * 2]!, level, points[i * 2 + 1]!, 255);
    const triangles = earcut(flat, holes);
    const at = (i: number) => (roofBase === null ? base + i * 2 + 1 : roofBase + i);
    for (let i = 0; i < triangles.length; i += 3) this.#indices.push(at(triangles[i]!), at(triangles[i + 2]!), at(triangles[i + 1]!));
    if (roof === FLAT && height > 24 && triangles.length) this.#hut(points, triangles, level, seed, vertex);
  }

  /** Two slopes along the first side of a rectangle; hipped roofs slope at the ends too. */
  #ridge(points: number[], base: number, top: number, roof: number, outward: boolean, vertex: (x: number, y: number, z: number, level: number) => number): void {
    const [ax, az, bx, bz, cx, cz, dx, dz] = points as [number, number, number, number, number, number, number, number];
    const depth = Math.hypot(cx - bx, cz - bz);
    const length = Math.hypot(bx - ax, bz - az);
    const rise = top + (depth / 2) * (roof === SHED ? SHED_PITCH : TILE_PITCH);
    const inset = roof === HIPPED ? Math.min(0.42, depth / 2 / length) : 0;
    const middle = (x1: number, x2: number, y1: number, y2: number, t: number) => (x1 + x2) / 2 + ((y1 + y2) / 2 - (x1 + x2) / 2) * t;
    const start = vertex(middle(ax, dx, bx, cx, inset), rise, middle(az, dz, bz, cz, inset), 255);
    const end = vertex(middle(ax, dx, bx, cx, 1 - inset), rise, middle(az, dz, bz, cz, 1 - inset), 255);
    const [a, b, c, d] = [1, 3, 5, 7].map((i) => base + i) as [number, number, number, number];
    const faces = [[a, start, end], [a, end, b], [c, end, start], [c, start, d], [b, end, c], [d, start, a]];
    for (const [i, j, k] of faces) this.#indices.push(...(outward ? [i!, j!, k!] : [i!, k!, j!]));
  }

  /** The stairwell that sticks out of every tall roof, in the middle of its largest triangle. */
  #hut(points: number[], triangles: ArrayLike<number>, level: number, seed: number, vertex: (x: number, y: number, z: number, level: number) => number): void {
    let best = { area: 0, x: 0, z: 0, dx: 1, dz: 0 };
    for (let i = 0; i < triangles.length; i += 3) {
      const [ax, az, bx, bz, cx, cz] = [0, 1, 2].flatMap((k) => [points[triangles[i + k]! * 2]!, points[triangles[i + k]! * 2 + 1]!]) as [number, number, number, number, number, number];
      const area = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
      const length = Math.hypot(bx - ax, bz - az) || 1;
      if (area > best.area) best = { area, x: (ax + bx + cx) / 3, z: (az + bz + cz) / 3, dx: (bx - ax) / length, dz: (bz - az) / length };
    }
    // Four square half metres make a square metre: nothing smaller than 60 of them gets one.
    if (best.area < 240) return;
    const size = 4 + (seed % 4);
    const high = level + 5 + (seed % 3);
    const base = this.#positions.length / 3;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const x = best.x + (best.dx * u - best.dz * v * 1.3) * size;
      const z = best.z + (best.dz * u + best.dx * v * 1.3) * size;
      vertex(x, level, z, 255);
      vertex(x, high, z, 255);
    }
    for (let i = 0; i < 4; i++) {
      const a = base + i * 2;
      const b = base + ((i + 1) % 4) * 2;
      this.#indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
    this.#indices.push(base + 1, base + 5, base + 3, base + 1, base + 7, base + 5);
    this.#machines(best, level, seed, vertex);
  }

  /** What stands around the stairwell: air conditioning and water tanks, one to three boxes in a row. */
  #machines(at: { area: number; x: number; z: number; dx: number; dz: number }, level: number, seed: number, vertex: (x: number, y: number, z: number, level: number) => number): void {
    if (at.area < 700) return;
    for (let n = 0; n <= seed % 3; n++) {
      const [along, aside] = [(n - 1) * 5, seed & 4 ? 13 : -13];
      const [x, z] = [at.x + at.dx * along - at.dz * aside, at.z + at.dz * along + at.dx * aside];
      const base = this.#positions.length / 3;
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const [px, pz] = [x + (at.dx * u - at.dz * v) * 1.6, z + (at.dz * u + at.dx * v) * 1.6];
        vertex(px, level, pz, 255);
        vertex(px, level + 3 + (seed & 1), pz, 255);
      }
      for (let i = 0; i < 4; i++) {
        const [a, b] = [base + i * 2, base + ((i + 1) % 4) * 2];
        this.#indices.push(a, a + 1, b, b, a + 1, b + 1);
      }
      this.#indices.push(base + 1, base + 5, base + 3, base + 1, base + 7, base + 5);
    }
  }

  finish(): Buildings {
    return { positions: Int16Array.from(this.#positions), traits: Uint8Array.from(this.#traits), runs: Float32Array.from(this.#runs), indices: Uint32Array.from(this.#indices) };
  }
}

/**
 * How far along the outline every corner is, in metres. The facades are laid out along this:
 * worked out in the shader from world positions, it would shiver by whole windows.
 */
function measureWalls(points: ArrayLike<number>, rings: readonly number[][]): { runs: number[]; closings: { corner: number; run: number }[] } {
  const runs: number[] = [];
  const closings: { corner: number; run: number }[] = [];
  let corner = 0;
  for (const { length } of rings) {
    const count = length / 2;
    let run = 0;
    for (let i = 0; i < count; i++) {
      runs.push(run);
      const [a, b] = [(corner + i) * 2, (corner + ((i + 1) % count)) * 2];
      run += Math.hypot(points[b]! - points[a]!, points[b + 1]! - points[a + 1]!) * METRES_PER_UNIT;
    }
    closings.push({ corner, run });
    corner += count;
  }
  return { runs, closings };
}

/** Turns a line into a strip with mitred joints. `emit` receives left and right in turn. */
export function pushRibbon(
  line: ArrayLike<number>,
  halfWidth: number,
  emit: (x: number, z: number, side: number, normalX: number, normalZ: number) => void,
  indices: number[],
  base: number,
): void {
  const count = line.length / 2;
  for (let i = 0; i < count; i++) {
    const before = Math.max(0, i - 1);
    const after = Math.min(count - 1, i + 1);
    const [inX, inZ] = direction(line, before, i === 0 ? 1 : i);
    const [outX, outZ] = direction(line, i === count - 1 ? i - 1 : i, after);
    let nx = -(inZ + outZ);
    let nz = inX + outX;
    const length = Math.hypot(nx, nz) || 1;
    nx /= length;
    nz /= length;
    // Sharp corners would throw the mitre far away; twice the width is enough.
    const stretch = Math.min(2, 1 / Math.max(0.3, Math.abs(nx * -inZ + nz * inX)));
    const [x, z] = [line[i * 2]!, line[i * 2 + 1]!];
    emit(x + nx * halfWidth * stretch, z + nz * halfWidth * stretch, 1, nx * stretch, nz * stretch);
    emit(x - nx * halfWidth * stretch, z - nz * halfWidth * stretch, -1, nx * stretch, nz * stretch);
    if (i > 0) {
      const v = base + i * 2;
      indices.push(v - 2, v - 1, v, v, v - 1, v + 1);
    }
  }
}

function direction(line: ArrayLike<number>, from: number, to: number): [number, number] {
  const dx = line[to * 2]! - line[from * 2]!;
  const dz = line[to * 2 + 1]! - line[from * 2 + 1]!;
  const length = Math.hypot(dx, dz) || 1;
  return [dx / length, dz / length];
}

function flatten(rings: number[][]): { flat: number[]; holes: number[] } {
  const holes: number[] = [];
  const flat = [...rings[0]!];
  for (const ring of rings.slice(1)) {
    holes.push(flat.length / 2);
    flat.push(...ring);
  }
  return { flat, holes };
}

function signedArea(ring: number[]): number {
  let area = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    area += ring[j]! * ring[i + 1]! - ring[i]! * ring[j + 1]!;
  }
  return area;
}

type Reader = ReturnType<typeof createReader>;

/** Undoes the delta + zigzag + varint packing of scripts/lib/pack.mjs. */
function createReader(bytes: Uint8Array) {
  let cursor = 0;
  let x = 0;
  let z = 0;
  const unsigned = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = bytes[cursor++]!;
      value |= (byte & 127) << shift;
      if (byte < 128) return value >>> 0;
    }
  };
  const signed = () => {
    const value = unsigned();
    return value & 1 ? -(value + 1) / 2 : value / 2;
  };
  const ring = () => {
    const points: number[] = [];
    for (let n = unsigned(); n > 0; n--) points.push((x += signed()), (z += signed()));
    return points;
  };
  const times = <T>(count: number, each: () => T): T[] => Array.from({ length: count }, each);
  const list = (each: () => void) => {
    x = z = 0;
    for (let n = unsigned(); n > 0; n--) each();
  };
  return {
    polygons: (fieldCount: number, each: (rings: number[][], fields: number[]) => void) =>
      list(() => {
        const fields = times(fieldCount, unsigned);
        each(times(unsigned(), ring), fields);
      }),
    lines: (each: (kind: number, line: number[]) => void) => list(() => each(unsigned(), ring())),
    /** x and z in metres, then the kind. */
    points(): number[] {
      const points: number[] = [];
      list(() => {
        const kind = unsigned();
        points.push((x += signed()) * METRES_PER_UNIT, (z += signed()) * METRES_PER_UNIT, kind);
      });
      return points;
    },
    grid(): number[] {
      let value = 0;
      return times(unsigned(), () => (value += signed()));
    },
  };
}
