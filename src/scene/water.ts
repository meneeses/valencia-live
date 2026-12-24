import { DoubleSide, ShaderMaterial, UniformsLib, UniformsUtils } from 'three';
import { GROUND_LAYERS } from './format.ts';
import { project } from '../domain/projection.ts';
import { NOISE, uniforms } from './materials.ts';

/** West, north, east and south end of the port of València, in metres. */
const HARBOUR = [...project(-0.336, 39.4655), ...project(-0.286, 39.422)];

let shared: ShaderMaterial | null = null;

/**
 * The sea, the lake, the river and the ponds. Waves are a few sines per pixel instead of
 * geometry. Close to the coast the water turns shallow and the waves turn towards the beach.
 */
export function waterMaterial(): ShaderMaterial {
  return (shared ??= new ShaderMaterial({
    depthWrite: false,
    side: DoubleSide,
    fog: true,
    // For the few ponds on the hills; it makes no difference to the rest.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.fog),
      uDice: uniforms.dice,
      uTime: uniforms.time,
      uNight: uniforms.night,
      uWind: uniforms.wind,
      uSun: uniforms.sun,
      uKey: uniforms.key,
      uZenith: uniforms.zenith,
      uHorizon: uniforms.horizon,
      uShore: uniforms.shore,
      uShoreArea: uniforms.shoreArea,
    },
    vertexShader: /* glsl */ `
      attribute float kind;
      flat varying float vKind;
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vKind = kind;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uNight; uniform vec2 uWind; uniform vec3 uSun;
      uniform vec3 uKey; uniform vec3 uZenith; uniform vec3 uHorizon;
      uniform sampler2D uShore; uniform vec4 uShoreArea;
      flat varying float vKind;
      varying vec3 vWorld;
      #include <common>
      #include <fog_pars_fragment>
      ${NOISE}
      #define HARBOUR vec4(${HARBOUR.map((metres) => metres.toFixed(1)).join(', ')})
      #define SEA ${GROUND_LAYERS.indexOf('sea')}.0

      // Slope of the surface: long swell, chop and ripples, each fading before it turns to noise.
      vec3 slopeOf(vec2 p, float pixel, float strength) {
        vec2 wind = normalize(uWind + vec2(0.35, 0.12));
        vec2 slope = vec2(0.0);
        float crest = 0.0;
        float bend = 5.0 * soft(p / 43.0);
        float length_ = 74.0;
        float height = 0.055;
        for (int i = 0; i < 6; i++) {
          float angle = float(i) * 1.13 - 1.6;
          vec2 heading = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * wind;
          float k = 6.2832 / length_;
          float shown = 1.0 - smoothstep(length_ * 0.12, length_ * 0.45, pixel);
          // The waves only get shorter from here on: none of the rest shows either.
          if (shown <= 0.0) break;
          // Bent twice over, the second time by dice, so that no crest runs on in a straight line and none comes back.
          float warp = 1.9 * sin(dot(p, heading.yx) * k * 0.31 + float(i) * 2.1) + bend;
          float phase = dot(p, heading) * k + warp - uTime * sqrt(9.8 * k) * 0.55;
          slope += heading * cos(phase) * height * shown;
          crest += sin(phase) * height * shown;
          length_ *= 0.56;
          height *= 0.92;
        }
        return vec3(slope, crest) * strength;
      }

      void main() {
        vec2 p = vWorld.xz;
        float pixel = max(fwidth(p.x), fwidth(p.y));
        bool sea = vKind == SEA;
        vec2 shoreUv = (p - uShoreArea.xy) * uShoreArea.zw;
        bool mapped = all(greaterThan(shoreUv, vec2(0.0))) && all(lessThan(shoreUv, vec2(1.0)));
        // 0 out at sea, 0.5 on the beach.
        float coast = sea && mapped ? 1.0 - texture2D(uShore, shoreUv).r : 0.0;
        // Behind the moles of the harbour the water is deep up to the quay, and no wave breaks.
        vec2 basin = smoothstep(vec2(0.0), vec2(60.0), min(p - HARBOUR.xy, HARBOUR.zw - p));
        coast *= 1.0 - basin.x * basin.y;
        float shallow = smoothstep(0.02, 0.42, coast);

        vec3 deep = sea ? vec3(0.008, 0.095, 0.250) : vec3(0.035, 0.130, 0.140);
        vec3 bright = sea ? vec3(0.015, 0.235, 0.380) : vec3(0.080, 0.240, 0.220);
        // Broad patches of wind and current, so that ten kilometres of sea are not one colour.
        float patches = 0.5 + 0.28 * sin(p.x / 1300.0 + 1.7 * sin(p.y / 2100.0)) + 0.22 * sin(p.y / 760.0 - 1.3 * sin(p.x / 940.0));
        vec3 base = mix(deep, bright, patches * 0.75);
        base = mix(base, vec3(0.045, 0.400, 0.430), shallow * 0.8);
        base = mix(base, vec3(0.480, 0.640, 0.480), smoothstep(0.36, 0.5, coast) * 0.75);

        // Gusts: here the wind ruffles the water, there it lies almost still.
        float gust = soft(p / 190.0 + uTime * 0.006 * uWind);
        vec3 wave = slopeOf(p, pixel, (sea ? 1.0 : 0.42) * (0.55 + 0.9 * gust));
        vec2 slope = wave.xy;
        vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));
        vec3 view = normalize(cameraPosition - vWorld);
        float facing = max(dot(view, normal), 0.0);
        float fresnel = 0.02 + 0.80 * pow(1.0 - facing, 5.0);
        vec3 mirrored = reflect(-view, normal);
        vec3 sky = mix(uHorizon, uZenith, 1.0 - exp(-max(mirrored.y, 0.0) * 4.2));

        // Unresolved waves still spread the sun: from afar the glint is wider and calmer.
        float rough = smoothstep(1.0, 26.0, pixel);
        float glint = pow(max(dot(mirrored, uSun), 0.0), mix(420.0, 46.0, rough)) * mix(2.4, 0.55, rough);

        float daylight = mix(1.0, 0.16, uNight);
        vec3 color = base * daylight * (0.62 + 0.62 * clamp(uSun.y * 1.6, 0.0, 1.0));
        color *= 1.0 + slope.x * 2.0 + slope.y * 1.3;
        // Light shines through the tops of the waves.
        color += (sea ? vec3(0.02, 0.20, 0.20) : vec3(0.04, 0.12, 0.09)) * max(wave.z, 0.0) * 2.4 * daylight;
        color = mix(color, sky, fresnel);
        color += uKey * glint * mix(1.0, 0.30, uNight);

        if (sea) {
          // Surf: lines of foam that run in with the waves and break up along the way.
          float breaker = fract(coast * 13.0 - uTime * 0.045 + 0.05 * sin(p.y / 47.0) + 0.03 * sin(p.x / 23.0 + p.y / 31.0));
          float foam = smoothstep(0.86, 0.98, breaker) * smoothstep(0.30, 0.44, coast) * smoothstep(0.35, 0.65, hash(floor(p / 9.0)) * 0.5 + 0.35);
          // The last reach of the water over the sand, in and out.
          float wash = 0.482 + 0.005 * sin(uTime * 0.5 + p.y / 37.0) + 0.016 * (soft(p / 11.0) - 0.5);
          foam = max(foam * 0.8, smoothstep(wash - 0.012, wash, coast) * 0.6);
          // White horses where the gusts are, for who is close enough to see them.
          if (pixel < 1.6) foam = max(foam, smoothstep(0.135, 0.185, wave.z) * smoothstep(0.35, 0.75, soft(p / 2.3 + uTime * 0.2)) * (1.0 - smoothstep(0.5, 1.6, pixel)) * 0.7);
          color = mix(color, vec3(0.93, 0.96, 0.95) * mix(1.0, 0.22, uNight), foam * (1.0 - smoothstep(9.0, 40.0, pixel)));
        }
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // Water keeps its colour further into the haze than land does.
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth * 0.4));
      }
    `,
  }));
}
