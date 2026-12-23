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

interface Flight {
  start: View;
  end: View;
  elapsed: number;
  seconds: number;
  ease: (t: number) => number;
  done: (arrived: boolean) => void;
}

const LIMITS = { minX: -4600, maxX: 5000, minZ: -3300, maxZ: 3200, near: 260, far: 9500 };
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

export class CameraRig {
  readonly camera = new PerspectiveCamera(38, 1, 20, 90_000);
  readonly controls: MapControls;
  readonly #keys = new Set<string>();
  #flight: Flight | null = null;
  #onUserMove: () => void = () => {};

  constructor(canvas: HTMLCanvasElement) {
    const controls = new MapControls(this.camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.minDistance = LIMITS.near;
    controls.maxDistance = LIMITS.far;
    controls.maxPolarAngle = MathUtils.degToRad(82);
    controls.minPolarAngle = MathUtils.degToRad(8);
    controls.zoomToCursor = true;
    controls.addEventListener('start', () => {
      this.stop();
      this.#onUserMove();
    });
    this.controls = controls;
    canvas.addEventListener('keydown', this.#onKey);
    canvas.addEventListener('keyup', this.#onKey);
    canvas.addEventListener('blur', () => this.#keys.clear());
    canvas.addEventListener('wheel', () => (this.stop(), this.#onUserMove()), { passive: true });
  }

  set onUserMove(listener: () => void) {
    this.#onUserMove = listener;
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
    this.controls.target.set(view.x, 0, view.z);
    this.camera.position.set(view.x + Math.sin(from) * flat, Math.sin(pitch) * view.distance, view.z - Math.cos(from) * flat);
    this.camera.lookAt(this.controls.target);
  }

  /** Resolves true on arrival, false when something else took over the camera. */
  flyTo(end: View, seconds: number, ease = easeInOut): Promise<boolean> {
    this.stop();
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
    this.#moveWithKeys(seconds);
    this.controls.update(seconds);
    const { target } = this.controls;
    const bounded = new Vector3(
      MathUtils.clamp(target.x, LIMITS.minX, LIMITS.maxX),
      0,
      MathUtils.clamp(target.z, LIMITS.minZ, LIMITS.maxZ),
    );
    this.camera.position.add(bounded.clone().sub(target));
    target.copy(bounded);
  }

  readonly #onKey = (event: KeyboardEvent): void => {
    if (!MOVES[event.key] || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (event.type === 'keyup') this.#keys.delete(event.key);
    else {
      this.#keys.add(event.key);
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
