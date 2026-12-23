import {
  Color,
  DirectionalLight,
  FogExp2,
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
  Vector2,
  Vector3,
  WebGLRenderer,
  type Group,
} from 'three';
import type { CityData } from '../domain/model.ts';
import type { SunPosition } from '../domain/sun.ts';
import { CameraRig, type View } from './camera.ts';
import type { CityModel } from './city-model.ts';
import { createLandmarks } from './landmarks.ts';
import { lightFor } from './light.ts';
import { AirBalloons, BALLOON_HEIGHT, BikeColumns, ParkingDials, TILE_HEIGHT } from './markers.ts';
import { uniforms } from './materials.ts';
import { project } from './projection.ts';
import { Signs } from './signs.ts';
import { Cars, middleOfStretch, nearestStretch, TrafficRibbons } from './streets.ts';
import { bakeOcclusion, createBuildings, createGround } from './terrain.ts';
import { createTrees } from './trees.ts';

export type LayerId = 'bikes' | 'traffic' | 'air' | 'parking';

export interface Selection {
  layer: LayerId;
  id: string;
}

export interface SceneOptions {
  canvas: HTMLCanvasElement;
  labels: HTMLElement;
  model: CityModel;
  /** Phones and small machines: fewer pixels, trees, cars and shadow texels. */
  lite: boolean;
  reducedMotion: boolean;
  onSelect: (selection: Selection | null) => void;
  onUserMove: () => void;
}

/** The part of the city that has buildings; the occlusion texture covers exactly this. */
const BUILT = { minX: -5000, maxX: 5700, minZ: -3600, maxZ: 3400 };
const PICK_RADIUS_PX = 26;
const RISE_SECONDS = 1.8;

/** Owns the WebGL side. Knows the domain model, and nothing about feeds, React or the network. */
export class CityScene {
  readonly rig: CameraRig;
  readonly #options: SceneOptions;
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #sun = new DirectionalLight('#ffffff', 1);
  readonly #fill = new HemisphereLight('#ffffff', '#ffffff', 1);
  readonly #fog = new FogExp2('#ffffff', 0.0001);
  readonly #buildings: Group;
  readonly #ribbons: TrafficRibbons;
  readonly #cars: Cars;
  readonly #bikes: BikeColumns;
  readonly #balloons = new AirBalloons();
  readonly #dials = new ParkingDials();
  readonly #signs: Signs;
  readonly #halo: Mesh;
  readonly #trafficShown = { value: 1 };
  readonly #size = new Vector2(1, 1);
  readonly #resize: ResizeObserver;
  readonly #shadow = { x: Infinity, z: Infinity, reach: 0, direction: new Vector3() };

  #inset = 0;
  #data: Partial<CityData> = {};
  #hidden = new Set<LayerId>();
  #selected: Selection | null = null;
  #lightDirection = new Vector3(0, 1, 0);
  #time = 0;
  #risen = 0;
  #last = 0;
  #frame = 0;
  #slowFrames = 0;
  #pixelRatio: number;

