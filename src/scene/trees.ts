import { BufferAttribute, BufferGeometry, ConeGeometry, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, InstancedMesh, type MeshLambertMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BEFORE_THE_GROUND, litMaterial, NOISE } from './materials.ts';

const BROADLEAF = 0;
const PALM = 1;
const CONIFER = 2;
/** A broadleaf next to the camera, with a crown of many more facets. */
const ROUND = 3;
/** A broadleaf far away, where it is a few pixels and one clump of leaves will do. */
const CLUMP = 4;
const ROUND_METRES = 240;
const CLUMP_METRES = 850;
/** How far the camera goes before the trees around it are looked at again. */
const AGAIN_METRES = 80;
/** Height classes of the municipal inventory: under 4 m, 4-8, 8-12 and over 12. */
const HEIGHTS = [5, 7.5, 11, 15];
const MOST = 26_000;

/**
 * One in eight of the city's real street and park trees, where they really stand. All chunks
 * share five instanced meshes, so that trees cost five draw calls however many there are.
 */
export class Trees {
  readonly group = new Group();
  readonly #meshes: InstancedMesh[];
  readonly #chunks = new Map<string, Float32Array>();
  readonly #keepOneIn: number;
  #simple = false;
  #eye = { x: Infinity, z: Infinity };

  constructor(lite: boolean) {
    this.#keepOneIn = lite ? 2 : 1;
    const materials = [BROADLEAF, PALM, CONIFER].map(treeMaterial);
    this.#meshes = [BROADLEAF, PALM, CONIFER, ROUND, CLUMP].map((kind) => {
      const mesh = new InstancedMesh(shapes[kind]!(), materials[kind % ROUND]!, kind === ROUND ? 700 : kind === CLUMP ? MOST : MOST / 4);
      mesh.count = 0;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.renderOrder = BEFORE_THE_GROUND;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    });
  }

  add(key: string, trees: Float32Array): void {
    if (trees.length === 0) return;
    this.#chunks.set(key, trees);
    this.#plant();
  }

  remove(key: string): void {
    if (this.#chunks.delete(key)) this.#plant();
  }

  /** From high up every tree is far away. */
  simplify(far: boolean): void {
    if (this.#simple === far) return;
    this.#simple = far;
    this.#plant();
  }

  tick(eye: { x: number; z: number }): void {
    if (Math.hypot(eye.x - this.#eye.x, eye.z - this.#eye.z) < AGAIN_METRES) return;
    this.#eye = { x: eye.x, z: eye.z };
    this.#plant();
  }

  #plant(): void {
    for (const mesh of this.#meshes) mesh.count = 0;
    for (const trees of this.#chunks.values()) {
      for (let i = 0; i < trees.length; i += 3) {
        const serial = i / 3;
        if (serial % this.#keepOneIn) continue;
        const code = trees[i + 2]!;
        const kind = code >> 2;
        let mesh = this.#meshes[kind]!;
        if (kind === BROADLEAF) {
          const away = this.#simple ? Infinity : Math.hypot(trees[i]! - this.#eye.x, trees[i + 1]! - this.#eye.z);
          const best = this.#meshes[away < ROUND_METRES ? ROUND : away < CLUMP_METRES ? BROADLEAF : CLUMP]!;
          mesh = best.count < best.instanceMatrix.count ? best : this.#meshes[CLUMP]!;
        }
        if (mesh.count >= mesh.instanceMatrix.count) continue;
        const height = HEIGHTS[code & 3]! * (0.86 + 0.28 * ((serial * 0.618) % 1));
        const spread = kind === BROADLEAF ? height * 0.46 : kind === PALM ? height * 0.36 + 1.6 : height * 0.26;
        const turn = (serial * 2.399) % (Math.PI * 2);
        const [sin, cos] = [Math.sin(turn) * spread, Math.cos(turn) * spread];
        const matrix = mesh.instanceMatrix.array;
        matrix.set([cos, 0, -sin, 0, 0, height, 0, 0, sin, 0, cos, 0, trees[i]!, 0, trees[i + 1]!, 1], mesh.count++ * 16);
      }
    }
    for (const mesh of this.#meshes) mesh.instanceMatrix.needsUpdate = true;
  }
}

const treeMaterial = (kind: number): MeshLambertMaterial =>
  litMaterial(
    `tree-${kind}`,
    // Crowns are round: their light comes from the middle outwards, not from each facet.
    { color: '#ffffff', flatShading: kind === PALM, side: kind === PALM ? DoubleSide : 0 },
    {
      givesWay: true,
      vertexHead: `varying float vRise; varying float vAcross; flat varying float vShade; ${NOISE}`,
      vertex: `
        vRise = position.y; vAcross = length(position.xz);
        // One shade per tree. By place in the world, it would change as the crown sways.
        vShade = hash(floor(instanceMatrix[3].xz * 2.0));
        // The top sways a little with the wind that the city measures.
        transformed.xz += uWind * position.y * position.y * 0.035 * sin(uTime * 1.6 + instanceMatrix[3].x * 0.21 + instanceMatrix[3].z * 0.17);
      `,
      fragmentHead: 'varying float vRise; varying float vAcross; flat varying float vShade;',
      color: COLORS[kind]!,
    },
  );

const COLORS: Record<number, string> = {
  [BROADLEAF]: /* glsl */ `
    float kindOf = vShade;
    vec3 leaf = mix(vec3(0.20, 0.36, 0.11), vec3(0.42, 0.54, 0.20), kindOf);
    // Under the crown it is dark, and light comes through at the top.
    leaf *= mix(0.55, 1.18, smoothstep(0.30, 1.0, vRise));
    diffuseColor.rgb = vRise < 0.33 && vAcross < 0.2 ? vec3(0.40, 0.31, 0.22) : leaf;
  `,
  [PALM]: /* glsl */ `
    vec3 frond = mix(vec3(0.33, 0.44, 0.18), vec3(0.50, 0.58, 0.28), vShade);
    vec3 trunk = vec3(0.52, 0.42, 0.31) * (0.86 + 0.22 * step(0.5, fract(vRise * 14.0)));
    diffuseColor.rgb = vAcross < 0.075 && vRise < 0.9 ? trunk : frond * mix(0.7, 1.15, smoothstep(0.7, 1.05, vRise));
  `,
  [CONIFER]: /* glsl */ `
    diffuseColor.rgb = mix(vec3(0.18, 0.32, 0.17), vec3(0.28, 0.42, 0.22), vShade) * mix(0.6, 1.15, vRise);
  `,
};

const bare = (geometry: BufferGeometry): BufferGeometry => {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(plain.attributes)) if (name !== 'position') plain.deleteAttribute(name);
  return plain;
};

/** Normals that point away from the middle of the crown, which is what makes a clump of leaves look soft. */
const rounded = (geometry: BufferGeometry, middle = 0.52): BufferGeometry => {
  const position = geometry.getAttribute('position');
  const normals = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), (position.getY(i) - middle) * 2.2, position.getZ(i)];
    const length = Math.hypot(x, y, z) || 1;
    normals.set([x / length, y / length, z / length], i * 3);
  }
  return geometry.setAttribute('normal', new BufferAttribute(normals, 3));
};

/** A trunk and three clumps of leaves of different size: no two sides look the same. */
const broadleaf = (facets: number): BufferGeometry =>
  rounded(mergeGeometries([
    bare(new CylinderGeometry(0.05, 0.08, 0.4, 5, 1, true).translate(0, 0.18, 0)),
    bare(new IcosahedronGeometry(1, facets).scale(0.76, 0.30, 0.76).translate(0.1, 0.62, 0.05)),
    bare(new IcosahedronGeometry(1, facets).scale(0.55, 0.23, 0.55).rotateY(1).translate(-0.42, 0.52, 0.22)),
    bare(new IcosahedronGeometry(1, facets).scale(0.48, 0.22, 0.48).rotateY(2).translate(0.12, 0.78, -0.3)),
  ]));

/** Unit shapes: one metre tall and one metre in radius, scaled per tree. */
const shapes: Record<number, () => BufferGeometry> = {
  [BROADLEAF]: () => broadleaf(0),
  [ROUND]: () => broadleaf(1),
  [CLUMP]: () => rounded(bare(new IcosahedronGeometry(1, 0).scale(0.82, 0.34, 0.82).translate(0, 0.6, 0))),
  [CONIFER]: () =>
    rounded(mergeGeometries([0, 1, 2].map((i) => bare(new ConeGeometry(1 - i * 0.27, 0.46, 7, 1, true).rotateY(i).translate(0, 0.32 + i * 0.23, 0)))), 0.1),
  /** A slim trunk and eleven fronds, each bent once so that it arches. */
  [PALM]: () => {
    const trunk = bare(new CylinderGeometry(0.035, 0.06, 0.92, 5, 1, true).translate(0, 0.46, 0));
    const fronds = Array.from({ length: 11 }, (_, i) => {
      const droop = i % 2 ? 0.16 : 0.02;
      const width = 0.15;
      const frond = new BufferGeometry();
      frond.setAttribute(
        'position',
        new BufferAttribute(
          new Float32Array([0, 0.92, 0, 0.55, 1.03 - droop, width, 0.55, 1.03 - droop, -width, 0.55, 1.03 - droop, width, 1, 0.80 - droop, 0, 0.55, 1.03 - droop, -width]),
          3,
        ),
      );
      return frond.rotateY((i / 11) * Math.PI * 2);
    });
    return mergeGeometries([trunk, ...fronds]);
  },
};
