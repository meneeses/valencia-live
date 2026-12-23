import {
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Group,
  Int16BufferAttribute,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  WebGLRenderTarget,
  type Material,
  type WebGLRenderer,
} from 'three';
import type { BuildingChunk, CityModel } from './city-model.ts';
import { buildingMaterial, groundMaterial, seaMaterial, skyMaterial, uniforms } from './materials.ts';

const LAYER_COLORS: Record<string, string> = {
  farm: '#c9c78c',
  green: '#b3c283',
  park: '#6fae58',
  sand: '#ecd6a4',
  pitch: '#7fb07a',
  farWater: '#5a8fa8',
  water: '#4f9aa6',
};

/** L'Horta: the market gardens around the city, as a patchwork of narrow fields. */
const FIELDS = /* glsl */ `
  vec2 district = floor(vWorld.xz / 620.0 + 0.23 * sin(vWorld.zx / 900.0));
  float turn = hash(district) * 3.14159;
  vec2 rows = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * vWorld.xz / vec2(46.0, 150.0);
  float crop = hash(floor(rows) + district * 7.0);
  vec3 field = crop < 0.42 ? vec3(0.50, 0.55, 0.27) : crop < 0.66 ? vec3(0.62, 0.62, 0.36) : crop < 0.86 ? vec3(0.72, 0.62, 0.42) : vec3(0.36, 0.47, 0.22);
  field *= 0.92 + 0.16 * hash(floor(rows) + 5.0);
  float seen = 1.0 - smoothstep(0.3, 1.2, max(fwidth(rows.x), fwidth(rows.y)));
  field = mix(vec3(0.58, 0.58, 0.35), field, seen);
  // Between the buildings the ground is paving, not vegetables.
  float outside = max(smoothstep(2300.0, 3100.0, abs(vWorld.x + 700.0) - 900.0), smoothstep(2350.0, 2900.0, vWorld.z + max(0.0, vWorld.x) * 0.55));
  outside = max(outside, smoothstep(3300.0, 4300.0, -vWorld.z));
  diffuseColor.rgb = mix(diffuseColor.rgb, field, outside * 0.85);
`;

/** Canopy and lawn, so that a park is not one flat sheet of green. */
const CANOPY = /* glsl */ `
  float clump = hash(floor(vWorld.xz / 13.0)) * 0.5 + hash(floor(vWorld.xz / 31.0 + 0.4)) * 0.5;
  float seen = 1.0 - smoothstep(0.3, 1.4, fwidth(vWorld.x / 13.0) + fwidth(vWorld.z / 13.0));
  diffuseColor.rgb *= mix(1.0, 0.72 + 0.5 * clump, seen);
`;

/** At night, pools of lamplight along the paths. */
const PATH_LAMPS = /* glsl */ `
  vec2 lampGrid = vWorld.xz / 58.0;
  vec2 lampAt = vec2(hash(floor(lampGrid)), hash(floor(lampGrid) + 3.0)) * 0.6 + 0.2;
  float pool = exp(-pow(length(fract(lampGrid) - lampAt) * 4.6, 2.0)) * step(0.35, hash(floor(lampGrid) + 11.0));
  totalEmissiveRadiance += (vec3(0.55, 0.62, 0.18) * pool * 0.9 + vec3(0.02, 0.06, 0.02)) * uNight;
`;

/** Ground layers never write depth: they are painted in order, like paper on a model base. */
export function createGround(model: CityModel): Group {
  const group = new Group();
  let order = -100;
  const add = (geometry: BufferGeometry, material: Material, receiveShadow = true) => {
    const mesh = new Mesh(geometry, material);
    mesh.renderOrder = order++;
    mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  };

  const sky = new Mesh(new SphereGeometry(1, 48, 24), skyMaterial());
  sky.renderOrder = order++;
  sky.frustumCulled = false;
  group.add(sky);

  add(new CircleGeometry(90_000, 64).rotateX(-Math.PI / 2), groundMaterial('base', '#ddd2b4', { color: FIELDS }));
  const sea = seaMaterial();
  for (const layer of model.ground) {
    const isSea = layer.name === 'sea' || layer.name === 'farSea';
    const material = isSea ? sea : groundMaterial(...layerLook(layer.name));
    add(flatGeometry(layer.positions, layer.indices), material, !isSea);
  }
  add(
    flatGeometry(model.roads.positions, model.roads.indices),
    groundMaterial('road', '#f6eee0', {
      emissive: 'totalEmissiveRadiance += vec3(1.0, 0.50, 0.17) * uNight * 0.42;',
    }),
  );
  return group;
}

