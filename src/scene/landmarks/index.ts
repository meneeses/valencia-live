import { Group, Mesh } from 'three';
import { litMaterial } from '../materials.ts';
import type { HeightGrid } from '../region-model.ts';
import { buildArts } from './arts.ts';
import { buildCastle } from './castle.ts';
import { createPort } from './port.ts';
import { Builder } from './shapes.ts';
import { buildTown } from './town.ts';

/** x, z and heading of the planes parked at Manises. */
const PARKED: readonly (readonly [number, number, number])[] = [
  ...Array.from({ length: 6 }, (_, i) => [-9420 + i * 39, -2530 + i * 19.6, -63] as const),
  [-9780, -2792, 26],
  [-9706, -2756, 26],
];

/**
 * The buildings that a footprint and a height cannot describe. They are sketches: right place,
 * right size, simplified shape, worked out from public dimensions. The map's own version of
 * them is left out of the model; see modelled.json and scripts/region-build.mjs.
 */
export function createLandmarks(hills: HeightGrid): Group {
  const builder = new Builder();
  buildArts(builder);
  buildTown(builder);
  buildCastle(builder, hills);
  const mesh = new Mesh(builder.finish(), landmarkMaterial());
  mesh.castShadow = mesh.receiveShadow = true;
  // It spans from Sagunt to the port, so it is always partly in view.
  mesh.frustumCulled = false;
  return new Group().add(mesh, createPort(PARKED));
}

const landmarkMaterial = () =>
  litMaterial(
    'landmark',
    { color: '#ffffff', side: 2, flatShading: false },
    {
      givesWay: true,
      vertexHead: 'attribute vec4 paint; attribute vec3 lamp; varying vec3 vPaint; varying vec3 vLamp; flat varying float vPattern;',
      vertex: 'vPaint = paint.rgb; vPattern = paint.a; vLamp = lamp;',
      fragmentHead: 'varying vec3 vPaint; varying vec3 vLamp; flat varying float vPattern;',
      color: /* glsl */ `
        vec3 face = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float turn = floor(atan(face.x, -face.z) * 12.0 + 0.5) / 12.0;
        float run = dot(vWorld.xz, vec2(cos(turn), sin(turn)));
        float pixel = max(fwidth(vWorld.y), max(fwidth(vWorld.x), fwidth(vWorld.z)));
        float still = 1.0 - smoothstep(0.35, 1.3, pixel);
        float near = 1.0 - smoothstep(0.25, 1.4, pixel);
        float bar = 0.0;
        vec3 paintHere = vPaint;
        if (vPattern > 0.5 && vPattern < 1.5) {
          // Panes in white frames, each reflecting a slightly different bit of sky.
          vec2 pane = vec2(run / 3.0, vWorld.y / 2.6);
          vec2 soft = pixel * 1.5 / vec2(3.0, 2.6);
          bar = 1.0 - share(pane.x, 0.06, 0.94, soft.x) * share(pane.y, 0.06, 0.94, soft.y);
          paintHere *= 1.0 + (0.42 * hash(floor(pane)) - 0.20) * still;
          paintHere = mix(paintHere, vec3(0.90, 0.92, 0.92), bar * 0.75);
        } else if (vPattern > 1.5 && vPattern < 2.5) {
          // Courses of cut stone.
          float course = floor(vWorld.y / 0.9);
          vec2 stone = vec2(run / 1.7 + 0.5 * mod(course, 2.0), vWorld.y / 0.9);
          float joint = 1.0 - share(stone.x, 0.04, 0.96, pixel) * share(stone.y, 0.07, 0.93, pixel * 1.6);
          paintHere *= 1.0 + still * (0.16 * hash(vec2(floor(stone.x), course)) - 0.08) - 0.16 * joint * near;
        } else if (vPattern > 2.5 && vPattern < 3.5) {
          // Broken tile, in two blues.
          float chip = hash(floor(vec2(run / 1.6, vWorld.y / 1.6)));
          paintHere *= 1.0 + still * (0.5 * chip - 0.22);
        } else if (vPattern > 3.5) {
          float line = 0.5 + 0.5 * sin(run * 3.2);
          float step_ = 0.5 + 0.5 * sin(vWorld.y * 5.0);
          paintHere *= 1.0 + near * 0.13 * (abs(face.y) > 0.3 && abs(face.y) < 0.97 ? step_ - 0.5 : line - 0.5);
        }
        diffuseColor.rgb = paintHere;
      `,
      // Lit from below, as they are.
      emissive: 'totalEmissiveRadiance += vLamp * uNight * (1.0 - bar * 0.6);',
    },
  );
