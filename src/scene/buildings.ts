import { BufferAttribute, BufferGeometry, DoubleSide, FrontSide, Int16BufferAttribute, Mesh, type IUniform, type MeshLambertMaterial } from 'three';
import { GABLED, HIPPED, MELTED, SHED } from './format.ts';
import { BEFORE_THE_GROUND, litMaterial, uniforms } from './materials.ts';
import { METRES_PER_UNIT, type Buildings } from './region-model.ts';

/**
 * Buildings are solid, except while they fade in or stand in front of a vehicle that the camera
 * follows. A material that may leave pixels out keeps the graphics card from skipping what is
 * hidden, on every frame and all over the city, so only then do they wear the one that can.
 */
let solid: MeshLambertMaterial | null = null;
let open: MeshLambertMaterial | null = null;
let isOpen = false;
const shared = (): MeshLambertMaterial => (isOpen ? (open ??= buildingMaterial({ value: 1 })) : (solid ??= buildingMaterial(null)));

export function createBuildings(model: Buildings, x: number, z: number): Mesh {
  const geometry = new BufferGeometry()
    .setAttribute('position', new Int16BufferAttribute(model.positions, 3))
    .setAttribute('traits', new BufferAttribute(model.traits, 4))
    .setAttribute('run', new BufferAttribute(model.runs, 1))
    .setIndex(new BufferAttribute(model.indices, 1));
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, shared());
  mesh.position.set(x, 0, z);
  mesh.scale.setScalar(METRES_PER_UNIT);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.renderOrder = BEFORE_THE_GROUND;
  return mesh;
}

/**
 * Lets buildings appear or go away pixel by pixel. While that lasts they have a material of their
 * own, which shares its compiled program with every other that fades. 1 is all there, 0 is not there.
 */
export function fadeBuildings(mesh: Mesh, share: number): void {
  const fading = mesh.userData as { fade?: IUniform<number> };
  if (share >= 1) {
    if (fading.fade) (mesh.material as MeshLambertMaterial).dispose();
    delete fading.fade;
    mesh.material = shared();
    return;
  }
  if (!fading.fade) {
    fading.fade = { value: 1 };
    mesh.material = buildingMaterial(fading.fade);
    (mesh.material as MeshLambertMaterial).side = shared().side;
  }
  fading.fade.value = share;
}

/** The insides of the parapets only show from close by. Leaving them out saves a third of the drawing. */
export function simplifyBuildings(far: boolean): void {
  const now = shared();
  const side = far ? FrontSide : DoubleSide;
  if (now.side === side) return;
  now.side = side;
  now.needsUpdate = true;
}

/** Lets buildings give way to what the camera follows, or makes them solid again. */
export function openBuildings(meshes: Iterable<Mesh>, isNeeded: boolean): void {
  if (isOpen === isNeeded) return;
  isOpen = isNeeded;
  for (const mesh of meshes) if (!(mesh.userData as { fade?: unknown }).fade) mesh.material = shared();
}

/**
 * Facades, roofs and lit windows, all drawn by the shader from the direction of each surface:
 * no geometry, no textures, nothing to download. A long wall is cut into houses of different
 * width, colour and style, because that is what a Valencian block is.
 */
