import {
  Color,
  DataTexture,
  DoubleSide,
  FrontSide,
  LinearFilter,
  MeshDepthMaterial,
  MeshLambertMaterial,
  RedFormat,
  RepeatWrapping,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  type IUniform,
  type MeshLambertMaterialParameters,
  type Texture,
  BackSide,
} from 'three';

/** Shared by reference: setting one value updates every material. */
/** A sheet of thrown dice. Looking one up is much cheaper on a phone than working it out for every pixel. */
function dice(): DataTexture {
  const size = 256;
  const values = new Uint8Array(size * size);
  // Always the same throws, so that every visit shows the same city.
  let seed = 20_231;
  for (let i = 0; i < values.length; i++) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    values[i] = seed >>> 24;
  }
  const texture = new DataTexture(values, size, size, RedFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export const uniforms = {
  dice: { value: dice() } as IUniform<Texture>,
  time: { value: 0 } as IUniform<number>,
  night: { value: 0 } as IUniform<number>,
  /** World metres per unit of viewing distance; keeps thin things visible from far away. */
  lift: { value: 1 } as IUniform<number>,
  /** Metres across one pixel, for each metre of distance. */
  pixel: { value: 0.001 } as IUniform<number>,
  occlusion: { value: null } as IUniform<Texture | null>,
  /** min x, min z, 1/width, 1/depth of the occlusion texture. */
  occlusionArea: { value: [0, 0, 1, 1] as number[] },
  /** The water, blurred: 1 out at sea, 0.5 on the beach, 0 inland. Same layout as the occlusion. */
  shore: { value: null } as IUniform<Texture | null>,
  shoreArea: { value: [0, 0, 1, 1] as number[] },
  wind: { value: new Vector2(1, 0) },
  sun: { value: new Vector3(0, 1, 0) },
  key: { value: new Color() },
  zenith: { value: new Color() },
  horizon: { value: new Color() },
  glow: { value: new Color() },
  /** The vehicle that the camera follows, and how wide to clear the view of it; 0 for not at all. */
  subject: { value: new Vector4(0, 0, 0, 0) },
};

/** The palette of glazed Valencian tile. Data is the only thing allowed to be this saturated. */
export const TILE = {
  cobalt: '#1b4fa8',
  cobaltDeep: '#123a86',
  sea: '#1f9d8b',
  saffron: '#f2b11d',
  orange: '#ee7a1c',
  red: '#d8402f',
  plum: '#5d2f58',
  glaze: '#f7f3ea',
  clay: '#c4714a',
} as const;

const WORLD_VARYING = 'varying vec3 vWorld;';
const WORLD_COMPUTE = /* glsl */ `
  vec4 worldForShade = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    worldForShade = instanceMatrix * worldForShade;
  #endif
  vWorld = (modelMatrix * worldForShade).xyz;
`;

export interface Patch {
  uniforms?: Record<string, IUniform>;
  vertexHead?: string;
  /** Runs after `transformed` exists, in object space. */
  vertex?: string;
  /** Runs once the point is on the screen. */
  projected?: string;
  fragmentHead?: string;
  /** Runs once `diffuseColor` is set. */
  color?: string;
  /** Runs once `totalEmissiveRadiance` is set. */
  emissive?: string;
  /** Turns see-through where it stands between the camera and the vehicle it follows. */
  givesWay?: boolean;
}

/** A lit, shadowed Lambert surface with room for our own colour and glow. */
export function litMaterial(name: string, parameters: MeshLambertMaterialParameters, patch: Patch): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ flatShading: true, ...parameters });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uDice: uniforms.dice,
      uTime: uniforms.time,
      uNight: uniforms.night,
      uLift: uniforms.lift,
      uWind: uniforms.wind,
      uOcclusion: uniforms.occlusion,
      uOcclusionArea: uniforms.occlusionArea,
      ...(patch.givesWay && { uSubject: uniforms.subject }),
      ...patch.uniforms,
    });
    const common = 'uniform float uTime; uniform float uNight; uniform float uLift; uniform vec2 uWind;';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${common}\n${WORLD_VARYING}\n${patch.vertexHead ?? ''}`)
      .replace('#include <beginnormal_vertex>', material.flatShading ? UP_NORMAL : '#include <beginnormal_vertex>')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${patch.vertex ?? ''}\n${WORLD_COMPUTE}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${patch.projected ?? ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${common}\nuniform sampler2D uOcclusion; uniform vec4 uOcclusionArea;\n${WORLD_VARYING}\n${NOISE}\n${OCCLUSION}\n${patch.givesWay ? 'uniform vec4 uSubject;' : ''}\n${patch.fragmentHead ?? ''}`,
      )
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${patch.givesWay ? GIVE_WAY : ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${patch.color ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${patch.emissive ?? ''}`);
  };
  material.customProgramCacheKey = () => name;
  return material;
}

/** Flat shading takes its normals from the surface; this one only feeds the shadow lookup. */
const UP_NORMAL = 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);';

/** For objects stretched by their vertex code: their shadow has to stretch too. */
export function shadowMaterial(patch: Pick<Patch, 'vertexHead' | 'vertex'>): MeshDepthMaterial {
  const material = new MeshDepthMaterial();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLift = uniforms.lift;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uLift;\n${patch.vertexHead ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${patch.vertex ?? ''}`);
  };
  return material;
}

/** What stands on the ground is drawn first, so that the ground hidden behind it costs nothing. */
export const BEFORE_THE_GROUND = -300;

