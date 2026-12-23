import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, Group, Mesh, SphereGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { litMaterial } from './materials.ts';
import type { HeightGrid } from './region-model.ts';

/**
 * The few buildings that a footprint and a height cannot describe. They are sketches: right
 * place, right size, simplified shape. The map's own version of them is left out of the model
 * in scripts/region-build.mjs.
 */
export function createLandmarks(_hills: HeightGrid): Group {
  const parts = {
    white: [] as BufferGeometry[],
    glass: [] as BufferGeometry[],
    blue: [] as BufferGeometry[],
    stone: [] as BufferGeometry[],
  };
  const put = (list: BufferGeometry[], geometry: BufferGeometry, x: number, z: number, axis = 0, y = 0) =>
    list.push(bare(geometry).rotateY((-axis * Math.PI) / 180).translate(x, y, z));

  // Palau de les Arts: two hulls around a dark core, and the plume that floats over them.
  const palau = { length: 172, width: 88, height: 70 };
  put(parts.glass, shell({ ...palau, length: 150, width: 72, height: 58 }), 907, 1015, 40);
  put(parts.white, shell({ ...palau, from: 0.02, to: 0.40 }), 907, 1015, 40);
  put(parts.white, shell({ ...palau, from: 0.62, to: 0.98 }), 907, 1015, 40);
  put(parts.white, plume(205, 24, 84), 907, 1015, 40);

  // L'Hemisferic: an eye, half open, over its pond.
  const eye = { length: 108, width: 56, height: 27 };
  put(parts.white, shell({ ...eye, from: 0, to: 0.34 }), 1085, 1165, 41);
  put(parts.white, shell({ ...eye, from: 0.7, to: 1 }), 1085, 1165, 41);
  put(parts.glass, shell({ ...eye, length: 84, width: 46, height: 23 }), 1085, 1165, 41);

  // Museu de les Ciencies: a comb of white ribs over a glass hall.
  const bays = 15;
  for (let i = 0; i <= bays; i++) {
    const at = (i / bays - 0.5) * 226;
    const rib = new BoxGeometry(3.4, 52, 5).translate(at, 26, -39);
    const strut = new BoxGeometry(3, 5, 78).rotateX(0.34).translate(at, 38, 6);
    const foot = new BoxGeometry(3, 28, 5).translate(at, 13, 43);
    for (const piece of [rib, strut, foot]) put(parts.white, piece, 1291, 1251, 41);
  }
  // The river side is one glass wall in a white lattice.
  for (let i = 1; i < bays * 3; i++) put(parts.white, new BoxGeometry(0.9, 46, 1.2).translate((i / (bays * 3) - 0.5) * 226, 23, -37.6), 1291, 1251, 41);
  for (const y of [9, 18, 27, 36, 45]) put(parts.white, new BoxGeometry(226, 1.1, 1.4).translate(0, y, -37.8), 1291, 1251, 41);
  put(parts.glass, wedge(222, 74, 24, 46), 1291, 1251, 41);

  // L'Umbracle: a colonnade of thin arches.
  for (let i = 0; i <= 26; i++) {
    put(parts.white, arch(42, 17, 1.6), 1098 + Math.cos(rad(41)) * (i - 13) * 10.2, 1315 + Math.sin(rad(41)) * (i - 13) * 10.2, 41);
  }

  // L'Agora, the only one that is blue, and the bridge with its tilted harp.
  put(parts.blue, shell({ length: 104, width: 64, height: 78 }), 1444, 1474, 128);
  bridge(parts.white);

  // Old town: the bell tower and the glazed blue domes.
  put(parts.stone, new CylinderGeometry(7.5, 8, 51, 8), -772, -925, 0, 25);
  put(parts.stone, new CylinderGeometry(2.5, 3.5, 17, 6), -772, -925, 0, 58);
  for (const [x, z, radius, height] of [
    [-715, -1003, 12, 24],
    [-389, -1342, 11, 26],
    [-1303, -736, 14, 28],
    [-411, -1048, 9, 24],
    [-512, -777, 9, 26],
    [-1066, -699, 12, 24],
  ] as const) {
    put(parts.stone, new CylinderGeometry(radius, radius, height, 12), x, z, 0, height / 2);
    put(parts.blue, new SphereGeometry(radius, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2), x, z, 0, height);
  }

  const group = new Group();
  for (const [name, material] of Object.entries(materials())) {
    const mesh = new Mesh(mergeGeometries(parts[name as keyof typeof parts]), material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

const materials = () => ({
  white: litMaterial('landmark-white', { color: '#fbf8f0', side: 2 }, { emissive: 'totalEmissiveRadiance += vec3(0.75, 0.80, 1.0) * uNight * 0.38;' }),
  glass: litMaterial('landmark-glass', { color: '#6d97ab', side: 2 }, { emissive: 'totalEmissiveRadiance += vec3(1.0, 0.72, 0.38) * uNight * 0.55;' }),
  blue: litMaterial('landmark-blue', { color: '#2f62b8', side: 2 }, { emissive: 'totalEmissiveRadiance += vec3(0.12, 0.28, 0.75) * uNight * 0.5;' }),
  stone: litMaterial('landmark-stone', { color: '#d9c3a0' }, { emissive: 'totalEmissiveRadiance += vec3(1.0, 0.66, 0.32) * uNight * 0.45;' }),
});

const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Half an almond: pointed at both ends, open below. `from` and `to` cut a strip out of it. */
function shell({ length, width, height, from = 0, to = 1 }: { length: number; width: number; height: number; from?: number; to?: number }): BufferGeometry {
  return surface(26, 14, (u, v) => {
    const along = u * 2 - 1;
    const angle = Math.PI * (from + (to - from) * v);
    const taper = (1 - along ** 2) ** 0.75;
    return [(along * length) / 2, Math.sin(angle) * height * taper ** 0.8, (Math.cos(angle) * width * taper) / 2];
  });
}

/** A long blade that starts at the ground on one side and hangs in the air on the other. */
const plume = (length: number, width: number, height: number) =>
  surface(28, 3, (u, v) => {
    const rise = Math.sin(Math.PI * Math.min(1, u * 0.86 + 0.02)) ** 0.62;
    return [(u - 0.52) * length, rise * height, (v - 0.5) * width * Math.sin(Math.PI * Math.min(1, u + 0.05)) ** 0.7];
  });

const wedge = (length: number, width: number, low: number, high: number) => {
  const box = new BoxGeometry(length, 1, width).translate(0, 0.5, 0);
  const position = box.getAttribute('position');
  for (let i = 0; i < position.count; i++) if (position.getY(i) > 0.5) position.setY(i, position.getZ(i) < 0 ? high : low);
  return box;
};

function arch(span: number, height: number, thickness: number): BufferGeometry {
  const steps = 9;
  const pieces = Array.from({ length: steps }, (_, i) => {
    const point = (t: number) => new Vector3(0, Math.sin(Math.PI * t) * height, (t - 0.5) * span);
    return bare(beam(point(i / steps), point((i + 1) / steps), thickness));
  });
  return mergeGeometries(pieces);
}

function bridge(list: BufferGeometry[]): void {
  const south = new Vector3(1308, 0, 1484);
  const north = new Vector3(1563, 0, 1280);
  const ahead = north.clone().sub(south).normalize();
  const top = south.clone().addScaledVector(ahead, -46).setY(125);
  const elbow = south.clone().addScaledVector(ahead, -14).setY(62);
  list.push(bare(beam(south, elbow, 9)), bare(beam(elbow, top, 6)));
  for (let i = 1; i <= 16; i++) {
    const deck = south.clone().addScaledVector(ahead, 24 + i * 13).setY(4);
    list.push(bare(beam(elbow.clone().lerp(top, 0.15 + (i / 16) * 0.85), deck, 0.9)));
  }
  for (const back of [40, 62]) list.push(bare(beam(top, south.clone().addScaledVector(ahead, -46 - back), 1.4)));
}

function beam(from: Vector3, to: Vector3, thickness: number): BufferGeometry {
  const geometry = new BoxGeometry(thickness, thickness, from.distanceTo(to));
  const holder = new Group();
  holder.position.copy(from).lerp(to, 0.5);
  holder.lookAt(to);
  holder.updateMatrix();
  return geometry.applyMatrix4(holder.matrix);
}

function surface(columns: number, rows: number, at: (u: number, v: number) => [number, number, number]): BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= columns; i++) {
    for (let j = 0; j <= rows; j++) {
      positions.push(...at(i / columns, j / rows));
      if (i === columns || j === rows) continue;
      const a = i * (rows + 1) + j;
      const b = a + rows + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
  geometry.setIndex(indices);
  return geometry;
}

/** Only positions, no index: what flat shading needs, and what lets the pieces be merged. */
function bare(geometry: BufferGeometry): BufferGeometry {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(plain.attributes)) if (name !== 'position') plain.deleteAttribute(name);
  return plain;
}
