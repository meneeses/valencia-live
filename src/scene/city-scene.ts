import {
  Color,
  ConeGeometry,
  DirectionalLight,
  FogExp2,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  Plane,
  Raycaster,
  RingGeometry,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  BufferGeometry,
  Float32BufferAttribute,
  Points,
  PointsMaterial,
  CanvasTexture,
  SRGBColorSpace,
} from 'three';
import type { CityData } from '../domain/model.ts';
import type { SunPosition } from '../domain/sun.ts';
import { CameraRig, type View } from './camera.ts';
import type { ChunkModel, BaseModel } from './region-model.ts';
import { heightAt } from './drape.ts';
import { createLandmarks } from './landmarks/index.ts';
import { lightFor } from './light.ts';
import { AirBalloons, BALLOON_HEIGHT, BikeColumns, ParkingDials, TILE_HEIGHT } from './markers.ts';
import { uniforms } from './materials.ts';
import { project } from '../domain/projection.ts';
import { Signs } from './signs.ts';
import { Cars, middleOfStretch, nearestStretch, TrafficRibbons } from './streets.ts';
import { Region } from './region.ts';
import { Transit, type Route } from './transit.ts';
import type { Network } from '../domain/timetable.ts';
import type { Vehicle } from '../domain/transit.ts';
import { CITY_CENTRE, CITY_REACH_KM } from '../domain/zones.ts';

export type LayerId = 'buses' | 'rail' | 'bikes' | 'traffic' | 'air' | 'parking';

export interface Selection {
  layer: LayerId;
  id: string;
}

export interface SceneOptions {
  canvas: HTMLCanvasElement;
  labels: HTMLElement;
  base: BaseModel;
  loadChunk: (key: string) => Promise<ChunkModel>;
  /** Phones and small machines: fewer pixels, trees, cars and shadow texels. */
  lite: boolean;
  reducedMotion: boolean;
  onSelect: (selection: Selection | null, byKeyboard?: boolean) => void;
  /** A tap where there is nothing but ground, in metres on the map. */
  onGround: (x: number, z: number) => void;
  onUserMove: () => void;
  /** Whether the camera looks at a place that the city's own services do not cover. */
  onLeaveCity: (outside: boolean) => void;
}

const PICK_RADIUS_PX = 26;
const KEYBOARD_REACH_PX = 300;
/** Closer than this a vehicle is recognised by its shape and its plate, and needs no ring. */
const RING_FROM_METRES = 600;
/** Shadows of vehicles on the move are refreshed this often, not on every frame. */
const SHADOW_SECONDS = 0.12;
/** How far away the lamp that stands for the sun hangs. */
const SUN_METRES = 12_000;
const SHADOW_STEP = 1.35;

/** Owns the WebGL side. Knows the domain model, and nothing about feeds, React or the network. */
export class CityScene {
  readonly rig: CameraRig;
  readonly #options: SceneOptions;
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #sun = new DirectionalLight('#ffffff', 1);
  readonly #fill = new HemisphereLight('#ffffff', '#ffffff', 1);
  readonly #fog = new FogExp2('#ffffff', 0.0001);
  readonly #region: Region;
  readonly #ribbons: TrafficRibbons;
  readonly #cars: Cars;
  readonly #bikes: BikeColumns;
  readonly #balloons = new AirBalloons();
  readonly #dials = new ParkingDials();
  readonly #signs: Signs;
  readonly #halo: Mesh;
  readonly #pin: Group;
  readonly #me: Group;
  readonly #marks = createMarks();
  readonly #trafficShown = { value: 1 };
  readonly #size = new Vector2(1, 1);
  readonly #resize: ResizeObserver;
  readonly #groundAt: (x: number, z: number) => number;
  readonly #shadow = { x: Infinity, z: Infinity, reach: 0, direction: new Vector3() };

  /** Told whenever the camera has moved. The compass listens. */
  onView: (view: View) => void = () => {};

