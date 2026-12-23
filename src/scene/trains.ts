import { BufferAttribute, BufferGeometry, type MeshLambertMaterial } from 'three';
import type { TransitMode } from '../domain/transit.ts';
import { litMaterial } from './materials.ts';

/** What each kind of vehicle is made of. Sizes are those of the real ones, in metres. */
export interface Stock {
  /** One entry per car, front to back. */
  cars: { length: number; part: 'head' | 'middle' }[];
  gap: number;
  head: () => BufferGeometry;
  middle: (() => BufferGeometry) | null;
}

const train = (count: number, head: number, middle: number): Stock['cars'] =>
  Array.from({ length: count }, (_, i) => (i === 0 || i === count - 1 ? { length: head, part: 'head' } : { length: middle, part: 'middle' }));

export const STOCK: Record<TransitMode, Stock> = {
  // A twelve-metre city bus.
  bus: { cars: [{ length: 12, part: 'head' }], gap: 0, head: () => body(12, 2.55, 3.1, [[0.9, 0.35], [1, 0.62]], 0.32), middle: null },
  // Civia, five cars and 98 metres.
  commuter: { cars: train(5, 22, 18), gap: 0.7, head: () => body(22, 2.94, 4.2, [[0.93, 0], [1, 0.42], [0.95, 0.72]], 0.5), middle: () => body(18, 2.94, 4.2, [], 0.5) },
  // A 200-metre high-speed train, long nose included.
  longDistance: { cars: train(8, 26, 24), gap: 0.6, head: () => body(26, 2.95, 4.0, [[0.90, 0], [1, 0.22], [0.93, 0.50], [0.78, 0.82]], 0.4), middle: () => body(24, 2.95, 4.0, [], 0.4) },
  // Series 4300, four cars.
  metro: { cars: train(4, 15.6, 14.6), gap: 0.5, head: () => body(15.6, 2.55, 3.6, [[0.97, 0], [1, 0.4], [0.94, 0.8]], 0.4), middle: () => body(14.6, 2.55, 3.6, [], 0.4) },
  // Series 4200, five short sections close to the ground.
  tram: { cars: train(5, 7.6, 5.6), gap: 0.25, head: () => body(7.6, 2.4, 3.3, [[0.94, 0], [1, 0.34], [0.86, 0.8]], 0.18), middle: () => body(5.6, 2.4, 3.3, [], 0.18) },
};

export const lengthOfStock = ({ cars, gap }: Stock): number => cars.reduce((sum, car) => sum + car.length + gap, -gap);

/**
 * A car body: a side profile, stretched across. `front` lists points of the nose as shares of
 * the half length and of the height, from the bottom up; without it both ends are straight.
 */
