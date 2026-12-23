// Polygon arithmetic for the build scripts. Clipper works with integers: 1/32 of a metre here,
// which keeps offsets of about a metre precise.
import ClipperLib from 'clipper-lib';

const { Clipper, ClipperOffset, Paths, PolyTree, PolyType, ClipType, PolyFillType, JoinType, EndType } = ClipperLib;

export const CLIP_SCALE = 32;

export const boxPath = (minX, minZ, maxX, maxZ) =>
  [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]].map(([x, z]) => ({ X: Math.round(x * CLIP_SCALE), Y: Math.round(z * CLIP_SCALE) }));

export function clipTo(paths, box, fill = PolyFillType.pftEvenOdd) {
  if (paths.length === 0) return [];
  const clipper = new Clipper();
  clipper.AddPaths(paths, PolyType.ptSubject, true);
  clipper.AddPath(box, PolyType.ptClip, true);
  const out = new Paths();
  clipper.Execute(ClipType.ctIntersection, out, fill, PolyFillType.pftNonZero);
  return out;
}

export function clipLines(lines, box) {
  const clipper = new Clipper();
  clipper.AddPaths(lines, PolyType.ptSubject, false);
  clipper.AddPath(box, PolyType.ptClip, true);
  const tree = new PolyTree();
  clipper.Execute(ClipType.ctIntersection, tree, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return Clipper.OpenPathsFromPolyTree(tree);
}

export function subtract(paths, holes) {
  const clipper = new Clipper();
  clipper.AddPaths(paths, PolyType.ptSubject, true);
  clipper.AddPaths(holes, PolyType.ptClip, true);
  const out = new Paths();
  clipper.Execute(ClipType.ctDifference, out, PolyFillType.pftEvenOdd, PolyFillType.pftNonZero);
  return out;
}

export function offset(paths, metres, join = JoinType.jtMiter) {
  const co = new ClipperOffset(2, 0.25 * CLIP_SCALE);
  co.AddPaths(paths, join, EndType.etClosedPolygon);
  const out = new Paths();
  co.Execute(out, metres * CLIP_SCALE);
  return out;
}

export function union(paths) {
  const clipper = new Clipper();
  clipper.AddPaths(paths, PolyType.ptSubject, true);
  const out = new Paths();
  clipper.Execute(ClipType.ctUnion, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return out;
}

export function simplifyLine(points, tolerance) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  const length = Math.hypot(b.X - a.X, b.Y - a.Y);
  let worst = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const d = length
      ? Math.abs((b.X - a.X) * (a.Y - p.Y) - (a.X - p.X) * (b.Y - a.Y)) / length
      : Math.hypot(p.X - a.X, p.Y - a.Y);
    if (d > worst) [worst, index] = [d, i];
  }
  if (worst <= tolerance * CLIP_SCALE) return [a, b];
  return [
    ...simplifyLine(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplifyLine(points.slice(index), tolerance),
  ];
}

export function simplifyRing(ring, tolerance) {
  let far = 0;
  let index = 0;
  ring.forEach((p, i) => {
    const d = Math.hypot(p.X - ring[0].X, p.Y - ring[0].Y);
    if (d > far) [far, index] = [d, i];
  });
  const closed = [...ring, ring[0]];
  return [
    ...simplifyLine(closed.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplifyLine(closed.slice(index), tolerance).slice(0, -1),
  ];
}

export const areaOf = (ring) => Clipper.Area(ring) / CLIP_SCALE ** 2;

/** Groups rings into [outer, ...holes] polygons, simplified, dropping specks. */
export function toPolygons(paths, { tolerance, minArea, minHole }) {
  if (paths.length === 0) return [];
  const clipper = new Clipper();
  clipper.AddPaths(paths, PolyType.ptSubject, true);
  const tree = new PolyTree();
  clipper.Execute(ClipType.ctUnion, tree, PolyFillType.pftEvenOdd, PolyFillType.pftEvenOdd);
  const polygons = [];
  const visit = (node) => {
    for (const child of node.Childs()) {
      if (!child.IsHole()) {
        const outer = child.Contour();
        if (Math.abs(areaOf(outer)) >= minArea) {
          const holes = child
            .Childs()
            .map((hole) => hole.Contour())
            .filter((hole) => Math.abs(areaOf(hole)) >= minHole);
          const rings = [outer, ...holes].map((ring) => simplifyRing(ring, tolerance)).filter((ring) => ring.length >= 3);
          if (rings.length) polygons.push(rings);
        }
      }
      visit(child);
    }
  };
  visit(tree);
  return polygons;
}

export const centreOf = (ring) => [
  ring.reduce((sum, p) => sum + p.X, 0) / ring.length / CLIP_SCALE,
  ring.reduce((sum, p) => sum + p.Y, 0) / ring.length / CLIP_SCALE,
];

/** The tightest rectangle around a ring that is parallel to one of its sides. */
export function rectangleAround(ring) {
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const length = Math.hypot(b.X - a.X, b.Y - a.Y);
    if (length < CLIP_SCALE) continue;
    const [ux, uz] = [(b.X - a.X) / length, (b.Y - a.Y) / length];
    let [minU, maxU, minV, maxV] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of ring) {
      const u = p.X * ux + p.Y * uz;
      const v = -p.X * uz + p.Y * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) {
      const corner = (u, v) => ({ X: Math.round(u * ux - v * uz), Y: Math.round(u * uz + v * ux) });
      best = {
        area,
        width: (maxU - minU) / CLIP_SCALE,
        depth: (maxV - minV) / CLIP_SCALE,
        corners: [corner(minU, minV), corner(maxU, minV), corner(maxU, maxV), corner(minU, maxV)],
      };
    }
  }
  return best && { ...best, area: best.area / CLIP_SCALE ** 2 };
}
