import { Vector3, type PerspectiveCamera } from 'three';
import { ZONES } from '../domain/zones.ts';
import { project } from './projection.ts';

const NEAR = 900;
const FAR = 7500;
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
 * Neighbourhood names as ceramic street signs. They are HTML, so they stay sharp at any zoom
 * and use the page's font. When two would overlap, the one closer to the camera stays,
 * and none goes under the panels of the interface.
 */
export class Signs {
  readonly #signs: { element: HTMLElement; at: Vector3; width: number; height: number }[];
  readonly #screen = new Vector3();
  #covered: Box[] = [];
  #frame = 0;

  constructor(container: HTMLElement) {
    this.#signs = ZONES.map(({ name, lon, lat }) => {
      const element = document.createElement('div');
      element.className = 'sign';
      element.textContent = name;
      container.append(element);
      const [x, z] = project(lon, lat);
      return { element, at: new Vector3(x, 60, z), width: element.offsetWidth, height: element.offsetHeight };
    });
  }

  tick(camera: PerspectiveCamera, width: number, height: number): void {
    if (this.#frame++ % COVER_EVERY_FRAMES === 0) this.#covered = coveredByInterface();
    const placed = [...this.#covered];
    const byDistance = this.#signs
      .map((sign) => ({ sign, distance: camera.position.distanceTo(sign.at) }))
      .sort((a, b) => a.distance - b.distance);
    for (const { sign, distance } of byDistance) {
      const { x, y, z } = this.#screen.copy(sign.at).project(camera);
      const box = { x: ((x + 1) / 2) * width, y: ((1 - y) / 2) * height, w: sign.width + GAP_PX, h: sign.height + GAP_PX };
      const visible =
        z < 1 && distance > NEAR && distance < FAR && Math.abs(x) < 1 && Math.abs(y) < 1 &&
        !placed.some((other) => Math.abs(other.x - box.x) < (other.w + box.w) / 2 && Math.abs(other.y - other.h / 2 - (box.y - box.h / 2)) < (other.h + box.h) / 2);
      sign.element.classList.toggle('shown', visible);
      if (!visible) continue;
      placed.push(box);
      sign.element.style.transform = `translate(-50%, -100%) translate(${box.x.toFixed(1)}px, ${box.y.toFixed(1)}px)`;
    }
  }
}

/** Signs hang above their point, so every box here is given by the middle of its lower edge. */
const coveredByInterface = (): Box[] =>
  [...document.querySelectorAll('.tile, .corner')].map((tile) => {
    const { left, bottom, width, height } = tile.getBoundingClientRect();
    return { x: left + width / 2, y: bottom, w: width, h: height };
  });
