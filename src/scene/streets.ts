import { BufferAttribute, BufferGeometry, Color, CustomBlending, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Mesh, type IUniform } from 'three';
import network from '../data/network.json';
import type { TrafficCount, TrafficSegment, TrafficState } from '../domain/model.ts';
import { counters } from '../domain/network.ts';
import { pushRibbon } from './region-model.ts';
import { carGeometry } from './car.ts';
import { groundMaterial, litMaterial, TILE } from './materials.ts';

const states = network.states as Record<string, number[][]>;
const flows = network.flows as Record<string, number[][]>;

export const TRAFFIC_COLORS: Record<TrafficState, string> = {
  fluid: TILE.sea,
  dense: TILE.saffron,
  jammed: TILE.red,
  closed: TILE.plum,
  unknown: '#b9ad97',
};
/** How strongly each state shows, and how fast its light runs along the street. */
const PRESENCE: Record<TrafficState, number> = { fluid: 0.62, dense: 1, jammed: 1, closed: 1, unknown: 0.25 };
const PACE: Record<TrafficState, number> = { fluid: 1, dense: 0.35, jammed: 0.1, closed: 0, unknown: 0 };

/** Coloured ribbons over the stretches that the city reports on. */
export class TrafficRibbons {
  readonly mesh: Mesh;
  readonly #ranges = new Map<string, { start: number; count: number }>();
  readonly #tint: BufferAttribute;
  readonly #pace: BufferAttribute;

