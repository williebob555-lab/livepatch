import type { Path } from '@livepatch/gear';

/* How a cable moves. It always knows where it wants to lie. When that changes, it goes there from where it is and slows
   down on the way, without ever passing it: there is no spring, so nothing can bounce. Its ends have no freedom at all:
   they are where their plugs are, in the same picture. Once it lies still it costs nothing. */
const PLACES = 160;
const RATE = 13;
const STILL = 0.35;
const ease = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};
/** How free each place along the cable is: not at all at the plugs. */
const FREE = Float32Array.from({ length: PLACES }, (_, i) => ease(i / (PLACES - 1) / 0.28) * ease((1 - i / (PLACES - 1)) / 0.28));

export class Calm {
  private readonly all = new Map<string, { path: Path; even: Float32Array; off: Float32Array | null }>();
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
      this.all.set(id, { path, even: next, off: null });
      return;
    }
    const off = c.off ?? new Float32Array(PLACES * 2);
    let most = 0;
    for (let i = 0; i < off.length; i++) {
      off[i]! += c.even[i]! - next[i]!;
      most = Math.max(most, Math.abs(off[i]!));
    }
    Object.assign(c, { path, even: next, off: most < STILL ? null : off });
    if (c.off) this.awake = true;
  }
  step(seconds: number): void {
    const less = Math.exp(-RATE * seconds);
    this.awake = false;
    for (const c of this.all.values()) {
      if (!c.off) continue;
      let most = 0;
      for (let i = 0; i < c.off.length; i++) {
        c.off[i]! *= less;
        most = Math.max(most, Math.abs(c.off[i]!) * FREE[i >> 1]!);
      }
      if (most < STILL) c.off = null;
      else this.awake = true;
    }
  }
  shape(id: string): Path {
    const c = this.all.get(id);
    if (!c?.off) return c?.path ?? [];
    const { off } = c;
    return Array.from({ length: PLACES }, (_, i) => [c.even[i * 2]! + off[i * 2]! * FREE[i]!, c.even[i * 2 + 1]! + off[i * 2 + 1]! * FREE[i]!]);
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
