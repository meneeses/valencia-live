import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  SphereGeometry,
  type BufferGeometry,
  type IUniform,
  type Material,
} from 'three';
import type { AirLevel, AirReading, BikeStation, CarPark } from '../domain/model.ts';
import { litMaterial, shadowMaterial, TILE, uniforms } from './materials.ts';
import { project } from '../domain/projection.ts';

export const TILE_HEIGHT = 7;
const COLUMN_WIDTH = 15;
/** Seconds for a column to reach a new height. */
const SETTLE = 0.9;

/** Below this many bikes a column turns from cobalt to orange. */
export const FEW_BIKES = 2;

export const AIR_COLORS: Record<AirLevel, string> = {
  1: '#35b0a0',
  2: '#8dbf4a',
  3: TILE.saffron,
  4: TILE.orange,
  5: TILE.red,
  6: '#7a2f6b',
};

/** Columns of glazed tiles: one tile, one bike. */
export class BikeColumns {
  readonly group = new Group();
  readonly #max: number;
  readonly #tiles: InstancedMesh;
  readonly #glass: InstancedMesh;
  readonly #feet: InstancedMesh;
  readonly #count: InstancedBufferAttribute;
  readonly #rows = new Map<string, { index: number; from: number; to: number; since: number }>();
  #clock = 0;
  #moving = false;

  constructor(max: number) {
    this.#max = max;
    this.#count = new InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(DynamicDrawUsage);
    const box = (): BufferGeometry => {
      const geometry = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
      geometry.setAttribute('count', this.#count);
      return geometry;
    };
    const head = 'attribute vec2 count; varying vec2 vCount; varying vec3 vLocal; varying vec3 vFace;';
    const grow = (width: number, top: string) =>
      `vCount = count; vFace = normal; transformed.xz *= ${width.toFixed(1)} * uLift; transformed.y *= ${top}; vLocal = vec3(position.xz + 0.5, transformed.y / (${TILE_HEIGHT.toFixed(1)} * uLift));`;

    const tiles = litMaterial('bike-tiles', {}, {
      vertexHead: head,
      vertex: grow(COLUMN_WIDTH, `max(0.001, count.x) * ${TILE_HEIGHT.toFixed(1)} * uLift`),
      fragmentHead: 'varying vec2 vCount; varying vec3 vLocal; varying vec3 vFace;',
      color: /* glsl */ `
        vec2 face = vec2(abs(vFace.x) > 0.5 ? vLocal.y : vLocal.x, fract(vLocal.z));
        if (abs(vFace.y) > 0.5) face = vLocal.xy;
        vec2 blur = fwidth(face) + 0.01;
        float close = 1.0 - smoothstep(0.10, 0.34, blur.y);
        float joint = 1.0 - smoothstep(0.03, 0.03 + blur.y, min(face.y, 1.0 - face.y));
        float diamond = abs(face.x - 0.5) * 1.1 + abs(face.y - 0.5);
        float star = smoothstep(0.34 + blur.y, 0.34 - blur.y, diamond) - smoothstep(0.17 + blur.y, 0.17 - blur.y, diamond);
        float heart = smoothstep(0.17 + blur.y, 0.17 - blur.y, diamond);
        float few = 1.0 - step(${FEW_BIKES}.5, floor(vCount.x + 0.5));
        vec3 glaze = mix(vec3(0.016, 0.105, 0.47), vec3(0.88, 0.21, 0.02), few);
        glaze *= 0.86 + 0.28 * hash(vec2(floor(vLocal.z), floor(vWorld.x / 40.0)));
        vec3 white = vec3(0.93, 0.91, 0.84);
        vec3 pattern = mix(glaze, white, star * close);
        pattern = mix(pattern, vec3(0.90, 0.50, 0.03), heart * close * (1.0 - few));
        diffuseColor.rgb = mix(pattern, white, joint * mix(0.45, 0.9, close));
      `,
      emissive: 'totalEmissiveRadiance += diffuseColor.rgb * (0.10 + uNight * 0.75);',
    });
    const glass = litMaterial('bike-glass', { transparent: true, depthWrite: false }, {
      vertexHead: head,
      vertex: grow(COLUMN_WIDTH * 0.92, `count.y * ${TILE_HEIGHT.toFixed(1)} * uLift`),
      fragmentHead: 'varying vec2 vCount; varying vec3 vLocal; varying vec3 vFace;',
      color: /* glsl */ `
        float level = fract(vLocal.z);
        float seam = 1.0 - smoothstep(0.05, 0.05 + fwidth(vLocal.z), min(level, 1.0 - level));
        diffuseColor = vec4(0.94, 0.95, 0.97, mix(0.13, 0.30, seam * (1.0 - smoothstep(0.1, 0.3, fwidth(vLocal.z)))));
      `,
      emissive: 'totalEmissiveRadiance += vec3(0.25, 0.35, 0.6) * uNight * 0.35;',
    });
    const feet = litMaterial('bike-feet', {}, {
      vertexHead: 'attribute vec2 count; varying vec2 vCount;',
      vertex: `vCount = count; transformed *= vec3(${(COLUMN_WIDTH * 1.5).toFixed(1)}, 3.0, ${(COLUMN_WIDTH * 1.5).toFixed(1)}) * uLift;`,
      fragmentHead: 'varying vec2 vCount;',
      color: 'float empty = 1.0 - step(0.5, vCount.x); diffuseColor.rgb = mix(vec3(0.93, 0.91, 0.85), vec3(0.85, 0.12, 0.05), empty);',
      emissive: 'totalEmissiveRadiance += vec3(0.85, 0.12, 0.05) * empty * (0.25 + uNight * 0.8);',
    });

    this.#tiles = new InstancedMesh(box(), tiles, max);
    this.#glass = new InstancedMesh(box(), glass, max);
    this.#feet = new InstancedMesh(box(), feet, max);
    this.#tiles.castShadow = true;
    this.#glass.renderOrder = 5;
    for (const mesh of [this.#tiles, this.#glass, this.#feet]) {
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
    }
    this.#tiles.customDepthMaterial = shadowMaterial({
      vertexHead: 'attribute vec2 count;',
      vertex: `transformed.xz *= ${COLUMN_WIDTH.toFixed(1)} * uLift; transformed.y *= max(0.001, count.x) * ${TILE_HEIGHT.toFixed(1)} * uLift;`,
    });
  }

