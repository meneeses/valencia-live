import { BoxGeometry, BufferAttribute, Vector3, type BufferGeometry } from 'three';
import { arch, beam, block, rad, shell, surface, type Builder } from './shapes.ts';

/** Ciutat de les Arts i les Ciencies. Everything in it is laid out along the same slanted axis. */
const AXIS = 41;

export function buildArts(builder: Builder): void {
  palau(builder);
  hemisferic(builder);
  museu(builder);
  umbracle(builder);
  agora(builder);
  assutDeLOr(builder);
}

/** Palau de les Arts, 163 by 87 metres and 75 high: two hulls, terraces between them, and the plume. */
function palau(builder: Builder): void {
  const at = [909, 1016, AXIS] as const;
  const hull = { length: 170, width: 88, height: 66 };
  builder.add('glass', shell({ length: 146, width: 66, height: 54 }), ...at);
  for (const [from, to] of [[0.0, 0.36], [0.64, 1.0]] as const) builder.add('white', shell({ ...hull, from, to }), ...at);
  // The terraces show in the gap between the hulls.
  for (const [y, length, width] of [[14, 158, 62], [26, 140, 54], [38, 112, 44], [50, 74, 30]] as const) builder.add('white', lens(length, width, 1.6), ...at, y);
  // Long openings in the side of each hull.
  for (const side of [-1, 1]) {
    for (const [y, half, reach] of [[15, 46, 42.2], [27, 38, 38.2], [38, 27, 32.6]] as const) {
      builder.add('glass', surface(14, 1, (u, v) => {
        const along = (u * 2 - 1) * half;
        const taper = (1 - ((along * 2) / hull.length) ** 2) ** 0.75;
        return [along, y + (v - 0.5) * 7 * Math.sin(Math.PI * Math.min(0.98, Math.max(0.02, u))), side * (reach * taper + 1.1)];
      }), ...at);
    }
  }
  // The plume rests on one end only.
  builder.add('white', surface(32, 4, (u, v) => {
    const rise = Math.sin(Math.PI * Math.min(1, u * 0.84 + 0.01)) ** 0.6;
    const across = (v - 0.5) * 2;
    return [(u - 0.5) * 212, rise * 76 - across ** 2 * 2.4, across * 13 * Math.sin(Math.PI * Math.min(1, u + 0.06)) ** 0.7];
  }), ...at);
  builder.add('white', block(3, 66, 9), ...at);
}

/** L'Hemisferic, 110 by 55 metres: an eye whose lids are glass and whose brow is concrete. */
function hemisferic(builder: Builder): void {
  const at = [1084, 1166, AXIS] as const;
  const eye = { length: 110, width: 56, height: 25 };
  builder.add('glass', shell({ length: 92, width: 50, height: 22.5 }), ...at);
  builder.add('white', shell({ ...eye, from: 0.24, to: 0.76 }), ...at);
  // Ribs of the lids.
  for (let i = -10; i <= 10; i++) {
    const along = i * 4;
    const taper = (1 - ((along * 2) / eye.length) ** 2) ** 0.75;
    for (const side of [-1, 1]) {
      const edge = new Vector3(along, Math.sin(Math.PI * 0.25) * eye.height * taper ** 0.8, side * Math.cos(Math.PI * 0.25) * eye.width * 0.5 * taper);
      builder.add('white', beam(new Vector3(along, 0, side * eye.width * 0.5 * taper), edge, 0.7), ...at);
    }
  }
  builder.add('white', lens(116, 60, 1.2), ...at);
}

/** Museu de les Ciencies, 241 metres long and 55 high: white ribs over a glass hall. */
function museu(builder: Builder): void {
  const at = [1291, 1251, AXIS] as const;
  const length = 226;
  const bays = 15;
  for (let i = 0; i <= bays; i++) {
    const x = (i / bays - 0.5) * length;
    builder.add('white', new BoxGeometry(3.2, 52, 5).translate(x, 26, -39), ...at);
    builder.add('white', new BoxGeometry(3, 5, 78).rotateX(0.34).translate(x, 38, 6), ...at);
    builder.add('white', new BoxGeometry(3, 28, 5).translate(x, 13, 43), ...at);
    // Each rib ends in a point above the roof and leans on a foot in the pond.
    builder.add('white', beam(new Vector3(x, 50, -38), new Vector3(x, 58, -47), 2.4), ...at);
    builder.add('white', beam(new Vector3(x, 26, 43), new Vector3(x, 0, 53), 2.2), ...at);
  }
  for (let i = 1; i < bays * 3; i++) builder.add('white', new BoxGeometry(0.9, 46, 1.2).translate((i / (bays * 3) - 0.5) * length, 23, -37.6), ...at);
  for (const y of [9, 18, 27, 36, 45]) builder.add('white', new BoxGeometry(length, 1.1, 1.4).translate(0, y, -37.8), ...at);
  builder.add('glass', wedge(222, 74, 24, 46), ...at);
}

