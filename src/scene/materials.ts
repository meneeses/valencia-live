import {
  Color,
  DoubleSide,
  MeshDepthMaterial,
  MeshLambertMaterial,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  type IUniform,
  type MeshLambertMaterialParameters,
  type Texture,
  BackSide,
} from 'three';

/** Shared by reference: setting one value updates every material. */
export const uniforms = {
  time: { value: 0 } as IUniform<number>,
  night: { value: 0 } as IUniform<number>,
  /** World metres per unit of viewing distance; keeps thin things visible from far away. */
  lift: { value: 1 } as IUniform<number>,
  occlusion: { value: null } as IUniform<Texture | null>,
  /** min x, min z, 1/width, 1/depth of the occlusion texture. */
  occlusionArea: { value: [0, 0, 1, 1] as number[] },
  wind: { value: new Vector2(1, 0) },
  sun: { value: new Vector3(0, 1, 0) },
  key: { value: new Color() },
  zenith: { value: new Color() },
  horizon: { value: new Color() },
  glow: { value: new Color() },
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
  fragmentHead?: string;
  /** Runs once `diffuseColor` is set. */
  color?: string;
  /** Runs once `totalEmissiveRadiance` is set. */
  emissive?: string;
}

/** A lit, shadowed Lambert surface with room for our own colour and glow. */
export function litMaterial(name: string, parameters: MeshLambertMaterialParameters, patch: Patch): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ flatShading: true, ...parameters });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: uniforms.time,
      uNight: uniforms.night,
      uLift: uniforms.lift,
      uWind: uniforms.wind,
      uOcclusion: uniforms.occlusion,
      uOcclusionArea: uniforms.occlusionArea,
      ...patch.uniforms,
    });
    const common = 'uniform float uTime; uniform float uNight; uniform float uLift; uniform vec2 uWind;';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${common}\n${WORLD_VARYING}\n${patch.vertexHead ?? ''}`)
      .replace('#include <beginnormal_vertex>', material.flatShading ? UP_NORMAL : '#include <beginnormal_vertex>')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${patch.vertex ?? ''}\n${WORLD_COMPUTE}`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${common}\nuniform sampler2D uOcclusion; uniform vec4 uOcclusionArea;\n${WORLD_VARYING}\n${NOISE}\n${patch.fragmentHead ?? ''}`,
      )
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

const NOISE = /* glsl */ `
  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
`;

/** Soft contact shade from the buildings, painted once into a texture. */
const GROUND_OCCLUSION = /* glsl */ `
  vec2 occlusionUv = (vWorld.xz - uOcclusionArea.xy) * uOcclusionArea.zw;
  if (all(greaterThan(occlusionUv, vec2(0.0))) && all(lessThan(occlusionUv, vec2(1.0)))) {
    diffuseColor.rgb *= 1.0 - 0.5 * texture2D(uOcclusion, vec2(occlusionUv.x, occlusionUv.y)).r;
  }
