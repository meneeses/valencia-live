import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, type MeshLambertMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TransitMode } from '../domain/transit.ts';
import { litMaterial, uniforms } from './materials.ts';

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
  bus: { cars: [{ length: 12, part: 'head' }], gap: 0, head: () => dress(body(12, 2.55, 3.1, [[0.985, 0.0], [1, 0.30], [0.985, 0.72], [0.95, 0.94]], 0.32), [...axle(3.5, 0.48), ...axle(-3.1, 0.48), ...mirrors(5.75, 2.35), ...roofUnits(3.02, [[-2.6, 3.0], [1.9, 2.0]])]), middle: null },
  // Civia, five cars and 98 metres.
  commuter: { cars: train(5, 22, 18), gap: 0.7, head: () => dress(body(22, 2.94, 4.2, [[0.955, 0], [0.99, 0.16], [1, 0.36], [0.965, 0.62], [0.92, 0.86]], 0.62), [...bogie(7), ...bogie(-7.4), ...roofUnits(4.1, [[-5, 5], [2.5, 3.4]])]), middle: () => dress(body(18, 2.94, 4.2, [], 0.62), [...bogie(-7.4), ...bogie(7.4), ...roofUnits(4.1, [[3.5, 4.5]]), ...pantograph(4.2, -4)]) },
  // A 200-metre high-speed train, long nose included.
  longDistance: { cars: train(8, 26, 24), gap: 0.6, head: () => dress(body(26, 2.95, 4.0, [[0.94, 0], [0.99, 0.12], [1, 0.22], [0.96, 0.38], [0.88, 0.58], [0.78, 0.78], [0.68, 0.92]], 0.5), [...bogie(6.5), ...bogie(-9)]), middle: () => dress(body(24, 2.95, 4.0, [], 0.5), [...bogie(-9.4), ...bogie(9.4), ...roofUnits(3.9, [[4, 6]])]) },
  // Series 4300, four cars.
  metro: { cars: train(4, 15.6, 14.6), gap: 0.5, head: () => dress(body(15.6, 2.55, 3.6, [[0.975, 0], [1, 0.26], [0.99, 0.46], [0.955, 0.78], [0.92, 0.94]], 0.55), [...bogie(4.6), ...bogie(-5.2), ...roofUnits(3.5, [[-2, 3.6]])]), middle: () => dress(body(14.6, 2.55, 3.6, [], 0.55), [...bogie(5), ...bogie(-5), ...roofUnits(3.5, [[2.4, 3]]), ...pantograph(3.6, -3)]) },
  // Series 4200, five short sections close to the ground.
  tram: { cars: train(5, 7.6, 5.6), gap: 0.25, head: () => dress(body(7.6, 2.4, 3.3, [[0.95, 0], [1, 0.18], [0.985, 0.38], [0.89, 0.74], [0.82, 0.94]], 0.24), [...bogie(-0.6, 0.6), ...roofUnits(3.2, [[-1.4, 2.6]])]), middle: () => dress(body(5.6, 2.4, 3.3, [], 0.24), [...bogie(0, 0.6), ...roofUnits(3.2, [[0, 3]])]) },
};

/** Adds what is not the body: 1 for wheels and what hangs below, 2 for what stands on the roof. */
function dress(shell: BufferGeometry, extras: readonly (readonly [BufferGeometry, 1 | 2])[]): BufferGeometry {
  const marked = (geometry: BufferGeometry, part: number) => {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    for (const name of Object.keys(plain.attributes)) if (name !== 'position') plain.deleteAttribute(name);
    return plain.setAttribute('part', new BufferAttribute(new Float32Array(plain.getAttribute('position').count).fill(part), 1));
  };
  return mergeGeometries([marked(shell, 0), ...extras.map(([geometry, part]) => marked(geometry, part))]);
}

/** Two wheels, each with a hub and the dark arch that it turns in. */
const axle = (z: number, radius: number): [BufferGeometry, 1 | 2][] =>
  [-1, 1].flatMap((side): [BufferGeometry, 1 | 2][] => [
    [new CylinderGeometry(radius * 1.28, radius * 1.28, 0.04, 14, 1, false, side > 0 ? Math.PI / 2 : -Math.PI / 2, Math.PI).rotateZ(Math.PI / 2).translate(side * 1.275, radius * 0.9, z), 1],
    [new CylinderGeometry(radius, radius, 0.32, 14).rotateZ(Math.PI / 2).translate(side * 1.14, radius, z), 1],
    [new CylinderGeometry(radius * 0.5, radius * 0.5, 0.05, 10).rotateZ(Math.PI / 2).translate(side * 1.31, radius, z), 2],
  ]);

/** Mirrors on their arms, like the ears of the bus. */
const mirrors = (z: number, y: number): [BufferGeometry, 1][] =>
  [-1, 1].flatMap((side): [BufferGeometry, 1][] => [
    [new BoxGeometry(0.4, 0.06, 0.06).translate(side * 1.32, y + 0.28, z + 0.1), 1],
    [new BoxGeometry(0.16, 0.52, 0.22).translate(side * 1.5, y, z + 0.16), 1],
  ]);

