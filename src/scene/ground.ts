import { BufferAttribute, BufferGeometry, Mesh, type Material, type MeshLambertMaterialParameters } from 'three';
import { GROUND_LAYERS, ROAD_KINDS } from './format.ts';
import { groundMaterial, ON_SLOPES, uniforms } from './materials.ts';
import { METRES_PER_UNIT, type OnSlopes, type Piece, type Roads, type Surface } from './region-model.ts';
import { waterMaterial } from './water.ts';

/** GLSL constants, so that the shaders say PARK instead of 6.0. */
const defines = (names: readonly string[], prefix = '') =>
  names.map((name, i) => `#define ${prefix}${name.replace(/[A-Z]/g, '_$&').toUpperCase()} ${i}.0`).join('\n');

const LAND_COLOR = /* glsl */ `
  vec2 p = vWorld.xz;
  float pixel = max(fwidth(p.x), fwidth(p.y));
  // Built-up ground, known from the soft shade that buildings cast around them.
  float built = smoothstep(0.02, 0.22, builtAround(p));
  vec3 paving = vec3(0.66, 0.60, 0.50);
  vec3 ground;

  // Market gardens: a patchwork of narrow strips, each district with its own direction.
  vec2 district = floor(p / 620.0 + 0.23 * sin(p.yx / 900.0));
  float turn = hash(district) * 3.14159;
  mat2 spin = mat2(cos(turn), -sin(turn), sin(turn), cos(turn));
  vec2 lie = spin * p;

  if (vKind == RICE) {
    // Paddies: long flat basins between low dykes.
    vec2 basin = spin * p / vec2(92.0, 310.0);
    vec2 inside = fract(basin);
    float tone = hash(floor(basin) + district * 5.0);
    float dyke = 1.0 - smoothstep(0.012, 0.03, min(min(inside.x, 1.0 - inside.x) * 1.0, min(inside.y, 1.0 - inside.y) * 3.4));
    dyke *= 1.0 - smoothstep(6.0, 26.0, pixel);
    float wet = step(tone, uRiceWater);
    vec3 crop = uRice * (0.86 + 0.28 * tone);
    ground = mix(crop, vec3(0.20, 0.27, 0.27), wet);
    ground = mix(ground, vec3(0.42, 0.38, 0.24), dyke);
    vShine = wet * (1.0 - dyke);
  } else if (vKind == ORCHARD) {
    // Orange groves: rows of round crowns with the fruit showing.
    vec2 plot = floor(lie / vec2(64.0, 150.0));
    ground = mix(vec3(0.47, 0.40, 0.25), vec3(0.55, 0.47, 0.30), hash(plot + 3.0));
    vec2 crowns = lie / 5.6;
    vec2 inCrown = fract(crowns) - 0.5;
    float crown = 1.0 - smoothstep(0.30, 0.44, length(inCrown));
    float fruit = step(0.80, hash(floor(lie * 1.7))) * crown;
    vec3 leaf = mix(vec3(0.12, 0.27, 0.08), vec3(0.20, 0.36, 0.11), hash(floor(crowns)));
    leaf *= 0.75 + 0.5 * smoothstep(0.5, -0.3, inCrown.y);
    float near = 1.0 - smoothstep(1.2, 4.5, pixel);
    vec3 grove = mix(mix(ground, leaf, crown), vec3(0.95, 0.45, 0.06), fruit * 0.75);
    vec3 fromAfar = mix(vec3(0.21, 0.33, 0.13), vec3(0.30, 0.40, 0.17), hash(plot));
    ground = mix(fromAfar, grove, near);
  } else if (vKind == TOWN || vKind == INDUSTRY || vKind == APRON) {
    float slab = hash(floor(p / 24.0));
    ground = vKind == TOWN ? paving : vKind == INDUSTRY ? vec3(0.70, 0.67, 0.61) : vec3(0.66, 0.65, 0.62);
    ground *= 0.94 + 0.10 * slab * (1.0 - smoothstep(6.0, 30.0, pixel));
    // Pavements of hydraulic tile, once one can see them.
    if (vKind == TOWN && pixel < 0.45) {
      vec2 tile = p / 1.2;
      float joint = share(tile.x, 0.04, 0.96, pixel / 1.2) * share(tile.y, 0.04, 0.96, pixel / 1.2);
      ground *= mix(1.0, (0.78 + 0.22 * joint) * (0.95 + 0.10 * hash(floor(tile))), 1.0 - smoothstep(0.18, 0.45, pixel));
    }
  } else if (vKind == PARK || vKind == WILD) {
    // Lawns in the sun turn pale and yellow, in the hollows they stay deep green.
    float dry = pixel < 40.0 ? soft(p / 83.0 + 3.0) : 0.5;
    float clump = pixel < 18.0 ? (pixel < 3.0 ? mix(soft(p / 9.0), 0.5, smoothstep(1.5, 3.0, pixel)) : 0.5) * 0.35 + soft(p / 31.0 + 0.4) * 0.65 : 0.5;
    float blades = pixel < 0.7 ? soft(p / 0.7) * (1.0 - smoothstep(0.15, 0.7, pixel)) : 0.0;
    float seen = 1.0 - smoothstep(4.0, 18.0, pixel);
    ground = vKind == PARK ? mix(vec3(0.17, 0.33, 0.08), vec3(0.36, 0.43, 0.15), smoothstep(0.30, 0.85, dry)) : mix(vec3(0.27, 0.35, 0.13), vec3(0.47, 0.44, 0.23), dry);
    ground *= mix(1.0, 0.62 + 0.72 * clump, seen);
    if (pixel < 0.7) {
      // Blades lie every way the wind has combed them, with a daisy here and there.
      float comb = soft(vec2(p.x * 3.1 + p.y * 1.2, p.y * 0.9 - p.x * 0.4)) * 0.6 + blades * 0.4;
      ground *= mix(1.0, 0.72 + 0.56 * comb, 1.0 - smoothstep(0.12, 0.7, pixel));
      vec2 bed = p / 0.55;
      float daisy = step(0.988, hash(floor(bed))) * smoothstep(0.30, 0.18, length(fract(bed) - 0.5)) * step(0.45, clump);
      ground = mix(ground, vec3(0.92, 0.90, 0.80), daisy * (1.0 - smoothstep(0.08, 0.28, pixel)));
    }
  } else if (vKind == DRY) {
    // The bed of a rambla: pale gravel, braided by the last flood, with reeds where some damp is left.
    float bend = sin(p.x / 47.0 + 1.6 * sin(p.y / 83.0)) + sin(p.y / 39.0 + 1.4 * sin(p.x / 71.0));
    float braid = smoothstep(0.1, 1.1, abs(bend));
    float seen = 1.0 - smoothstep(3.0, 14.0, pixel);
    float stones = hash(floor(p / 1.6)) * 0.6 + hash(floor(p / 5.0)) * 0.4;
    ground = mix(vec3(0.74, 0.69, 0.58), vec3(0.63, 0.57, 0.45), braid) * mix(1.0, 0.88 + 0.22 * stones, seen);
    float reeds = step(0.62, hash(floor(p / 7.0)) * 0.55 + hash(floor(p / 23.0 + 0.5)) * 0.45) * braid;
    ground = mix(ground, mix(vec3(0.42, 0.46, 0.24), vec3(0.53, 0.52, 0.30), hash(floor(p / 3.0))), mix(0.30 * braid, reeds * 0.85, seen));
  } else if (vKind == SAND) {
    // Combed by the wind, and dark where the sea has just been.
    float coast = 1.0 - texture2D(uShore, (p - uShoreArea.xy) * uShoreArea.zw).r;
    float ripple = pixel < 6.0 ? soft(vec2(p.x / 9.0 + p.y / 21.0, p.y / 13.0)) : 0.5;
    ground = mix(vec3(0.84, 0.70, 0.46), vec3(0.93, 0.82, 0.60), mix(0.5, ripple, 1.0 - smoothstep(2.0, 6.0, pixel)));
    ground = mix(ground, vec3(0.52, 0.41, 0.26), smoothstep(0.60, 0.49, coast) * 0.75);
    ground *= (0.97 + 0.06 * hash(floor(p / 3.0)) * (1.0 - smoothstep(1.0, 5.0, pixel)));
  } else if (vKind == PITCH) {
    ground = mix(vec3(0.27, 0.52, 0.22), vec3(0.33, 0.58, 0.27), step(0.5, fract(lie.x / 11.0)));
  } else {
    vec2 strips = lie / vec2(46.0, 150.0);
    float crop = hash(floor(strips) + district * 7.0);
    ground = crop < 0.42 ? vec3(0.44, 0.53, 0.22) : crop < 0.62 ? vec3(0.58, 0.60, 0.31) : crop < 0.84 ? vec3(0.66, 0.54, 0.34) : vec3(0.28, 0.42, 0.16);
    // Furrows and rows of lettuce, only from close by.
    float furrow = 0.5 + 0.5 * sin(lie.x * (crop < 0.5 ? 3.9 : 2.6));
    ground *= mix(1.0, 0.78 + 0.34 * furrow, 1.0 - smoothstep(0.25, 1.1, pixel));
    float near = 1.0 - smoothstep(14.0, 60.0, pixel);
    ground = mix(vec3(0.52, 0.55, 0.30), ground, near);
    #ifdef ON_SLOPES
      ground = scrub(p, pixel, ground);
    #endif
    ground = mix(ground, paving, built);
  }
  #ifdef ON_SLOPES
    if (vKind == WILD) ground = scrub(p, pixel, ground);
  #endif
  diffuseColor.rgb = ground;
`;