  update(stations: BikeStation[]): void {
    const seen = new Set<string>();
    const matrix = new Matrix4();
    for (const station of stations) {
      let row = this.#rows.get(station.id);
      if (!row) {
        if (this.#rows.size >= this.#max) continue;
        row = { index: this.#rows.size, from: 0, to: 0, since: 0 };
        this.#rows.set(station.id, row);
      }
      seen.add(station.id);
      const [x, z] = project(station.lon, station.lat);
      matrix.makeTranslation(x, 0, z);
      for (const mesh of [this.#tiles, this.#glass, this.#feet]) mesh.setMatrixAt(row.index, matrix);
      this.#retarget(row, station.bikes);
      this.#count.setY(row.index, station.bikes + station.freeDocks);
    }
    for (const [id, row] of this.#rows) {
      if (seen.has(id)) continue;
      this.#retarget(row, 0);
      this.#count.setY(row.index, 0);
    }
    for (const mesh of [this.#tiles, this.#glass, this.#feet]) {
      mesh.count = this.#rows.size;
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.#count.needsUpdate = true;
  }

  /** Returns true while a column is still moving, so that shadows follow. */
  tick(seconds: number, instant: boolean): boolean {
    this.#clock += seconds;
    if (!this.#moving) return false;
    this.#moving = false;
    for (const row of this.#rows.values()) {
      const t = instant ? 1 : Math.min(1, Math.max(0, (this.#clock - row.since) / SETTLE));
      const eased = 1 - (1 - t) ** 3;
      this.#count.setX(row.index, row.from + (row.to - row.from) * eased);
      if (t < 1) this.#moving = true;
    }
    this.#count.needsUpdate = true;
    return true;
  }

  #retarget(row: { index: number; from: number; to: number; since: number }, bikes: number): void {
    if (row.to === bikes) return;
    row.from = this.#count.getX(row.index);
    row.to = bikes;
    // A short stagger makes the first load ripple across the city.
    row.since = this.#clock + (row.index % 60) * 0.012;
    this.#moving = true;
  }
}

/** A tethered balloon over each air station, leaning with the real wind. */
export class AirBalloons {
  readonly group = new Group();
  readonly #ball = new SphereGeometry(1, 24, 16);
  readonly #string = new CylinderGeometry(0.6, 0.6, 1, 5).translate(0, -0.5, 0);
  #balloons: { root: Group; phase: number }[] = [];

  update(readings: AirReading[]): void {
    discard(this.group);
    this.#balloons = readings.map((reading, i) => {
      const color = new Color(AIR_COLORS[reading.level]);
      const ball = new Mesh(
        this.#ball,
        litMaterial('balloon', { color, flatShading: false }, {
          emissive: 'totalEmissiveRadiance += diffuseColor.rgb * (0.22 + uNight * 0.85);',
        }),
      );
      ball.scale.setScalar(BALLOON_RADIUS);
      ball.position.y = BALLOON_HEIGHT;
      ball.castShadow = true;
      const string = new Mesh(this.#string, new MeshLambertMaterial({ color: '#f7f3ea', emissive: '#6b6a66' }));
      string.position.y = BALLOON_HEIGHT;
      string.scale.y = BALLOON_HEIGHT;
      const root = new Group().add(ball, string);
      const [x, z] = project(reading.lon, reading.lat);
      root.position.set(x, 0, z);
      this.group.add(root);
      return { root, phase: i * 1.7 };
    });
  }

  tick(time: number, still: boolean): void {
    const wind = uniforms.wind.value;
    for (const { root, phase } of this.#balloons) {
      const sway = still ? 0 : Math.sin(time * 0.8 + phase) * 0.025;
      root.scale.setScalar(Math.max(0.8, uniforms.lift.value * 0.8));
      root.rotation.set(wind.y * 0.16 + sway, 0, -wind.x * 0.16 + sway * 0.7);
    }
  }
}

export const BALLOON_HEIGHT = 190;
const BALLOON_RADIUS = 34;

/** A drum per car park; the dial on top fills up with occupied spaces. */
export class ParkingDials {
  readonly group = new Group();
  readonly #drum = new CylinderGeometry(1, 1, 1, 48).translate(0, 0.5, 0);

  update(parks: CarPark[]): void {
    discard(this.group);
    for (const park of parks) {
      const occupied: IUniform<number> = { value: 1 - park.freeSpaces / park.totalSpaces };
      const mesh = new Mesh(
        this.#drum,
        litMaterial('parking', {}, {
          uniforms: { uOccupied: occupied },
          vertexHead: 'varying vec3 vLocal;',
          vertex: 'vLocal = position;',
          fragmentHead: 'uniform float uOccupied; varying vec3 vLocal;',
          color: /* glsl */ `
            float radius = length(vLocal.xz);
            float turn = fract(atan(vLocal.x, -vLocal.z) / 6.2831853 + 1.0);
            float dial = step(0.5, vLocal.y) * step(0.42, radius) * step(radius, 0.86);
            float side = step(0.98, radius) * step(vLocal.y, 0.999);
            vec3 glaze = vec3(0.93, 0.91, 0.85);
            vec3 used = mix(vec3(0.03, 0.36, 0.29), vec3(0.88, 0.22, 0.03), smoothstep(0.8, 0.95, uOccupied));
            diffuseColor.rgb = mix(glaze, mix(vec3(0.70, 0.78, 0.74), used, step(turn, uOccupied)), dial);
            diffuseColor.rgb = mix(diffuseColor.rgb, used, side);
          `,
          emissive: 'totalEmissiveRadiance += diffuseColor.rgb * (0.08 + uNight * 0.6);',
        }),
      );
      const [x, z] = project(park.lon, park.lat);
      mesh.position.set(x, 0, z);
      mesh.castShadow = true;
      this.group.add(mesh);
    }
  }

  tick(): void {
    const lift = uniforms.lift.value;
    for (const dial of this.group.children) dial.scale.set(30 * lift, 24 * lift, 30 * lift);
  }
}

/** Empties a group whose materials belong to it alone; geometries are shared and stay. */
function discard(group: Group): void {
  group.traverse((object) => {
    if (object instanceof Mesh) (object.material as Material).dispose();
  });
  group.clear();
}
