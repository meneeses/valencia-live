import { SphereGeometry, Vector3 } from 'three';
import { beam, block, crown, gable, surface, tower, vault, type Builder } from './shapes.ts';

/** The old town and Mestalla. */
export function buildTown(builder: Builder): void {
  cathedral(builder);
  gateOfSerranos(builder);
  gateOfQuart(builder);
  market(builder);
  station(builder);
  stadium(builder);
  bullring(builder);
  oceanografic(builder);
  velesEVents(builder);
  for (const [x, z, radius, foot] of CHURCHES) dome(builder, x, z, radius, foot);
}

/** x, z, radius of the dome, height of its foot. */
const CHURCHES = [
  [-716, -997, 11, 24],
  [-389, -1342, 11, 26],
  [-1303, -736, 14, 28],
  [-411, -1048, 9, 24],
  [-512, -777, 9, 26],
] as const;

/** A dome of blue glazed tile on a drum, over the crossing of its church. */
function dome(builder: Builder, x: number, z: number, radius: number, foot: number): void {
  builder.add('stone', block(radius * 2.5, foot * 0.68, radius * 2.5), x, z, 40);
  builder.add('stone', tower(radius * 1.02, foot * 0.36, 8), x, z, 40, foot * 0.66);
  builder.add('white', tower(radius * 1.12, 0.9, 16), x, z, 0, foot);
  builder.add('dome', new SphereGeometry(radius, 20, 9, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.08, 1), x, z, 0, foot + 0.6);
  builder.add('white', tower(radius * 0.16, radius * 0.36, 8), x, z, 0, foot + radius * 1.05);
  builder.add('dome', tower(radius * 0.2, radius * 0.24, 8, 0.1), x, z, 0, foot + radius * 1.41);
}

/** El Micalet: an octagon as tall as it is round, 51 metres, with a little belfry on its terrace. */
function cathedral(builder: Builder): void {
  const [x, z] = [-784, -902];
  builder.add('stone', tower(8, 51, 8), x, z, 22.5);
  for (const y of [13, 26, 38, 50]) builder.add('stone', tower(8.7, 0.9, 8), x, z, 22.5, y);
  for (let i = 0; i < 8; i++) {
    const turn = (i * Math.PI) / 4;
    builder.add('stone', block(1.7, 53, 1.7), x + Math.cos(turn) * 7.9, z + Math.sin(turn) * 7.9, i * 45);
    // The tall windows of the bell chamber.
    const face = turn + Math.PI / 8;
    builder.add('glass', block(0.5, 8, 2.6), x + Math.cos(face) * 7.3, z + Math.sin(face) * 7.3, i * 45 + 22.5, 40);
  }
  builder.add('stone', crown(7.6, 24, 0.8), x, z, 0, 51);
  builder.add('stone', block(4.6, 8, 4.6), x, z, 45, 51);
  builder.add('stone', tower(2.4, 4.5, 4, 0.4), x, z, 45, 59);
  // The lantern over the crossing.
  builder.add('stone', tower(7.4, 5, 8, 7.4), -725, -952, 22.5, 36);
  builder.add('tile', tower(7.8, 3.4, 8, 0.3), -725, -952, 22.5, 41);
}

/** Torres de Serranos, 1392: two many-sided towers of 33 metres around a gate. Open towards the town. */
function gateOfSerranos(builder: Builder): void {
  const axis = 21;
  for (const [x, z] of [[-831, -1344], [-798, -1336]] as const) {
    builder.add('stone', tower(13.6, 6, 10, 12.2), x, z, axis);
    builder.add('stone', tower(12, 33, 10), x, z, axis);
    // The gallery that sticks out on brackets, two thirds of the way up.
    builder.add('stone', tower(12.2, 2.4, 10, 14), x, z, axis, 20.4);
    builder.add('stone', tower(14, 1.6, 10), x, z, axis, 22.8);
    builder.add('stone', crown(13.2, 26, 1), x, z, axis, 24.4);
    builder.add('stone', crown(11.4, 22, 1.1), x, z, axis, 33);
  }
  builder.add('stone', block(24, 25, 11), -814.5, -1338, axis);
  builder.add('glass', block(6, 9, 11.8), -814.5, -1338, axis);
  builder.add('stone', block(24, 1.4, 12.6), -814.5, -1338, axis, 20);
  for (let i = -4; i <= 4; i++) builder.add('stone', block(0.7, 7, 12), -814.5 + i * 2.2, -1338 + i * 0.84, axis, 12);
  for (let i = -5; i <= 5; i++) builder.add('stone', block(1.1, 1.6, 11), -814.5 + i * 2.05, -1338 + i * 0.79, axis, 25);
}