const layerLook = (name: string): [string, string, { color?: string; emissive?: string }] =>
  name === 'park' ? ['park', LAYER_COLORS.park!, { color: CANOPY, emissive: PATH_LAMPS }] : ['layer', LAYER_COLORS[name] ?? '#ffffff', {}];

function flatGeometry(positions: Float32Array, indices: Uint32Array): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  return geometry;
}

const HALF_METRES = 0.5;

export function createBuildings(chunks: BuildingChunk[]): Group {
  const group = new Group();
  const material = buildingMaterial();
  for (const chunk of chunks) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Int16BufferAttribute(chunk.positions, 3));
    geometry.setAttribute('traits', new BufferAttribute(chunk.traits, 4));
    geometry.setIndex(new BufferAttribute(chunk.indices, 1));
    geometry.computeBoundingSphere();
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  group.scale.setScalar(HALF_METRES);
  return group;
}

/**
 * Paints the footprints from above and blurs them: a one-off that gives every street and
 * courtyard a soft contact shade, with no post-processing to pay for on each frame.
 */
export function bakeOcclusion(renderer: WebGLRenderer, buildings: Group, bounds: { minX: number; maxX: number; minZ: number; maxZ: number }): void {
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxZ - bounds.minZ;
  const size = new Vector2(2048, Math.round((2048 * depth) / width));
  const target = () =>
    new WebGLRenderTarget(size.x, size.y, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
  const [first, second] = [target(), target()];

  const camera = new OrthographicCamera(bounds.minX, bounds.maxX, -bounds.minZ, -bounds.maxZ, 1, 1000);
  camera.position.set(0, 500, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);
  const scene = new Scene();
  const parent = buildings.parent;
  scene.add(buildings);
  scene.overrideMaterial = new MeshBasicMaterial({ color: '#ffffff', depthTest: false, toneMapped: false });
  renderer.setRenderTarget(first);
  renderer.setClearColor('#000000', 1);
  renderer.clear();
  renderer.render(scene, camera);
  parent?.add(buildings);

  const blur = new ShaderMaterial({
    blending: NoBlending,
    depthTest: false,
    uniforms: { image: { value: null }, step: { value: new Vector2() } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D image; uniform vec2 step; varying vec2 vUv;
      void main() {
        vec4 sum = texture2D(image, vUv) * 0.227;
        sum += (texture2D(image, vUv + step * 1.385) + texture2D(image, vUv - step * 1.385)) * 0.316;
        sum += (texture2D(image, vUv + step * 3.231) + texture2D(image, vUv - step * 3.231)) * 0.0703;
        gl_FragColor = sum;
      }
    `,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), blur);
  quad.frustumCulled = false;
  const screen = new Scene().add(quad);
  for (const [from, to, x, y] of [
    [first, second, 1, 0],
    [second, first, 0, 1],
    [first, second, 1.6, 0],
    [second, first, 0, 1.6],
  ] as const) {
    blur.uniforms.image!.value = from.texture;
    blur.uniforms.step!.value.set(x / size.x, y / size.y);
    renderer.setRenderTarget(to);
    renderer.render(screen, camera);
  }
  renderer.setRenderTarget(null);
  second.dispose();
  blur.dispose();
  quad.geometry.dispose();
  scene.overrideMaterial.dispose();

  uniforms.occlusion.value = first.texture;
  // The camera looks down with north up, so v grows towards the north.
  uniforms.occlusionArea.value = [bounds.minX, bounds.maxZ, 1 / width, -1 / depth];
}
