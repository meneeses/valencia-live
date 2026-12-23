// The railways of the map as a graph, to find how a train really gets from one stop to the next.
// Metrovalencia's own shapes go from station to station in straight lines.
import { readFileSync, readdirSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { DETAIL_ZOOM, project } from '../region-config.mjs';

const CACHE = '.cache/region';
const STEP = 12;
/** Tiles cut the tracks and round the ends: points this close belong together. */
const JOIN = 20;

export function railGraph(kind) {
  const points = [];
  const cells = new Map();
  const key = (x, z) => `${Math.floor(x / JOIN)},${Math.floor(z / JOIN)}`;
  const near = function* (x, z, reach) {
    const n = Math.ceil(reach / JOIN);
    const [cx, cz] = [Math.floor(x / JOIN), Math.floor(z / JOIN)];
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        for (const id of cells.get(`${cx + i},${cz + j}`) ?? []) {
          const distance = Math.hypot(points[id][0] - x, points[id][1] - z);
          if (distance <= reach) yield [id, distance];
        }
      }
    }
  };
  const add = (x, z) => {
    for (const [, distance] of near(x, z, 3)) if (distance < 3) return;
    const k = key(x, z);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(points.length);
    points.push([x, z]);
  };

  for (const file of readdirSync(CACHE).filter((name) => name.startsWith(`${DETAIL_ZOOM}-`))) {
    const [, tx, ty] = file.replace('.pbf', '').split('-').map(Number);
    const layer = new VectorTile(new PbfReader(readFileSync(`${CACHE}/${file}`))).layers.transportation;
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const feature = layer.feature(i);
      if (feature.properties.class !== kind) continue;
      for (const line of feature.loadGeometry()) {
        const metres = line.map(({ x, y }) => {
          const lon = ((tx + x / 4096) / 2 ** DETAIL_ZOOM) * 360 - 180;
          const n = Math.PI * (1 - (2 * (ty + y / 4096)) / 2 ** DETAIL_ZOOM);
          return project(lon, (Math.atan(Math.sinh(n)) * 180) / Math.PI);
        });
        for (let k = 1; k < metres.length; k++) {
          const [[ax, az], [bx, bz]] = [metres[k - 1], metres[k]];
          const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / STEP));
          for (let s = 0; s <= steps; s++) add(ax + ((bx - ax) * s) / steps, az + ((bz - az) * s) / steps);
        }
      }
    }
  }

  /** Shortest way along the rails, or null when they do not connect or make an absurd detour. */
  function route(from, to, detour = 1.6) {
    const straight = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const pick = ([x, z]) => {
      let best = null;
      for (const [id, distance] of near(x, z, 160)) if (!best || distance < best[1]) best = [id, distance];
      return best?.[0];
    };
    const [start, goal] = [pick(from), pick(to)];
    if (start === undefined || goal === undefined) return null;
    const cost = new Map([[start, 0]]);
    const back = new Map();
    const done = new Set();
    const queue = [[0, start]];
    while (queue.length) {
      const [, id] = pop(queue);
      if (id === goal) {
        const path = [id];
        while (back.has(path[0])) path.unshift(back.get(path[0]));
        return path.map((p) => points[p]);
      }
      if (done.has(id)) continue;
      done.add(id);
      const [x, z] = points[id];
      for (const [next, distance] of near(x, z, JOIN)) {
        // Hopping between tracks is possible and a little dear, so that the way stays smooth.
        const total = cost.get(id) + distance + (distance > STEP * 1.2 ? 2 : 0);
        if (total > straight * detour + 900 || total >= (cost.get(next) ?? Infinity)) continue;
        cost.set(next, total);
        back.set(next, id);
        push(queue, [total + Math.hypot(points[next][0] - to[0], points[next][1] - to[1]), next]);
      }
    }
    return null;
  }
  return { points, route };
}

function push(heap, item) {
  heap.push(item);
  for (let i = heap.length - 1; i > 0; ) {
    const parent = (i - 1) >> 1;
    if (heap[parent][0] <= heap[i][0]) break;
    [heap[parent], heap[i]] = [heap[i], heap[parent]];
    i = parent;
  }
}

function pop(heap) {
  const top = heap[0];
  const last = heap.pop();
  if (heap.length) {
    heap[0] = last;
    for (let i = 0; ; ) {
      let least = i;
      for (const child of [i * 2 + 1, i * 2 + 2]) if (child < heap.length && heap[child][0] < heap[least][0]) least = child;
      if (least === i) break;
      [heap[least], heap[i]] = [heap[i], heap[least]];
      i = least;
    }
  }
  return top;
}