/** Torres de Quart, 1460: two round towers of 34 metres, still marked by the cannons of 1808. */
function gateOfQuart(builder: Builder): void {
  for (const z of [-961.5, -935.5]) {
    builder.add('ruin', tower(9.6, 5, 22, 8.7), -1499, z);
    builder.add('ruin', tower(8.6, 34, 22), -1499, z);
    builder.add('ruin', tower(8.8, 1.8, 22, 9.8), -1499, z, 0, 22);
    builder.add('ruin', crown(9.3, 20, 0.9), -1499, z, 0, 23.8);
    builder.add('ruin', crown(8.1, 18, 1), -1499, z, 0, 34);
    builder.add('ruin', block(9, 30, 16), -1493, z);
  }
  builder.add('ruin', block(12, 24, 12), -1493, -948.5);
  builder.add('glass', block(12.6, 8, 4.6), -1493, -948.5);
  for (let i = -2; i <= 2; i++) builder.add('ruin', block(12, 1.5, 1.1), -1493, -948.5 + i * 2.4, 0, 24);
}

/** Mercat Central, 1928: iron halls with skylights around a dome of 30 metres. */
function market(builder: Builder): void {
  const [x, z, axis] = [-1072, -700, 53] as const;
  builder.add('roof', gable(98, 26, 9, 16), x, z, axis);
  builder.add('roof', gable(88, 24, 9, 15.4), x, z, axis + 90);
  for (const side of [-1, 1]) {
    builder.add('roof', gable(70, 17, 8.6, 13), x + side * 17, z + side * 13, axis - 90 + (side > 0 ? 0 : 180));
    builder.add('glass', gable(60, 6, 15.4, 18), x, z, axis + (side > 0 ? 0 : 90));
  }
  builder.add('brick', tower(12, 12, 16), x, z, 0, 8);
  builder.add('glass', tower(12.1, 3.4, 16), x, z, 0, 16);
  builder.add('roof', new SphereGeometry(12.2, 24, 9, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.72, 1), x, z, 0, 20);
  builder.add('glass', tower(2.6, 3.2, 10), x, z, 0, 28);
  builder.add('dome', tower(2.9, 2.6, 10, 0.2), x, z, 0, 31.2);
  // Two smaller domes over the corners by the entrance.
  for (const [dx, dz] of [[-31, 24], [22, 32]] as const) {
    builder.add('brick', tower(5, 14, 8), x + dx, z + dz);
    builder.add('dome', new SphereGeometry(5.1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), x + dx, z + dz, 0, 14);
  }
}

/** Estacio del Nord, 1917: the tiled front with its towers, and the iron train shed, 45 metres wide. */
function station(builder: Builder): void {
  const front = 14.7;
  for (const [x, z] of [[-946, 12], [-885, 28]] as const) {
    builder.add('white', block(11, 22, 11), x, z, front);
    builder.add('brick', block(12, 1.4, 12), x, z, front, 19);
    builder.add('white', block(8, 4, 8), x, z, front, 22);
    builder.add('tile', tower(5.6, 3, 4, 0.4), x, z, front + 45, 26);
  }
  builder.add('white', block(13, 20, 6), -917, 19, front);
  builder.add('brick', block(9, 3.4, 6.2), -917, 19, front, 20);
  builder.add('white', tower(2.2, 1.2, 16).rotateX(Math.PI / 2), -917.8, 15.6, front, 16.6);
  builder.add('brick', block(56, 1.6, 4), -915.5, 20.5, front, 16.4);
  const [x, z, along] = [-943.5, 135, 104.8] as const;
  builder.add('roof', vault(186, 45, 24, 9), x, z, along);
  // The skylight along the top, and the ribs that hold it.
  builder.add('glass', gable(180, 9, 23.4, 26), x, z, along);
  for (let i = 0; i <= 18; i++) {
    const step = (i / 18 - 0.5) * 186;
    const turn = (along * Math.PI) / 180;
    builder.add('white', surface(1, 12, (u, v) => [(u - 0.5) * 0.9, 9.4 + Math.sin(Math.PI * v) ** 0.8 * 15.2, (v - 0.5) * 45.4]), x + Math.cos(turn) * step, z + Math.sin(turn) * step, along);
  }
}