const bogie = (z: number, height = 0.75): [BufferGeometry, 1][] => [
  [new BoxGeometry(2.1, height * 0.6, 3).translate(0, height * 0.6, z), 1],
  ...[-1, 1].map((end): [BufferGeometry, 1] => [new CylinderGeometry(height * 0.55, height * 0.55, 1.9, 10).rotateZ(Math.PI / 2).translate(0, height * 0.55, z + end), 1]),
];

const roofUnits = (top: number, units: [z: number, length: number][]): [BufferGeometry, 2][] =>
  units.map(([z, length]) => [new BoxGeometry(1.5, 0.34, length).translate(0, top + 0.17, z), 2]);

/** One arm up to the wire and the bar that touches it. */
const pantograph = (top: number, z: number): [BufferGeometry, 1][] => [
  [new BoxGeometry(0.1, 0.1, 1.7).rotateX(-0.6).translate(0, top + 0.5, z), 1],
  [new BoxGeometry(0.1, 0.1, 1.5).rotateX(0.65).translate(0, top + 1.4, z), 1],
  [new BoxGeometry(1.7, 0.08, 0.16).translate(0, top + 1.85, z - 0.55), 1],
];

export const lengthOfStock = ({ cars, gap }: Stock): number => cars.reduce((sum, car) => sum + car.length + gap, -gap);

/** Where the side of a car starts to lean in towards the roof, as a share of its height. */
const SHOULDER = 0.88;

/**
 * A car body: a side profile, stretched across. `front` lists points of the nose as shares of
 * the half length and of the height, from the bottom up; without it both ends are straight.
 */