/** What grows on the hills: pines, scrub between them, bare rock where it is steep. */
const SCRUB = /* glsl */ `
  #define ON_SLOPES
  varying float vUp;
  vec3 scrub(vec2 p, float pixel, vec3 below) {
    float broad = 0.5 + 0.25 * sin(p.x / 61.0 + 2.0 * sin(p.y / 97.0)) + 0.25 * sin(p.y / 53.0 + 2.0 * sin(p.x / 89.0));
    vec2 grove = p / 9.0;
    vec2 at = fract(grove) - 0.5 + 0.35 * (vec2(hash(floor(grove)), hash(floor(grove) + 7.0)) - 0.5);
    float bush = hash(floor(grove) + 3.0);
    float seen = 1.0 - smoothstep(2.0, 12.0, pixel);
    vec3 low = mix(vec3(0.47, 0.49, 0.27), vec3(0.58, 0.53, 0.34), broad);
    vec3 pine = vec3(0.25, 0.35, 0.17) * (0.8 + 0.4 * bush);
    float share = mix(0.30, 0.62, broad);
    float tree = step(1.0 - share, bush) * (1.0 - smoothstep(0.34, 0.48, length(at)));
    vec3 slope = mix(low, pine, mix(share * 0.6, tree, seen));
    vec3 rock = vec3(0.68, 0.58, 0.46) * (0.90 + 0.16 * hash(floor(p / 5.0)));
    slope = mix(slope, rock, smoothstep(0.90, 0.76, vUp) * 0.8);
    // Fields end where the hill begins, along an uneven line instead of the edge of the grid.
    return mix(below, slope, smoothstep(3.0, 14.0, vWorld.y + 6.0 * (broad - 0.5)));
  }
`;