`;

export const groundMaterial = (name: string, color: string, patch: Patch = {}): MeshLambertMaterial =>
  litMaterial(
    `ground-${name}`,
    { color, depthWrite: false, depthTest: false, side: DoubleSide },
    { ...patch, color: `${patch.color ?? ''}\n${GROUND_OCCLUSION}` },
  );

/**
 * Plaster walls with rows of windows, clay or plaster roofs. The windows are drawn by the
 * shader from the wall's own direction, so they cost no geometry and no texture.
 */
export const buildingMaterial = (): MeshLambertMaterial =>
  litMaterial(
    'building',
    { color: '#ffffff' },
    {
      vertexHead: 'attribute vec4 traits; varying vec3 vTraits;',
      vertex: 'vTraits = vec3(traits.x / 255.0, traits.y / 255.0, traits.z);',
      fragmentHead: 'varying vec3 vTraits;',
      color: /* glsl */ `
        vec3 faceNormal = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float roof = smoothstep(0.6, 0.9, abs(faceNormal.y));
        float seed = vTraits.x;
        float tall = smoothstep(16.0, 34.0, vTraits.z);

        vec3 plaster = mix(vec3(0.90, 0.81, 0.68), vec3(0.95, 0.91, 0.84), fract(seed * 7.0));
        plaster = mix(plaster, vec3(0.87, 0.66, 0.50), step(0.86, fract(seed * 13.0)));
        plaster = mix(plaster, vec3(0.88, 0.87, 0.84), tall * 0.7);
        vec3 clay = mix(vec3(0.66, 0.33, 0.20), vec3(0.76, 0.46, 0.30), fract(seed * 5.0));
        vec3 terrace = mix(vec3(0.78, 0.66, 0.52), vec3(0.82, 0.76, 0.66), fract(seed * 11.0));
        vec3 top = mix(clay, terrace, max(tall, step(0.55, fract(seed * 3.0))));

        vec2 along = normalize(vec2(-faceNormal.z, faceNormal.x) + 1e-5);
        vec2 grid = vec2(dot(vWorld.xz, along) / 3.4, vWorld.y / 3.5);
        vec2 cell = floor(grid);
        vec2 inCell = fract(grid);
        vec2 blur = fwidth(grid) + 0.02;
        vec2 edges = smoothstep(vec2(0.24, 0.22) - blur, vec2(0.24, 0.22) + blur, inCell)
                   * (1.0 - smoothstep(vec2(0.70, 0.78) - blur, vec2(0.70, 0.78) + blur, inCell));
        float detail = 1.0 - smoothstep(0.35, 1.1, max(fwidth(grid.x), fwidth(grid.y)));
        float pane = mix(0.26, edges.x * edges.y, detail) * (1.0 - roof);
        float foot = mix(0.62, 1.0, smoothstep(0.0, 14.0, vWorld.y));

        diffuseColor.rgb = mix(plaster * foot, top, roof);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.42, 0.46, 0.55), pane * 0.62);
      `,
      emissive: /* glsl */ `
        // Three sizes of cell: when single windows get too small to see, groups of them take
        // over, so a distant wall still glitters instead of turning into flat beige.
        float quarter = floor(seed * 255.0);
        float home = mix(0.62, 0.86, fract(seed * 17.0));
        float lit = step(home, hash(cell + quarter));
        vec2 group = floor(grid / vec2(3.0, 2.0));
        float litGroup = step(home + 0.04, hash(group + quarter + 31.0)) * 0.55;
        vec2 block = floor(grid / vec2(9.0, 4.0));
        float litBlock = step(home, hash(block + quarter + 57.0)) * 0.42;
        float coarse = 1.0 - smoothstep(0.9, 3.0, max(fwidth(grid.x) , fwidth(grid.y)));
        float window = mix(mix(litBlock, litGroup, coarse), lit * edges.x * edges.y, detail) * (1.0 - roof);
        vec3 lamp = mix(vec3(1.0, 0.50, 0.14), vec3(1.0, 0.82, 0.52), hash(mix(group, cell, step(0.5, detail)).yx + seed * 91.0));
        totalEmissiveRadiance += lamp * window * uNight * 2.4;
        // Street lamps wash the lowest floors.
        totalEmissiveRadiance += vec3(1.0, 0.52, 0.20) * uNight * 0.34 * (1.0 - roof) * exp(-vWorld.y / 7.0);
      `,
    },
  );

/** The sea as a floor of glazed tiles: every tile has its own tone and catches the sun alone. */
export function seaMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    depthWrite: false,
    depthTest: false,
    side: DoubleSide,
    fog: true,
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.fog),
      uTime: uniforms.time,
      uNight: uniforms.night,
      uWind: uniforms.wind,
      uSun: uniforms.sun,
      uKey: uniforms.key,
      uZenith: uniforms.zenith,
      uHorizon: uniforms.horizon,
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uNight; uniform vec2 uWind; uniform vec3 uSun;
      uniform vec3 uKey; uniform vec3 uZenith; uniform vec3 uHorizon;
      varying vec3 vWorld;
      #include <common>
      #include <fog_pars_fragment>
      ${NOISE}
      const float TILE_SIZE = 90.0;
      void main() {
        vec2 grid = vWorld.xz / TILE_SIZE;
        vec2 cell = floor(grid);
        vec2 inCell = fract(grid);
        vec2 width = fwidth(grid);
        float detail = 1.0 - smoothstep(0.12, 0.6, max(width.x, width.y));

        float tone = hash(cell);
        float phase = dot(cell, normalize(uWind + 1e-4)) * 0.55 - uTime * 0.7;
        float swell = 0.5 + 0.5 * sin(phase + tone * 1.6);

        vec3 deep = vec3(0.012, 0.115, 0.42);
        vec3 bright = vec3(0.030, 0.33, 0.62);
        vec3 base = mix(deep, bright, mix(0.45, tone * 0.62 + swell * 0.38, detail));
        base = mix(base, vec3(0.10, 0.52, 0.52), step(0.93, tone) * detail * 0.8);

        // Each tile is tilted a little, so the sun flashes on some of them and not on others.
        vec2 tilt = (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.16;
        tilt += 0.035 * vec2(sin(phase), cos(phase * 0.8 + tone * 6.0));
        vec3 normal = normalize(vec3(tilt.x * detail, 1.0, tilt.y * detail));
        vec3 view = normalize(cameraPosition - vWorld);
        float fresnel = 0.03 + 0.52 * pow(1.0 - max(dot(view, normal), 0.0), 5.0);
        vec3 sky = mix(uHorizon, uZenith, 0.45);
        float glint = pow(max(dot(reflect(-view, normal), uSun), 0.0), mix(60.0, 260.0, detail));

        vec2 joint = smoothstep(vec2(0.0), width * 1.2 + 0.012, inCell) * smoothstep(vec2(0.0), width * 1.2 + 0.012, 1.0 - inCell);
        float grout = (1.0 - joint.x * joint.y) * detail;

        float daylight = mix(1.0, 0.30, uNight);
        vec3 color = base * daylight * (0.75 + 0.5 * clamp(uSun.y * 2.0, 0.0, 1.0));
        color = mix(color, sky, fresnel);
        color += uKey * glint * mix(1.5, 0.35, uNight);
        color = mix(color, sky * 0.75 + base * 0.4, grout * 0.35);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // Water keeps its colour further into the haze than land does.
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth * 0.4));
      }
    `,
  });
}

export const skyMaterial = (): ShaderMaterial =>
  new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: {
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
