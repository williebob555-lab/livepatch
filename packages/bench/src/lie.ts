/* How cables lie: each as one loose, stiff curve. Of all the curves that leave both plugs straight it takes the one
   that is short and bends the least. A plug may be right-angled when a straight one would force the cable into a tight
   bend. Gear in the way matters only a little, because a cable can pass behind it. */
import { ANGLE, CABLE_WIDTH, inside, PLUG, STACK, TEE, type Line, type Path } from '@livepatch/gear';
import type { End } from './gear.ts';

/** 0 is a straight plug. The others are right-angled: seen along the plug, the cable leaves to the left or the right. */
export type Turn = -1 | 0 | 1;
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its shape in this box, if it does not fill it. */
  outline?: Line;
}
export interface Strand {
  id: string;
  from: End;
  to: End;
  /** The jacks. An end without one is loose, and its plug is straight. */
  a?: string;
  b?: string;
}
export interface Laid {
  path: Path;
  turns: [Turn, Turn];
}
interface Curve {
  cost: number;
  /** How far the cable goes on in the direction of each plug before it gives in. */
  a: number;
  b: number;
}

/** The radius that a cable takes in a turn when nothing else counts, and the least it can take. */
const EASY = 95;
const LEAST = 42;
/** The same for a longer cable, as a share of its way. */
const SPREAD = 0.6;
const REACH = [45, 95, 180, 310, 520];
const COST = { angle: 55, behind: 1.6, free: 90, hit: 2500, loop: 1500, wall: 700 };

/** The metal of a loose plug, beyond the place where it is. */
export const PIN = 60;
/** The line through a plug, from the jack to where the cable begins. */
export function limb(e: End, turn: Turn): Path {
  if (e.tee) return [[e.x, e.y], [e.x + e.dx * TEE.leg * (e.tee.thin ? TEE.thin : 1), e.y + e.dy * TEE.leg * (e.tee.thin ? TEE.thin : 1)]];
  if (e.stack) {
    const along = e.front ? STACK.short : STACK.along;
    const head: Path = [[e.x, e.y], [e.x + e.dx * along, e.y + e.dy * along]];
    return e.front ? head : [[e.stack.root.x, e.stack.root.y], ...head];
  }
  if (e.front) return [[e.x, e.y]];
  if (!turn) return [[e.x, e.y], [e.x + e.dx * PLUG, e.y + e.dy * PLUG]];
  const x = e.x + e.dx * ANGLE.out;
  const y = e.y + e.dy * ANGLE.out;
  return [[e.x, e.y], [x, y], [x + e.dy * turn * ANGLE.along, y - e.dx * turn * ANGLE.along]];
}
/** Nothing to choose: such a plug can't be a right-angled one. */
const fixed = (e: End) => !!(e.front || e.stack || e.tee);
/** Where the cable comes out of its plug, and which way. It begins a little inside. */
function exit(e: End, turn: Turn): End {
  const line = limb(e, turn);
  const [x, y] = line[line.length - 1]!;
  const [dx, dy] = turn ? [e.dy * turn, -e.dx * turn] : [e.dx, e.dy];
  return e.front && !e.stack ? e : { x: x - dx * 4, y: y - dy * 4, dx, dy };
}
function curve(p: End, q: End, a: number, b: number, n: number): Path {
  const long = Math.hypot(q.x - p.x, q.y - p.y);
  // No cable lies dead straight: it gives a little, towards the lower edge, and a long one more than a short one.
  const slack = long ? (Math.min(110, (long * long) / (long + 250) * 0.18) * Math.abs(q.x - p.x)) / long : 0;
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const u = 1 - t;
    const [c0, c1, c2, c3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    return [
      c0 * p.x + c1 * (p.x + p.dx * a) + c2 * (q.x + q.dx * b) + c3 * q.x,
      c0 * p.y + c1 * (p.y + p.dy * a) + c2 * (q.y + q.dy * b) + c3 * q.y + slack * Math.sin(Math.PI * t) ** 2,
    ];
  });
}
const inBox = (b: Box, x: number, y: number, more = 0) => x > b.x - more && x < b.x + b.w + more && y > b.y - more && y < b.y + b.h + more && (!b.outline || inside(b.outline, x - b.x, y - b.y));