const LAND_GLOW = /* glsl */ `
  // Flooded paddies hold the sky.
  totalEmissiveRadiance += mix(uHorizon, uZenith, 0.35) * vShine * mix(0.42, 0.20, uNight);
  // Pools of lamplight along the paths of the parks.
  if (vKind == PARK) {
    vec2 lampGrid = p / 58.0;
    vec2 lampAt = vec2(hash(floor(lampGrid)), hash(floor(lampGrid) + 3.0)) * 0.6 + 0.2;
    float pool = exp(-pow(length(fract(lampGrid) - lampAt) * 4.6, 2.0)) * step(0.35, hash(floor(lampGrid) + 11.0));
    totalEmissiveRadiance += (vec3(0.55, 0.62, 0.18) * pool * 0.9 + vec3(0.02, 0.06, 0.02)) * uNight * 0.7;
  }
`;

/** What the paddies look like through the year: flooded in winter, sown in May, cut in September. */
export function riceIn(month: number): { water: number; color: [number, number, number] } {
  if (month >= 11 || month <= 1) return { water: 0.86, color: [0.40, 0.36, 0.22] };
  if (month <= 4) return { water: 0.12, color: [0.46, 0.38, 0.25] };
  if (month <= 6) return { water: 0.6, color: [0.40, 0.55, 0.20] };
  if (month <= 8) return { water: 0, color: [0.34, 0.60, 0.16] };
  return { water: 0, color: [0.72, 0.60, 0.26] };
}