function body(length: number, width: number, height: number, front: [number, number][], clearance: number): BufferGeometry {
  const half = length / 2;
  const side = width / 2;
  const nose = front.length ? front : ([[1, 0], [1, 1]] as [number, number][]);
  const reach = (up: number): number => {
    const next = nose.findIndex(([, at]) => at >= up);
    if (next === -1) return nose.at(-1)![0] - 0.35 * (up - nose.at(-1)![1]);
    if (next === 0) return nose[0]![0];
    const [[from, low], [to, high]] = [nose[next - 1]!, nose[next]!];
    return from + ((to - from) * (up - low)) / (high - low);
  };
  const long = front.length > 5;
  // The roof is narrower than the body, and so are the skirts and the tip of the nose.
  const wide = (share: number, up: number) => {
    const tip = front.length ? Math.max(0, share - 0.8) / 0.2 : 0;
    return side * (up > 0.99 ? 0.74 : up > 0.95 ? 0.9 : up < 0.02 ? 0.92 : 1) * (1 - (long ? 0.42 : 0.14) * tip ** 2);
  };
  // Level by level from the floor up, each with its own end at the front.
  const levels = [...new Set([0, ...nose.map(([, up]) => up), SHOULDER, 0.96, 1])].sort((a, b) => a - b);
  const ring = levels.map((up) => {
    const end = reach(up);
    return [-1, Math.min(end - 0.02, 0.8), Math.min(end - 0.01, 0.92), end].map((share) => ({ x: wide(share, up), y: clearance + up * (height - clearance), z: share * half }));
  });
  const positions: number[] = [];
  type Point = { x: number; y: number; z: number };
  const quad = (a: Point, b: Point, c: Point, d: Point, signs: [number, number, number, number]) => {
    const at = [a, b, c, d].map(({ x, y, z }, i) => [x * signs[i]!, y, z]);
    for (const k of [0, 1, 2, 0, 2, 3]) positions.push(...at[k]!);
  };
  for (let i = 0; i + 1 < ring.length; i++) {
    const [low, high] = [ring[i]!, ring[i + 1]!];
    for (let k = 0; k + 1 < low.length; k++) {
      quad(low[k]!, high[k]!, high[k + 1]!, low[k + 1]!, [1, 1, 1, 1]);
      quad(low[k + 1]!, high[k + 1]!, high[k]!, low[k]!, [-1, -1, -1, -1]);
    }
    quad(low[3]!, high[3]!, high[3]!, low[3]!, [1, 1, -1, -1]);
    quad(low[0]!, high[0]!, high[0]!, low[0]!, [-1, -1, 1, 1]);
  }
  const [floor, roof] = [ring[0]!, ring.at(-1)!];
  for (let k = 0; k + 1 < roof.length; k++) {
    quad(roof[k]!, roof[k]!, roof[k + 1]!, roof[k + 1]!, [1, -1, -1, 1]);
    quad(floor[k]!, floor[k]!, floor[k + 1]!, floor[k + 1]!, [-1, 1, 1, -1]);
  }
  return new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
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
      vertexHead: 'attribute vec4 livery; attribute float part; varying vec4 vLivery; varying vec3 vAt; flat varying float vPart;',
      vertex: 'vLivery = livery; vAt = position; vPart = part;',
      uniforms: { uHorizon: uniforms.horizon, uZenith: uniforms.zenith, uKey: uniforms.key, uSun: uniforms.sun },
      fragmentHead: 'uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uKey; uniform vec3 uSun; varying vec4 vLivery; varying vec3 vAt; flat varying float vPart;',
      color: /* glsl */ `
        // A vehicle from the timetable is a drawing of where it should be, so all of it is tinted with its line.
        bool certain = vLivery.a > 0.5;
        float up = (vAt.y - ${glsl(min.y)}) / ${glsl(max.y - min.y)};
        vec3 face = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        bool isRoof = abs(face.y) > 0.75;
        vec3 line = vLivery.rgb;
        vec3 body = ${mode === 'bus' ? 'vec3(0.72, 0.07, 0.10)' : mode === 'longDistance' ? 'vec3(0.93, 0.93, 0.95)' : 'vec3(0.92, 0.91, 0.88)'};
        float glazing = step(${mode === 'tram' || mode === 'bus' ? '0.36' : '0.44'}, up) * step(up, ${mode === 'longDistance' ? '0.68' : '0.80'});
        float pillar = step(0.88, fract(vAt.z / ${mode === 'longDistance' ? '2.4' : '1.7'}));
        bool front = vAt.z > ${glsl(max.z * 0.86)};
        float window = glazing * (front ? 1.0 : 1.0 - pillar);
        // Buses are red in the city, and as yellow as their signs outside it.
        vec3 paint = mix(body, line, ${mode === 'bus' ? 'step(0.2, line.g)' : mode === 'longDistance' ? 'step(0.20, up) * step(up, 0.34)' : 'step(0.10, up) * step(up, 0.38)'});
        ${mode === 'bus' ? 'paint = mix(paint, vec3(0.94, 0.92, 0.88), step(up, 0.10) + step(0.86, up));' : ''}
        // Darker along the skirt, where the road throws its dirt.
        paint *= mix(0.72, 1.0, smoothstep(0.0, 0.22, up));
        paint = mix(paint, vec3(0.045, 0.060, 0.080), window);
        // A gap in the rubber above and below the glass.
        paint *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.012, abs(up - 0.81))) * (1.0 - float(isRoof));
        // Doors, a shade lighter than the side they are in.
        float door = step(abs(fract(vAt.z / 5.6 + 0.5) - 0.5), 0.10) * step(up, 0.80);
        paint = mix(paint, paint * 0.6 + 0.28, door * 0.5 * (front ? 0.0 : 1.0));
        if (isRoof) paint = mix(vec3(0.66, 0.67, 0.68), vec3(0.50), step(0.62, fract(vAt.z / 5.0)) * step(abs(vAt.x), 0.8));
        if (vPart > 0.5) {
          window = 0.0;
          paint = vPart < 1.5 ? vec3(0.09, 0.10, 0.11) : vec3(0.72, 0.73, 0.74);
        }
        // Glass and lacquer hold the sky, more of it the flatter one looks along them.
        vec3 look = normalize(vWorld - cameraPosition);
        float glancing = pow(1.0 - abs(dot(look, face)), 3.0);
        vec3 bounced = reflect(look, face);
        vec3 sky = mix(uHorizon, uZenith, clamp(bounced.y * 1.4 + 0.2, 0.0, 1.0));
        float shine = vPart > 0.5 ? 0.0 : window > 0.5 ? 0.14 + 0.66 * glancing : isRoof ? 0.0 : 0.03 + 0.30 * glancing;
        paint = mix(paint, sky, shine);
        paint += uKey * pow(max(dot(bounced, uSun), 0.0), 60.0) * (vPart > 0.5 || isRoof ? 0.0 : 0.5);
        diffuseColor.rgb = certain ? paint : mix(paint, mix(line, vec3(1.0), 0.18), 0.58);
      `,
      emissive: /* glsl */ `
        totalEmissiveRadiance += vec3(1.0, 0.86, 0.62) * window * (front ? 0.2 : 1.0) * uNight * 1.3 * (certain ? 1.0 : 0.4);
        float headlight = step(${glsl(max.z * 0.93)}, vAt.z) * step(0.12, up) * step(up, 0.30) * step(0.55, abs(vAt.x));
        totalEmissiveRadiance += vec3(1.0, 0.95, 0.82) * headlight * (0.35 + uNight * 2.2);
        // Two red lamps at the back, and by day too the sign that says where it goes.
        bool back = vAt.z < ${glsl(min.z * 0.965)};
        totalEmissiveRadiance += vec3(1.0, 0.05, 0.02) * (back && up > 0.22 && up < 0.34 && abs(vAt.x) > 0.75 ? 0.35 + uNight * 1.2 : 0.0);
        ${mode === 'bus' ? `if (vAt.z > ${glsl(max.z * 0.9)} && up > 0.795 && up < 0.88 && abs(vAt.x) < 0.85) {
          diffuseColor.rgb = vec3(0.02);
          totalEmissiveRadiance += vec3(1.0, 0.55, 0.08) * step(0.35, fract(vAt.x * 5.5)) * step(0.812, up) * step(up, 0.862) * (certain ? 0.9 : 0.3);
        }` : ''}
        totalEmissiveRadiance += line * uNight * 0.18;
      `,
    },
  );
}
