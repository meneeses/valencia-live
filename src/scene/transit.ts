import {
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  CustomBlending,
  DynamicDrawUsage,
  GreaterDepth,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  type Material,
  Points,
  ShaderMaterial,
  type IUniform,
} from 'three';
import { isMetrobus } from '../domain/lines.ts';
import { project } from '../domain/projection.ts';
import type { Network } from '../domain/timetable.ts';
import { ahead, lengthOf, pointOn, type Track } from '../domain/track.ts';
import { distanceAt, FORGET_MS, type TransitMode, type Vehicle } from '../domain/transit.ts';
import { groundMaterial, litMaterial, uniforms } from './materials.ts';
import { pushRibbon } from './region-model.ts';
import { lengthOfStock, STOCK, vehicleMaterial } from './trains.ts';

const MODES: TransitMode[] = ['bus', 'commuter', 'longDistance', 'metro', 'tram'];
const MOST: Record<TransitMode, number> = { bus: 160, commuter: 60, longDistance: 16, metro: 120, tram: 60 };
/** The quickest that a vehicle is moved to catch up with the news, in metres per second. */
const CATCH_UP: Record<TransitMode, number> = { bus: 32, commuter: 75, longDistance: 150, metro: 45, tram: 30 };
/** When the news puts it farther away than this, it is moved at once instead of driven. */
const TOO_FAR = 1_600;

type GroundAt = (x: number, z: number) => number;

/** A way to draw on the ground: stretches of lines, walks between them, and the stops. */
export interface Route {
  id: string;
  /** The lines it uses. The others step back while it is shown. */
  lines: readonly string[];
  stretches: { points: readonly number[]; color: string; walk?: boolean }[];
  stops: { x: number; z: number; color: string }[];
}

interface Shown {
  vehicle: Vehicle;
  /** Distance along its track, or null when it is not on any. */
  distance: number | null;
  trackId: string | null;
  x: number;
  z: number;
  /** The ground under it. */
  y: number;
  dx: number;
  dz: number;
  /** 1 or -1: some tracks are used both ways. */
  sense: 1 | -1;
  visible: boolean;
}

/** Buses, trains and trams, moving along their lines. */
export class Transit {
  readonly group = new Group();
  readonly #network: Network;
  readonly #meshes = new Map<TransitMode, { head: InstancedMesh; middle: InstancedMesh | null }>();
  readonly #dots: Dots;
  readonly #lines: Group;
  readonly #stations: Group;
  readonly #busStops: Group;
  #chosen: Route | null = null;
  readonly #shown = new Map<string, Shown>();
  readonly #scale: IUniform<number> = { value: 1 };
  #route: Group | null = null;
  #routeId: string | null = null;
  #hidden = { bus: false, rail: false };
  /** How strongly the network is drawn: less while one route is looked at. */
  readonly #strength: IUniform<number> = { value: 1 };

  readonly #groundAt: GroundAt;

  constructor(network: Network, groundAt: GroundAt) {
    this.#network = network;
    this.#groundAt = groundAt;
    for (const mode of MODES) {
      const stock = STOCK[mode];
      const material = vehicleMaterial(mode);
      const make = (geometry: BufferGeometry, count: number) => {
        geometry.setAttribute('livery', new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage));
        const mesh = new InstancedMesh(geometry, material, count);
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        mesh.count = 0;
        mesh.frustumCulled = false;
        this.group.add(mesh);
        return mesh;
      };
      const heads = stock.cars.filter((car) => car.part === 'head').length;
      const middles = stock.cars.length - heads;
      this.#meshes.set(mode, { head: make(stock.head(), MOST[mode] * heads), middle: stock.middle && make(stock.middle(), MOST[mode] * middles) });
    }
    this.#dots = new Dots(420);
    this.#lines = createLines(network, this.#scale, groundAt, this.#strength);
    this.#stations = createStations(network, this.#scale, groundAt, false);
    this.#busStops = createStations(network, this.#scale, groundAt, true);
    this.group.add(this.#lines, this.#stations, this.#busStops, this.#dots.points);
  }