const lands = new Map<string, Material>();
function landMaterial(name: string, slopes: boolean, parameters: MeshLambertMaterialParameters = {}): Material {
  const known = lands.get(name);
  if (known) return known;
  const { water, color } = riceIn(new Date().getMonth() + 1);
  const material = groundMaterial(name, '#ffffff', {
    uniforms: { uShore: uniforms.shore, uShoreArea: uniforms.shoreArea, uHorizon: uniforms.horizon, uZenith: uniforms.zenith, uRiceWater: { value: water }, uRice: { value: color } },
    vertexHead: `attribute float kind; flat varying float vKind; ${slopes ? 'varying float vUp;' : ''}`,
    vertex: `vKind = kind; ${slopes ? 'vUp = normalize(normal).y;' : ''}`,
    fragmentHead: `${defines([...GROUND_LAYERS, 'land'])}\nuniform sampler2D uShore; uniform vec4 uShoreArea; uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uRice; uniform float uRiceWater; flat varying float vKind; float vShine = 0.0;\n${slopes ? SCRUB : ''}`,
    color: LAND_COLOR,
    emissive: LAND_GLOW,
  }, parameters);
  lands.set(name, material);
  return material;
}

/** The surface of the hills themselves (`solid`), or fields and towns laid over them. */
export const landOnSlopes = (solid: boolean): Material =>
  solid ? landMaterial('hills', true, { flatShading: false, depthWrite: true }) : landMaterial('land-slopes', true, ON_SLOPES);

const ROAD_COLOR = /* glsl */ `
  // Some graphics cards blend even three equal numbers into 9.9999, which is no longer a railway.
  float kind = floor(vStrip.x + 0.5);
  float across = abs(vStrip.y);
  float along = vStrip.z;
  float pixel = fwidth(along) + fwidth(vWorld.x) + fwidth(vWorld.z);
  float near = 1.0 - smoothstep(1.5, 7.0, pixel);
  // Narrow streets of the old town are paved from wall to wall.
  vec3 surface = vec3(0.60, 0.55, 0.47);
  if (kind == RAIL || kind == TRANSIT) {
    vec3 ballast = vec3(0.50, 0.44, 0.38) * (0.9 + 0.2 * hash(floor(vWorld.xz * 1.5)) * near);
    float sleeper = step(0.55, fract(along / 1.6)) * (1.0 - step(0.62, across));
    ballast = mix(ballast, vec3(0.66, 0.61, 0.54), sleeper * (1.0 - smoothstep(0.3, 1.1, pixel)));
    float rail = 1.0 - smoothstep(0.045, 0.09 + pixel * 0.05, abs(across - 0.36));
    surface = mix(ballast, vec3(0.80, 0.80, 0.82), rail * (1.0 - smoothstep(0.7, 3.2, pixel)));
    // Tracks side by side are a grating that shimmers from afar: there they turn into one bed.
    surface = mix(surface, vec3(0.63, 0.59, 0.54), 0.85 * smoothstep(0.8, 3.5, pixel));
  } else if (kind == RUNWAY || kind == TAXIWAY) {
    surface = kind == RUNWAY ? vec3(0.36, 0.37, 0.39) : vec3(0.50, 0.50, 0.50);
    float dash = kind == RUNWAY ? step(fract(along / 60.0), 0.55) : 1.0;
    float line = 1.0 - smoothstep(0.02, 0.03 + pixel * 0.01, across);
    float edge = kind == RUNWAY ? smoothstep(0.90, 0.93, across) * (1.0 - smoothstep(0.96, 0.98, across)) : 0.0;
    surface = mix(surface, kind == RUNWAY ? vec3(0.95) : vec3(0.90, 0.72, 0.15), max(line * dash, edge) * near);
  } else if (kind <= TERTIARY) {
    // Asphalt, patched and worn, light enough for the lines of the buses to stand out on it.
    float worn = pixel < 9.0 ? soft(vWorld.xz / 17.0) : 0.5;
    surface = (kind == MOTORWAY ? vec3(0.27, 0.275, 0.29) : vec3(0.32, 0.32, 0.33)) * (0.88 + 0.24 * worn);
    if (pixel < 0.8) surface *= 1.0 + 0.16 * (hash(floor(vWorld.xz * 5.0)) - 0.5) * (1.0 - smoothstep(0.2, 0.8, pixel));
    float dash = step(fract(along / 14.0), 0.42);
    float lane = (1.0 - smoothstep(0.012, 0.022, abs(across - 0.45))) * dash + (1.0 - smoothstep(0.012, 0.024, across));
    surface = mix(surface, vec3(0.99, 0.98, 0.94), lane * (1.0 - smoothstep(0.7, 2.6, pixel)));
    // A pavement on both sides, behind its kerb.
    if (kind != MOTORWAY) {
      float side = smoothstep(0.795, 0.805 + pixel * 0.02, across);
      float kerb = side * (1.0 - smoothstep(0.83, 0.84 + pixel * 0.02, across));
      surface = mix(surface, vec3(0.66, 0.60, 0.50), side * 0.9);
      surface = mix(surface, vec3(0.80, 0.77, 0.70), kerb * (1.0 - smoothstep(0.5, 2.0, pixel)));
    }
    if (kind == MOTORWAY) surface = mix(surface, vec3(0.45, 0.52, 0.30), (1.0 - smoothstep(0.03, 0.07, across)) * near);
  }
  diffuseColor.rgb = surface;
`;

