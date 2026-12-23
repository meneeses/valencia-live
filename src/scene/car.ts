import { BufferAttribute, BufferGeometry, CylinderGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** What a surface of a car is: painted, glass, or rubber. */
export const [PAINTED, GLASS, RUBBER] = [0, 1, 2];

/** Half width of the body, height, and place along the car, from the back to the front. */
type Ring = readonly [half: number, low: number, high: number, z: number];

const BODY: readonly Ring[] = [
  [0.80, 0.34, 0.80, -2.12],
  [0.90, 0.24, 0.94, -1.90],
  [0.93, 0.22, 0.96, -0.6],
  [0.93, 0.22, 0.92, 0.9],
  [0.90, 0.24, 0.80, 1.85],
  [0.74, 0.32, 0.64, 2.14],
];

/**
 * A hatchback of 4.3 metres: body, cabin with slanted windows, four wheels. In metres, nose towards z.
 * The plain one is for the street in the distance, where hundreds of them are a few pixels each.
 */
export function carGeometry(plain = false): BufferGeometry {
  const rings = plain ? [BODY[1]!, BODY[4]!] : BODY;
  const pieces: BufferGeometry[] = [];
  const add = (positions: number[], part: number) => {
    const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
    pieces.push(geometry.setAttribute('part', new BufferAttribute(new Float32Array(positions.length / 3).fill(part), 1)));
  };
  const quad = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d];

  const body: number[] = [];
  const corners = ([half, low, high, z]: Ring) => [[-half, low, z], [-half * 0.96, high, z], [half * 0.96, high, z], [half, low, z]];
  for (let i = 1; i < rings.length; i++) {
    const [from, to] = [corners(rings[i - 1]!), corners(rings[i]!)];
    for (let k = 0; k < 3; k++) body.push(...quad(from[k]!, to[k]!, to[k + 1]!, from[k + 1]!));
  }
  const [back, front] = [corners(rings[0]!), corners(rings.at(-1)!)];
  body.push(...quad(back[3]!, back[0]!, back[1]!, back[2]!), ...quad(front[0]!, front[3]!, front[2]!, front[1]!));
  add(body, PAINTED);

  // The cabin: a wide foot, a narrower roof, glass all round.
  const foot = [[-0.86, 0.92, -1.75], [-0.86, 0.90, 1.0], [0.86, 0.90, 1.0], [0.86, 0.92, -1.75]];
  const roof = [[-0.66, 1.46, -1.25], [-0.66, 1.44, 0.2], [0.66, 1.44, 0.2], [0.66, 1.46, -1.25]];
  add([0, 1, 2, 3].flatMap((k) => quad(foot[k]!, foot[(k + 1) % 4]!, roof[(k + 1) % 4]!, roof[k]!)), GLASS);
  add(quad(roof[0]!, roof[1]!, roof[2]!, roof[3]!), PAINTED);

  if (plain) return mergeGeometries(pieces);
  for (const [x, z] of [[-0.84, -1.3], [0.84, -1.3], [-0.84, 1.32], [0.84, 1.32]] as const) {
    const wheel = new CylinderGeometry(0.33, 0.33, 0.24, 8).rotateZ(Math.PI / 2).translate(x, 0.33, z).toNonIndexed();
    add([...wheel.getAttribute('position').array], RUBBER);
  }
  return mergeGeometries(pieces);
}