function price(path: Path, boxes: Box[], easy: number): number {
  let cost = 0;
  let before = 0;
  let turned = 0;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1]!;
    const [bx, by] = path[i]!;
    const l = Math.hypot(bx - ax, by - ay) || 0.01;
    cost += l;
    for (const box of boxes) {
      if (!inBox(box, (ax + bx) / 2, (ay + by) / 2, CABLE_WIDTH)) continue;
      cost += l * COST.behind;
      break;
    }
    if (i > 1) {
      const [ox, oy] = path[i - 2]!;
      const turn = Math.abs(Math.atan2((ax - ox) * (by - ay) - (ay - oy) * (bx - ax), (ax - ox) * (bx - ax) + (ay - oy) * (by - ay)));
      const mid = (l + before) / 2;
      turned += turn;
      cost += (easy * easy * turn * turn) / mid;
      const tight = (LEAST * turn) / mid - 1;
      if (tight > 0) cost += mid * tight * (24 + 24 * tight);
    }
    before = l;
  }
  // Once around, and a little more, is enough for any two plugs. Beyond that it is a loop.
  return cost + Math.max(0, turned - Math.PI * 1.15) * COST.loop;
}
function best(p: End, q: End, boxes: Box[]): Curve {
  const near = boxes.filter((b) => b.x < Math.max(p.x, q.x) + 300 && b.x + b.w > Math.min(p.x, q.x) - 300 && b.y < Math.max(p.y, q.y) + 300 && b.y + b.h > Math.min(p.y, q.y) - 300);
  const most = Math.max(200, Math.hypot(p.x - q.x, p.y - q.y) * 1.2);
  const pieces = Math.min(64, Math.max(22, Math.round(most / 22)));
  // The longer the way, the wider the bend: a bend of the same radius everywhere would leave a long cable straight
  // in the middle and bent only at its ends.
  const easy = Math.max(EASY, Math.hypot(p.x - q.x, p.y - q.y) * SPREAD);
  const ask = (a: number, b: number): Curve => ({ a, b, cost: price(curve(p, q, a, b, pieces), near, easy) });
  let found: Curve = { a: 95, b: 95, cost: Infinity };
  for (const a of REACH) {
    for (const b of REACH) {
      if (a > most || b > most) continue;
      const c = ask(a, b);
      if (c.cost < found.cost) found = c;
    }
  }
  // Closer and closer to the best one, so that it moves smoothly while a hand moves the gear.
  for (let step = 1.3; step > 1.02; step = Math.sqrt(step)) {
    for (const [fa, fb] of [[step, 1], [1 / step, 1], [1, step], [1, 1 / step], [step, step], [1 / step, 1 / step]] as const) {
      const c = ask(Math.max(25, found.a * fa), Math.max(25, found.b * fb));
      if (c.cost < found.cost) found = c;
    }
  }
  return found;
}
const apart = (p: Path, q: Path) => {
  let least = Infinity;
  for (const [ax, ay] of dots(p)) for (const [bx, by] of dots(q)) least = Math.min(least, Math.hypot(ax - bx, ay - by));
  return least;
};
/** The body of a plug as a row of dots, without the end in the jack. */
function dots(line: Path): Path {
  const out: Path = [];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 16);
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** Lays cables, and remembers which plugs it chose, so that they do not turn to and fro. */
export class Lay {
  private readonly turns = new Map<string, Turn>();
  private last = new Map<string, Laid>();

