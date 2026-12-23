// The binary format of the model: [uint32 header length][JSON header][varint stream], gzipped.
// Coordinates are half metres, delta-encoded, so most vertices take two bytes before gzip.
import { gzipSync } from 'node:zlib';
import { CLIP_SCALE } from './clip.mjs';

export const UNITS_PER_METRE = 2;

export function createPacker() {
  const bytes = [];
  let last = { x: 0, z: 0 };
  const varint = (value) => {
    let v = value;
    while (v > 127) {
      bytes.push((v & 127) | 128);
      v >>>= 7;
    }
    bytes.push(v);
  };
  const signed = (value) => varint(value < 0 ? -value * 2 - 1 : value * 2);
  const units = (clip) => Math.round((clip / CLIP_SCALE) * UNITS_PER_METRE);
  const point = (x, z) => {
    signed(x - last.x);
    signed(z - last.z);
    last = { x, z };
  };
  const ring = (points) => {
    varint(points.length);
    for (const p of points) point(units(p.X), units(p.Y));
  };
  return {
    /** Each item: { polygon, fields }. The fields are small whole numbers written before it. */
    polygons(list) {
      last = { x: 0, z: 0 };
      varint(list.length);
      for (const { polygon, fields = [] } of list) {
        fields.forEach(varint);
        varint(polygon.length);
        polygon.forEach(ring);
      }
    },
    lines(list) {
      last = { x: 0, z: 0 };
      varint(list.length);
      for (const { kind, line } of list) {
        varint(kind);
        ring(line);
      }
    },
    points(list) {
      last = { x: 0, z: 0 };
      varint(list.length);
      for (const { kind, x, z } of list) {
        varint(kind);
        point(Math.round(x * UNITS_PER_METRE), Math.round(z * UNITS_PER_METRE));
      }
    },
    /** Heights on a grid, whole metres, row by row. */
    grid(values) {
      varint(values.length);
      let before = 0;
      for (const value of values) {
        signed(value - before);
        before = value;
      }
    },
    finish(header) {
      const text = Buffer.from(JSON.stringify(header));
      const size = Buffer.alloc(4);
      size.writeUInt32LE(text.length);
      return gzipSync(Buffer.concat([size, text, Buffer.from(bytes)]), { level: 9 });
    },
  };
}