/** Mestalla: steep stands around the pitch, up to 40 metres over the street, with ramps at the corners. */
function stadium(builder: Builder): void {
  const at = [711, -822, 11] as const;
  // A rounded rectangle, `v` from the edge of the pitch to the outer wall.
  const ring = (u: number, grow: number, y: number): [number, number, number] => {
    const turn = u * Math.PI * 2;
    const round = (value: number) => Math.sign(value) * Math.abs(value) ** 0.36;
    return [round(Math.cos(turn)) * (37 + 33 * grow), y, round(Math.sin(turn)) * (56 + 40 * grow)];
  };
  const band = (from: [number, number], to: [number, number]) =>
    surface(56, 1, (u, v) => ring(u, from[0] + (to[0] - from[0]) * v, from[1] + (to[1] - from[1]) * v));
  builder.add('seatsWhite', band([0, 1.5], [0.3, 9]), ...at);
  builder.add('concrete', band([0.3, 9], [0.3, 13]), ...at);
  builder.add('seatsOrange', band([0.3, 13], [0.62, 25]), ...at);
  builder.add('concrete', band([0.62, 25], [0.62, 29]), ...at);
  builder.add('seatsWhite', band([0.62, 29], [0.96, 40]), ...at);
  builder.add('concrete', band([0.96, 40], [1, 40]), ...at);
  builder.add('concrete', band([1, 40], [1, 0]), ...at);
  for (const y of [11, 21, 31, 39.4]) builder.add('seatsOrange', band([1.012, y], [1.012, y + 1.4]), ...at);
  // Only the main stand has a roof.
  builder.add('white', block(34, 1.4, 150), at[0] - 52, at[1] - 10, at[2], 44);
  for (let i = -5; i <= 5; i++) builder.add('white', beam(new Vector3(-67, 38, i * 14), new Vector3(-36, 47, i * 14), 0.9), at[0], at[1] , at[2]);
  for (const [x, z] of [[628, -781], [818, -858], [765, -720]] as const) {
    builder.add('concrete', tower(12.5, 34, 20), x, z);
    for (let y = 3; y < 34; y += 5) builder.add('seatsOrange', tower(12.9, 1.2, 20), x, z, 0, y);
  }
  // Grass in the stripes of the mower.
  for (let i = 0; i < 14; i++) builder.add(i % 2 ? 'grassLight' : 'grassDark', block(66, 0.6, 7.3).translate(0, 0, (i - 6.5) * 7.3), ...at);
}

/** Placa de Bous, 1859: four storeys of brick arches, 97 metres across, around a ring of sand. */
function bullring(builder: Builder): void {
  const [x, z] = [-829, 63];
  const band = (from: [number, number], to: [number, number]) =>
    surface(64, 1, (u, v) => {
      const radius = from[0] + (to[0] - from[0]) * v;
      return [Math.cos(u * Math.PI * 2) * radius, from[1] + (to[1] - from[1]) * v, Math.sin(u * Math.PI * 2) * radius];
    });
  builder.add('sand', tower(26, 0.6, 48), x, z);
  builder.add('seatsOrange', band([26, 0.5], [26, 2]), x, z);
  builder.add('concrete', band([28, 2], [41, 11.5]), x, z);
  builder.add('concrete', band([41, 11.5], [41, 14.5]), x, z);
  // A gallery with a tiled roof runs all the way round the top.
  builder.add('tile', band([40, 16.4], [49, 17.8]), x, z);
  builder.add('glass', band([46.6, 0], [46.6, 17]), x, z);
  for (const y of [0, 4.2, 8.4, 12.6, 16.8]) {
    builder.add('white', band([48.5, y], [48.5, y + 0.7]), x, z);
    builder.add('white', band([48.5, y + 0.7], [46.4, y + 0.7]), x, z);
  }
  for (let i = 0; i < 64; i++) {
    const turn = (i / 64) * Math.PI * 2;
    builder.add('brick', block(2.2, 17.4, 2.1), x + Math.cos(turn) * 47.4, z + Math.sin(turn) * 47.4, (i / 64) * 360);
  }
}

/** Oceanografic: two of the thin shells of Felix Candela, eight petals that rest on eight points. */
function oceanografic(builder: Builder): void {
  for (const [x, z, reach, high] of [[1587, 1590, 21, 12.5], [1496, 1554, 20, 11]] as const) {
    const petals = (lift: number) =>
      surface(96, 10, (u, v) => {
        const turn = u * Math.PI * 2;
        const petal = Math.abs(Math.cos(turn * 4));
        const radius = reach * v * (0.86 + 0.2 * petal);
        return [Math.cos(turn) * radius, lift + 6.4 * (1 - v * v) + v * v * high * petal ** 0.8, Math.sin(turn) * radius];
      });
    builder.add('white', petals(0.5), x, z);
    builder.add('glass', tower(reach * 0.78, 5.6, 24), x, z);
  }
}

/** Veles e Vents, 2006: four white decks on top of each other, each hanging out over the one below. */
function velesEVents(builder: Builder): void {
  const at = [3633, 677, VELES_AXIS] as const;
  builder.add('glass', block(38, 24, 32), ...at);
  for (const [y, length, width, along, aside] of [[4.6, 80, 60, 0, 0], [10.4, 66, 66, 5, -3], [16.2, 74, 48, -4, 4], [22.6, 58, 62, 3, -2]] as const) {
    builder.add('white', block(length, 1.5, width).translate(along, 0, aside), ...at, y);
  }
  for (const [x, z] of [[-24, -18], [24, -18], [-24, 18], [24, 18]] as const) builder.add('white', block(3, 23, 3).translate(x, 0, z), ...at);
}
const VELES_AXIS = 21;