function body(length: number, width: number, height: number, front: [number, number][], clearance: number): BufferGeometry {
  const half = length / 2;
  const at = (share: number, up: number): [number, number] => [share * half, clearance + up * (height - clearance)];
  const nose = front.length ? front.map(([share, up]) => at(share, up)) : [at(1, 0)];
  const top = front.length ? at(front.at(-1)![0] - 0.06, 1) : at(1, 1);
  const outline = [at(-1, 0), ...(front.length && front[0]![1] > 0 ? [at(front[0]![0], 0)] : []), ...nose, top, at(-1, 1)];
  const positions: number[] = [];
  const triangle = (...points: [number, number, number][]) => positions.push(...points.flat());
  const side = width / 2;
  // The roof is a little narrower than the body.
  const narrow = (y: number) => side * (y > height * 0.93 ? 0.84 : 1);
  const point = ([z, y]: [number, number], sign: number): [number, number, number] => [narrow(y) * sign, y, z];
  for (let i = 0; i < outline.length; i++) {
    const [a, b] = [outline[i]!, outline[(i + 1) % outline.length]!];
    triangle(point(a, -1), point(a, 1), point(b, 1));
    triangle(point(a, -1), point(b, 1), point(b, -1));
    if (i > 0 && i < outline.length - 1) {
      triangle(point(outline[0]!, 1), point(b, 1), point(a, 1));
      triangle(point(outline[0]!, -1), point(a, -1), point(b, -1));
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
  return geometry;
}

/** Shares the paint scheme: line colour, windows, doors, lights, and how sure we are. */
export function vehicleMaterial(mode: TransitMode): MeshLambertMaterial {
  const { head } = STOCK[mode];
  const box = head();
  box.computeBoundingBox();
  const { max, min } = box.boundingBox!;
  box.dispose();
  const glsl = (n: number) => n.toFixed(3);
  return litMaterial(
    `vehicle-${mode}`,
    { color: '#ffffff', side: 2 },
    {
      vertexHead: 'attribute vec4 livery; varying vec4 vLivery; varying vec3 vAt;',
      vertex: 'vLivery = livery; vAt = position;',
      fragmentHead: 'varying vec4 vLivery; varying vec3 vAt;',
      color: /* glsl */ `
        // A vehicle from the timetable is a drawing of where it should be, so it is see-through.
        bool certain = vLivery.a > 0.5;
        if (!certain && mod(floor(gl_FragCoord.x), 2.0) + mod(floor(gl_FragCoord.y), 2.0) < 0.5) discard;
        float up = (vAt.y - ${glsl(min.y)}) / ${glsl(max.y - min.y)};
        vec3 face = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        bool isRoof = abs(face.y) > 0.75;
        vec3 line = vLivery.rgb;
        vec3 body = ${mode === 'bus' ? 'vec3(0.72, 0.07, 0.10)' : mode === 'longDistance' ? 'vec3(0.93, 0.93, 0.95)' : 'vec3(0.92, 0.91, 0.88)'};
        float glazing = step(${mode === 'tram' || mode === 'bus' ? '0.36' : '0.44'}, up) * step(up, ${mode === 'longDistance' ? '0.68' : '0.80'});
        float pillar = step(0.88, fract(vAt.z / ${mode === 'longDistance' ? '2.4' : '1.7'}));
        bool front = vAt.z > ${glsl(max.z * 0.86)};
        float window = glazing * (front ? 1.0 : 1.0 - pillar);
        vec3 paint = mix(body, line, ${mode === 'bus' ? '0.0' : mode === 'longDistance' ? 'step(0.20, up) * step(up, 0.34)' : 'step(0.10, up) * step(up, 0.38)'});
        ${mode === 'bus' ? 'paint = mix(paint, vec3(0.94, 0.92, 0.88), step(up, 0.10) + step(0.86, up));' : ''}
        paint = mix(paint, vec3(0.16, 0.21, 0.28), window);
        // Doors, a shade lighter than the side they are in.
        float door = step(abs(fract(vAt.z / 5.6 + 0.5) - 0.5), 0.10) * step(up, 0.80);
        paint = mix(paint, paint * 0.6 + 0.28, door * 0.5 * (front ? 0.0 : 1.0));
        if (isRoof) paint = mix(vec3(0.66, 0.67, 0.68), vec3(0.50), step(0.62, fract(vAt.z / 5.0)) * step(abs(vAt.x), 0.8));
        diffuseColor.rgb = certain ? paint : mix(paint, line * 0.8 + 0.2, 0.55);
      `,
      emissive: /* glsl */ `
        totalEmissiveRadiance += vec3(1.0, 0.86, 0.62) * window * (front ? 0.2 : 1.0) * uNight * 1.3 * (certain ? 1.0 : 0.4);
        float headlight = step(${glsl(max.z * 0.93)}, vAt.z) * step(0.12, up) * step(up, 0.30) * step(0.55, abs(vAt.x));
        totalEmissiveRadiance += vec3(1.0, 0.95, 0.82) * headlight * (0.35 + uNight * 2.2);
        totalEmissiveRadiance += line * uNight * 0.18;
      `,
    },
  );
}