const buildingMaterial = (fade: IUniform<number> | null): MeshLambertMaterial =>
  litMaterial(
    fade ? 'building-open' : 'building',
    // Parapets are seen from inside too.
    { color: '#ffffff', side: DoubleSide, shadowSide: DoubleSide },
    {
      ...(fade && { givesWay: true }),
      uniforms: { uHorizon: uniforms.horizon, uZenith: uniforms.zenith, uKey: uniforms.key, uSun: uniforms.sun, ...(fade && { uFade: fade }) },
      vertexHead: 'attribute vec4 traits; attribute float run; varying float vRun; varying float vLevel; flat varying float vSeed; flat varying float vHeight; flat varying float vKind;',
      // What is the same all over a building must not be blended across it: rounding would make it flicker.
      vertex: 'vSeed = traits.x / 255.0; vLevel = traits.y / 255.0; vHeight = traits.z; vKind = traits.w; vRun = run;',
      // The map has buildings with a wall in common, one on top of the other. Each moves a hair towards
      // the eye, by its number: the same one always wins, instead of the two flickering through each other.
      projected: 'gl_Position = projectionMatrix * vec4(mvPosition.xyz * (1.0 - vSeed * 0.0012), 1.0);',
      fragmentHead: `
        ${fade ? 'uniform float uFade;' : ''}
        uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uKey; uniform vec3 uSun;
        varying float vRun; varying float vLevel; flat varying float vSeed; flat varying float vHeight; flat varying float vKind;
        #define HIPPED ${HIPPED}.0
        #define GABLED ${GABLED}.0
        #define SHED ${SHED}.0
        #define MELTED ${MELTED}.0
      `,
      color: fade ? FADE + FACADE : FACADE,
      emissive: LIT_WINDOWS,
    },
  );

const FADE = /* glsl */ `
  if (uFade < 1.0) {
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (grain >= uFade) discard;
  }
`;