/** L'Umbracle, 320 metres of garden under a row of thin arches, on top of a car park. */
function umbracle(builder: Builder): void {
  const at = [1106, 1324, AXIS] as const;
  builder.add('white', block(320, 5, 52), ...at);
  builder.add('grassDark', block(306, 0.6, 38), ...at, 5);
  const arches = 49;
  for (let i = 0; i < arches; i++) {
    const along = (i / (arches - 1) - 0.5) * 312;
    builder.add('white', arch(44, 18, 0.9), at[0] + Math.cos(rad(AXIS)) * along, at[1] + Math.sin(rad(AXIS)) * along, AXIS, 5);
  }
  for (const [y, z] of [[22.6, 0], [17.6, 13], [17.6, -13]] as const) builder.add('white', new BoxGeometry(312, 0.6, 0.6).translate(0, y, z), ...at);
}

/** L'Agora: a tall pointed helmet of blue mosaic with slits along both sides and a white crest. */
function agora(builder: Builder): void {
  const at = [1441, 1475, 126] as const;
  const [length, width, height] = [102, 68, 74];
  const outline = (u: number) => (1 - Math.abs(u * 2 - 1) ** 2.1) ** 0.62;
  const skin = (u: number, v: number, grow = 0): [number, number, number] => {
    // Up one side and down the other, meeting in a point like a Gothic arch.
    const side = v < 0.5 ? 1 : -1;
    const up = 1 - Math.abs(v * 2 - 1);
    const wide = outline(u);
    return [(u - 0.5) * length * (1 - 0.18 * up), up * height * (0.45 + 0.55 * wide), side * (width / 2 + grow) * wide * (1 - up ** 2.1)];
  };
  builder.add('blue', surface(28, 20, (u, v) => skin(u, v)), ...at);
  for (let i = 3; i <= 25; i++) {
    const u = i / 28;
    for (const from of [0.05, 0.62]) {
      const points = Array.from({ length: 6 }, (_, k) => new Vector3(...skin(u, from + (k / 5) * 0.33, 0.5)));
      for (let k = 0; k < 5; k++) builder.add('white', beam(points[k]!, points[k + 1]!, 0.55), ...at);
    }
  }
  const crest = Array.from({ length: 15 }, (_, i) => new Vector3(...skin(0.06 + (i / 14) * 0.88, 0.5)));
  for (let i = 0; i < 14; i++) builder.add('white', beam(crest[i]!, crest[i + 1]!, 2.2), ...at);
}

/** Pont de l'Assut de l'Or: a bent mast of 125 metres that holds the deck with a harp of cables. */
function assutDeLOr(builder: Builder): void {
  const south = new Vector3(1308, 0, 1484);
  const ahead = new Vector3(1563, 0, 1280).sub(south).normalize();
  const along = (metres: number, y: number) => south.clone().addScaledVector(ahead, metres).setY(y);
  // The mast is a curve that thins towards the tip.
  const mast = Array.from({ length: 9 }, (_, i) => along(-6 - 40 * (i / 8) ** 1.7, (i / 8) * 125));
  for (let i = 0; i < 8; i++) builder.add('white', beam(mast[i]!, mast[i + 1]!, 9.5 - i * 0.95, 7 - i * 0.6));
  for (let i = 1; i <= 24; i++) {
    const t = 0.3 + (i / 24) * 0.7;
    const at = Math.min(7.999, t * 8);
    const hold = mast[Math.floor(at)]!.clone().lerp(mast[Math.floor(at) + 1]!, at % 1);
    builder.add('white', beam(hold, along(22 + i * 8.6, 4), 0.55));
  }
  for (const back of [38, 50, 62]) builder.add('white', beam(mast[8]!, along(-46 - back, 0), 1.1));
}

/** A thin plate in the shape of an eye. */
const lens = (length: number, width: number, thickness: number): BufferGeometry =>
  surface(20, 3, (u, v) => {
    const half = (width / 2) * (1 - (u * 2 - 1) ** 2) ** 0.75;
    const corner = [[-1, 0], [-1, 1], [1, 1], [1, 0]][Math.round(v * 3)]!;
    return [(u - 0.5) * length, corner[1]! * thickness, corner[0]! * half];
  });

function wedge(length: number, width: number, low: number, high: number): BufferGeometry {
  const box = block(length, 1, width);
  const position = box.getAttribute('position') as BufferAttribute;
  for (let i = 0; i < position.count; i++) if (position.getY(i) > 0.5) position.setY(i, position.getZ(i) < 0 ? high : low);
  return box;
}
