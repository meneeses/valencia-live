import { BufferAttribute, BufferGeometry, DoubleSide, FrontSide, Int16BufferAttribute, Mesh, type MeshLambertMaterial } from 'three';
import { GABLED, HIPPED, MELTED, SHED } from './format.ts';
import { BEFORE_THE_GROUND, litMaterial } from './materials.ts';
import { METRES_PER_UNIT, type Buildings } from './region-model.ts';

let shared: MeshLambertMaterial | null = null;

export function createBuildings(model: Buildings, x: number, z: number): Mesh {
  const geometry = new BufferGeometry()
    .setAttribute('position', new Int16BufferAttribute(model.positions, 3))
    .setAttribute('traits', new BufferAttribute(model.traits, 4))
    .setAttribute('run', new BufferAttribute(model.runs, 1))
    .setIndex(new BufferAttribute(model.indices, 1));
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, (shared ??= buildingMaterial()));
  mesh.position.set(x, 0, z);
  mesh.scale.setScalar(METRES_PER_UNIT);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.renderOrder = BEFORE_THE_GROUND;
  return mesh;
}

/** The insides of the parapets only show from close by. Leaving them out saves a third of the drawing. */
export function simplifyBuildings(far: boolean): void {
  const side = far ? FrontSide : DoubleSide;
  if (!shared || shared.side === side) return;
  shared.side = side;
  shared.needsUpdate = true;
}

/**
 * Facades, roofs and lit windows, all drawn by the shader from the direction of each surface:
 * no geometry, no textures, nothing to download. A long wall is cut into houses of different
 * width, colour and style, because that is what a Valencian block is.
 */
const buildingMaterial = (): MeshLambertMaterial =>
  litMaterial(
    'building',
    // Parapets are seen from inside too.
    { color: '#ffffff', side: DoubleSide, shadowSide: DoubleSide },
    {
      givesWay: true,
      vertexHead: 'attribute vec4 traits; attribute float run; varying float vRun; varying vec3 vTraits; flat varying float vKind;',
      vertex: 'vTraits = vec3(traits.x / 255.0, traits.y / 255.0, traits.z); vKind = traits.w; vRun = run;',
      fragmentHead: `
        varying vec3 vTraits; varying float vRun; flat varying float vKind;
        #define HIPPED ${HIPPED}.0
        #define GABLED ${GABLED}.0
        #define SHED ${SHED}.0
        #define MELTED ${MELTED}.0
      `,
      color: FACADE,
      emissive: LIT_WINDOWS,
    },
  );