const FACADE = /* glsl */ `
  vec3 faceNormal = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  float steep = abs(faceNormal.y);
  float roof = smoothstep(0.35, 0.6, steep);
  float seed = vSeed;
  float height = vHeight;
  float level = vLevel * height;
  float tall = smoothstep(17.0, 34.0, height);
  bool tiled = vKind == HIPPED || vKind == GABLED;

  // ---- walls ----
  // On a slope, along the eaves. In steps of a few degrees, or it would shiver from pixel to pixel.
  // A level roof runs nowhere: asked for its direction it would answer with noise.
  float turn = steep > 0.999 ? 0.0 : floor(atan(faceNormal.x, -faceNormal.z) * 12.0 + 0.5) / 12.0;
  float run = roof > 0.5 ? dot(vWorld.xz, vec2(cos(turn), sin(turn))) : vRun;
  // Metres of wall under one pixel, along and up. Taken from what runs on without a jump, so that
  // they hold where one house ends and the next begins.
  vec2 metres = max(vec2(length(vec2(dFdx(run), dFdy(run))), length(vec2(dFdx(level), dFdy(level)))) * 1.7, 1e-4);
  // One house after another along the wall, 9 to 15 metres each.
  float plot = floor(run / 12.0 + 0.22 * sin(run / 19.0) + seed * 7.0);
  float quarter = floor(seed * 255.0 + 0.5);
  float house = hash(vec2(plot, quarter));
  float style = fract(house * 7.31);

  vec3 plaster = mix(vec3(0.88, 0.74, 0.54), vec3(0.95, 0.90, 0.80), fract(house * 5.0));
  plaster = mix(plaster, vec3(0.83, 0.50, 0.33), step(0.84, style));
  plaster = mix(plaster, vec3(0.91, 0.67, 0.32), step(0.70, style) * step(style, 0.77));
  plaster = mix(plaster, vec3(0.64, 0.74, 0.74), step(0.62, style) * step(style, 0.67));
  plaster = mix(plaster, vec3(0.82, 0.62, 0.57), step(0.57, style) * step(style, 0.61));
  // The sixties and seventies built in brick.
  float brick = step(0.40, style) * step(style, 0.55) * step(11.0, height);
  plaster = mix(plaster, vec3(0.66, 0.36, 0.24), brick);
  plaster = mix(plaster, mix(vec3(0.88, 0.87, 0.84), vec3(0.80, 0.74, 0.66), fract(seed * 23.0)), tall * 0.75);
  // Houses too narrow to tell apart share one colour, or each of them would sparkle.
  plaster = mix(mix(vec3(0.86, 0.72, 0.56), vec3(0.90, 0.82, 0.70), fract(seed * 37.0)), plaster, 1.0 - smoothstep(2.0, 5.5, metres.x));

  float ground_ = max(length(vec2(dFdx(vWorld.x), dFdy(vWorld.x))), length(vec2(dFdx(vWorld.z), dFdy(vWorld.z))));
  float isHouse = vKind == SHED ? 0.0 : 1.0;
  // Sun and rain have been at every wall: streaks from the top, patches of repair.
  if (roof < 1.0 && metres.x < 0.6) plaster *= 1.0 + 0.20 * (soft(vec2(run * 1.3, level * 0.16) + seed * 40.0) - 0.55) * (1.0 - smoothstep(0.25, 0.6, metres.x));
  vec3 wall = plaster;
  vec2 grid, cell, blur;
  float detail = 0.0, fine = 0.0, opening = 0.0, crown = 0.0, shutter = 0.0, shopRow = 0.0, trade = 0.0, front = 0.0;
  // From above most of what shows is roofs: they skip all the work of a wall, and walls that of a roof.
  if (roof < 1.0) {
  vec2 bay = vec2(mix(2.7, 3.7, fract(house * 3.7)), 3.3);
  grid = vec2(run, level) / bay;
  cell = floor(grid);
  vec2 inCell = fract(grid);
  blur = metres / bay;
  detail = 1.0 - smoothstep(0.22, 0.62, max(blur.x, blur.y));
  fine = 1.0 - smoothstep(0.05, 0.20, max(blur.x, blur.y));
  // Tall narrow openings in old houses, wide ones in new blocks.
  float half_ = mix(0.20, 0.34, step(0.5, fract(house * 9.1)));
  vec2 low = vec2(0.5 - half_, mix(0.10, 0.26, step(0.62, fract(house * 4.3))));
  vec2 high = vec2(0.5 + half_, 0.80);
  // Where windows melt together, their average is all there is to see.
  opening = 2.0 * half_ * (high.y - low.y);
  if (detail > 0.0) opening = share(grid.x, low.x, high.x, blur.x) * share(grid.y, low.y, high.y, blur.y);
  // Nothing in the last strip under the roof line, nor in the triangle of a gable.
  crown = 1.0 - smoothstep(0.985 - metres.y / height, 0.995, vLevel);
  float street = 1.0 - smoothstep(3.75 - metres.y * 0.5, 3.75 + metres.y * 0.5, level);
  float pane = opening * crown * isHouse;

  vec3 glass = plaster;
  if (fine > 0.0) {
  glass = mix(vec3(0.16, 0.21, 0.28), vec3(0.34, 0.43, 0.52), hash(cell + 7.0) * 0.7 * detail);
  // The upper panes hold the sky.
  glass = mix(glass, vec3(0.46, 0.56, 0.66), 0.35 * smoothstep(0.35, 0.8, inCell.y) * fine);
  // Shutters: green, brown or white, half of them down.
  shutter = step(0.55, hash(cell + plot)) * smoothstep(0.30 - blur.y, 0.30 + blur.y, inCell.y);
  vec3 slats = style < 0.3 ? vec3(0.20, 0.36, 0.26) : style < 0.6 ? vec3(0.40, 0.26, 0.17) : vec3(0.86, 0.84, 0.78);
  glass = mix(glass, slats, shutter * fine * 0.9);
  // Seen from the side, glass is a mirror: of the sky above, and of the sun where it stands right.
  vec3 look = normalize(vWorld - cameraPosition);
  float glancing = pow(1.0 - abs(dot(look, faceNormal)), 3.0);
  vec3 bounced = reflect(look, faceNormal);
  float pane_ = fine * (1.0 - shutter * 0.9);
  glass = mix(glass, mix(uHorizon, uZenith, clamp(bounced.y * 1.5 + 0.25, 0.0, 1.0)), (0.16 + 0.6 * glancing) * pane_);
  // No two panes hang quite straight, so they do not all flash at once.
  vec3 tilt = 0.05 * (fract(hash(cell + 3.0) * vec3(1.0, 17.0, 71.0)) - 0.5);
  glass += uKey * pow(max(dot(normalize(bounced + tilt), uSun), 0.0), 260.0) * 1.6 * pane_;
  // The lintel throws a little shade on the glass.
  glass *= 1.0 - 0.4 * smoothstep(0.66, 0.80, inCell.y) * fine;
  // A light frame around each opening.
  float frame = share(grid.x, low.x - 0.05, high.x + 0.05, blur.x) * share(grid.y, low.y - 0.03, high.y + 0.05, blur.y) * crown * isHouse;
  wall = mix(plaster, plaster * 0.5 + 0.47, frame * 0.55 * fine);
  }
  wall = mix(wall, mix(plaster * vec3(0.42, 0.46, 0.55), glass, fine), pane * mix(0.66, 0.96, fine));

  // What only shows from close by is skipped for the many walls that are far away.
  shopRow = street * step(8.0, height) * isHouse;
  if (fine > 0.0) {
  // Balconies: a slab, its shadow on the wall below, and the bars of a railing.
  float balcony = step(0.38, fract(house * 11.7)) * step(6.6, height) * (1.0 - street) * crown * isHouse * fine;
  float inside = share(grid.x, low.x - 0.08, high.x + 0.08, blur.x);
  float slab = inside * share(grid.y, 0.0, 0.07, blur.y);
  float under = inside * smoothstep(0.80, 0.98, inCell.y);
  float bars = inside * share(grid.y, 0.07, 0.34, blur.y) * share(run * 5.5, 0.3, 0.85, metres.x * 5.5);
  float handrail = inside * share(grid.y, 0.322, 0.358, blur.y);
  wall = mix(wall, wall * 0.62, under * balcony);
  wall = mix(wall, vec3(0.93, 0.90, 0.83), slab * balcony);
  wall = mix(wall, vec3(0.13, 0.15, 0.17), max(bars * 0.75, handrail) * balcony);

  // The ground floor belongs to the shops.
  vec2 shop = vec2(run / 5.2, level / 3.7);
  vec2 shopBlur = metres / vec2(5.2, 3.7);
  trade = hash(vec2(floor(shop.x), plot));
  front = share(shop.x, 0.09, 0.91, shopBlur.x) * share(shop.y, 0.0, 0.72, shopBlur.y);
  vec3 window_ = trade < 0.3 ? vec3(0.52, 0.50, 0.46) : vec3(0.18, 0.22, 0.26);
  vec3 awning = trade < 0.5 ? vec3(0.12, 0.30, 0.55) : trade < 0.68 ? vec3(0.72, 0.18, 0.13) : trade < 0.84 ? vec3(0.13, 0.42, 0.33) : vec3(0.88, 0.60, 0.14);
  float canvas = step(0.42, trade) * share(shop.y, 0.60, 0.80, shopBlur.y) * share(shop.x, 0.045, 0.955, shopBlur.x);
  awning = mix(awning, vec3(0.94, 0.92, 0.86), share(run * 1.4, 0.5, 1.0, metres.x * 1.4) * step(0.75, trade));
  vec3 shops = mix(plaster * 0.86, window_, front);
  shops = mix(shops, awning, canvas);
  wall = mix(wall, mix(plaster * 0.74, shops, fine), shopRow * mix(0.7, 1.0, fine));
  // A cornice under the roof line.
  wall = mix(wall, plaster * 1.06, smoothstep(0.55, 0.35, height - level) * (1.0 - crown) * fine);
  } else {
    wall = mix(wall, plaster * 0.74, shopRow * 0.7);
  }
  // Dirt and shade towards the ground.
  if (vKind == SHED) wall = mix(vec3(0.80, 0.80, 0.78), vec3(0.62, 0.70, 0.76), step(0.6, seed)) * (0.93 + 0.07 * share(run * 0.9, 0.5, 1.0, metres.x * 0.9));
  wall *= mix(0.60, 1.0, smoothstep(0.0, 13.0, level));

  }

  // ---- roofs ----
  vec3 clay = mix(vec3(0.62, 0.27, 0.15), vec3(0.78, 0.43, 0.26), fract(seed * 5.0));
  vec3 top = clay;
  if (roof == 0.0) {
    // Nothing of a roof here.
  } else if (tiled) {
    // Rows of curved tiles running down the slope.
    float rows = 0.5 + 0.5 * sin(run * 14.0);
    top = clay * mix(1.0, 0.74 + 0.40 * rows, 1.0 - smoothstep(0.06, 0.20, metres.x)) * (1.0 + 0.34 * (hash(vec2(floor(run / 0.9), floor(vWorld.y / 0.45))) - 0.5) * (1.0 - smoothstep(0.3, 1.0, ground_)));
  } else if (vKind == SHED) {
    top = mix(vec3(0.74, 0.76, 0.78), vec3(0.86, 0.85, 0.82), fract(seed * 9.0)) * (0.95 + 0.07 * share(run * 0.67, 0.0, 0.5, metres.x * 0.67));
    // Strips of plastic that let the light in.
    top = mix(top, vec3(0.62, 0.74, 0.80), share(run / 17.0, 0.90, 1.0, metres.x / 17.0) * 0.7);
  } else {
    // Flat roofs: terracotta paving next to grey gravel next to whitewash, house by house.
    float near = 1.0 - smoothstep(1.6, 5.0, ground_);
    float finish = hash(floor(vWorld.xz / vec2(13.0, 11.0) + seed * 9.0));
    vec3 paved = mix(vec3(0.70, 0.42, 0.28), vec3(0.80, 0.57, 0.41), fract(finish * 7.0));
    top = finish < 0.46 ? paved : finish < 0.76 ? vec3(0.73, 0.68, 0.59) : vec3(0.88, 0.85, 0.78);
    top = mix(top, vec3(0.80, 0.77, 0.71), tall * 0.6);
    top = mix(mix(vec3(0.75, 0.55, 0.41), vec3(0.80, 0.73, 0.62), fract(seed * 3.0)), top, near * 0.85);
    // What stands on a roof: machines, skylights and washing lines, each with its shadow. Painted, not built.
    if (ground_ < 0.9) {
      float shown = 1.0 - smoothstep(0.4, 0.9, ground_);
      vec2 lot = vWorld.xz / vec2(6.5, 5.5) + seed * 31.0;
      vec2 lotCell = floor(lot);
      float what = hash(lotCell);
      if (what > 0.62) {
        vec2 at = (fract(lot) - 0.5) * vec2(6.5, 5.5) - 1.6 * (fract(what * vec2(37.0, 91.0)) - 0.5);
        vec2 half_ = what > 0.93 ? vec2(1.5, 0.9) : vec2(0.75, 0.55);
        vec2 thrown = -uSun.xz / max(uSun.y, 0.3) * 0.8;
        float soften = max(ground_, 0.05);
        // The shadow is the same box, moved away from the sun and joined to it.
        float behind = clamp(dot(at, thrown) / max(dot(thrown, thrown), 0.01), 0.0, 1.0);
        vec2 shade = abs(at - thrown * behind) - half_;
        top *= 1.0 - 0.40 * (1.0 - smoothstep(0.0, soften, max(shade.x, shade.y))) * shown * (1.0 - uNight);
        vec2 box = abs(at) - half_;
        float inBox = (1.0 - smoothstep(0.0, soften, max(box.x, box.y))) * shown;
        vec3 thing = what > 0.93 ? mix(vec3(0.60, 0.63, 0.66), vec3(0.08, 0.14, 0.26), share(at.x, 0.05, 0.95, ground_) * share((at.y + 0.9) / 0.9, 0.05, 0.95, ground_)) : vec3(0.80, 0.80, 0.79) * (0.72 + 0.28 * step(0.32, length(at - vec2(0.2, 0.0))));
        top = mix(top, thing, inBox);
      }
      // Rain leaves its marks.
      top *= 1.0 + 0.22 * (soft(vWorld.xz / 2.7) - 0.5) * shown;
    }
    // Paving slabs, from close by.
    if (ground_ < 0.5) top *= 1.0 - 0.10 * (1.0 - share(vWorld.x / 1.5, 0.05, 0.95, ground_ * 0.8) * share(vWorld.z / 1.5, 0.05, 0.95, ground_ * 0.8)) * (1.0 - smoothstep(0.15, 0.5, ground_));
  }
  if (vKind == MELTED) {
    // Many roofs in one: some clay, some terrace, by the size of a house.
    float finish = hash(floor(vWorld.xz / 15.0));
    top = mix(vec3(0.75, 0.55, 0.41), finish < 0.55 ? clay : vec3(0.80, 0.72, 0.60), 0.8 * (1.0 - smoothstep(2.5, 8.0, ground_)));
  }
  // Mediterranean sun is strong enough: the paint itself is a shade deeper than it looks.
  vec3 paint = mix(wall, top, roof);
  diffuseColor.rgb = max(mix(vec3(dot(paint, vec3(0.3, 0.6, 0.1))), paint, 1.10), 0.0) * 0.84;
`;