const createRoadMaterial = (name: string, parameters: MeshLambertMaterialParameters = {}): Material =>
  groundMaterial(name, '#ffffff', {
    vertexHead: 'attribute vec3 strip; varying vec3 vStrip;',
    vertex: 'vStrip = strip;',
    fragmentHead: `${defines(ROAD_KINDS)}\nvarying vec3 vStrip;`,
    color: ROAD_COLOR,
    emissive: /* glsl */ `
      if (kind == RAIL || kind == TRANSIT) totalEmissiveRadiance += vec3(0.10, 0.08, 0.07) * uNight;
      else if (kind == RUNWAY || kind == TAXIWAY) {
        // Edge lights every sixty metres, white on the runway and blue on the taxiways.
        float lamp = step(0.86, across) * (1.0 - smoothstep(0.05, 0.09, abs(fract(along / 60.0) - 0.5)));
        totalEmissiveRadiance += (kind == RUNWAY ? vec3(1.0, 0.95, 0.80) : vec3(0.15, 0.35, 1.0)) * lamp * uNight * 2.2;
      } else {
        // Lamps on both sides, one pool of light after another.
        float pool = 0.55 + 0.75 * exp(-pow((fract(along / 34.0) - 0.5) * 3.4, 2.0)) * (1.0 - smoothstep(4.0, 14.0, pixel));
        totalEmissiveRadiance += vec3(1.0, 0.50, 0.17) * uNight * (kind <= TERTIARY ? 0.46 : 0.30) * pool;
      }
    `,
  }, parameters);
const roads = createRoadMaterial('road');
const roadsOnSlopes = createRoadMaterial('road-slopes', ON_SLOPES);

function flatMesh(geometry: BufferGeometry, material: Material, order: number): Mesh {
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, material);
  mesh.scale.setScalar(METRES_PER_UNIT);
  mesh.renderOrder = order;
  mesh.receiveShadow = true;
  return mesh;
}

function surfaceGeometry({ positions, kinds, indices }: Surface): BufferGeometry {
  return new BufferGeometry()
    .setAttribute('position', new BufferAttribute(positions, 3))
    .setAttribute('kind', new BufferAttribute(kinds, 1))
    .setIndex(new BufferAttribute(indices, 1));
}

function roadGeometry({ positions, strip, indices }: Roads): BufferGeometry {
  return new BufferGeometry()
    .setAttribute('position', new BufferAttribute(positions, 3))
    .setAttribute('strip', new BufferAttribute(strip, 3))
    .setIndex(new BufferAttribute(indices, 1));
}

/**
 * Land, then water, then roads. None of them writes depth: they are painted in order, like
 * paper on a model base, and each piece paints over the simpler one below it.
 */
export function createGround(piece: Piece, order: number): Mesh[] {
  const meshes = [flatMesh(surfaceGeometry(piece.land), landMaterial('land', false), order)];
  if (piece.water.indices.length) meshes.push(flatMesh(surfaceGeometry(piece.water), waterMaterial(), order + 1));
  if (piece.roads.indices.length) meshes.push(flatMesh(roadGeometry(piece.roads), roads, order + 2));
  return meshes;
}

/** The part of a piece that lies on the hills. Goes on top of them, after they are drawn. */
export function createGroundOnSlopes({ land, water, roads }: OnSlopes, order: number): Mesh[] {
  const meshes: Mesh[] = [];
  const add = (geometry: BufferGeometry, normals: Float32Array, material: Material, place: number) =>
    meshes.push(flatMesh(geometry.setAttribute('normal', new BufferAttribute(normals, 3)), material, order + place));
  if (land) add(surfaceGeometry(land), land.normals, landOnSlopes(false), 0);
  if (water) add(surfaceGeometry(water), water.normals, waterMaterial(), 1);
  if (roads) add(roadGeometry(roads), roads.normals, roadsOnSlopes, 2);
  return meshes;
}