const FACADE = /* glsl */ `
  vec3 faceNormal = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  float steep = abs(faceNormal.y);
  float roof = smoothstep(0.35, 0.6, steep);
  float seed = vTraits.x;
  float height = vTraits.z;
  float level = vTraits.y * height;
  float tall = smoothstep(17.0, 34.0, height);
  bool tiled = vKind == HIPPED || vKind == GABLED;

  // ---- walls ----
  // On a slope, along the eaves. In steps of a few degrees, or it would shiver from pixel to pixel.
  float turn = floor(atan(faceNormal.x, -faceNormal.z) * 12.0 + 0.5) / 12.0;
  float run = roof > 0.5 ? dot(vWorld.xz, vec2(cos(turn), sin(turn))) : vRun;
  // One house after another along the wall, 9 to 15 metres each.
  float plot = floor(run / 12.0 + 0.22 * sin(run / 19.0) + seed * 7.0);
  float house = hash(vec2(plot, floor(seed * 255.0)));
  float style = fract(house * 7.31);

  vec3 plaster = mix(vec3(0.90, 0.80, 0.64), vec3(0.95, 0.91, 0.83), fract(house * 5.0));
  plaster = mix(plaster, vec3(0.86, 0.60, 0.42), step(0.84, style));
  plaster = mix(plaster, vec3(0.90, 0.72, 0.42), step(0.68, style) * step(style, 0.76));
  plaster = mix(plaster, vec3(0.74, 0.79, 0.77), step(0.60, style) * step(style, 0.66));
  // The sixties and seventies built in brick.
  float brick = step(0.40, style) * step(style, 0.56) * step(11.0, height);
  plaster = mix(plaster, vec3(0.70, 0.42, 0.30), brick);
  plaster = mix(plaster, vec3(0.88, 0.87, 0.84), tall * 0.75);

  vec2 grid = vec2(run / mix(2.7, 3.7, fract(house * 3.7)), level / 3.3);
  vec2 cell = floor(grid);
  vec2 inCell = fract(grid);
  vec2 blur = fwidth(grid) + 0.02;
  float detail = 1.0 - smoothstep(0.35, 1.1, max(blur.x, blur.y));
  float fine = 1.0 - smoothstep(0.06, 0.24, max(blur.x, blur.y));
  // Tall narrow openings in old houses, wide ones in new blocks.
  float half_ = mix(0.20, 0.34, step(0.5, fract(house * 9.1)));
  vec2 low = vec2(0.5 - half_, mix(0.10, 0.26, step(0.62, fract(house * 4.3))));
  vec2 high = vec2(0.5 + half_, 0.80);
  vec2 edges = smoothstep(low - blur, low + blur, inCell) * (1.0 - smoothstep(high - blur, high + blur, inCell));
  float opening = edges.x * edges.y;
  // Nothing in the last strip under the roof line, nor in the triangle of a gable.
  float crown = 1.0 - smoothstep(0.985, 0.995, vTraits.y);
  float street = 1.0 - smoothstep(3.6, 3.9, level);
  float isHouse = vKind == SHED ? 0.0 : 1.0;
  float pane = mix(0.24, opening, detail) * crown * isHouse;

  vec3 glass = mix(vec3(0.20, 0.25, 0.32), vec3(0.36, 0.44, 0.52), hash(cell + 7.0) * 0.7);
  // Shutters: green, brown or white, half of them down.
  float shutter = step(0.55, hash(cell + plot)) * smoothstep(0.30, 0.34, inCell.y);
  vec3 slats = style < 0.3 ? vec3(0.24, 0.38, 0.28) : style < 0.6 ? vec3(0.42, 0.29, 0.20) : vec3(0.86, 0.84, 0.78);
  glass = mix(glass, slats, shutter * fine * 0.9);
  // The lintel throws a little shade on the glass.
  glass *= 1.0 - 0.4 * smoothstep(0.66, 0.80, inCell.y) * fine;
  vec3 wall = mix(plaster, mix(plaster * vec3(0.42, 0.46, 0.55), glass, fine), pane * mix(0.62, 0.95, fine));

  // What only shows from close by is skipped for the many walls that are far away.
  float shopRow = street * step(8.0, height) * isHouse;
  float trade = 0.0;
  float front = 0.0;
  if (fine > 0.0) {
  // Balconies: a slab, its shadow on the wall below, and the bars of a railing.
  float balcony = step(0.38, fract(house * 11.7)) * step(6.6, height) * (1.0 - street) * crown * isHouse * fine;
  float inside = smoothstep(low.x - 0.10, low.x - 0.06, inCell.x) * (1.0 - smoothstep(high.x + 0.06, high.x + 0.10, inCell.x));
  float slab = inside * step(inCell.y, 0.07);
  float under = inside * smoothstep(0.80, 0.98, inCell.y);
  float bars = inside * step(inCell.y, 0.34) * step(0.07, inCell.y) * step(0.45, fract(run * 5.5));
  float handrail = inside * step(abs(inCell.y - 0.34), 0.018);
  wall = mix(wall, wall * 0.62, under * balcony);
  wall = mix(wall, vec3(0.93, 0.90, 0.83), slab * balcony);
  wall = mix(wall, vec3(0.13, 0.15, 0.17), max(bars * 0.75, handrail) * balcony);

  // The ground floor belongs to the shops.
  vec2 shop = vec2(run / 5.2, level / 3.7);
  vec2 inShop = fract(shop);
  trade = hash(vec2(floor(shop.x), plot));
  front = smoothstep(0.08, 0.10, inShop.x) * (1.0 - smoothstep(0.90, 0.92, inShop.x)) * step(inShop.y, 0.72);
  vec3 window_ = trade < 0.3 ? vec3(0.52, 0.50, 0.46) : vec3(0.18, 0.22, 0.26);
  vec3 awning = trade < 0.5 ? vec3(0.12, 0.30, 0.55) : trade < 0.68 ? vec3(0.72, 0.18, 0.13) : trade < 0.84 ? vec3(0.13, 0.42, 0.33) : vec3(0.88, 0.60, 0.14);
  float canvas = step(0.42, trade) * step(0.60, inShop.y) * step(inShop.y, 0.80) * smoothstep(0.04, 0.05, inShop.x) * (1.0 - smoothstep(0.95, 0.96, inShop.x));
  awning = mix(awning, vec3(0.94, 0.92, 0.86), step(0.5, fract(run * 1.4)) * step(0.75, trade));
  vec3 shops = mix(plaster * 0.86, window_, front);
  shops = mix(shops, awning, canvas);
  wall = mix(wall, mix(plaster * 0.74, shops, fine), shopRow * mix(0.7, 1.0, fine));
  // A cornice under the roof line.
  wall = mix(wall, plaster * 1.06, smoothstep(0.55, 0.35, height - level) * (1.0 - crown) * fine);
  } else {
    wall = mix(wall, plaster * 0.74, shopRow * 0.7);
  }
  // Dirt and shade towards the ground.
  if (vKind == SHED) wall = mix(vec3(0.80, 0.80, 0.78), vec3(0.62, 0.70, 0.76), step(0.6, seed)) * (0.93 + 0.07 * step(0.5, fract(run * 0.9)) * detail);
  wall *= mix(0.64, 1.0, smoothstep(0.0, 13.0, level));

  // ---- roofs ----
  vec3 clay = mix(vec3(0.62, 0.29, 0.17), vec3(0.77, 0.45, 0.28), fract(seed * 5.0));
  vec3 top;
  if (tiled) {
    // Rows of curved tiles running down the slope.
    float rows = 0.5 + 0.5 * sin(run * 14.0);
    float near = 1.0 - smoothstep(0.08, 0.35, fwidth(run));
    top = clay * mix(1.0, 0.74 + 0.40 * rows, near) * (0.94 + 0.10 * hash(floor(vWorld.xz / 1.3)));
  } else if (vKind == SHED) {
    float ribs = 0.5 + 0.5 * sin(run * 4.2);
    top = mix(vec3(0.74, 0.76, 0.78), vec3(0.86, 0.85, 0.82), fract(seed * 9.0)) * (0.95 + 0.07 * ribs * detail);
    // Strips of plastic that let the light in.
    top = mix(top, vec3(0.62, 0.74, 0.80), step(0.90, fract(run / 17.0)) * detail * 0.7);
  } else {
    // Flat roofs: terracotta paving next to grey gravel next to whitewash, house by house.
    vec2 patch_ = floor(vWorld.xz / vec2(13.0, 11.0) + seed * 9.0);
    float finish = hash(patch_);
    vec3 paved = mix(vec3(0.74, 0.49, 0.35), vec3(0.80, 0.60, 0.45), fract(finish * 7.0));
    top = finish < 0.46 ? paved : finish < 0.76 ? vec3(0.76, 0.71, 0.62) : vec3(0.86, 0.82, 0.74);
    top = mix(top, vec3(0.80, 0.77, 0.71), tall * 0.6);
    top = mix(mix(vec3(0.76, 0.58, 0.45), vec3(0.80, 0.74, 0.64), fract(seed * 3.0)), top, detail * 0.85);
  }
  if (vKind == MELTED) {
    // Many roofs in one: some clay, some terrace, by the size of a house.
    float finish = hash(floor(vWorld.xz / 15.0));
    float seen = 1.0 - smoothstep(6.0, 28.0, max(fwidth(vWorld.x), fwidth(vWorld.z)));
    top = mix(vec3(0.75, 0.55, 0.41), finish < 0.55 ? clay : vec3(0.80, 0.72, 0.60), seen * 0.8);
  }
  diffuseColor.rgb = mix(wall, top, roof);
`;

