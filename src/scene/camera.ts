import { MathUtils, PerspectiveCamera, Spherical, Vector3 } from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';

/** A camera position said the way a person would: look at this, from this far, from that side. */
export interface View {
  x: number;
  z: number;
  distance: number;
  /** Degrees; the camera stands on this side of the target, clockwise from north. */
  from: number;
  /** Degrees above the ground. */
  pitch: number;
}

/** Something that moves, and where from to look at it. */
export interface Leader {
  at: () => { x: number; z: number } | null;
  view: Pick<View, 'distance' | 'from' | 'pitch'>;
  /** Rides along: the camera keeps to this side, whatever way the road turns. */
  behind?: () => number | null;
}

interface Flight {
  start: View;
  end: View;
  elapsed: number;
  seconds: number;
  ease: (t: number) => number;
  done: (arrived: boolean) => void;
}

/** The region with its edges out of sight: from Sagunto to the Albufera, from Betera to the sea. */
const LIMITS = { minX: -15_500, maxX: 14_000, minZ: -26_500, maxZ: 20_500, near: 45, far: 46_000 };
/** How the camera comes closer to what it follows: three quarters of the way in half a second. */
const APPROACH_PER_SECOND = 2.8;
const APPROACH_SECONDS = 2.6;
/** How fast the ride turns into a bend. */
const TURN_PER_SECOND = 1.6;
/** How far the visitor has to pull the map before it lets go of the vehicle it follows. */
const LET_GO_METRES = 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

export class CameraRig {
  readonly camera = new PerspectiveCamera(38, 1, 20, 180_000);
  readonly controls: MapControls;
  readonly #keys = new Set<string>();
  #flight: Flight | null = null;
  #onUserMove: () => void = () => {};
  #leader: Leader | null = null;
  /** What is left of the way to the leader, and of the time to take its point of view. */
  readonly #lag = new Vector3();
  #approaching = 0;
  #riding = false;
  readonly #groundAt: (x: number, z: number) => number;
  #onLetGo: () => void = () => {};

