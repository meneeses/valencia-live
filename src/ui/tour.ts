import type { View } from '../scene/camera.ts';
import type { CityScene } from '../scene/city-scene.ts';

/** Where the visitor ends up: the river gardens, the arts and sciences complex and the sea. */
export const homeView = (portrait: boolean): View =>
  portrait
    ? { x: 1000, z: 950, distance: 2100, from: 283, pitch: 19 }
    : { x: 1180, z: 900, distance: 2050, from: 273, pitch: 14.5 };

interface Stop {
  view: View;
  seconds: number;
}

const stops = (portrait: boolean): Stop[] => [
  { view: { x: 1080, z: 1130, distance: 820, from: 10, pitch: 20 }, seconds: 4.5 },
  { view: { x: -820, z: -120, distance: 900, from: 320, pitch: 26 }, seconds: 5 },
  { view: { x: -300, z: 450, distance: 1700, from: 305, pitch: 34 }, seconds: 4 },
  { view: homeView(portrait), seconds: 5 },
];

export const TOUR_START: View = { x: 1330, z: 1330, distance: 520, from: 52, pitch: 12 };

/** One continuous move with a caption per stop. Any touch of the controls ends it. */
export async function playTour(scene: CityScene, portrait: boolean, onStep: (step: number | null) => void): Promise<void> {
  scene.rig.view = TOUR_START;
  for (const [index, stop] of stops(portrait).entries()) {
    onStep(index);
    const arrived = await scene.fly(stop.view, stop.seconds);
    if (!arrived) break;
  }
  onStep(null);
}
