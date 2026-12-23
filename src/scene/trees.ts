import {
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { litMaterial } from './materials.ts';

const BROADLEAF = 0;
const PALM = 1;
const CONIFER = 2;
/** Height classes of the municipal inventory: under 4 m, 4-8, 8-12 and over 12. */
const HEIGHTS = [5, 7.5, 11, 15];

/** One in eight of the city's real street and park trees, where they really stand. */
export function createTrees(trees: Float32Array, keepOneIn: number): Group {
  const group = new Group();
  for (const kind of [BROADLEAF, PALM, CONIFER]) {
    const places: { x: number; z: number; height: number }[] = [];
    for (let i = 0; i < trees.length; i += 3) {
      const code = trees[i + 2]!;
      if (code >> 2 !== kind || (i / 3) % keepOneIn) continue;
      places.push({ x: trees[i]!, z: trees[i + 1]!, height: HEIGHTS[code & 3]! });
    }
    const mesh = new InstancedMesh(shapes[kind]!(), treeMaterial(kind), places.length);
    const matrix = new Matrix4();
    const turn = new Quaternion();
    const up = new Vector3(0, 1, 0);
    places.forEach(({ x, z, height }, i) => {
      const spread = kind === BROADLEAF ? height * 0.62 : kind === PALM ? height * 0.5 + 2 : height * 0.34;
      turn.setFromAxisAngle(up, (i * 2.399) % (Math.PI * 2));
      matrix.compose(new Vector3(x, 0, z), turn, new Vector3(spread, height, spread));
      mesh.setMatrixAt(i, matrix);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}

const treeMaterial = (kind: number) =>
  litMaterial(
    `tree-${kind}`,
    { color: ['#7dab50', '#8fb458', '#4f8450'][kind]!, side: kind === PALM ? 2 : 0 },
    {
      color: 'diffuseColor.rgb *= mix(0.72, 1.18, hash(floor(vWorld.xz / 9.0))) * mix(0.6, 1.0, smoothstep(0.0, 6.0, vWorld.y));',
    },
  );

/** Unit shapes: one metre tall and one metre in radius, scaled per tree. */
const shapes: Record<number, () => BufferGeometry> = {
  [BROADLEAF]: () => new IcosahedronGeometry(1, 0).scale(1, 0.42, 1).translate(0, 0.6, 0),
  [CONIFER]: () => new ConeGeometry(1, 0.95, 6, 1, true).translate(0, 0.5, 0),
  [PALM]: () => {
    const trunk = new ConeGeometry(0.09, 1.7, 4, 1, true).translate(0, 0.42, 0).toNonIndexed();
    const leaves = Array.from({ length: 7 }, (_, i) => {
      const leaf = new BufferGeometry();
      leaf.setAttribute(
        'position',
        new BufferAttribute(new Float32Array([0, 0.93, 0, 0.55, 1.02, 0.2, 0.55, 1.02, -0.2, 0.55, 1.02, 0.2, 1, 0.76, 0, 0.55, 1.02, -0.2]), 3),
      );
      return leaf.rotateY((i / 7) * Math.PI * 2);
    });
    trunk.deleteAttribute('normal');
    trunk.deleteAttribute('uv');
    return mergeGeometries([trunk, ...leaves]);
  },
};
