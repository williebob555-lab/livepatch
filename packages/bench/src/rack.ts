/* Where the modules of a synth land. On the rack they stand in rows, on steps of 1 HP, as in a real case: the first module
   makes the grid, and what lands near it falls in with it, beside, above or below. Off the rack they stay where they are
   let go. Either way nothing covers anything. */
import type { Box } from './screens.ts';

interface Point {
  x: number;
  y: number;
}
/** 1 HP, and from one row to the next: a module and the rail below it, where CV for its controls goes in. */
export const HP = 10;
export const ROW = 290;
/** How near a module has to come to fall in with others. */
const NEAR = 80;

/** One of the things that move, or one that stands there: its body first, then the room its plugs need. */
export interface Lump {
  module: boolean;
  boxes: Box[];
}
const KEPT = 'livepatch.rack';
export const onRack = (): boolean => localStorage.getItem(KEPT) !== 'false';
export const setRack = (on: boolean): void => localStorage.setItem(KEPT, String(on));

const apart = (a: Box, b: Box, gap: number) => a.x + a.w + gap <= b.x + 1e-6 || b.x + b.w + gap <= a.x + 1e-6 || a.y + a.h + gap <= b.y + 1e-6 || b.y + b.h + gap <= a.y + 1e-6;
/** Only bodies keep a gap, and two modules none. */
const gapOf = (a: Lump, i: number, b: Lump, k: number, gap: number) => (i || k || (a.module && b.module) ? 0 : gap);

/** Whether all of `mine`, moved by this much, are clear of the others. */
export const clears = (mine: Lump[], others: Lump[], by: Point, gap: number): boolean =>
  mine.every((m) => others.every((o) => m.boxes.every((a, i) => o.boxes.every((b, k) => apart({ ...a, x: a.x + by.x, y: a.y + by.y }, b, gapOf(m, i, o, k, gap))))));

const between = (a: Box, b: Box) => Math.max(a.x - b.x - b.w, b.x - a.x - a.w, a.y - b.y - b.h, b.y - a.y - a.h, 0);

/** The module of `others` whose grid counts for one that is held here. */
function nearest(here: Box, others: Lump[]): Box | null {
  let near: Box | null = null;
  for (const { module, boxes: [b] } of others) if (module && between(here, b!) <= NEAR && (!near || between(here, b!) < between(here, near))) near = b!;
  return near;
}

/** The place on the rack nearest to `want`. The boxes of `mine` are measured from there. Null when all is full. */
export function rackPlace(mine: Lump[], others: Lump[], want: Point, gap: number): Point | null {
  const lead = mine.find((m) => m.module)!.boxes[0]!;
  const here = { ...lead, x: lead.x + want.x, y: lead.y + want.y };
  const near = nearest(here, others);
  // Alone, a module begins a grid of its own.
  const grid = near ?? { x: 0, y: 0 };
  const [stepX, stepY] = [HP, near ? ROW : HP * 2];
  let x0 = grid.x + Math.round((here.x - grid.x) / stepX) * stepX - lead.x;
  const y0 = grid.y + Math.round((here.y - grid.y) / stepY) * stepY - lead.y;
  // Next to another in its row, it leaves no gap as narrow as one step.
  for (const { module, boxes: [b] } of others) {
    if (!module || Math.abs(b!.y - y0 - lead.y) > 0.5) continue;
    for (const x of [b!.x + b!.w - lead.x, b!.x - lead.w - lead.x]) if (Math.abs(x - x0) <= HP && Math.abs(x - want.x) <= HP * 1.5 && clears(mine, others, { x, y: y0 }, gap)) x0 = x;
  }
  if (clears(mine, others, { x: x0, y: y0 }, gap)) return { x: x0, y: y0 };
  const places: [number, Point][] = [];
  const rows = near ? 3 : 40;
  for (let v = -rows; v <= rows; v++) for (let u = -200; u <= 200; u++) {
    const p = { x: x0 + u * stepX, y: y0 + v * stepY };
    places.push([Math.hypot(p.x - want.x, p.y - want.y), p]);
  }
  return places.sort((a, b) => a[0] - b[0]).find(([, p]) => clears(mine, others, p, gap))?.[1] ?? null;
}

/** Where modules go that are held over a row, and how far each of `others` there steps aside for them. */
export interface Gap {
  at: Point;
  /** By the place of a module in `others`. */
  aside: Map<number, number>;
}
/** Opens a row between the two modules that `mine` are held over. The middle of `mine` says between which. `left` is where
    `mine` were taken from: a row that had them closes that hole first, and only grows when it has none. Null when `mine` are
    over no row, or something that is no module is in the way. */