  #inset = { right: 0, bottom: 0 };
  #data: Partial<CityData> = {};
  #hidden = new Set<LayerId>();
  #selected: Selection | null = null;
  #lightDirection = new Vector3(0, 1, 0);
  #time = 0;
  #transit: Transit | null = null;
  #route: Route | null = null;
  /** Vehicles of an open line that nobody reports: where the timetable expects them. */
  #expected: readonly Vehicle[] = [];
  #outside = false;
  /** Half of what has to stay in view of the vehicle that the camera follows, in metres; or 0. */
  #subjectReach = 0;
  #shadowAge = 0;
  #lastFrom = NaN;
  #lastPitch = NaN;
  #last = 0;
  #frame = 0;
  #slowFrames = 0;
  #pixelRatio: number;

  constructor(options: SceneOptions) {
    this.#options = options;
    const { canvas, base, lite } = options;
    const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    this.#renderer = renderer;
    // Many surfaces carry values that are the same on all three corners. Taken from the first corner
    // instead of the last, Direct3D needs no extra stage for them, which makes every frame cheaper.
    const corners = renderer.getContext().getExtension('WEBGL_provoking_vertex') as { provokingVertexWEBGL(mode: number): void; FIRST_VERTEX_CONVENTION_WEBGL: number } | null;
    corners?.provokingVertexWEBGL(corners.FIRST_VERTEX_CONVENTION_WEBGL);
    // On a plain screen a computer draws a few more pixels than it shows: thin edges stop crawling.
    // `#adapt` takes them back where that is too much.
    this.#pixelRatio = lite ? Math.min(devicePixelRatio, 1.6) : MathUtils.clamp(devicePixelRatio, 1.25, 2);
    renderer.setPixelRatio(this.#pixelRatio);

    this.#sun.castShadow = true;
    this.#sun.shadow.mapSize.setScalar(lite ? 2048 : 4096);
    this.#scene.fog = this.#fog;
    this.#scene.add(this.#sun, this.#sun.target, this.#fill);

    this.#region = new Region(options);
    this.#ribbons = new TrafficRibbons(this.#trafficShown);
    this.#cars = new Cars(lite ? 900 : 2600);
    this.#bikes = new BikeColumns(320);
    this.#halo = new Mesh(
      new RingGeometry(0.78, 1, 48).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }),
    );
    this.#halo.visible = false;
    this.#halo.renderOrder = 10;
    this.#pin = createPin();
    this.#me = createMe();
    this.#scene.add(
      this.#pin,
      this.#me,
      this.#marks,
      this.#region.group,
      this.#ribbons.mesh,
      createLandmarks(base.hills.near),
      this.#cars.group,
      this.#bikes.group,
      this.#balloons.group,
      this.#dials.group,
      this.#halo,
    );
    this.#region.paintShore(renderer);

    this.#groundAt = (x, z) => heightAt(base.hills.near, x, z);
    this.rig = new CameraRig(canvas, this.#groundAt);
    this.rig.onUserMove = options.onUserMove;
    this.#signs = new Signs(options.labels);

    this.#resize = new ResizeObserver(() => this.#fit());
    this.#resize.observe(canvas);
    this.#fit();
    this.#listenForTaps(canvas);
    this.#listenForEnter(canvas);
    this.#frame = requestAnimationFrame(this.#render);
  }

  // ---- what the app can tell the scene -------------------------------------------------

  setData(data: Partial<CityData>): void {
    const old = this.#data;
    this.#data = data;
    if (data.bikes && data.bikes !== old.bikes) this.#bikes.update(data.bikes);
    if (data.traffic && data.traffic !== old.traffic) this.#ribbons.update(data.traffic);
    if (data.flow && data.flow !== old.flow) this.#cars.update(data.flow);
    if (data.air && data.air !== old.air) this.#balloons.update(data.air);
    if (data.parking && data.parking !== old.parking) this.#dials.update(data.parking);
    if (data.weather && data.weather !== old.weather) {
      const towards = MathUtils.degToRad(data.weather.windFromDeg + 180);
      const strength = Math.min(1, data.weather.windKmh / 30);
      uniforms.wind.value.set(Math.sin(towards) * strength, -Math.cos(towards) * strength);
    }
    if ([data.buses, data.trains, data.longDistance, data.metro].some((list, i) => list !== [old.buses, old.trains, old.longDistance, old.metro][i])) {
      this.#transit?.update(this.#vehicles());
    }
    this.#renderer.shadowMap.needsUpdate = true;
  }

  /** Lines and tracks arrive after the first picture. Without them there are no vehicles. */
  setNetwork(network: Network): void {
    this.#transit = new Transit(network, this.#groundAt);
    this.#scene.add(this.#transit.group);
    this.setHidden(this.#hidden);
    this.#transit.setRoute(this.#route);
    this.#transit.update(this.#vehicles());
  }

  /** Draws a line or a journey on the ground until it is taken away with null. */
  setRoute(route: Route | null): void {
    this.#route = route;
    this.#transit?.setRoute(route);
  }

  setExpected(vehicles: readonly Vehicle[]): void {
    this.#expected = vehicles;
    this.#transit?.update(this.#vehicles());
  }

  /** Looks at all of these points at once, from the side the camera is on. */
  frame(points: readonly number[], seconds = 1.6): void {
    if (points.length < 2) return;
    const { from } = this.rig.view;
    const [sin, cos] = [Math.sin(MathUtils.degToRad(from)), Math.cos(MathUtils.degToRad(from))];
    const box = { left: Infinity, right: -Infinity, near: Infinity, far: -Infinity };
    for (let i = 0; i < points.length; i += 2) {
      const [x, z] = [points[i]!, points[i + 1]!];
      const [side, deep] = [x * cos + z * sin, x * sin - z * cos];
      box.left = Math.min(box.left, side);
      box.right = Math.max(box.right, side);
      box.near = Math.min(box.near, deep);
      box.far = Math.max(box.far, deep);
    }
    const [side, deep] = [(box.left + box.right) / 2, (box.near + box.far) / 2];
    const { camera } = this.rig;
    const tall = 2 * Math.tan(MathUtils.degToRad(camera.fov / 2));
    const { right, bottom } = this.#inset;
    const [freeWide, freeTall] = [1 - Math.abs(right) / this.#size.x, 1 - bottom / this.#size.y];
    const pitch = 52;
    const distance = Math.max(((box.right - box.left) / (tall * camera.aspect * freeWide)) * 1.35, ((box.far - box.near) / (tall * freeTall)) * 1.25, 500);
    void this.fly({ x: side * cos + deep * sin, z: side * sin - deep * cos, distance: Math.min(distance, 40_000), from, pitch }, seconds);
  }

  #vehicles(): Vehicle[] {
    const { buses = [], trains = [], longDistance = [], metro = [] } = this.#data;
    return [...buses, ...trains, ...longDistance, ...metro, ...this.#expected];
  }

  setSun(sun: SunPosition): void {
    const light = lightFor(sun);
    this.#lightDirection.copy(light.direction);
    this.#sun.color.copy(light.key);
    this.#sun.intensity = light.keyIntensity;
    this.#fill.color.copy(light.skyFill);
    this.#fill.groundColor.copy(light.groundFill);
    this.#fill.intensity = light.fillIntensity;
    this.#fog.color.copy(light.horizon);
    this.#renderer.toneMappingExposure = light.exposure;
    uniforms.night.value = light.night;
    uniforms.sun.value.copy(light.night > 0.75 ? light.direction : light.sunDirection);
    uniforms.key.value.copy(light.key).multiplyScalar(light.keyIntensity / 3);
    uniforms.zenith.value.copy(light.zenith);
    uniforms.horizon.value.copy(light.horizon);
    uniforms.glow.value.copy(light.glow);
  }

  setHidden(layers: ReadonlySet<LayerId>): void {
    this.#hidden = new Set(layers);
    this.#bikes.group.visible = !layers.has('bikes');
    this.#balloons.group.visible = !layers.has('air');
    this.#dials.group.visible = !layers.has('parking');
    this.#cars.group.visible = !layers.has('traffic');
    this.#transit?.setHidden({ bus: layers.has('buses'), rail: layers.has('rail') });
    this.#trafficShown.value = layers.has('traffic') ? 0 : 1;
    this.#renderer.shadowMap.needsUpdate = true;
  }

  /** Pixels covered by the interface at the bottom, and on the right-hand side: below zero for the left. */
  setInset(right: number, bottom: number): void {
    this.#inset = { right, bottom };
    this.#fit();
  }

  select(selection: Selection | null): void {
    this.#selected = selection;
    if (!selection) this.stopFollowing();
    const vehicle = isVehicle(selection) && this.#vehicles().find(({ id }) => id === selection.id);
    const name = vehicle && this.#transit?.describe(vehicle);
    this.#signs.setPlate(vehicle && name ? { text: vehicle.line, color: name.color, live: vehicle.basis === 'live' } : null);
  }

  /** A needle in the map, on the place that was searched for or touched. */
  setPin(at: { x: number; z: number } | null): void {
    this.#pin.visible = at !== null;
    if (at) this.#pin.position.set(at.x, this.#groundAt(at.x, at.z), at.z);
  }

  /** Many places of one kind, as dots that keep their size on the screen. */
  setMarks(spots: readonly { x: number; z: number }[], color: string): void {
    const points = this.#marks;
    points.visible = spots.length > 0;
    if (!points.visible) return;
    points.geometry.dispose();
    points.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(spots.flatMap(({ x, z }) => [x, this.#groundAt(x, z) + 1, z]), 3));
    points.material.map?.dispose();
    points.material.map = dotTexture(color);
    points.material.needsUpdate = true;
  }

  /** The visitor's own place: a dot on the ground, as on every map that people know. */
  setMe(at: { x: number; z: number } | null): void {
    this.#me.visible = at !== null;
    if (at) this.#me.position.set(at.x, this.#groundAt(at.x, at.z) + 0.6, at.z);
  }

  /** Travels with a bus or a train until the visitor drags the map away; from above, or riding just behind it. */
  follow(id: string, onEnd: () => void, ride = false): void {
    const at = () => this.#transit?.positionOf(id) ?? null;
    const start = at();
    const vehicle = this.#vehicles().find((v) => v.id === id);
    if (!start || !vehicle || !this.#transit) return onEnd();
    const { length } = this.#transit.describe(vehicle);
    // The whole vehicle in about a third of the picture, from behind and to one side: along
    // its own street there is the least in the way.
    const upright = this.rig.camera.aspect < 0.8 ? 1.5 : 1;
    const distance = MathUtils.clamp(26 + length * 1.7, 55, 230) * upright;
    const from = MathUtils.radToDeg(Math.atan2(-start.dx, start.dz)) + 32;
    this.#subjectReach = 7 + length * 0.45;
    const behind = () => {
      const now = at();
      return now && MathUtils.radToDeg(Math.atan2(-now.dx, now.dz)) + 7;
    };
    const leader = ride ? { at, behind, view: { distance: MathUtils.clamp(24 + length * 0.75, 48, 120), from: behind()!, pitch: 15 } } : { at, view: { distance, from, pitch: 34 } };
    this.rig.follow(leader, () => (this.stopFollowing(), onEnd()), this.#options.reducedMotion);
  }

  stopFollowing(): void {
    this.#subjectReach = 0;
    // Only then: letting go also ends a flight, and closing a card must not stop the way to the next place.
    if (this.rig.isFollowing) this.rig.follow(null);
  }

  /** Flies close to a selected thing, from the side the camera is already on. */
  focus(selection: Selection): void {
    const at = this.#positionOf(selection);
    if (!at) return;
    const { distance, from } = this.rig.view;
    this.fly({ x: at.x, z: at.z, distance: Math.min(distance, 1_300), from, pitch: 38 }, 1.6);
  }

  fly(view: View, seconds: number): Promise<boolean> {
    return this.rig.flyTo(view, this.#options.reducedMotion ? 0 : seconds);
  }

  /** One notch closer or further, one turn, or one tilt: what the buttons do. */
  nudge(change: { closer?: number; from?: number; pitch?: number }): void {
    const { closer = 1, ...rest } = change;
    const view = { ...this.rig.view, ...rest };
    view.distance = MathUtils.clamp(view.distance * closer, 45, 46_000);
    void this.fly(view, 0.45);
  }

  dispose(): void {
    cancelAnimationFrame(this.#frame);
    this.#resize.disconnect();
    this.#region.dispose();
    this.rig.controls.dispose();
    this.#renderer.dispose();
    this.#options.labels.replaceChildren();
  }

  // ---- every frame ---------------------------------------------------------------------

  readonly #render = (now: number): void => {
    this.#frame = requestAnimationFrame(this.#render);
    const seconds = Math.min(0.1, (now - (this.#last || now)) / 1000);
    this.#last = now;
    this.#adapt(seconds);

    const still = this.#options.reducedMotion;
    if (!still) this.#time += seconds;
    uniforms.time.value = this.#time;

    this.rig.tick(seconds);
    const view = this.rig.view;
    const { distance } = view;
    if (Math.abs(view.from - this.#lastFrom) > 0.2 || Math.abs(view.pitch - this.#lastPitch) > 0.5 || Number.isNaN(this.#lastFrom)) {
      [this.#lastFrom, this.#lastPitch] = [view.from, view.pitch];
      this.onView(view);
    }
    const { target } = this.rig.controls;
    const { position } = this.rig.camera;
    const grown = this.#region.tick(seconds, { eye: { x: position.x, z: position.z }, target: { x: target.x, z: target.z }, distance }, this.#renderer);
    if (grown) this.#renderer.shadowMap.needsUpdate = true;
    this.#checkCity(target.x, target.z);
    this.#transit?.tick(seconds, Date.now(), distance);
    this.#transit?.highlight(isVehicle(this.#selected) ? this.#selected.id : null);
    if (distance < 1_500 && (this.#shadowAge += seconds) > SHADOW_SECONDS) {
      this.#shadowAge = 0;
      this.#renderer.shadowMap.needsUpdate = true;
    }
    this.#clearView(distance);
    uniforms.lift.value = MathUtils.clamp((distance / 2600) ** 0.75, 0.24, 2.1);
    this.#fog.density = 0.62 / (distance + 5600);

    if (this.#bikes.tick(seconds, still)) this.#renderer.shadowMap.needsUpdate = true;
    this.#cars.tick(still ? 0 : seconds, position);
    this.#balloons.tick(this.#time, still);
    this.#dials.tick();
    this.#moveHalo();
    if (this.#pin.visible) this.#pin.scale.setScalar(MathUtils.clamp(this.rig.camera.position.distanceTo(this.#pin.position) * 0.05, 6, 1_500));
    if (this.#me.visible) this.#me.scale.setScalar(MathUtils.clamp(this.rig.camera.position.distanceTo(this.#me.position) * 0.0085, 2, 300));
    this.#aimShadows(distance);
    this.#renderer.render(this.#scene, this.rig.camera);
    const selected = isVehicle(this.#selected) && this.#transit?.positionOf(this.#selected.id);
    this.#signs.tick(this.rig.camera, this.#size.x, this.#size.y, selected ? new Vector3(selected.x, selected.y + Math.max(6, distance * 0.012), selected.z) : null);
  };

  /** Buildings turn see-through where they would hide the vehicle that the camera follows. */
  #clearView(distance: number): void {
    const at = this.#subjectReach > 0 && isVehicle(this.#selected) ? this.#transit?.positionOf(this.#selected.id) : null;
    // Once the visitor has zoomed out to look at the city, the city stays whole.
    const reach = at && distance < 900 ? this.#subjectReach : 0;
    uniforms.subject.value.set(at?.x ?? 0, (at?.y ?? 0) + 2, at?.z ?? 0, reach);
  }

  #checkCity(x: number, z: number): void {
    const [cityX, cityZ] = project(CITY_CENTRE.lon, CITY_CENTRE.lat);
    const outside = Math.hypot(x - cityX, z - cityZ) > CITY_REACH_KM * 1_000 * (this.#outside ? 0.96 : 1);
    if (outside === this.#outside) return;
    this.#outside = outside;
    this.#options.onLeaveCity(outside);
  }

  /**
   * One shadow map follows the camera and is redrawn only when the view or the sun has moved
   * enough to notice. A still camera costs no shadow pass at all.
   */
  #aimShadows(distance: number): void {
    const { target } = this.rig.controls;
    // In steps, so that zooming does not redraw every edge at every notch of the wheel.
    const reach = MathUtils.clamp(260 * SHADOW_STEP ** Math.round(Math.log((distance * 1.15) / 260) / Math.log(SHADOW_STEP)), 260, 5_200);
    // From very high up the shadows would only cover the middle of the picture.
    this.#sun.shadow.intensity = 1 - MathUtils.smoothstep(distance, 8_000, 13_000);
    const shadow = this.#shadow;
    const moved = Math.hypot(target.x - shadow.x, target.z - shadow.z) > shadow.reach * 0.12;
    // Halfway between two steps it stays where it is.
    const zoomed = reach !== shadow.reach && Math.abs(Math.log((distance * 1.15) / (shadow.reach || 1))) > Math.log(SHADOW_STEP) * 0.62;
    const turned = shadow.direction.distanceToSquared(this.#lightDirection) > 1e-6;
    if (moved || zoomed || turned) {
      const spread = zoomed ? reach : shadow.reach;
      Object.assign(shadow, { x: target.x, z: target.z, reach: spread });
      shadow.direction.copy(this.#lightDirection);
      const camera = this.#sun.shadow.camera;
      camera.left = camera.bottom = -spread;
      camera.right = camera.top = spread;
      // Only as deep as the city below: the slack that keeps a roof from shading itself is then a
      // matter of a texel, and shadows start at the foot of what throws them.
      camera.near = Math.max(10, SUN_METRES - spread * 1.6 - 1_500);
      camera.far = SUN_METRES + spread * 1.6 + 1_500;
      const texel = (2 * spread) / this.#sun.shadow.mapSize.x;
      this.#sun.shadow.bias = -(0.1 + 1.5 * texel) / (camera.far - camera.near);
      this.#sun.shadow.normalBias = 1.5 * texel;
      camera.updateProjectionMatrix();
      this.#sun.target.position.copy(this.#onShadowTexel(target.x, target.z, texel));
      this.#sun.position.copy(this.#sun.target.position).addScaledVector(this.#lightDirection, SUN_METRES);
      this.#renderer.shadowMap.needsUpdate = true;
    }
  }

  /** The nearest point that keeps every texel of the shadow map where it was: shadows then stand still while the map moves. */
  #onShadowTexel(x: number, z: number, texel: number): Vector3 {
    const right = new Vector3(0, 1, 0).cross(this.#lightDirection).normalize();
    const up = this.#lightDirection.clone().cross(right);
    const at = new Vector3(x, 0, z);
    const snap = (axis: Vector3) => Math.round(at.dot(axis) / texel) * texel - at.dot(axis);
    return at.addScaledVector(right, snap(right)).addScaledVector(up, snap(up));
  }

  /** Trades sharpness for speed when the machine cannot keep up. */
  #adapt(seconds: number): void {
    this.#slowFrames = seconds > 0.034 ? this.#slowFrames + 1 : Math.max(0, this.#slowFrames - 0.5);
    if (this.#slowFrames < 45 || this.#pixelRatio <= 0.8) return;
    this.#slowFrames = 0;
    this.#pixelRatio = Math.max(0.8, this.#pixelRatio * 0.8);
    this.#renderer.setPixelRatio(this.#pixelRatio);
  }

  #fit(): void {
    const { clientWidth, clientHeight } = this.#options.canvas;
    if (!clientWidth || !clientHeight) return;
    this.#size.set(clientWidth, clientHeight);
    const { camera } = this.rig;
    camera.aspect = clientWidth / clientHeight;
    camera.fov = camera.aspect < 0.8 ? 50 : 38;
    uniforms.pixel.value = (2 * Math.tan(MathUtils.degToRad(camera.fov / 2))) / clientHeight;
    const { right, bottom } = this.#inset;
    if (right || bottom) camera.setViewOffset(clientWidth, clientHeight, right / 2, bottom / 2, clientWidth, clientHeight);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    const canvas = this.#renderer.getSize(new Vector2());
    if (canvas.x === clientWidth && canvas.y === clientHeight) return;
    // A new size wipes the canvas, so it is painted again before anyone sees it empty.
    this.#renderer.setSize(clientWidth, clientHeight, false);
    this.#renderer.render(this.#scene, camera);
  }

  // ---- picking -------------------------------------------------------------------------

  #listenForTaps(canvas: HTMLCanvasElement): void {
    let down: { x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (event) => (down = { x: event.offsetX, y: event.offsetY }));
    canvas.addEventListener('pointerup', (event) => {
      const isTap = down && Math.hypot(event.offsetX - down.x, event.offsetY - down.y) < 6;
      down = null;
      if (!isTap || event.button !== 0) return;
      const found = this.#pick(event.offsetX, event.offsetY);
      const ground = found ? null : this.#groundUnder(event.offsetX, event.offsetY);
      if (ground) this.#options.onGround(ground.x, ground.z);
      else this.#options.onSelect(found);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse' || event.buttons) return;
      canvas.style.cursor = this.#pick(event.offsetX, event.offsetY) ? 'pointer' : '';
    });
  }

  /** Without a pointer: Enter takes what is nearest to the middle, and the next one each time. */
  #listenForEnter(canvas: HTMLCanvasElement): void {
    const seen = new Set<string>();
    canvas.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.repeat) return;
      event.preventDefault();
      const middle = this.#toScreen(this.rig.controls.target);
      if (!middle) return;
      const near = [...this.#pickable()]
        .flatMap(({ selection, foot }) => {
          const at = this.#toScreen(foot);
          const distance = at ? at.distanceTo(middle) : Infinity;
          return distance < KEYBOARD_REACH_PX ? [{ selection, key: `${selection.layer} ${selection.id}`, distance }] : [];
        })
        .sort((a, b) => a.distance - b.distance);
      let next = near.find(({ key }) => !seen.has(key));
      if (!next) {
        seen.clear();
        next = near[0];
      }
      if (!next) return;
      seen.add(next.key);
      this.#options.onSelect(next.selection, true);
    });
  }

  /** In screen space: a thin column is easy to see and hard to hit, above all with a thumb. */
  #pick(x: number, y: number): Selection | null {
    let best: Selection | null = null;
    let bestDistance = PICK_RADIUS_PX;
    for (const { selection, foot, top } of this.#pickable()) {
      const a = this.#toScreen(foot);
      const b = this.#toScreen(top);
      if (!a || !b) continue;
      const along = MathUtils.clamp(((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / (a.distanceToSquared(b) || 1), 0, 1);
      const distance = Math.hypot(x - a.x - (b.x - a.x) * along, y - a.y - (b.y - a.y) * along);
      if (distance < bestDistance) [best, bestDistance] = [selection, distance];
    }
    if (best || this.#hidden.has('traffic')) return best;

    const ground = this.#groundUnder(x, y);
    const id = ground && nearestStretch(ground.x, ground.z, 14 * uniforms.lift.value);
    return id && this.#data.traffic?.some((segment) => segment.id === id) ? { layer: 'traffic', id } : null;
  }

  #groundUnder(x: number, y: number): Vector3 | null {
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((x / this.#size.x) * 2 - 1, 1 - (y / this.#size.y) * 2), this.rig.camera);
    return ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
  }

  *#pickable(): Generator<{ selection: Selection; foot: Vector3; top: Vector3 }> {
    const lift = uniforms.lift.value;
    const { bikes = [], air = [], parking = [] } = this.#data;
    const at = (place: { lon: number; lat: number }, y: number) => {
      const [x, z] = project(place.lon, place.lat);
      return new Vector3(x, y, z);
    };
    for (const { vehicle, x, y, z, toFront } of this.#transit?.visible() ?? []) {
      yield { selection: { layer: vehicle.mode === 'bus' ? 'buses' : 'rail', id: vehicle.id }, foot: new Vector3(x - toFront[0], y + 2, z - toFront[1]), top: new Vector3(x + toFront[0], y + 2, z + toFront[1]) };
    }
    if (!this.#hidden.has('air')) {
      for (const place of air) {
        const height = BALLOON_HEIGHT * Math.max(0.8, lift * 0.8);
        yield { selection: { layer: 'air', id: place.id }, foot: at(place, height), top: at(place, height) };
      }
    }
    if (!this.#hidden.has('parking')) {
      for (const place of parking) yield { selection: { layer: 'parking', id: place.id }, foot: at(place, 0), top: at(place, 26 * lift) };
    }
    if (!this.#hidden.has('bikes')) {
      for (const place of bikes) {
        yield { selection: { layer: 'bikes', id: place.id }, foot: at(place, 0), top: at(place, place.bikes * TILE_HEIGHT * lift) };
      }
    }
  }

  #toScreen(point: Vector3): Vector2 | null {
    const { x, y, z } = point.project(this.rig.camera);
    return z < 1 ? new Vector2(((x + 1) / 2) * this.#size.x, ((1 - y) / 2) * this.#size.y) : null;
  }

  #positionOf({ layer, id }: Selection): Vector3 | null {
    if (layer === 'traffic') {
      const middle = middleOfStretch(id);
      return middle && new Vector3(middle[0], 0, middle[1]);
    }
    if (layer === 'buses' || layer === 'rail') {
      const at = this.#transit?.positionOf(id);
      return at ? new Vector3(at.x, at.y, at.z) : null;
    }
    const place = this.#data[layer]?.find((candidate) => candidate.id === id);
    if (!place) return null;
    const [x, z] = project(place.lon, place.lat);
    return new Vector3(x, 0, z);
  }

  #moveHalo(): void {
    const at = this.#selected && this.#positionOf(this.#selected);
    this.#halo.visible = at !== null && !(isVehicle(this.#selected) && this.rig.view.distance < RING_FROM_METRES);
    if (!at) return;
    const breath = this.#options.reducedMotion ? 1 : 1 + Math.sin(this.#time * 3.2) * 0.08;
    this.#halo.position.set(at.x, at.y + 2, at.z);
    this.#halo.scale.setScalar(34 * uniforms.lift.value * breath);
    (this.#halo.material as MeshBasicMaterial).color = HALO;
  }
}

const isVehicle = (selection: Selection | null): selection is Selection => selection?.layer === 'buses' || selection?.layer === 'rail';

const HALO = new Color('#fff6dc');

/** A saffron needle, one unit high, drawn over everything: it marks a place, and is not a thing in the city. */
function createMe(): Group {
  const me = new Group();
  for (const [i, [radius, color]] of ([[1.5, '#ffffff'], [1.05, '#1b6fe0']] as const).entries()) {
    const disc = new Mesh(new SphereGeometry(radius, 28, 12).scale(1, 0.35, 1), new MeshBasicMaterial({ color, depthTest: false, toneMapped: false, fog: false }));
    disc.renderOrder = 9 + i;
    disc.position.y = i * 0.12;
    me.add(disc);
  }
  me.visible = false;
  return me;
}

function createMarks(): Points<BufferGeometry, PointsMaterial> {
  const marks = new Points(new BufferGeometry(), new PointsMaterial({ size: 15 * Math.min(2, devicePixelRatio), sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
  marks.frustumCulled = false;
  marks.renderOrder = 8;
  marks.visible = false;
  return marks;
}

function dotTexture(color: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const draw = canvas.getContext('2d')!;
  for (const [radius, fill] of [[31, '#fffdf8'], [22, color]] as const) {
    draw.fillStyle = fill;
    draw.beginPath();
    draw.arc(32, 32, radius, 0, 7);
    draw.fill();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function createPin(): Group {
  const paint = (color: string) => new MeshBasicMaterial({ color, depthTest: false, toneMapped: false, fog: false });
  const parts = [
    new Mesh(new ConeGeometry(0.2, 0.62, 24).rotateX(Math.PI).translate(0, 0.31, 0), paint('#14306e')),
    new Mesh(new SphereGeometry(0.26, 24, 16).translate(0, 0.72, 0), paint('#14306e')),
    new Mesh(new SphereGeometry(0.17, 24, 16).translate(0, 0.72, 0), paint('#f2b11d')),
  ];
  const pin = new Group();
  parts.forEach((part, i) => (part.renderOrder = 11 + i));
  pin.add(...parts);
  pin.visible = false;
  return pin;
}
