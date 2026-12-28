import type { Path } from '@livepatch/gear';

/* How a cable moves. Its ends are where their plugs are, in the same picture. The rest follows a little later, and slows
   down on the way without ever passing where it wants to lie: there is no spring, so nothing can bounce. What lags is
   one single bump over the whole length, the one that an evenly stiff cable makes when it is held straight at both
   ends. So no part of it is ever stiffer than another. Once it lies still it costs nothing. */
const PLACES = 160;
const RATE = 13;
const STILL = 0.35;
/** The most that a cable stays behind, as a share of its length. */
const MOST = 0.12;
const BUMP = Float32Array.from({ length: PLACES }, (_, i) => Math.sin((Math.PI * i) / (PLACES - 1)) ** 2);
interface Cable {
  path: Path;
  even: Float32Array;
  /** How far its middle still has to go. */
  x: number;
  y: number;
}

export class Calm {
  private readonly all = new Map<string, Cable>();
  awake = false;

  keep(ids: Set<string>): void {
    for (const id of this.all.keys()) if (!ids.has(id)) this.all.delete(id);
  }
  /** Tells a cable where to lie. A new one is there at once. */
  aim(id: string, path: Path): void {
    const c = this.all.get(id);
    if (c?.path === path) return;
    const next = even(path);
    if (!c) {
      this.all.set(id, { path, even: next, x: 0, y: 0 });
      return;
    }
    const mid = PLACES & ~1;
    const x = c.x + c.even[mid]! - next[mid]!;
    const y = c.y + c.even[mid + 1]! - next[mid + 1]!;
    const far = Math.hypot(x, y);
    let long = 0;
    for (let i = 1; i < path.length; i++) long += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]);
    const less = Math.min(1, (MOST * long) / (far || 1));
    Object.assign(c, { path, even: next, x: x * less, y: y * less });
    this.awake ||= far >= STILL;
  }
  step(seconds: number): void {
    const less = Math.exp(-RATE * seconds);
    this.awake = false;
    for (const c of this.all.values()) {
      c.x *= less;
      c.y *= less;
      if (Math.hypot(c.x, c.y) < STILL) c.x = c.y = 0;
      else this.awake = true;
    }
  }
  shape(id: string): Path {
    const c = this.all.get(id);
    if (!c || (!c.x && !c.y)) return c?.path ?? [];
    return Array.from({ length: PLACES }, (_, i) => [c.even[i * 2]! + c.x * BUMP[i]!, c.even[i * 2 + 1]! + c.y * BUMP[i]!]);
  }
}
/** The same path in places at equal distances. */
function even(path: Path): Float32Array {
  const out = new Float32Array(PLACES * 2);
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]));
  const all = at[at.length - 1] || 1;
  for (let n = 0, i = 1; n < PLACES; n++) {
    const d = (all * n) / (PLACES - 1);
    while (i < path.length - 1 && at[i]! < d) i++;
    const [a, b] = [path[i - 1]!, path[i] ?? path[i - 1]!];
    const t = Math.max(0, Math.min(1, (d - at[i - 1]!) / ((at[i] ?? 0) - at[i - 1]! || 1)));
    out[n * 2] = a[0] + (b[0] - a[0]) * t;
    out[n * 2 + 1] = a[1] + (b[1] - a[1]) * t;
  }
  return out;
}
