import { Color, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Vector3, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { litMaterial } from '../materials.ts';
import { bare, beam, block, rad, surface } from './shapes.ts';

/**
 * The container port and the airport apron, dressed with still models. Nothing here is live:
 * ships and planes stand where such things stand, not where any real one is.
 */
interface Quay {
  from: readonly [number, number];
  to: readonly [number, number];
  /** Which side the water is on when walking from `from` to `to`: 1 is to the right. */
  water: 1 | -1;
  cranes: number;
  /** Where along the quay ships lie, 0 to 1, and how long they are. */
  ships: readonly (readonly [number, number])[];
  /** Rows of containers behind the cranes. */
  yard: number;
}

const QUAYS: readonly Quay[] = [
  { from: [3240, 3624], to: [4300, 4042], water: -1, cranes: 11, ships: [[0.27, 366], [0.7, 300]], yard: 7 },
  { from: [3330, 3052], to: [3960, 3282], water: 1, cranes: 5, ships: [[0.5, 294]], yard: 4 },
  { from: [5300, 2550], to: [5300, 3470], water: 1, cranes: 8, ships: [[0.3, 334], [0.75, 228]], yard: 3 },
];

const PAINT = ['#b23a2e', '#1f5f9e', '#d98324', '#2e7d5b', '#d9d4c8', '#6b3f73', '#3d4756', '#c9a227'];
const CONTAINER = { length: 12.2, width: 2.44, height: 2.6 };

export function createPort(planes: readonly (readonly [number, number, number])[]): Group {
  const cranes: Matrix4[] = [];
  const hulls: { place: Matrix4; color: string }[] = [];
  const bridges: Matrix4[] = [];
  const stacks: Matrix4[] = [];
  let dice = 7;
  const random = () => (dice = (dice * 16_807) % 2_147_483_647) / 2_147_483_647;

  for (const { from, to, water, cranes: count, ships, yard } of QUAYS) {
    const [dx, dz] = [to[0] - from[0], to[1] - from[1]];
    const length = Math.hypot(dx, dz);
    const axis = Math.atan2(dz, dx);
    // Local x runs along the quay, local z points to the water.
    const at = (along: number, out: number, y = 0, scale = new Vector3(1, 1, 1)) =>
      new Matrix4()
        .makeTranslation(from[0] + (dx / length) * along - (dz / length) * out * water, y, from[1] + (dz / length) * along + (dx / length) * out * water)
        .multiply(new Matrix4().makeRotationY(-axis + (water === 1 ? 0 : Math.PI)))
        .multiply(new Matrix4().makeScale(scale.x, scale.y, scale.z));
    for (let i = 0; i < count; i++) cranes.push(at((length * (i + 0.5 + (random() - 0.5) * 0.4)) / count, -20));
    for (const [where, long] of ships) {
      const scale = long / 300;
      hulls.push({ place: at(where * length, 30 * scale + 4, 0, new Vector3(scale, Math.min(1.1, scale), scale)), color: PAINT[Math.floor(random() * 4)]! });
      bridges.push(at(where * length, 30 * scale + 4, 0, new Vector3(scale, Math.min(1.1, scale), scale)));
      for (let bay = 0; bay < 19; bay++) {
        if (bay === 5) continue;
        for (let row = 0; row < 5; row++) {
          const high = 3 + Math.floor(random() * 5);
          stacks.push(at(where * length + (bay - 9) * 14 * scale, (30 + (row - 2) * 8.2) * scale + 4, 15 * Math.min(1.1, scale), new Vector3(scale, high, 3.2 * scale)));
        }
      }
    }
    for (let row = 0; row < yard; row++) {
      for (let along = 30; along < length - 30; along += 13.4) {
        if (along % 140 < 16 || random() < 0.16) continue;
        stacks.push(at(along, -62 - row * 26, 0, new Vector3(1, 1 + Math.floor(random() * 5), 6)));
      }
    }
  }

  const group = new Group();
  const add = (geometry: BufferGeometry, places: Matrix4[], colorOf: (i: number) => string, name: string, color: string, extra = '') => {
    if (places.length === 0) return;
    const mesh = new InstancedMesh(bare(geometry), litMaterial(`port-${name}`, { color: '#ffffff', side: 2 }, {
      vertexHead: 'attribute vec3 coat; varying vec3 vCoat; varying vec3 vAt;',
      vertex: 'vCoat = coat; vAt = position;',
      fragmentHead: 'varying vec3 vCoat; varying vec3 vAt;',
      color,
      emissive: extra,
    }), places.length);
    const coat = new Float32Array(places.length * 3);
    const paint = new Color();
    places.forEach((place, i) => {
      mesh.setMatrixAt(i, place);
      paint.set(colorOf(i)).toArray(coat, i * 3);
    });
    mesh.geometry.setAttribute('coat', new InstancedBufferAttribute(coat, 3));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  };
  add(crane(), cranes, (i) => (i % 3 ? '#2f6fb0' : '#c8472f'), 'crane', 'diffuseColor.rgb = vCoat;', 'totalEmissiveRadiance += vec3(1.0, 0.75, 0.45) * uNight * 0.35 * step(38.0, vAt.y);');
  add(hull(), hulls.map(({ place }) => place), (i) => hulls[i]!.color, 'hull', 'diffuseColor.rgb = vAt.y < 3.0 ? vec3(0.45, 0.13, 0.10) : vAt.y > 14.5 ? vec3(0.62, 0.36, 0.28) : vCoat * 0.55;');
  add(superstructure(), bridges, () => '#f2efe6', 'bridge', `
    float row = step(0.45, fract(vAt.y / 3.0)) * step(17.0, vAt.y) * step(vAt.y, 46.0);
    diffuseColor.rgb = mix(vCoat, vec3(0.18, 0.24, 0.32), row * 0.75);
  `, 'totalEmissiveRadiance += vec3(1.0, 0.8, 0.5) * row * uNight * 0.9;');
  add(block(CONTAINER.length, CONTAINER.height, CONTAINER.width), stacks, () => '#ffffff', 'stack', `
    // One colour for every single box in the pile, from its place in the world.
    vec3 box = floor(vWorld / vec3(9.0, ${CONTAINER.height}, 2.7));
    float pick = hash(box.xz + box.y * 17.0);
    float seen = 1.0 - smoothstep(1.2, 4.0, max(fwidth(vWorld.x), max(fwidth(vWorld.y), fwidth(vWorld.z))));
    vec3 coats[8] = vec3[8](${PAINT.map((css) => `vec3(${new Color(css).toArray().map((n) => n.toFixed(3)).join(', ')})`).join(', ')});
    diffuseColor.rgb = mix(vec3(0.40, 0.33, 0.30), mix(coats[int(pick * 7.99)], vec3(0.45), 0.22), 0.25 + 0.75 * seen) * (0.86 + 0.14 * step(0.12, fract(vWorld.y / ${CONTAINER.height})));
  `, 'totalEmissiveRadiance += vec3(1.0, 0.62, 0.28) * uNight * 0.10;');
  add(plane(), planes.map(([x, z, axis]) => new Matrix4().makeRotationY(-rad(axis)).setPosition(x, 0, z)), (i) => ['#f28b1c', '#1b4fa8', '#c8322b', '#1f7a4d'][i % 4]!, 'plane', `
    bool tail = vAt.x < -13.0 && vAt.y > 5.6;
    diffuseColor.rgb = tail ? vCoat : vec3(0.95, 0.95, 0.94);
    if (abs(vAt.y - 4.6) < 0.3 && abs(vAt.z) > 1.5 && abs(vAt.z) < 2.2) diffuseColor.rgb = vec3(0.2, 0.25, 0.32);
  `, 'totalEmissiveRadiance += vec3(1.0, 0.85, 0.6) * uNight * 0.12;');
  return group;
}

/** Ship-to-shore crane: a portal on rails with a boom of sixty metres over the ship. */
function crane(): BufferGeometry {
  const p = (x: number, y: number, z: number) => new Vector3(x, y, z);
  const pieces: BufferGeometry[] = [];
  for (const x of [-9, 9]) {
    pieces.push(beam(p(x, 0, -14), p(x, 44, -14), 1.8), beam(p(x, 0, 14), p(x, 44, 14), 1.8));
    pieces.push(beam(p(x, 14, -14), p(x, 14, 14), 1.5), beam(p(x, 14, -14), p(x, 43, 14), 1), beam(p(x, 44, 14), p(0, 72, 10), 1.4));
    pieces.push(beam(p(x, 44, -14), p(0, 72, 10), 1));
  }
  for (const [y, z] of [[2, -14], [2, 14], [43, -14], [43, 14]] as const) pieces.push(beam(p(-9, y, z), p(9, y, z), 1.6));
  for (const x of [-2.6, 2.6]) pieces.push(beam(p(x, 45, -34), p(x, 45, 72), 1.7));
  for (const z of [38, 66]) pieces.push(beam(p(0, 72, 10), p(0, 46, z), 0.7));
  pieces.push(beam(p(0, 72, 10), p(0, 46, -32), 0.7), block(9, 6, 12).translate(0, 46, -22), block(4, 3, 4).translate(0, 40, 34));
  return mergeGeometries(pieces.map(bare));
}

/** 300 metres by 42, pointed at the bow, square at the stern. */
const hull = () =>
  surface(24, 3, (u, v) => {
    const long = (u - 0.5) * 300;
    const beam_ = 21 * (u > 0.82 ? Math.max(0, Math.cos(((u - 0.82) / 0.18) * (Math.PI / 2))) ** 0.7 : 1) * (u < 0.04 ? 0.86 : 1);
    const [side, y] = [[-1, -1], [-1, 15], [1, 15], [1, -1]][Math.round(v * 3)] as [number, number];
    return [long + (y > 0 && u > 0.95 ? 6 : 0), y, side * Math.max(0.1, beam_ * (y > 0 ? 1 : 0.9))];
  });

const superstructure = () => mergeGeometries([block(12, 32, 38).translate(-56, 15, 0), block(9, 3, 46).translate(-54, 45, 0), block(10, 28, 12).translate(-128, 15, 0), beam(new Vector3(-54, 48, 0), new Vector3(-54, 58, 0), 1)].map(bare));

/** A narrow-body jet of 38 metres, nose towards x. */
function plane(): BufferGeometry {
  const body = surface(16, 10, (u, v) => {
    const taper = u < 0.3 ? 0.25 + 0.75 * (u / 0.3) ** 0.7 : u > 0.88 ? Math.sqrt(Math.max(0, 1 - ((u - 0.88) / 0.12) ** 2)) : 1;
    const turn = v * Math.PI * 2;
    return [(u - 0.5) * 38, 4.2 + Math.sin(turn) * 2 * taper + (u < 0.3 ? (0.3 - u) * 4 : 0), Math.cos(turn) * 2 * taper];
  });
  const fin = (points: [number, number, number][]) => surface(1, 1, (u, v) => points[u * 2 + v]!);
  const pieces = [body, fin([[-19, 5.5, 0], [-12, 6, 0], [-20.5, 12.5, 0], [-17.5, 12.5, 0]])];
  for (const side of [-1, 1]) {
    pieces.push(fin([[-3, 3.2, side * 1.6], [4.5, 3.2, side * 1.6], [-7.5, 4.6, side * 17.5], [-5.6, 4.6, side * 17.5]]));
    pieces.push(fin([[-18.5, 5.6, side * 0.8], [-15, 5.6, side * 0.8], [-20, 6, side * 6.4], [-18.4, 6, side * 6.4]]));
    pieces.push(block(4.4, 2, 2).translate(2, 1.4, side * 5.6));
  }
  return mergeGeometries(pieces.map(bare));
}
