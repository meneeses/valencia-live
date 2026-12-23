import { Vector3, type PerspectiveCamera } from 'three';
import { TOWNS, ZONES } from '../domain/zones.ts';
import { project } from '../domain/projection.ts';

/** Between which distances each kind of name is worth its space. */
const NEIGHBOURHOOD = { near: 700, far: 7_000 };
const TOWN: Record<1 | 2 | 3, { near: number; far: number }> = {
  1: { near: 1_100, far: 90_000 },
  2: { near: 1_100, far: 34_000 },
  3: { near: 900, far: 17_000 },
};
const GAP_PX = 10;
/** How often to look where the interface is: reading the layout every frame would be waste. */
const COVER_EVERY_FRAMES = 20;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Names of neighbourhoods and towns as ceramic street signs. They are HTML, so they stay sharp at any zoom
 * and use the page's font. When two would overlap, the one closer to the camera stays,
 * and none goes under the panels of the interface.
 */
export class Signs {
  readonly #signs: { element: HTMLElement; at: Vector3; width: number; height: number; near: number; far: number; rank: number; shown: boolean }[];
  readonly #screen = new Vector3();
  #covered: Box[] = [];
  #frame = 0;
  readonly #plate: HTMLElement;

  constructor(container: HTMLElement) {
    this.#plate = document.createElement('div');
    this.#plate.className = 'plate riding';
    this.#plate.hidden = true;
    container.append(this.#plate);
    const names = [
      ...TOWNS.map((town) => ({ ...town, ...TOWN[town.rank], kind: 'sign town' })),
      ...ZONES.map((zone) => ({ ...zone, ...NEIGHBOURHOOD, rank: 4, kind: 'sign' })),
    ];
    this.#signs = names.map(({ name, lon, lat, near, far, rank, kind }) => {
      const element = document.createElement('div');
      element.className = kind;
      element.textContent = name;
      container.append(element);
      const [x, z] = project(lon, lat);
      return { element, at: new Vector3(x, 60, z), width: element.offsetWidth, height: element.offsetHeight, near, far, rank, shown: false };
    });
  }

  /** The line number that hangs over the selected vehicle. */
  setPlate(plate: { text: string; color: string; live: boolean } | null): void {
    this.#plate.textContent = plate?.text ?? '';
    this.#plate.style.borderColor = plate?.color ?? '';
    this.#plate.dataset.live = String(plate?.live ?? false);
  }

  tick(camera: PerspectiveCamera, width: number, height: number, vehicle: Vector3 | null): void {
    this.#movePlate(camera, width, height, vehicle);
    if (this.#frame++ % COVER_EVERY_FRAMES === 0) this.#covered = coveredByInterface();
    const placed = [...this.#covered];
    const byDistance = this.#signs
      .map((sign) => ({ sign, distance: camera.position.distanceTo(sign.at) }))
      .sort((a, b) => urgency(a) - urgency(b));
    for (const { sign, distance } of byDistance) {
      const { x, y, z } = this.#screen.copy(sign.at).project(camera);
      // What is on screen already gives way only when it has to, or names would blink at the border.
      const slack = sign.shown ? 1.1 : 1;
      const gap = sign.shown ? 0 : GAP_PX;
      const box = { x: ((x + 1) / 2) * width, y: ((1 - y) / 2) * height, w: sign.width + gap, h: sign.height + gap };
      const visible =
        z < 1 && distance > sign.near / slack && distance < sign.far * slack && Math.abs(x) < 1 && Math.abs(y) < 1 &&
        !placed.some((other) => Math.abs(other.x - box.x) < (other.w + box.w) / 2 && Math.abs(other.y - other.h / 2 - (box.y - box.h / 2)) < (other.h + box.h) / 2);
      if (visible !== sign.shown) sign.element.classList.toggle('shown', (sign.shown = visible));
      if (visible) placed.push(box);
      // While it fades out it still belongs to its place.
      if (visible || (z < 1 && Math.abs(x) < 1.2 && Math.abs(y) < 1.2)) sign.element.style.transform = `translate(-50%, -100%) translate(${box.x.toFixed(1)}px, ${box.y.toFixed(1)}px)`;
    }
  }

  #movePlate(camera: PerspectiveCamera, width: number, height: number, vehicle: Vector3 | null): void {
    const at = vehicle && this.#screen.copy(vehicle).project(camera);
    this.#plate.hidden = !at || at.z > 1 || !this.#plate.textContent;
    if (!at || this.#plate.hidden) return;
    const [x, y] = [((at.x + 1) / 2) * width, ((1 - at.y) / 2) * height];
    this.#plate.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }
}

/** From far away importance decides who is named; from close by, distance does. */
const urgency = ({ sign, distance }: { sign: { rank: number; shown: boolean }; distance: number }) => distance * (0.5 + sign.rank * 0.5) * (sign.shown ? 0.8 : 1);

/** Signs hang above their point, so every box here is given by the middle of its lower edge. */
const coveredByInterface = (): Box[] =>
  [...document.querySelectorAll('.tile, .corner')].map((tile) => {
    const { left, bottom, width, height } = tile.getBoundingClientRect();
    return { x: left + width / 2, y: bottom, w: width, h: height };
  });