const LIT_WINDOWS = /* glsl */ `
  // Three sizes of cell: when single windows get too small to see, groups of them take over,
  // so a distant wall still glitters instead of turning into flat beige.
  float quarter = floor(seed * 255.0);
  float home = mix(0.62, 0.86, fract(seed * 17.0));
  float lit = step(home, hash(cell + quarter));
  vec2 group = floor(grid / vec2(3.0, 2.0));
  float litGroup = step(home + 0.04, hash(group + quarter + 31.0)) * 0.55;
  vec2 block = floor(grid / vec2(9.0, 4.0));
  float litBlock = step(home, hash(block + quarter + 57.0)) * 0.42;
  float coarse = 1.0 - smoothstep(0.9, 3.0, max(fwidth(grid.x), fwidth(grid.y)));
  float glow = mix(mix(litBlock, litGroup, coarse), lit * opening * (1.0 - shutter * 0.75 * fine), detail);
  glow *= (1.0 - roof) * crown * isHouse * (1.0 - shopRow * fine);
  vec3 lamp = mix(vec3(1.0, 0.50, 0.14), vec3(1.0, 0.82, 0.52), hash(mix(group, cell, step(0.5, detail)).yx + seed * 91.0));
  totalEmissiveRadiance += lamp * glow * uNight * 2.4;
  // Shop windows stay lit, in more colours than homes.
  vec3 neon = trade > 0.9 ? vec3(0.5, 0.75, 1.0) : trade > 0.8 ? vec3(0.4, 1.0, 0.7) : vec3(1.0, 0.82, 0.55);
  totalEmissiveRadiance += neon * front * step(0.45, trade) * shopRow * fine * (1.0 - roof) * uNight * 1.5;
  // Street lamps wash the lowest floors.
  totalEmissiveRadiance += vec3(1.0, 0.52, 0.20) * uNight * 0.34 * (1.0 - roof) * exp(-level / 7.0);
`;