  constructor(visible: IUniform<number>) {
    const positions: number[] = [];
    const across: number[] = [];
    const along: number[] = [];
    const indices: number[] = [];
    for (const [id, lines] of Object.entries(states)) {
      const start = positions.length / 3;
      for (const line of lines) {
        const lengths = runningLength(line);
        let vertex = 0;
        pushRibbon(
          line,
          0,
          (x, z, side, nx, nz) => {
            positions.push(x, 0, z);
            across.push(nx * side, nz * side, side);
            along.push(lengths[vertex++ >> 1]!);
          },
          indices,
          positions.length / 3,
        );
      }
      this.#ranges.set(id, { start, count: positions.length / 3 - start });
    }
    const count = positions.length / 3;
    this.#tint = new BufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage);
    this.#pace = new BufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
    geometry.setAttribute('across', new BufferAttribute(Float32Array.from(across), 3));
    geometry.setAttribute('along', new BufferAttribute(Float32Array.from(along), 1));
    geometry.setAttribute('tint', this.#tint);
    geometry.setAttribute('pace', this.#pace);
    geometry.setIndex(indices);

    const material = groundMaterial('traffic', '#ffffff', {
      uniforms: { uShow: visible },
      vertexHead:
        'attribute vec3 across; attribute float along; attribute vec4 tint; attribute float pace; varying vec4 vTint; varying vec3 vRun;',
      vertex: 'transformed.xz += across.xy * mix(3.6, 6.4, smoothstep(0.7, 0.95, tint.a)) * uLift; vTint = tint; vRun = vec3(along, across.z, pace);',
      fragmentHead: 'uniform float uShow; varying vec4 vTint; varying vec3 vRun;',
      color: /* glsl */ `
        float run = fract(vRun.x / (90.0 * uLift) - uTime * 0.55 * vRun.z);
        float pulse = smoothstep(0.0, 0.5, run) * (1.0 - smoothstep(0.62, 0.72, run)) * step(0.01, vRun.z);
        float rim = smoothstep(1.0, 0.62, abs(vRun.y));
        // Darker than the legend, because full sunlight on the ground brings it back up.
        diffuseColor.rgb = mix(vTint.rgb * 0.5, vec3(0.80, 0.78, 0.73), (1.0 - rim) * 0.4) * (0.86 + 0.34 * pulse);
        diffuseColor.a = vTint.a * uShow;
      `,
      emissive: 'totalEmissiveRadiance += vTint.rgb * (0.10 + uNight * (0.45 + 0.8 * pulse)) * vTint.a;',
    });
    // Blended, yet drawn with the opaque ground: buildings and trees then cover it as they should.
    material.blending = CustomBlending;
    this.mesh = new Mesh(geometry, material);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -50;
  }

  update(segments: TrafficSegment[]): void {
    const color = new Color();
    this.#tint.array.fill(0);
    for (const segment of segments) {
      const range = this.#ranges.get(segment.id);
      if (!range) continue;
      color.set(TRAFFIC_COLORS[segment.state]);
      for (let i = range.start; i < range.start + range.count; i++) {
        this.#tint.setXYZW(i, color.r, color.g, color.b, PRESENCE[segment.state]);
        this.#pace.setX(i, PACE[segment.state]);
      }
    }
    this.#tint.needsUpdate = this.#pace.needsUpdate = true;
  }
}

/** Nearest reported stretch to a point on the ground, for clicks and taps. */
export function nearestStretch(x: number, z: number, within: number): string | null {
  let best: string | null = null;
  let bestDistance = within;
  for (const [id, lines] of Object.entries(states)) {
    for (const line of lines) {
      for (let i = 0; i + 3 < line.length; i += 2) {
        const distance = distanceToSegment(x, z, line[i]!, line[i + 1]!, line[i + 2]!, line[i + 3]!);
        if (distance < bestDistance) [best, bestDistance] = [id, distance];
      }
    }
  }
  return best;
}

export function middleOfStretch(id: string): [x: number, z: number] | null {
  const line = states[id]?.[0];
  if (!line) return null;
  const { x, z } = pointAt(line, runningLength(line), 0.5);
  return [x, z];
}


/** Several counters can sit on one stretch, one per lane group: their mean stands for it. */
function averageByStretch(counts: TrafficCount[]): Map<string, number> {
  const sums = new Map<string, { sum: number; count: number }>();
  for (const { id, vehiclesPerHour } of counts) {
    const stretch = counters[id]?.[0];
    if (!stretch) continue;
    const entry = sums.get(stretch) ?? { sum: 0, count: 0 };
    entry.sum += vehiclesPerHour;
    entry.count += 1;
    sums.set(stretch, entry);
  }
  return new Map([...sums].map(([stretch, { sum, count }]) => [stretch, sum / count]));
}

const CAR_SPEED = 38 / 3.6;
/** Real speed looks frozen from two kilometres up, so the traffic runs faster than life. */
const TIME_LAPSE = 3;

interface Lane {
  line: number[];
  lengths: number[];
  total: number;
  cars: number;
}

/** Within this distance of the camera a car has wheels. */
const DETAILED_METRES = 420;

/**
 * Cars spread along the counted streets. Their number is real, in the sense that density is
 * flow divided by speed; where each one is, nobody knows, and the interface says so.
 */
export class Cars {
  readonly group = new Group();
  /** The ones next to the camera, and all the others. */
  readonly #near: InstancedMesh;
  readonly #far: InstancedMesh;
  readonly #max: number;
  #lanes: Lane[] = [];
  #time = 0;
  #eye = { x: 0, z: 0 };

  constructor(max: number) {
    this.#max = max;
    const material = litMaterial('car', {}, {
      vertexHead: 'attribute float paint; attribute float part; flat varying float vPaint; flat varying float vPart; varying vec3 vAt;',
      vertex: /* glsl */ `
        // True size next to the camera, twice that from afar, where a car would be a pixel.
        float far = smoothstep(120.0, 700.0, distance(cameraPosition, instanceMatrix[3].xyz));
        transformed *= mix(1.0, 1.8, far) * max(1.0, uLift * 0.9);
        vPaint = paint; vPart = part; vAt = position;
      `,
      fragmentHead: 'flat varying float vPaint; flat varying float vPart; varying vec3 vAt;',
      color: /* glsl */ `
        vec3 body = vPaint < 0.45 ? vec3(0.93, 0.92, 0.88) : vPaint < 0.7 ? vec3(0.20, 0.22, 0.27)
          : vPaint < 0.82 ? vec3(0.65, 0.12, 0.08) : vPaint < 0.92 ? vec3(0.09, 0.22, 0.52) : vec3(0.90, 0.60, 0.10);
        diffuseColor.rgb = vPart < 0.5 ? body : vPart < 1.5 ? vec3(0.10, 0.14, 0.19) : vec3(0.05);
        // Lamps at both ends, seen by day too.
        float lamp = vPart < 0.5 ? step(1.95, abs(vAt.z)) * step(0.46, abs(vAt.x)) * step(0.5, vAt.y) : 0.0;
        diffuseColor.rgb = mix(diffuseColor.rgb, vAt.z > 0.0 ? vec3(0.95) : vec3(0.60, 0.05, 0.04), lamp);
      `,
      emissive: 'totalEmissiveRadiance += (vAt.z > 0.0 ? vec3(1.0, 0.92, 0.70) * 2.6 : vec3(1.0, 0.10, 0.04) * 1.9) * uNight * max(lamp, vPart < 1.5 ? smoothstep(1.2, 2.1, abs(vAt.z)) * 0.7 : 0.0);',
    });
    const make = (geometry: BufferGeometry, most: number) => {
      geometry.setAttribute('paint', new InstancedBufferAttribute(new Float32Array(most), 1).setUsage(DynamicDrawUsage));
      const mesh = new InstancedMesh(geometry, material, most);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.count = 0;
      this.group.add(mesh);
      return mesh;
    };
    this.#near = make(carGeometry(), Math.min(max, 400));
    this.#far = make(carGeometry(true), max);
  }

  update(readings: TrafficCount[]): void {
    const lanes: Lane[] = [];
    let wanted = 0;
    for (const [id, vehiclesPerHour] of averageByStretch(readings)) {
      for (const line of flows[id] ?? []) {
        const lengths = runningLength(line);
        const total = lengths.at(-1)!;
        const cars = (vehiclesPerHour / 3600 / CAR_SPEED) * total;
        wanted += cars;
        lanes.push({ line, lengths, total, cars });
      }
    }
    // Phones get a thinner sample of the same distribution.
    const share = Math.min(1, this.#max / Math.max(1, wanted));
    let carry = 0;
    let used = 0;
    for (const lane of lanes) {
      carry += lane.cars * share;
      lane.cars = Math.min(Math.floor(carry), this.#max - used);
      carry -= Math.floor(carry);
      used += lane.cars;
    }
    this.#lanes = lanes.filter((lane) => lane.cars > 0);
    this.tick(0);
  }

  tick(seconds: number, eye = this.#eye): void {
    this.#time += seconds;
    this.#eye = eye;
    this.#near.count = this.#far.count = 0;
    let index = 0;
    for (const lane of this.#lanes) {
      for (let i = 0; i < lane.cars; i++, index++) {
        const jitter = ((index * 0.7548) % 1) * 0.8;
        const progress = ((i + jitter) / lane.cars + (this.#time * CAR_SPEED * TIME_LAPSE) / lane.total) % 1;
        const { x, z, dx, dz } = pointAt(lane.line, lane.lengths, progress);
        const isNear = Math.hypot(x - eye.x, z - eye.z) < DETAILED_METRES && this.#near.count < this.#near.instanceMatrix.count;
        const mesh = isNear ? this.#near : this.#far;
        const matrix = mesh.instanceMatrix.array;
        mesh.geometry.getAttribute('paint').array[mesh.count] = (index * 0.618) % 1;
        const o = mesh.count++ * 16;
        // Rotation about the vertical axis, written out: this runs for every car on every frame.
        matrix[o] = dz;
        matrix[o + 2] = -dx;
        matrix[o + 5] = 1;
        matrix[o + 8] = dx;
        matrix[o + 10] = dz;
        matrix[o + 12] = x - dz * 3;
        matrix[o + 14] = z + dx * 3;
        matrix[o + 15] = 1;
      }
    }
    for (const mesh of [this.#near, this.#far]) {
      mesh.instanceMatrix.needsUpdate = true;
      (mesh.geometry.getAttribute('paint') as InstancedBufferAttribute).needsUpdate = true;
    }
  }
}

function runningLength(line: number[]): number[] {
  const lengths = [0];
  for (let i = 2; i < line.length; i += 2) {
    lengths.push(lengths.at(-1)! + Math.hypot(line[i]! - line[i - 2]!, line[i + 1]! - line[i - 1]!));
  }
  return lengths;
}

function pointAt(line: number[], lengths: number[], progress: number) {
  const at = progress * lengths.at(-1)!;
  let i = 1;
  while (i < lengths.length - 1 && lengths[i]! < at) i++;
  const span = lengths[i]! - lengths[i - 1]! || 1;
  const t = (at - lengths[i - 1]!) / span;
  const [ax, az, bx, bz] = [line[i * 2 - 2]!, line[i * 2 - 1]!, line[i * 2]!, line[i * 2 + 1]!];
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / span, dz: (bz - az) / span };
}

function distanceToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const [dx, dz] = [bx - ax, bz - az];
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}