  update(vehicles: readonly Vehicle[]): void {
    const ids = new Set(vehicles.map(({ id }) => id));
    for (const id of this.#shown.keys()) if (!ids.has(id)) this.#shown.delete(id);
    for (const vehicle of vehicles) {
      const old = this.#shown.get(vehicle.id);
      if (old) old.vehicle = vehicle;
      else this.#shown.set(vehicle.id, { vehicle, distance: null, trackId: null, x: 0, y: 0, z: 0, dx: 0, dz: 1, sense: 1, visible: false });
    }
  }

  setHidden(hidden: { bus: boolean; rail: boolean }): void {
    this.#hidden = hidden;
    this.#lines.visible = this.#stations.visible = !hidden.rail;
  }

  /** Where a vehicle is on screen right now, or null when it is not. */
  positionOf(id: string): { x: number; y: number; z: number; dx: number; dz: number } | null {
    const shown = this.#shown.get(id);
    return shown?.visible ? shown : null;
  }

  /** Everything on screen, each with the vector from its middle to its front. */
  *visible(): Generator<{ vehicle: Vehicle; x: number; y: number; z: number; toFront: [x: number, z: number] }> {
    for (const { vehicle, visible, x, y, z, dx, dz } of this.#shown.values()) {
      const half = (lengthOfStock(STOCK[vehicle.mode]) / 2) * this.#scale.value;
      if (visible) yield { vehicle, x, y, z, toFront: [dx * half, dz * half] };
    }
  }

  /** Colour of a vehicle's line, and how long the vehicle is. */
  describe(vehicle: Vehicle): { color: string; length: number } {
    return { color: vehicle.mode === 'bus' && !isMetrobus(vehicle.lineId) ? '#c8102e' : this.#colorOf(vehicle.lineId), length: lengthOfStock(STOCK[vehicle.mode]) };
  }

  /** Draws a route instead of the line of the selected vehicle; null goes back to that. */
  setRoute(route: Route | null): void {
    this.#chosen = route;
    this.#strength.value = route ? 0.28 : 1;
  }

  /** Draws the chosen route, or the whole line of a selected vehicle, on the ground. */
  highlight(id: string | null): void {
    const chosen = this.#chosen;
    const trackId = (!chosen && id && this.#shown.get(id)?.trackId) || null;
    const wanted = chosen?.id ?? trackId;
    if (wanted === this.#routeId) return;
    this.#routeId = wanted;
    if (this.#route) {
      this.#route.traverse((part) => part instanceof Mesh && (part.geometry.dispose(), (part.material as Material).dispose()));
      this.#route.removeFromParent();
      this.#route = null;
    }
    const track = trackId && this.#network.tracks[trackId];
    const list = chosen
      ? chosen.stretches.flatMap(({ points, color, walk }) => (walk ? dashes(points) : [points]).map((piece) => ({ points: piece, color, offset: 0 })))
      : track ? [{ points: track.points, color: this.#colorOf(track.line), offset: 0 }] : [];
    if (list.length === 0) return;
    this.#route = ribbons(list, this.#scale, 'route', 4.6, this.#groundAt);
    if (chosen?.stops.length) this.#route.add(createRouteStops(chosen.stops, this.#scale, this.#groundAt));
    this.group.add(this.#route);
  }

  /** True when something moved. */
  tick(seconds: number, now: number, cameraDistance: number): void {
    // Real size from close by. From higher up they grow, or a bus would be half a pixel.
    this.#scale.value = Math.min(9, Math.max(1, cameraDistance / 900));
    // Over a thousand signs: worth seeing from the street, and dust from above.
    this.#busStops.visible = !this.#hidden.bus && cameraDistance < 1_300;
    for (const shown of this.#shown.values()) this.#move(shown, seconds, now);
    this.#draw(cameraDistance);
  }

  #colorOf(lineId: string | null): string {
    return (lineId && this.#network.lines[lineId]?.color) || '#7d2248';
  }

  #move(shown: Shown, seconds: number, now: number): void {
    const { motion, mode } = shown.vehicle;
    shown.visible = false;
    if (mode === 'bus' ? this.#hidden.bus : this.#hidden.rail) return;

    const trackId = motion.kind === 'run' ? motion.trackId : (motion.track?.id ?? null);
    const track = trackId ? this.#network.tracks[trackId] : undefined;
    if (!trackId || !track) {
      if (motion.kind !== 'fix' || now - motion.at > FORGET_MS) return;
      this.#drift(shown, ...project(motion.lon, motion.lat), seconds);
      return;
    }
    const goal = distanceAt(motion, now);
    if (goal === null) {
      shown.distance = null;
      return;
    }
    if (shown.distance === null || shown.trackId !== trackId) shown.distance = goal;
    shown.trackId = trackId;

    const gap = ahead(track, shown.distance, goal);
    if (motion.kind === 'run' || Math.abs(gap) > TOO_FAR) shown.distance = goal;
    else {
      const uncertain = motion.speed === null;
      // It never reverses because a new position is a few metres short of our guess: it waits.
      const step = gap < 0 && gap > -120 && !uncertain ? 0 : gap * (1 - Math.exp(-seconds / 2.2));
      const most = CATCH_UP[mode] * seconds;
      shown.distance += Math.max(-most, Math.min(most, step));
      if (uncertain && Math.abs(gap) > 25) shown.sense = gap < 0 ? -1 : 1;
      if (!uncertain) shown.sense = 1;
    }
    const { x, z, dx, dz } = pointOn(track, shown.distance);
    Object.assign(shown, { x, z, y: this.#groundAt(x, z), dx: dx * shown.sense, dz: dz * shown.sense, visible: true });
  }

  /** Off every known line: straight to the new position, because there is nothing better to follow. */
  #drift(shown: Shown, x: number, z: number, seconds: number): void {
    const [gapX, gapZ] = [x - shown.x, z - shown.z];
    const gap = Math.hypot(gapX, gapZ);
    const first = shown.trackId !== null || shown.distance !== -1 || gap > TOO_FAR;
    const share = first ? 1 : 1 - Math.exp(-seconds / 2.2);
    if (!first && gap > 5) Object.assign(shown, { dx: gapX / gap, dz: gapZ / gap });
    const [nextX, nextZ] = [shown.x + gapX * share, shown.z + gapZ * share];
    Object.assign(shown, { x: nextX, y: this.#groundAt(nextX, nextZ), z: nextZ, distance: -1, trackId: null, visible: true });
  }

  #draw(cameraDistance: number): void {
    const scale = this.#scale.value;
    for (const mesh of this.#meshes.values()) {
      mesh.head.count = 0;
      if (mesh.middle) mesh.middle.count = 0;
    }
    this.#dots.start(cameraDistance);
    for (const shown of this.#shown.values()) {
      if (!shown.visible) continue;
      const { vehicle } = shown;
      const live = vehicle.basis === 'live';
      const color = colorOf(vehicle.mode === 'bus' && !isMetrobus(vehicle.lineId) ? '#d8402f' : this.#colorOf(vehicle.lineId));
      const { cars, gap } = STOCK[vehicle.mode];
      const { head, middle } = this.#meshes.get(vehicle.mode)!;
      const track = shown.trackId ? this.#network.tracks[shown.trackId] : undefined;
      let front = lengthOfStock(STOCK[vehicle.mode]) / 2;
      cars.forEach((car, i) => {
        const mesh = car.part === 'head' ? head : middle!;
        const offset = (front - car.length / 2) * scale;
        front -= car.length + gap;
        if (mesh.count < mesh.instanceMatrix.count) this.#place(mesh, shown, track, offset, scale, i === cars.length - 1 && cars.length > 1, color, live);
      });
      if (!this.#chosen || (vehicle.lineId && this.#chosen.lines.includes(vehicle.lineId))) this.#dots.add(shown.x, shown.z, color, live, shown.y + 5.5 * scale);
    }
    this.#dots.finish();
    for (const { head, middle } of this.#meshes.values()) {
      for (const mesh of [head, middle]) {
        if (!mesh || mesh.count === 0) continue;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.geometry.getAttribute('livery').needsUpdate = true;
      }
    }
  }

  /** Each car sits on the track by itself, so a long train bends with the curve. */
  #place(mesh: InstancedMesh, shown: Shown, track: Track | undefined, offset: number, scale: number, backwards: boolean, color: Color, live: boolean): void {
    let { x, z, dx, dz } = shown;
    if (track) {
      const at = shown.distance! + offset * shown.sense;
      const spot = pointOn(track, at);
      const over = track.loop ? 0 : at < 0 ? at : Math.max(0, at - lengthOf(track));
      x = spot.x + spot.dx * over;
      z = spot.z + spot.dz * over;
      dx = spot.dx * shown.sense;
      dz = spot.dz * shown.sense;
    } else {
      x += dx * offset;
      z += dz * offset;
    }
    // Drive on the right: the line on the map is the middle of the street.
    const aside = (shown.vehicle.mode === 'bus' ? 2.4 : 1.7) * Math.min(scale, 3);
    x -= dz * aside;
    z += dx * aside;
    const turn = backwards ? -scale : scale;
    const index = mesh.count++;
    mesh.instanceMatrix.array.set([dz * turn, 0, -dx * turn, 0, 0, scale, 0, 0, dx * turn, 0, dz * turn, 0, x, this.#groundAt(x, z) + 0.2, z, 1], index * 16);
    (mesh.geometry.getAttribute('livery') as InstancedBufferAttribute).setXYZW(index, color.r, color.g, color.b, live ? 1 : 0);
  }
}

const colors = new Map<string, Color>();
function colorOf(css: string): Color {
  let color = colors.get(css);
  if (!color) colors.set(css, (color = new Color(css)));
  return color;
}

/** From far away a vehicle is a dot of constant size: full when it is live, a ring when it is not. */
class Dots {
  readonly points: Points;
  readonly #position: BufferAttribute;
  readonly #paint: BufferAttribute;
  readonly #presence: IUniform<number> = { value: 0 };
  #count = 0;

  constructor(most: number) {
    this.#position = new BufferAttribute(new Float32Array(most * 3), 3).setUsage(DynamicDrawUsage);
    this.#paint = new BufferAttribute(new Float32Array(most * 4), 4).setUsage(DynamicDrawUsage);
    const geometry = new BufferGeometry().setAttribute('position', this.#position).setAttribute('paint', this.#paint);
    const material = new ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uPresence: this.#presence, uDensity: { value: Math.min(2, globalThis.devicePixelRatio ?? 1) } },
      vertexShader: /* glsl */ `
        attribute vec4 paint; varying vec4 vPaint; uniform float uPresence; uniform float uDensity;
        void main() {
          vPaint = paint;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = (paint.a > 0.5 ? 13.0 : 11.0) * uDensity * (0.5 + 0.5 * uPresence);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec4 vPaint; uniform float uPresence;
        void main() {
          float from = length(gl_PointCoord - 0.5) * 2.0;
          float soft = fwidth(from);
          float disc = 1.0 - smoothstep(1.0 - soft * 1.5, 1.0, from);
          float core = 1.0 - smoothstep(0.66 - soft, 0.66 + soft, from);
          float hole = vPaint.a > 0.5 ? 0.0 : 1.0 - smoothstep(0.36 - soft, 0.36 + soft, from);
          vec3 color = mix(vec3(1.0), vPaint.rgb, core * (1.0 - hole));
          gl_FragColor = vec4(color, disc * uPresence);
          #include <colorspace_fragment>
        }
      `,
    });
    this.points = new Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
  }

  start(cameraDistance: number): void {
    this.#count = 0;
    this.#presence.value = Math.min(1, Math.max(0, (cameraDistance - 1_100) / 1_500));
  }

  add(x: number, z: number, color: Color, live: boolean, height: number): void {
    if (this.#presence.value === 0 || this.#count >= this.#position.count) return;
    this.#position.setXYZ(this.#count, x, height, z);
    this.#paint.setXYZW(this.#count++, color.r, color.g, color.b, live ? 1 : 0);
  }

  finish(): void {
    this.points.visible = this.#count > 0;
    this.points.geometry.setDrawRange(0, this.#count);
    this.#position.needsUpdate = this.#paint.needsUpdate = true;
  }
}

interface Ribbon {
  points: readonly number[];
  color: string;
  /** In widths of the ribbon, to the right of the line: lines that share rails lie side by side. */
  offset: number;
}

const STEP_METRES = 12;

/** A walk is drawn as steps, so that nobody takes it for a line. */
function dashes(points: readonly number[]): number[][] {
  const out: number[][] = [];
  let step: number[] = [points[0]!, points[1]!];
  // Metres left of the step, or of the gap after it. They go on round the corners.
  let left = STEP_METRES;
  let walking = true;
  for (let i = 2; i < points.length; i += 2) {
    let [ax, az] = [points[i - 2]!, points[i - 1]!];
    const [bx, bz] = [points[i]!, points[i + 1]!];
    for (let length = Math.hypot(bx - ax, bz - az); length > 0.01; length = Math.hypot(bx - ax, bz - az)) {
      const t = Math.min(1, left / length);
      [ax, az] = [ax + (bx - ax) * t, az + (bz - az) * t];
      left -= length * t;
      if (walking) step.push(ax, az);
      if (left > 0.01) continue;
      if (walking) out.push(step);
      else step = [ax, az];
      walking = !walking;
      left = STEP_METRES;
    }
  }
  if (walking && step.length > 2) out.push(step);
  return out;
}

/** White beads on a route, seen through whatever stands before them. */
function createRouteStops(stops: Route['stops'], scale: IUniform<number>, groundAt: GroundAt): InstancedMesh {
  const mesh = new InstancedMesh(
    new CircleGeometry(1, 18).rotateX(-Math.PI / 2),
    groundMaterial('route-stop', '#ffffff', {
      uniforms: { uScale: scale, uPixel: uniforms.pixel },
      vertexHead: 'uniform float uScale; uniform float uPixel; varying float vOut; varying vec3 vSign; attribute vec3 plate;',
      vertex: `
        vOut = length(position.xz); vSign = plate;
        float eye = distance(cameraPosition, (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz);
        transformed.xz *= max(3.0 * uScale, eye * uPixel * 5.0);
      `,
      fragmentHead: 'varying float vOut; varying vec3 vSign;',
      color: 'diffuseColor.rgb = mix(vec3(0.99, 0.98, 0.95), vSign, smoothstep(0.52, 0.62, vOut));',
      emissive: 'totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.6;',
    }),
    stops.length,
  );
  (mesh.material as Material).depthTest = false;
  mesh.renderOrder = 6;
  mesh.frustumCulled = false;
  const plate = new InstancedBufferAttribute(new Float32Array(stops.length * 3), 3);
  stops.forEach(({ x, z, color }, i) => {
    mesh.instanceMatrix.array.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, groundAt(x, z), z, 1], i * 16);
    const { r, g, b } = colorOf(color);
    plate.setXYZ(i, r, g, b);
  });
  mesh.geometry.setAttribute('plate', plate);
  return mesh;
}

function ribbons(list: Ribbon[], scale: IUniform<number>, name: string, width: number, groundAt: GroundAt, strength: IUniform<number> = { value: 1 }): Group {
  const positions: number[] = [];
  const across: number[] = [];
  const tint: number[] = [];
  const indices: number[] = [];
  for (const { points, color, offset } of list) {
    const { r, g, b } = new Color(color);
    pushRibbon(
      withHills(points, groundAt),
      0,
      (x, z, side, nx, nz) => {
        positions.push(x, groundAt(x, z), z);
        across.push(nx * (side * 0.5 - offset), nz * (side * 0.5 - offset), side);
        tint.push(r, g, b);
      },
      indices,
      positions.length / 3,
    );
  }
  const geometry = new BufferGeometry()
    .setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3))
    .setAttribute('across', new BufferAttribute(Float32Array.from(across), 3))
    .setAttribute('tint', new BufferAttribute(Float32Array.from(tint), 3))
    .setIndex(indices);
  const isRoute = name.startsWith('route');
  const paint = (hidden: boolean) => {
    const material = groundMaterial(
      `line-${isRoute ? 'route' : 'network'}${hidden ? '-hidden' : ''}`,
      '#ffffff',
      {
        uniforms: { uScale: scale, uPixel: uniforms.pixel, uWide: { value: width }, uStrength: strength },
        vertexHead: 'attribute vec3 across; attribute vec3 tint; varying vec3 vTint; varying float vSide; uniform float uScale; uniform float uPixel; uniform float uWide;',
        // Never thinner than a few pixels, however far away: a line that comes and goes looks broken.
        vertex: `
          float wide = uWide * ${isRoute ? 'mix(0.4, 1.0, smoothstep(1.0, 1.6, uScale)) * uScale' : 'max(0.35, uScale)'};
          wide = max(wide, distance(cameraPosition, transformed) * uPixel * ${isRoute ? '8.0' : '3.2'});
          transformed.xz += across.xy * wide; vTint = tint; vSide = across.z;
        `,
        fragmentHead: 'varying vec3 vTint; varying float vSide; uniform float uScale; uniform float uStrength;',
        color: /* glsl */ `
          float soft = clamp(fwidth(vSide), 0.02, 0.5);
          float edge = smoothstep(${isRoute ? '0.66' : '0.84'} - soft, ${isRoute ? '0.66' : '0.84'} + soft, abs(vSide)) * (1.0 - smoothstep(0.35, 0.7, soft))${hidden ? ' * 0.0' : ''};
          diffuseColor.rgb = mix(vTint * ${hidden ? '0.85' : '0.72'}, vec3(0.94, 0.93, 0.90), edge);
          // Close by, the rails themselves are there to be seen.
          diffuseColor.a = ${isRoute ? '0.92' : 'mix(0.0, 0.85, smoothstep(1.0, 2.2, uScale)) * uStrength'}${hidden ? ` * ${isRoute ? '0.6' : '0.5'}` : ''} * (1.0 - smoothstep(1.0 - soft, 1.0, abs(vSide)) * 0.8);
        `,
        emissive: 'totalEmissiveRadiance += vTint * (0.10 + 0.55 * uNight);',
      },
      // A wide ribbon on a slope has one side in the ground, so it wins by a little more than usual.
      { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: hidden ? 0 : -8 },
    );
    // Blended, yet drawn with the opaque ground, so that buildings cover it.
    material.blending = CustomBlending;
    if (hidden) material.depthFunc = GreaterDepth;
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = isRoute ? -39 : -40;
    return mesh;
  };
  // What stands before a line lets it through, faintly. Otherwise a metro line, which runs under the
  // blocks, would show up and vanish at every street corner while the map turns.
  return new Group().add(paint(true), paint(false));
}

/** Points close enough together to follow the relief where there is any. */
function withHills(points: readonly number[], groundAt: GroundAt): number[] {
  const out = [points[0]!, points[1]!];
  for (let i = 2; i < points.length; i += 2) {
    const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    const steps = groundAt(ax, az) || groundAt(bx, bz) || groundAt((ax + bx) / 2, (az + bz) / 2) ? Math.ceil(Math.hypot(bx - ax, bz - az) / 25) : 1;
    for (let k = 1; k <= steps; k++) out.push(ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps);
  }
  return out;
}

/** The longest run of every railway line, in its official colour. */
function createLines(network: Network, scale: IUniform<number>, groundAt: GroundAt, strength: IUniform<number>): Group {
  const longest = new Map<string, Track>();
  for (const track of Object.values(network.tracks)) {
    if (network.lines[track.line]?.mode === 'bus') continue;
    const other = longest.get(track.line);
    if (!other || lengthOf(track) > lengthOf(other)) longest.set(track.line, track);
  }
  const taken = new Map<string, number>();
  const list = [...longest].map(([id, track]) => {
    // Lines meet in the middle of their run more than anywhere else.
    const { x, z } = pointOn(track, lengthOf(track) * 0.5);
    const cell = `${network.lines[id]!.mode === 'commuter' ? 'c' : 'm'}${Math.round(x / 6_000)}${Math.round(z / 6_000)}`;
    const place = taken.get(cell) ?? 0;
    taken.set(cell, place + 1);
    return { points: track.points, color: network.lines[id]!.color, offset: (place % 2 ? 1 : -1) * Math.ceil(place / 2) * 0.9 };
  });
  return ribbons(list, scale, 'network', 5, groundAt, strength);
}

/** A disc on the ground and a post with a plate at every stop: of the buses, or of everything on rails. */
function createStations(network: Network, scale: IUniform<number>, groundAt: GroundAt, bus: boolean): Group {
  const stations = new Map<string, { x: number; z: number; sign: string }>();
  for (const track of Object.values(network.tracks)) {
    const mode = network.lines[track.line]?.mode;
    if ((mode === 'bus') !== bus) continue;
    for (const [id, , at] of track.stops) if (!stations.has(id)) stations.set(id, { ...pointOn(track, at), sign: isMetrobus(track.line) ? '#e09600' : mode === 'commuter' || mode === 'longDistance' ? '#e2571e' : '#c4151c' });
  }
  const list = [...stations.values()];
  const disc = new InstancedMesh(
    new CircleGeometry(1, 20).rotateX(-Math.PI / 2),
    groundMaterial(bus ? 'bus-stop' : 'station', '#ffffff', {
      uniforms: { uScale: scale },
      vertexHead: 'uniform float uScale; varying float vOut; varying vec3 vSign; attribute vec3 plate;',
      vertex: `vOut = length(position.xz); vSign = plate; transformed.xz *= ${bus ? '2.4' : '6.5'} * pow(uScale, 0.9);`,
      fragmentHead: 'varying float vOut; varying vec3 vSign;',
      color: 'diffuseColor.rgb = mix(vec3(0.96, 0.95, 0.92), vSign, smoothstep(0.60, 0.68, vOut));',
      emissive: 'totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.5;',
    }),
    list.length,
  );
  disc.renderOrder = -38;
  const post = new InstancedMesh(
    signpost(),
    litMaterial('station-post', { color: '#ffffff', side: 2 }, {
      vertexHead: 'varying float vHigh; varying vec3 vSign; attribute vec3 plate;',
      vertex: 'vHigh = position.y; vSign = plate; transformed *= max(1.0, uLift);',
      fragmentHead: 'varying float vHigh; varying vec3 vSign;',
      color: 'diffuseColor.rgb = vHigh > 3.9 ? vSign : vec3(0.35, 0.37, 0.42);',
      emissive: 'totalEmissiveRadiance += (vHigh > 3.9 ? vSign : vec3(0.0)) * uNight * 1.2;',
    }),
    list.length,
  );
  const plate = new InstancedBufferAttribute(new Float32Array(list.length * 3), 3);
  list.forEach(({ x, z, sign }, i) => {
    const place = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, groundAt(x, z), z, 1];
    disc.instanceMatrix.array.set(place, i * 16);
    place[12]! += 5;
    post.instanceMatrix.array.set(place, i * 16);
    const { r, g, b } = new Color(sign);
    plate.setXYZ(i, r, g, b);
  });
  for (const mesh of [disc, post]) {
    mesh.geometry.setAttribute('plate', plate);
    mesh.frustumCulled = false;
  }
  return new Group().add(disc, post);
}

function signpost(): BufferGeometry {
  const quad = (x0: number, y0: number, x1: number, y1: number, z: number) => [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z];
  const faces = [...quad(-0.12, 0, 0.12, 4, 0), ...quad(-1.1, 4, 1.1, 6.2, 0.1), ...quad(-1.1, 4, 1.1, 6.2, -0.1)];
  const crossed = faces.map((_, i) => (i % 3 === 0 ? faces[i + 2]! : i % 3 === 2 ? faces[i - 2]! : faces[i]!));
  return new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from([...faces, ...crossed]), 3));
}