const LIT_WINDOWS = /* glsl */ `
  if (uNight > 0.0 && roof < 1.0) {
  // Three sizes of cell: when single windows get too small to see, groups of them take over,
  // so a distant wall still glitters instead of turning into flat beige. The largest ones fade
  // to an even glow before they too are smaller than a pixel.
  float home = mix(0.62, 0.86, fract(seed * 17.0));
  float lit = step(home, hash(cell + quarter));
  vec2 group = floor(grid / vec2(3.0, 2.0));
  float litGroup = step(home + 0.04, hash(group + quarter + 31.0)) * 0.62 * share(grid.x / 3.0, 0.08, 0.92, blur.x / 3.0) * share(grid.y / 2.0, 0.10, 0.90, blur.y / 2.0);
  vec2 block = floor(grid / vec2(9.0, 4.0));
  float edges = share(grid.x / 9.0, 0.06, 0.94, blur.x / 9.0) * share(grid.y / 4.0, 0.06, 0.94, blur.y / 4.0);
  float litBlock = mix((1.0 - home) * 0.36, step(home, hash(block + quarter + 57.0)) * 0.42 * edges, 1.0 - smoothstep(0.35, 0.9, max(blur.x / 9.0, blur.y / 4.0)));
  float coarse = 1.0 - smoothstep(0.35, 0.8, max(blur.x / 3.0, blur.y / 2.0));
  float glow = mix(mix(litBlock, litGroup, coarse), lit * opening * (1.0 - shutter * 0.75 * fine), detail);
  glow *= (1.0 - roof) * crown * isHouse * (1.0 - shopRow * fine);
  vec3 lamp = mix(vec3(1.0, 0.50, 0.14), vec3(1.0, 0.82, 0.52), mix(0.5, hash(mix(group, cell, step(0.5, detail)).yx + seed * 91.0), coarse));
  totalEmissiveRadiance += lamp * glow * uNight * 2.0;
  // Shop windows stay lit, in more colours than homes.
  vec3 neon = trade > 0.9 ? vec3(0.5, 0.75, 1.0) : trade > 0.8 ? vec3(0.4, 1.0, 0.7) : vec3(1.0, 0.82, 0.55);
  totalEmissiveRadiance += neon * front * step(0.45, trade) * shopRow * fine * (1.0 - roof) * uNight * 1.5;
  // Street lamps wash the lowest floors.
  totalEmissiveRadiance += vec3(1.0, 0.52, 0.20) * uNight * 0.34 * (1.0 - roof) * exp(-level / 7.0);
  }
`;