  constructor(canvas: HTMLCanvasElement, groundAt: (x: number, z: number) => number = () => 0) {
    this.#groundAt = groundAt;
    const controls = new MapControls(this.camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.minDistance = LIMITS.near;
    controls.maxDistance = LIMITS.far;
    controls.maxPolarAngle = MathUtils.degToRad(82);
    controls.minPolarAngle = MathUtils.degToRad(8);
    controls.zoomToCursor = true;
    controls.addEventListener('start', () => {
      this.#approaching = 0;
      this.#riding = false;
      this.stop();
      this.#onUserMove();
    });
    this.controls = controls;
    canvas.addEventListener('keydown', this.#onKey);
    canvas.addEventListener('keyup', this.#onKey);
    canvas.addEventListener('blur', () => this.#keys.clear());
    canvas.addEventListener('wheel', () => {
      this.#approaching = 0;
      this.stop();
      this.#onUserMove();
    }, { passive: true });
  }

  set onUserMove(listener: () => void) {
    this.#onUserMove = listener;
  }

  /**
   * Keeps the camera on something that moves. Turning and zooming still work; dragging the map
   * away, or anything that flies the camera elsewhere, ends it.
   */
  follow(leader: Leader | null, onLetGo: () => void = () => {}, atOnce = false): void {
    this.stop();
    this.#leader = leader;
    this.#riding = Boolean(leader?.behind);
    const at = leader?.at();
    if (leader && at) {
      this.#lag.copy(this.controls.target).sub(new Vector3(at.x, this.#groundAt(at.x, at.z), at.z));
      this.#approaching = APPROACH_SECONDS;
      if (atOnce) {
        this.#lag.set(0, 0, 0);
        this.#approaching = 0;
        this.view = { ...at, ...leader.view };
      }
    }
    this.#onLetGo = onLetGo;
    this.controls.zoomToCursor = leader === null;
  }

  get isFollowing(): boolean {
    return this.#leader !== null;
  }

  #letGo(): void {
    const tell = this.#onLetGo;
    this.follow(null);
    tell();
  }

  get view(): View {
    const { target } = this.controls;
    const offset = new Spherical().setFromVector3(this.camera.position.clone().sub(target));
    return {
      x: target.x,
      z: target.z,
      distance: offset.radius,
      from: 180 - MathUtils.radToDeg(offset.theta),
      pitch: 90 - MathUtils.radToDeg(offset.phi),
    };
  }

  set view(view: View) {
    const pitch = MathUtils.degToRad(view.pitch);
    const from = MathUtils.degToRad(view.from);
    const flat = Math.cos(pitch) * view.distance;
    const ground = this.#groundAt(view.x, view.z);
    this.controls.target.set(view.x, ground, view.z);
    this.camera.position.set(view.x + Math.sin(from) * flat, ground + Math.sin(pitch) * view.distance, view.z - Math.cos(from) * flat);
    this.camera.lookAt(this.controls.target);
  }

  /** Resolves true on arrival, false when something else took over the camera. */
  flyTo(end: View, seconds: number, ease = easeInOut): Promise<boolean> {
    this.stop();
    if (this.#leader) this.#letGo();
    if (seconds <= 0) {
      this.view = end;
      return Promise.resolve(true);
    }
    const start = this.view;
    // Turn the short way round.
    start.from = end.from + MathUtils.euclideanModulo(start.from - end.from + 180, 360) - 180;
    return new Promise((done) => (this.#flight = { start, end, elapsed: 0, seconds, ease, done }));
  }

  stop(): void {
    const flight = this.#flight;
    this.#flight = null;
    flight?.done(false);
  }

  tick(seconds: number): void {
    this.#move(seconds);
    const { camera, controls } = this;
    // Tight planes keep the depth buffer precise at every height.
    const distance = camera.position.distanceTo(controls.target);
    const near = MathUtils.clamp(distance * 0.03, 3, 400);
    if (Math.abs(near / camera.near - 1) > 0.1) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }

  #move(seconds: number): void {
    const flight = this.#flight;
    if (flight) {
      flight.elapsed += seconds;
      const t = flight.ease(Math.min(1, flight.elapsed / flight.seconds));
      const mix = (key: keyof View) => MathUtils.lerp(flight.start[key], flight.end[key], t);
      this.view = {
        x: mix('x'),
        z: mix('z'),
        // Distance is perceived as a ratio, so it is blended as one.
        distance: Math.exp(MathUtils.lerp(Math.log(flight.start.distance), Math.log(flight.end.distance), t)),
        from: mix('from'),
        pitch: mix('pitch'),
      };
      if (flight.elapsed >= flight.seconds) {
        this.#flight = null;
        flight.done(true);
      }
      return;
    }
    const { target } = this.controls;
    const before = target.clone();
    this.#moveWithKeys(seconds);
    this.controls.update(seconds);
    if (this.#leader) {
      if (target.distanceTo(before) > LET_GO_METRES) this.#letGo();
      else this.#stayWithLeader(seconds);
    }
    const bounded = new Vector3(
      MathUtils.clamp(target.x, LIMITS.minX, LIMITS.maxX),
      0,
      MathUtils.clamp(target.z, LIMITS.minZ, LIMITS.maxZ),
    );
    // Over the hills it looks at the slope, not at the plain below it.
    bounded.y = this.#groundAt(bounded.x, bounded.z);
    this.camera.position.add(bounded.clone().sub(target));
    target.copy(bounded);
  }

  #stayWithLeader(seconds: number): void {
    const leader = this.#leader!;
    const at = leader.at();
    if (!at) return this.#letGo();
    const left = Math.exp(-seconds * APPROACH_PER_SECOND);
    this.#lag.multiplyScalar(left);
    const now = this.view;
    const [x, z] = [at.x + this.#lag.x, at.z + this.#lag.z];
    const behind = this.#riding ? leader.behind?.() : null;
    if (this.#approaching <= 0 && typeof behind !== 'number') {
      this.view = { ...now, x, z };
      return;
    }
    if (typeof behind === 'number') {
      const swing = MathUtils.euclideanModulo(now.from - behind + 180, 360) - 180;
      const { distance, pitch } = this.#approaching > 0 ? leader.view : now;
      this.#approaching -= seconds;
      this.view = {
        x,
        z,
        distance: distance * (now.distance / distance) ** left,
        from: behind + swing * Math.exp(-seconds * TURN_PER_SECOND),
        pitch: MathUtils.lerp(pitch, now.pitch, left),
      };
      return;
    }
    this.#approaching -= seconds;
    const turn = MathUtils.euclideanModulo(now.from - leader.view.from + 180, 360) - 180;
    this.view = {
      x,
      z,
      distance: leader.view.distance * (now.distance / leader.view.distance) ** left,
      from: leader.view.from + turn * left,
      pitch: MathUtils.lerp(leader.view.pitch, now.pitch, left),
    };
  }

  readonly #onKey = (event: KeyboardEvent): void => {
    if (!MOVES[event.key] || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (event.type === 'keyup') this.#keys.delete(event.key);
    else {
      this.#keys.add(event.key);
      this.#approaching = 0;
      this.stop();
      this.#onUserMove();
    }
  };

  #moveWithKeys(seconds: number): void {
    if (this.#keys.size === 0) return;
    const view = this.view;
    for (const key of this.#keys) MOVES[key]!(view, seconds);
    view.distance = MathUtils.clamp(view.distance, LIMITS.near, LIMITS.far);
    view.pitch = MathUtils.clamp(view.pitch, 10, 80);
    this.view = view;
  }
}

const pan = (ahead: number, right: number) => (view: View, seconds: number) => {
  const step = view.distance * 0.7 * seconds;
  const from = MathUtils.degToRad(view.from);
  view.x += (-Math.sin(from) * ahead - Math.cos(from) * right) * step;
  view.z += (Math.cos(from) * ahead - Math.sin(from) * right) * step;
};

const MOVES: Record<string, (view: View, seconds: number) => void> = {
  ArrowUp: pan(1, 0),
  ArrowDown: pan(-1, 0),
  ArrowLeft: pan(0, -1),
  ArrowRight: pan(0, 1),
  '+': (view, seconds) => void (view.distance *= 1 - seconds * 1.2),
  '=': (view, seconds) => void (view.distance *= 1 - seconds * 1.2),
  '-': (view, seconds) => void (view.distance *= 1 + seconds * 1.2),
  q: (view, seconds) => void (view.from += seconds * 45),
  e: (view, seconds) => void (view.from -= seconds * 45),
};
