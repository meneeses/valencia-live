import earcut from 'earcut';

/** Geometry ready for the GPU, built off the main thread from public/city.bin.gz. */
export interface CityModel {
  /** Flat polygons per ground layer, in drawing order. */
  ground: { name: string; positions: Float32Array; indices: Uint32Array }[];
  roads: { positions: Float32Array; indices: Uint32Array };
  /** Buildings in square cells, so that the cells behind the camera are not drawn. */
  buildings: BuildingChunk[];
  /** x, z, kind triplets. Kind is group * 4 + height class; see scripts/city-build.mjs. */
  trees: Float32Array;
}

export interface BuildingChunk {
  /** Half metres, so that 16 bits are enough. */
  positions: Int16Array;
  /** Per vertex: a random byte per building, 255 on the roof line or 0 at the foot, height in metres. */
  traits: Uint8Array;
  indices: Uint32Array;
}

interface Header {
  version: number;
  unitsPerMetre: number;
  layers: string[];
  roadWidths: number[];
}

const CELL_UNITS = 2_800;

export function parseCity(buffer: ArrayBuffer): CityModel {
  const headerLength = new DataView(buffer).getUint32(0, true);
  const header: Header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)));
  if (header.version !== 1) throw new Error(`Unknown city model version ${header.version}`);
  const read = createReader(new Uint8Array(buffer, 4 + headerLength));
  const metres = 1 / header.unitsPerMetre;

  const ground = header.layers.map((name) => {
    const positions: number[] = [];
    const indices: number[] = [];
    read.polygons((rings) => {
      const { flat, holes } = flatten(rings);
      const base = positions.length / 3;
      for (let i = 0; i < flat.length; i += 2) positions.push(flat[i]! * metres, 0, flat[i + 1]! * metres);
      for (const index of earcut(flat, holes)) indices.push(base + index);
    });
    return { name, positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
  });

  const buildings = readBuildings(read);
  const roads = readRoads(read, header.roadWidths, metres);
  const trees = Float32Array.from(read.trees(metres));
  return { ground, roads, buildings, trees };
}

function readBuildings(read: Reader): BuildingChunk[] {
  const cells = new Map<string, { positions: number[]; traits: number[]; indices: number[] }>();
  let serial = 0;
  read.polygons((rings, height) => {
    const [x, z] = rings[0]!;
    const key = `${Math.floor(x! / CELL_UNITS)},${Math.floor(z! / CELL_UNITS)}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { positions: [], traits: [], indices: [] }));
    const { positions, traits, indices } = cell;

    serial = (serial * 1_103_515_245 + 12_345) & 0x7fffffff;
    const seed = (serial >> 16) & 255;
    const metresHigh = Math.min(255, Math.round(height / 2));
    const base = positions.length / 3;
    const { flat, holes } = flatten(rings);

    // Two vertices per corner, foot then roof. Walls and roof share them, because the shader
    // derives flat normals from the surface and needs no normals of its own.
    for (let i = 0; i < flat.length; i += 2) {
      positions.push(flat[i]!, 0, flat[i + 1]!, flat[i]!, height, flat[i + 1]!);
      traits.push(seed, 0, metresHigh, 0, seed, 255, metresHigh, 0);
    }
    let start = 0;
    for (const ring of rings) {
      const count = ring.length / 2;
      const outward = signedArea(ring) > 0 === (start === 0);
      for (let i = 0; i < count; i++) {
        const a = base + (start + i) * 2;
        const b = base + (start + ((i + 1) % count)) * 2;
        if (outward) indices.push(a, a + 1, b, b, a + 1, b + 1);
        else indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
      start += count;
    }
    const roof = earcut(flat, holes);
    for (let i = 0; i < roof.length; i += 3) {
      indices.push(base + roof[i]! * 2 + 1, base + roof[i + 2]! * 2 + 1, base + roof[i + 1]! * 2 + 1);
    }
  });
  return [...cells.values()].map((cell) => ({
    positions: Int16Array.from(cell.positions),
    traits: Uint8Array.from(cell.traits),
    indices: Uint32Array.from(cell.indices),
  }));
}

function readRoads(read: Reader, widths: number[], metres: number) {
  const positions: number[] = [];
  const indices: number[] = [];
  read.lines((kind, line) => {
    pushRibbon(line.map((value) => value * metres), widths[kind]! / 2, (x, z) => positions.push(x, 0, z), indices, positions.length / 3);
  });
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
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

/** Undoes the delta + zigzag + varint packing of scripts/city-build.mjs. */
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
  const point = (into: number[]) => into.push((x += signed()), (z += signed()));
  const ring = () => {
    const points: number[] = [];
    for (let n = unsigned(); n > 0; n--) point(points);
    return points;
  };
  const list = (each: () => void) => {
    x = z = 0;
    for (let n = unsigned(); n > 0; n--) each();
  };
  return {
    polygons: (each: (rings: number[][], height: number) => void) =>
      list(() => {
        const height = unsigned();
        each(Array.from({ length: unsigned() }, ring), height);
      }),
    lines: (each: (kind: number, line: number[]) => void) => list(() => each(unsigned(), ring())),
    trees(metres: number) {
      const trees: number[] = [];
      list(() => {
        const kind = unsigned();
        const at: number[] = [];
        point(at);
        trees.push(at[0]! * metres, at[1]! * metres, kind);
      });
      return trees;
    },
  };
}
