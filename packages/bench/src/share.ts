/* Several cables at one jack, as they are seen: plugs that stand on each other, and a Y where a cable leaves another one or
   joins it. To the core there are only cables from jack to jack. */
import type { Path } from '@livepatch/gear';
import type { Cable } from '@livepatch/protocol';

/** A place on another cable, from 0 at its output to 1 at its input. */
export interface Tap {
  of: string;
  at: number;
}
/** What an end of a cable hangs on. In the cable's `look`. */
export interface Taps {
  from?: Tap | undefined;
  to?: Tap | undefined;
}
export const tapsOf = (c: Cable | undefined) => (c?.look as { taps?: Taps } | null | undefined)?.taps;

/** The place at a share of a path, and the way it goes there. */
export function place(path: Path, share: number): { x: number; y: number; dx: number; dy: number } {
  const long = path.slice(1).map(([x, y], i) => Math.hypot(x - path[i]![0], y - path[i]![1]));
  let left = share * long.reduce((a, b) => a + b, 0);
  let i = 0;
  while (i < long.length - 1 && left > long[i]!) left -= long[i++]!;
  const a = path[i]!;
  const b = path[i + 1] ?? a;
  const l = long[i] || 1;
  const [dx, dy] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  return { x: a[0] + dx * left, y: a[1] + dy * left, dx, dy };
}
/** Units of cable that a Y needs to each side. */
const ROOM = 46;
/** The place for a Y on this path that is nearest to `p`, with room beside its ends and `others`. */
export function besides(path: Path, p: { x: number; y: number }, others: number[], side: 'from' | 'to'): number {
  const long = path.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - path[i]![0], y - path[i]![1]), 0) || 1;
  const room = Math.min(0.4, ROOM / long);
  let best = side === 'from' ? 0.4 : 0.6;
  let least = Infinity;
  for (let k = 0; k <= 60; k++) {
    const at = room + ((1 - 2 * room) * k) / 60;
    const q = place(path, at);
    const d = Math.hypot(q.x - p.x, q.y - p.y) + (others.some((o) => Math.abs(o - at) * long < ROOM) ? 1e4 : 0);
    if (d < least) [best, least] = [at, d];
  }
  return Math.round(best * 1000) / 1000;
}
const turned = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Spreads the ways of cables that leave one place, so that none covers another. They keep their order and stay as near as
    can be to where they go. `out` is the way out of a jack in the side of a block: none goes back over the block. */
export function fan(ways: number[], out: number | null): number[] {
  const middle = out ?? Math.PI / 2;
  const most = out === null ? Math.PI : 1.2;
  const gap = Math.min(out === null ? 0.75 : 0.62, (2 * most) / ways.length);
  const list = ways.map((a, i) => ({ i, a: Math.max(-most, Math.min(most, turned(a - middle))) })).sort((p, q) => p.a - q.a || p.i - q.i);
  const want = list.map((q) => q.a);
  for (let k = 1; k < list.length; k++) list[k]!.a = Math.max(list[k]!.a, list[k - 1]!.a + gap);
  const late = list.reduce((sum, q, k) => sum + q.a - want[k]!, 0) / list.length;
  const [first, last] = [list[0]!.a - late, list[list.length - 1]!.a - late];
  const back = late + Math.max(0, last - most) + Math.min(0, first + most);
  const result: number[] = [];
  for (const { i, a } of list) result[i] = middle + a - back;
  return result;
}
/** What is left of a path without some gaps, each at a share of it and as wide to both sides. */
export function without(path: Path, gaps: [at: number, wide: number][]): Path[] {
  if (!gaps.length) return [path];
  const far = [0];
  for (let i = 1; i < path.length; i++) far.push(far[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]));
  const long = far[far.length - 1] || 1;
  const out: Path[] = [];
  let from = 0;
  const cut = (to: number) => {
    if (to - from > 1) {
      const ends = [from, to].map((d): [number, number] => { const p = place(path, d / long); return [p.x, p.y]; });
      out.push([ends[0]!, ...path.filter((_, i) => far[i]! > from + 0.5 && far[i]! < to - 0.5), ends[1]!]);
    }
  };
  for (const [at, wide] of [...gaps].sort((a, b) => a[0] - b[0])) {
    cut(at * long - wide);
    from = Math.max(from, at * long + wide);
  }
  cut(long);
  return out;
}
