/* Any drawn outline as the shape of a piece of gear. An outline is the same list of points as in the first LivePatch:
   x and y from 0 to 1 in the gear's box, y down, and `c` for a point that the line rounds instead of turning a corner. */
export interface ShapePoint {
  x: number;
  y: number;
  c?: boolean;
}
export type Line = [number, number][];
/** Left, top, right, bottom. */
export type Area = [number, number, number, number];

const p = (list: string): ShapePoint[] =>
  list.split(' ').map((one) => {
    const [x, y] = one.replace('c', '').split(',').map(Number) as [number, number];
    return one.endsWith('c') ? { x, y, c: true } : { x, y };
  });
const T = 0.2929;
export const SHAPES: { name: string; points: ShapePoint[] | null }[] = [
  { name: 'Standard', points: null },
  { name: 'Cut corners', points: p('0.12,0 0.88,0 1,0.1 1,0.9 0.88,1 0.12,1 0,0.9 0,0.1') },
  { name: 'Hexagon', points: p('0.2,0 0.8,0 1,0.5 0.8,1 0.2,1 0,0.5') },
  { name: 'Wedge', points: p('0.14,0 0.86,0 1,1 0,1') },
  { name: 'Shield', points: p('0,0.06 0.5,0 1,0.06 1,0.62c 0.5,1 0,0.62c') },
  { name: 'House', points: p('0.5,0 1,0.24 1,1 0,1 0,0.24') },
  { name: 'Arrow', points: p('0,0 0.76,0 1,0.5 0.76,1 0,1 0.12,0.5') },
  { name: 'Ticket', points: p('0,0 0.38,0 0.44,0.07 0.56,0.07 0.62,0 1,0 1,1 0.62,1 0.56,0.93 0.44,0.93 0.38,1 0,1') },
  { name: 'Step', points: p('0,0 0.6,0 0.68,0.12 1,0.12 1,1 0.4,1 0.32,0.88 0,0.88') },
  { name: 'Waist', points: p('0,0 1,0 0.92,0.3c 0.92,0.7c 1,1 0,1 0.08,0.7c 0.08,0.3c') },
  { name: 'Round', points: p(`${T},0c ${1 - T},0c 1,${T}c 1,${1 - T}c ${1 - T},1c ${T},1c 0,${1 - T}c 0,${T}c`) },
  { name: 'Drop', points: p('0,0 0.6,0c 1,0c 1,0.4c 1,0.6c 1,1c 0.6,1c 0.4,1c 0,1c 0,0.6c') },
];

/** The outline as a closed line of points in a box of this size. */
export function trace(points: ShapePoint[], w: number, h: number): Line {
  const q = points.map((a) => ({ x: a.x * w, y: a.y * h, c: a.c }));
  const n = q.length;
  const out: Line = [];
  q.forEach((a, i) => {
    if (!a.c) {
      out.push([a.x, a.y]);
      return;
    }
    const before = q[(i + n - 1) % n]!;
    const after = q[(i + 1) % n]!;
    const from = [(before.x + a.x) / 2, (before.y + a.y) / 2] as const;
    const to = [(after.x + a.x) / 2, (after.y + a.y) / 2] as const;
    for (let k = 0; k <= 14; k++) {
      const t = k / 14;
      const u = 1 - t;
      out.push([u * u * from[0] + 2 * u * t * a.x + t * t * to[0], u * u * from[1] + 2 * u * t * a.y + t * t * to[1]]);
    }
  });
  return out.filter((a, i) => {
    const b = out[(i + 1) % out.length]!;
    return Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.05;
  });
}
export function inside(line: Line, x: number, y: number): boolean {
  let is = false;
  for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
    const [ax, ay] = line[i]!;
    const [bx, by] = line[j]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) is = !is;
  }
  return is;
}
/** Is the whole area inside? */
export function holds(line: Line, [x0, y0, x1, y1]: Area): boolean {
  if (line.some(([x, y]) => x > x0 && x < x1 && y > y0 && y < y1)) return false;
  for (let k = 0; k <= 12; k++) {
    const x = x0 + ((x1 - x0) * k) / 12;
    const y = y0 + ((y1 - y0) * k) / 12;
    if (!inside(line, x, y0) || !inside(line, x, y1) || !inside(line, x0, y) || !inside(line, x1, y)) return false;
  }
  return true;
}
/** Where the edge lies on one side, over a band as wide as a jack: its outermost and its innermost place. */
export function edge(line: Line, at: number, dx: number, dy: number, half: number): { out: number; in: number } {
  const side = dx + dy;
  let [far, near] = [-Infinity, Infinity];
  for (let k = -4; k <= 4; k++) {
    const level = at + (half * k) / 4 + 0.013;
    let most = -Infinity;
    line.forEach((a, i) => {
      const b = line[(i + 1) % line.length]!;
      const [a0, a1, b0, b1] = dx ? [a[1], a[0], b[1], b[0]] : [a[0], a[1], b[0], b[1]];
      if (a0 > level === b0 > level) return;
      most = Math.max(most, (a1 + ((b1 - a1) * (level - a0)) / (b0 - a0)) * side);
    });
    if (most === -Infinity) continue;
    far = Math.max(far, most);
    near = Math.min(near, most);
  }
  return { out: far * side, in: near * side };
}
/** Points anywhere, fitted into the box from 0 to 1. */
export function fitPoints(points: ShapePoint[]): ShapePoint[] {
  const xs = points.map((q) => q.x);
  const ys = points.map((q) => q.y);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const w = Math.max(...xs) - x0;
  const h = Math.max(...ys) - y0;
  if (w < 0.02 || h < 0.02) return points;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return points.map((q) => ({ x: round((q.x - x0) / w), y: round((q.y - y0) / h), ...(q.c ? { c: true } : {}) }));
}
/** A line drawn by hand, with only the points that matter. */
export function simplify(line: Line, off: number): Line {
  if (line.length < 3) return line;
  const a = line[0]!;
  const b = line[line.length - 1]!;
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let [most, at] = [-1, 0];
  line.forEach((q, i) => {
    const d = l < 1e-6 ? Math.hypot(q[0] - a[0], q[1] - a[1]) : Math.abs((b[0] - a[0]) * (a[1] - q[1]) - (a[0] - q[0]) * (b[1] - a[1])) / l;
    if (d > most) [most, at] = [d, i];
  });
  if (most <= off) return [a, b];
  return [...simplify(line.slice(0, at + 1), off).slice(0, -1), ...simplify(line.slice(at), off)];
}