const GIVE_WAY = /* glsl */ `
  if (uSubject.w > 0.0) {
    vec3 sight = cameraPosition - uSubject.xyz;
    vec3 from = vWorld - uSubject.xyz;
    float along = dot(from, sight) / dot(sight, sight);
    // A cone with its tip in the camera, so the hole has the same size on screen at any depth.
    float off = length(from - sight * along) / (uSubject.w * max(0.02, 1.0 - along));
    float grain = mod(floor(gl_FragCoord.x), 2.0) + mod(floor(gl_FragCoord.y), 2.0) * 2.0;
    if (along > 0.02 && along < 1.0 && off < 1.0 && (off < 0.8 || grain > 0.5)) discard;
  }
`;

export const NOISE = /* glsl */ `
  uniform sampler2D uDice;
  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  /** Dice from the sheet, blended from one square to the next: patches without corners. */
  float soft(vec2 p) {
    vec2 cell = floor(p);
    vec2 t = fract(p);
    t = t * t * (3.0 - 2.0 * t);
    return texture2D(uDice, (cell + t + 0.5) / 256.0).r;
  }
  /**
   * How much of a pixel lies between \`from\` and \`to\` of a pattern that repeats every 1. The exact
   * share, not a sample: far away it settles on the average instead of flickering between the two.
   */
  float share(float at, float from, float to, float width) {
    float w = max(width, 1e-4);
    vec2 ends = vec2(at - 0.5 * w, at + 0.5 * w);
    vec2 filled = floor(ends) * (to - from) + clamp(fract(ends) - from, 0.0, to - from);
    return clamp((filled.y - filled.x) / w, 0.0, 1.0);
  }
`;

/** Soft contact shade from the buildings, painted into a texture when they load. */
const OCCLUSION = /* glsl */ `
  float builtAround(vec2 at) {
    vec2 uv = (at - uOcclusionArea.xy) * uOcclusionArea.zw;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 0.0;
    vec2 edge = smoothstep(vec2(0.0), vec2(0.03), uv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - uv);
    return texture2D(uOcclusion, uv).r * edge.x * edge.y;
  }
`;
const GROUND_OCCLUSION = 'diffuseColor.rgb *= 1.0 - 0.62 * builtAround(vWorld.xz);';

/** For what is laid over the hills: smooth, and a hair closer to the eye than the slope below it. */
export const ON_SLOPES: MeshLambertMaterialParameters = { flatShading: false, side: FrontSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 };

/** Painted in order and without a depth of its own. Only the hills, drawn before, can hide it. */
export const groundMaterial = (name: string, color: string, patch: Patch = {}, parameters: MeshLambertMaterialParameters = {}): MeshLambertMaterial =>
  litMaterial(
    `ground-${name}`,
    { color, depthWrite: false, side: DoubleSide, ...parameters },
    { ...patch, color: `${patch.color ?? ''}\n${GROUND_OCCLUSION}` },
  );

export const skyMaterial = (): ShaderMaterial =>
  new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: {
      uDice: uniforms.dice,
      uNight: uniforms.night,
      uSun: uniforms.sun,
      uZenith: uniforms.zenith,
      uHorizon: uniforms.horizon,
      uGlow: uniforms.glow,
      uTime: uniforms.time,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        // On the far plane, whatever the size of the sphere.
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNight; uniform vec3 uSun; uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGlow; uniform float uTime;
      varying vec3 vDirection;
      ${NOISE}
      void main() {
        vec3 direction = normalize(vDirection);
        float height = max(direction.y, 0.0);
        vec3 color = mix(uHorizon, uZenith, 1.0 - exp(-height * 4.2));
        float near = max(dot(direction, uSun), 0.0);
        // Fades out at the horizon, where the sky has to meet the haze over the ground.
        color += uGlow * (0.55 * pow(near, 7.0) * exp(-height * 3.0) + 0.5 * pow(near, 60.0)) * smoothstep(0.0, 0.16, height);
        color += uGlow * smoothstep(0.99965, 0.9998, near) * 3.0 * (1.0 - uNight);

        // Fair-weather clouds on a flat ceiling: small and close together towards the horizon.
        if (height > 0.015) {
          vec2 ceiling = direction.xz / (height + 0.12) * 1.7 + vec2(uTime * 0.0035, 0.0);
          float cloud = soft(ceiling) * 0.55 + soft(ceiling * 2.3 + 5.0) * 0.28 + soft(ceiling * 5.1 + 11.0) * 0.17;
          float cover = smoothstep(0.52, 0.80, cloud) * smoothstep(0.015, 0.16, height);
          vec3 lit = mix(uHorizon, vec3(1.0), 0.65 * (1.0 - uNight)) + uGlow * 0.35 * pow(near, 5.0);
          color = mix(color, lit, cover * mix(0.80, 0.22, uNight));
        }

        vec2 sphere = vec2(atan(direction.z, direction.x), asin(clamp(direction.y, -1.0, 1.0))) * 110.0;
        vec2 cell = floor(sphere);
        float star = step(0.985, hash(cell));
        float spark = smoothstep(0.32, 0.0, length(fract(sphere) - 0.5));
        color += vec3(0.85, 0.9, 1.0) * star * spark * smoothstep(0.55, 1.0, uNight) * smoothstep(0.02, 0.25, height) * (0.5 + 0.5 * hash(cell + 9.0));
        // No tone mapping: the horizon has to match the fog, which three.js applies after it.
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