export function openRow(mine: Lump[], others: Lump[], want: Point, gap: number, left: Box[] = []): Gap | null {
  const bodies = mine.map((m) => m.boxes[0]!);
  const lead = bodies[0]!;
  if (mine.some((m, i) => !m.module || Math.abs(bodies[i]!.y - lead.y) > 0.5)) return null;
  const near = nearest({ ...lead, x: lead.x + want.x, y: lead.y + want.y }, others);
  if (!near) return null;
  const y = near.y + Math.round((lead.y + want.y - near.y) / ROW) * ROW;
  const x0 = Math.min(...bodies.map((b) => b.x));
  const wide = Math.max(...bodies.map((b) => b.x + b.w)) - x0;
  const [start, end] = [x0 + want.x, x0 + want.x + wide];
  const row = others.flatMap(({ module, boxes: [b] }, i) => (module && Math.abs(b!.y - y) <= 0.5 ? [{ i, x: b!.x, end: b!.x + b!.w }] : [])).sort((a, b) => a.x - b.x);
  if (!row.some((b) => b.x < end && b.end > start)) return null;
  const middle = (start + end) / 2;
  const before = row.filter((b) => (b.x + b.end) / 2 < middle);
  const after = row.slice(before.length);
  const [low, high] = [before.at(-1)?.end ?? -Infinity, after[0]?.x ?? Infinity];
  // There is room already.
  if (high - low >= wide && before.length && after.length) return null;
  /** The ends of the row as it stood, with what was taken out of it. */
  const stood = [...row, ...left.filter((b) => Math.abs(b.y - y) <= 0.5).map((b) => ({ x: b.x, end: b.x + b.w }))].sort((a, b) => a.x - b.x);
  const reach = (way: 1 | -1): number => {
    let at = way > 0 ? low : high;
    for (const b of way > 0 ? stood : [...stood].sort((a, b) => b.end - a.end)) {
      if (way > 0 ? b.end > at && b.x - at <= wide : b.x < at && at - b.end <= wide) at = way > 0 ? b.end : b.x;
    }
    return at;
  };
  const ways = ([1, -1] as const).flatMap((way) => {
    if (way > 0 ? !before.length : !after.length) return [];
    const x = way > 0 ? low : high - wide;
    let edge = way > 0 ? x + wide : x;
    const aside = new Map<number, number>();
    for (const b of way > 0 ? after : [...before].reverse()) {
      const by = way > 0 ? edge - b.x : edge - b.end;
      if (by * way <= 1e-6) break;
      aside.set(b.i, by);
      edge = way > 0 ? b.end + by : b.x + by;
    }
    const at = { x: x - x0, y: y - lead.y };
    const moved = [...aside].map(([i, by]): Lump => ({ ...others[i]!, boxes: others[i]!.boxes.map((b) => ({ ...b, x: b.x + by })) }));
    const rest = others.filter((_, i) => !aside.has(i));
    if (!clears(mine, [...rest, ...moved], at, gap) || !clears(moved, rest, { x: 0, y: 0 }, gap)) return [];
    const grows = aside.size > 0 && (edge - reach(way)) * way > 1e-6;
    return [{ at, aside, cost: (grows ? (way > 0 ? 1e6 : 2e6) : 0) + [...aside.values()].reduce((sum, by) => sum + Math.abs(by), 0) }];
  });
  return ways.sort((a, b) => a.cost - b.cost)[0] ?? null;
}

/** Right there, or, when something is in the way, touching it at the nearest side. */
export function freePlace(mine: Lump[], others: Lump[], want: Point, gap: number): Point | null {
  if (clears(mine, others, want, gap)) return want;
  const [xs, ys] = [new Set([want.x]), new Set([want.y])];
  for (const m of mine) for (const o of others) m.boxes.forEach((a, i) => o.boxes.forEach((b, k) => {
    const g = gapOf(m, i, o, k, gap);
    xs.add(b.x - g - a.w - a.x).add(b.x + b.w + g - a.x);
    ys.add(b.y - g - a.h - a.y).add(b.y + b.h + g - a.y);
  }));
  const closest = (all: Set<number>, to: number) => [...all].sort((a, b) => Math.abs(a - to) - Math.abs(b - to)).slice(0, 60);
  const places = closest(xs, want.x).flatMap((x) => closest(ys, want.y).map((y): Point => ({ x, y })));
  const far = (p: Point) => Math.hypot(p.x - want.x, p.y - want.y);
  return places.sort((a, b) => far(a) - far(b)).find((p) => clears(mine, others, p, gap)) ?? null;
}