  constructor(options: SceneOptions) {
    this.#options = options;
    const { canvas, model, lite } = options;
    const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    this.#renderer = renderer;
    this.#pixelRatio = Math.min(devicePixelRatio, lite ? 1.6 : 2);
    renderer.setPixelRatio(this.#pixelRatio);

    this.#sun.castShadow = true;
    this.#sun.shadow.mapSize.setScalar(lite ? 2048 : 4096);
    this.#sun.shadow.bias = -0.0006;
    this.#scene.fog = this.#fog;
    this.#scene.add(this.#sun, this.#sun.target, this.#fill);

    this.#buildings = createBuildings(model.buildings);
    this.#ribbons = new TrafficRibbons(this.#trafficShown);
    this.#cars = new Cars(lite ? 900 : 2600);
    this.#bikes = new BikeColumns(320);
    this.#halo = new Mesh(
      new RingGeometry(0.78, 1, 48).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }),
    );
    this.#halo.visible = false;
    this.#halo.renderOrder = 10;
    this.#scene.add(
      createGround(model),
      this.#ribbons.mesh,
      this.#buildings,
      createLandmarks(),
      createTrees(model.trees, lite ? 2 : 1),
      this.#cars.group,
      this.#bikes.group,
      this.#balloons.group,
      this.#dials.group,
      this.#halo,
    );
    bakeOcclusion(renderer, this.#buildings, BUILT);

    this.rig = new CameraRig(canvas);
    this.rig.onUserMove = options.onUserMove;
    this.#signs = new Signs(options.labels);

    this.#resize = new ResizeObserver(() => this.#fit());
    this.#resize.observe(canvas);
    this.#fit();
    this.#listenForTaps(canvas);
    if (options.reducedMotion) this.#risen = 1;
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
    this.#renderer.shadowMap.needsUpdate = true;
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
    this.#trafficShown.value = layers.has('traffic') ? 0 : 1;
    this.#renderer.shadowMap.needsUpdate = true;
  }

  /** Pixels covered by the interface on the right-hand side. */
  setInset(pixels: number): void {
    this.#inset = pixels;
    this.#fit();
  }

  select(selection: Selection | null): void {
    this.#selected = selection;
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

  dispose(): void {
    cancelAnimationFrame(this.#frame);
    this.#resize.disconnect();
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
    const { distance } = this.rig.view;
    uniforms.lift.value = MathUtils.clamp((distance / 2600) ** 0.75, 0.55, 2.1);
    this.#fog.density = 0.62 / (distance + 5600);

    this.#rise(seconds);
    if (this.#bikes.tick(seconds, still)) this.#renderer.shadowMap.needsUpdate = true;
    if (!still) this.#cars.tick(seconds);
    this.#balloons.tick(this.#time, still);
    this.#dials.tick();
    this.#moveHalo();
    this.#aimShadows(distance);
    this.#renderer.render(this.#scene, this.rig.camera);
    this.#signs.tick(this.rig.camera, this.#size.x, this.#size.y);
  };

  /** The model grows out of its base when it first appears. */
  #rise(seconds: number): void {
    if (this.#risen >= 1 && this.#buildings.userData.settled) return;
    this.#risen = Math.min(1, this.#risen + seconds / RISE_SECONDS);
    const eased = 1 - (1 - this.#risen) ** 4;
    this.#buildings.scale.y = Math.max(0.001, eased) * this.#buildings.scale.x;
    this.#buildings.userData.settled = this.#risen >= 1;
    this.#renderer.shadowMap.needsUpdate = true;
  }

  /**
   * One shadow map follows the camera and is redrawn only when the view or the sun has moved
   * enough to notice. A still camera costs no shadow pass at all.
   */
  #aimShadows(distance: number): void {
    const { target } = this.rig.controls;
    const reach = MathUtils.clamp(distance * 1.05, 700, 5200);
    const shadow = this.#shadow;
    const moved = Math.hypot(target.x - shadow.x, target.z - shadow.z) > shadow.reach * 0.12;
    const zoomed = Math.abs(reach / (shadow.reach || 1) - 1) > 0.18;
    const turned = shadow.direction.distanceToSquared(this.#lightDirection) > 1e-6;
    if (moved || zoomed || turned) {
      Object.assign(shadow, { x: target.x, z: target.z, reach });
      shadow.direction.copy(this.#lightDirection);
      const camera = this.#sun.shadow.camera;
      camera.left = camera.bottom = -reach;
      camera.right = camera.top = reach;
      camera.near = 10;
      camera.far = 24_000;
      camera.updateProjectionMatrix();
      this.#sun.target.position.set(target.x, 0, target.z);
      this.#sun.position.copy(this.#sun.target.position).addScaledVector(this.#lightDirection, 12_000);
      this.#renderer.shadowMap.needsUpdate = true;
    }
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
    this.#renderer.setSize(clientWidth, clientHeight, false);
    const { camera } = this.rig;
    camera.aspect = clientWidth / clientHeight;
    camera.fov = camera.aspect < 0.8 ? 50 : 38;
    if (this.#inset) camera.setViewOffset(clientWidth, clientHeight, this.#inset / 2, 0, clientWidth, clientHeight);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  // ---- picking -------------------------------------------------------------------------

  #listenForTaps(canvas: HTMLCanvasElement): void {
    let down: { x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (event) => (down = { x: event.offsetX, y: event.offsetY }));
    canvas.addEventListener('pointerup', (event) => {
      const isTap = down && Math.hypot(event.offsetX - down.x, event.offsetY - down.y) < 6;
      down = null;
      if (isTap && event.button === 0) this.#options.onSelect(this.#pick(event.offsetX, event.offsetY));
    });
    canvas.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse' || event.buttons) return;
      canvas.style.cursor = this.#pick(event.offsetX, event.offsetY) ? 'pointer' : '';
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

    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((x / this.#size.x) * 2 - 1, 1 - (y / this.#size.y) * 2), this.rig.camera);
    const ground = ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
    const id = ground && nearestStretch(ground.x, ground.z, 14 * uniforms.lift.value);
    return id && this.#data.traffic?.some((segment) => segment.id === id) ? { layer: 'traffic', id } : null;
  }

  *#pickable(): Generator<{ selection: Selection; foot: Vector3; top: Vector3 }> {
    const lift = uniforms.lift.value;
    const { bikes = [], air = [], parking = [] } = this.#data;
    const at = (place: { lon: number; lat: number }, y: number) => {
      const [x, z] = project(place.lon, place.lat);
      return new Vector3(x, y, z);
    };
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
    const place = this.#data[layer]?.find((candidate) => candidate.id === id);
    if (!place) return null;
    const [x, z] = project(place.lon, place.lat);
    return new Vector3(x, 0, z);
  }

  #moveHalo(): void {
    const at = this.#selected && this.#positionOf(this.#selected);
    this.#halo.visible = at !== null;
    if (!at) return;
    const breath = this.#options.reducedMotion ? 1 : 1 + Math.sin(this.#time * 3.2) * 0.08;
    this.#halo.position.set(at.x, 2, at.z);
    this.#halo.scale.setScalar(34 * uniforms.lift.value * breath);
    (this.#halo.material as MeshBasicMaterial).color = HALO;
  }
}

const HALO = new Color('#fff6dc');