  /** `jacks` are all there are, also free ones. `all` are the cables, and only those in `which` are laid anew. */
  lay(boxes: Box[], jacks: Map<string, End>, all: Strand[], which: Set<string>, held: boolean): Map<string, Laid> {
    const known = new Map<string, Curve>();
    const at = new Map<string, Strand[]>();
    for (const s of all) for (const jack of [s.a, s.b]) if (jack) at.set(jack, [...(at.get(jack) ?? []), s]);
    for (const jack of this.turns.keys()) if (!at.has(jack)) this.turns.delete(jack);
    for (const s of all) for (const [jack, e] of [[s.a, s.from], [s.b, s.to]] as const) if (jack && (e.stack || e.tee)) this.turns.set(jack, 0);
    const turn = (jack?: string): Turn => (jack ? (this.turns.get(jack) ?? 0) : 0);

    const line = (s: Strand, a: Turn, b: Turn): Curve => {
      const key = `${s.id} ${a} ${b}`;
      let c = known.get(key);
      if (!c) known.set(key, (c = best(exit(s.from, a), exit(s.to, b), s.from.front || s.to.front ? [] : boxes)));
      return c;
    };
    const stands = new Map<string, number>();
    /** What it costs that a plug stands here, whatever its cable does. */
    const stand = (jack: string, e: End, t: Turn): number => {
      if (fixed(e)) return 0;
      const key = `${jack} ${t}`;
      let cost = stands.get(key);
      if (cost !== undefined) return cost;
      cost = t ? COST.angle : 0;
      const mine = dots(limb(e, t));
      for (const [x, y] of mine) if (boxes.some((b) => inBox(b, x, y, x === e.x || y === e.y ? 0 : 6))) cost += COST.hit;
      // Right before a wall the cable of a straight plug has no room to turn.
      const [fx, fy] = [e.x + e.dx * (PLUG + 60), e.y + e.dy * (PLUG + 60)];
      if (!t && boxes.some((b) => inBox(b, fx, fy))) cost += COST.wall;
      if (t) for (const [other, q] of jacks) if (other !== jack && !q.front && !at.has(other) && mine.some(([x, y]) => Math.hypot(x - q.x - q.dx * 14, y - q.y - q.dy * 14) < 26)) cost += COST.free;
      stands.set(key, cost);
      return cost;
    };
    const clash = (jack: string, mine: Path): number => {
      let cost = 0;
      if (mine.length < 2) return 0;
      for (const other of at.keys()) {
        const q = jacks.get(other);
        if (other !== jack && q && !q.front && Math.hypot(q.x - mine[0]![0], q.y - mine[0]![1]) < 230 && apart(mine, limb(q, turn(other))) < 28) cost += COST.hit;
      }
      return cost;
    };
    /** Everything that changes when the plugs of this cable become these. */
    const total = (s: Strand, a: Turn, b: Turn): number => {
      let cost = line(s, a, b).cost;
      const old: [Turn, Turn] = [turn(s.a), turn(s.b)];
      if (s.a) this.turns.set(s.a, a);
      if (s.b) this.turns.set(s.b, b);
      for (const [jack, e, t] of [[s.a, s.from, a], [s.b, s.to, b]] as const) {
        if (!jack) continue;
        cost += stand(jack, e, t) + clash(jack, limb(e, t));
        for (const other of at.get(jack)!) if (other !== s) cost += line(other, turn(other.a), turn(other.b)).cost;
      }
      if (s.a) this.turns.set(s.a, old[0]);
      if (s.b) this.turns.set(s.b, old[1]);
      return cost;
    };
    const mine = all.filter((s) => which.has(s.id));
    for (let pass = 0; pass < 3; pass++) {
      let still = true;
      for (const s of mine) {
        const fresh = pass === 0 && !((!s.a || this.turns.has(s.a)) && (!s.b || this.turns.has(s.b)));
        const now: [Turn, Turn] = [turn(s.a), turn(s.b)];
        // Only a clearly better plug is worth turning one that is there already.
        let least = total(s, ...now) * (fresh ? 1 : held ? 0.7 : 0.86) - (fresh ? 0 : held ? 60 : 30);
        let choice = now;
        for (const a of s.a && !fixed(s.from) ? ([0, -1, 1] as const) : ([0] as const)) {
          for (const b of s.b && !fixed(s.to) ? ([0, -1, 1] as const) : ([0] as const)) {
            if (a === now[0] && b === now[1]) continue;
            const cost = total(s, a, b);
            if (cost < least) [least, choice] = [cost, [a, b]];
          }
        }
        if (choice !== now) still = false;
        if (s.a) this.turns.set(s.a, choice[0]);
        if (s.b) this.turns.set(s.b, choice[1]);
      }
      if (still) break;
    }
    // A plug that turned takes all its cables along.
    this.last = new Map(
      all.map((s) => {
        const t: [Turn, Turn] = [turn(s.a), turn(s.b)];
        const old = this.last.get(s.id);
        if (old && !which.has(s.id) && old.turns[0] === t[0] && old.turns[1] === t[1]) return [s.id, old];
        const c = line(s, ...t);
        return [s.id, { path: curve(exit(s.from, t[0]), exit(s.to, t[1]), c.a, c.b, 56), turns: t }];
      }),
    );
    return this.last;
  }
  turn(jack: string): Turn {
    return this.turns.get(jack) ?? 0;
  }
}
