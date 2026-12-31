/* What the screens of effects show. All are the same kind of picture: a thin line for the sound as it comes in, a strong
   one for what the effect makes of it, and between the two, filled, what it changes. Only a dot moves, where the sound is
   right now. The sums are those of the core's effects (crates/lp-core/src/blocks), so a change there belongs here too.
   A new effect gets a screen with one more entry in `SCREENS`. */
import { rgb, type Mark, type Rgb } from '@livepatch/gear';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The value of a parameter as it is set. */
export type Read = (param: string) => number;
export interface Screen {
  marks: Mark[];
  /** Lettering at the edge of the picture, and how far along. */
  scale: { text: string; at: number }[];
  /** Where the dot is for a level going in, in decibels, and what the core reads from the effect. It is NaN while the
      effect rests. Both are from 0 to 1, from the lower left. */
  dot?(decibels: number, reading: number): [number, number];
  /** The level at the left edge. */
  floor?: number;
}
export type Draw = (read: Read, box: Box, color: Rgb, rate: number) => Screen;

const GRID = rgb('#1d242b');
const BASE = rgb('#56616c');
const OFF = rgb('#87919b');
const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** Places in a picture are from 0 to 1, from its lower left. */
interface Picture {
  box: Box;
  color: Rgb;
  /** Grid lines. */
  across: number[];
  up: number[];
  /** The sound as it is without the effect, and with it. */
  before(t: number): number;
  after(t: number): number;
  /** Where the line has to bend sharply, besides the even steps. */
  bends?: number[];
}
function picture({ box, color, across, up, before, after, bends = [] }: Picture): Mark[] {
  const X = (t: number) => box.x + t * box.w;
  const Y = (v: number) => box.y + (1 - clamp(v)) * box.h;
  const bar = (x: number, y: number, w: number, h: number, c: Rgb, alpha = 1): Mark => ({ kind: 'bar', x, y, w, h, color: c, alpha });
  const marks = [...across.map((t) => bar(X(t) - 0.4, box.y, 0.8, box.h, GRID)), ...up.map((v) => bar(box.x, Y(v) - 0.4, box.w, 0.8, GRID))];
  const n = Math.round(box.w / 2.4);
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const [a, b] = [Y(before(t)), Y(after(t))];
    if (Math.abs(a - b) > 0.6) marks.push(bar(X(t) - 0.8, Math.min(a, b), 1.6, Math.abs(a - b), color, 0.34));
  }
  const line = (f: (t: number) => number, places: number[], thick: number, c: Rgb) => {
    for (let i = 1; i < places.length; i++) {
      const [t0, t1] = [places[i - 1]!, places[i]!];
      const [v0, v1] = [f(t0), f(t1)];
      // Below the picture there is nothing to see. Above it the line stays at the edge.
      if (v0 <= 0 && v1 <= 0) continue;
      const [x0, y0, x1, y1] = [X(t0), Y(v0), X(t1), Y(v1)];
      const long = Math.hypot(x1 - x0, y1 - y0) + thick;
      marks.push({ kind: 'bar', x: (x0 + x1 - long) / 2, y: (y0 + y1 - thick) / 2, w: long, h: thick, r: thick / 2, turn: Math.atan2(y1 - y0, x1 - x0), color: c });
    }
  };
  line(before, [0, 1], 0.9, BASE);
  const steps = Math.round(box.w / 2);
  line(after, [...Array.from({ length: steps + 1 }, (_, i) => i / steps), ...bends].sort((a, b) => a - b), 2.2, color);
  return marks;
}

// ----------------------------------------------------------------------- EQ
const [LOWEST, HIGHEST] = [20, 20_000];
/** Decibels at the upper edge. */
const MOST = 18;
const along = (hertz: number) => Math.log(hertz / LOWEST) / Math.log(HIGHEST / LOWEST);
type Band = { hertz: number; k: number; g: number; m: [number, number, number] };
/** The bands of `eq.rs`, those that do something. `g` moves the corner, `m` is how much of the input, the band and the low part comes out. */
export function bandsOf(read: Read): Band[] {
  const [cut, low, mid, midFreq, high] = ['lowCut', 'low', 'mid', 'midFreq', 'high'].map(read) as [number, number, number, number, number];
  const all: Band[] = [];
  const of = (decibels: number) => 10 ** (decibels / 40);
  if (cut > LOWEST) all.push({ hertz: cut, k: Math.SQRT2, g: 1, m: [1, -Math.SQRT2, -1] });
  if (low) all.push({ hertz: 80, k: Math.SQRT2, g: 1 / Math.sqrt(of(low)), m: [1, Math.SQRT2 * (of(low) - 1), of(low) ** 2 - 1] });
  if (mid) {
    const k = 1 / (0.9 * of(mid));
    all.push({ hertz: midFreq, k, g: 1, m: [1, k * (of(mid) ** 2 - 1), 0] });
  }
  if (high) all.push({ hertz: 12_000, k: Math.SQRT2, g: Math.sqrt(of(high)), m: [of(high) ** 2, Math.SQRT2 * (1 - of(high)) * of(high), 1 - of(high) ** 2] });
  return all;
}
/** How much louder the EQ makes this frequency, in decibels. */
export function gainAt(bands: Band[], hertz: number, rate: number): number {
  const w = (f: number) => Math.tan(Math.PI * Math.min(f / rate, 0.49));
  let sum = 0;
  for (const { hertz: at, k, g, m } of bands) {
    // The filter for s = i·x, as (input · (s² + k·s + 1) + band · s + low) / (s² + k·s + 1).
    const x = w(hertz) / (w(at) * g);
    const [re, im] = [1 - x * x, k * x];
    const top = (m[0] * re + m[2]) ** 2 + (m[0] * im + m[1] * x) ** 2;
    sum += 10 * Math.log10(Math.max(1e-12, top / (re * re + im * im)));
  }
  return sum;
}
const eq: Draw = (read, box, color, rate) => {
  const bands = bandsOf(read);
  const after = (t: number) => 0.5 + gainAt(bands, LOWEST * (HIGHEST / LOWEST) ** t, rate) / MOST / 2;
  const marks = picture({ box, color, across: [50, 100, 200, 500, 1000, 2000, 5000, 10_000].map(along), up: [1 / 6, 1 / 3, 2 / 3, 5 / 6], before: () => 0.5, after });
  // One knot on the line for each band, bright while it does something.
  const cut = read('lowCut');
  for (const [hertz, works] of [[cut, cut > LOWEST], [80, read('low')], [read('midFreq'), read('mid')], [12_000, read('high')]] as const) {
    if (hertz <= LOWEST) continue;
    const r = works ? 3.2 : 2.2;
    const t = along(hertz);
    marks.push({ kind: 'bar', x: box.x + t * box.w - r, y: box.y + (1 - clamp(after(t))) * box.h - r, w: 2 * r, h: 2 * r, r, color: works ? [1, 1, 1] : color });
  }
  return { marks, scale: [{ text: '100', at: along(100) }, { text: '1k', at: along(1000) }, { text: '10k', at: along(10_000) }] };
};

// ----------------------------------------------------------------- dynamics
const KNEE = 3;
/** As in `compressor.rs`: how far a level above the threshold is turned down once everything has settled. */
export function turnedDown(over: number, ratio: number): number {
  const slope = 1 - 1 / ratio;
  return over <= -KNEE ? 0 : over < KNEE ? (slope * (over + KNEE) ** 2) / (4 * KNEE) : slope * over;
}
/** Both ways from `floor` to 0 decibels. */
function levels(box: Box, color: Rgb, floor: number, threshold: number, out: (decibels: number) => number, bends: number[] = []): Mark[] {
  const at = (decibels: number) => 1 - decibels / floor;
  const lines = Array.from({ length: Math.ceil(-floor / 20) - 1 }, (_, i) => at(-20 * (i + 1)));
  const marks = picture({ box, color, across: lines, up: lines, before: (t) => t, after: (t) => at(out(floor * (1 - t))), bends: bends.map(at) });
  // The threshold, dashed, so that it is not taken for a part of the line.
  if (threshold > floor && threshold < 0) for (let y = 0; y < box.h; y += 5) marks.push({ kind: 'bar', x: box.x + at(threshold) * box.w - 0.5, y: box.y + y, w: 1, h: Math.min(2.8, box.h - y), color: [1, 1, 1], alpha: 0.6 });
  return marks;
}
const marksAt = (floor: number) => [-60, -40, -20, 0].filter((d) => d > floor).map((d) => ({ text: String(d).replace('-', '−'), at: 1 - d / floor }));
const compressor: Draw = (read, box, color) => {
  const floor = -60;
  const [threshold, ratio, makeUp] = [read('threshold'), read('ratio'), read('makeUp')];
  return {
    floor,
    scale: marksAt(floor),
    marks: levels(box, color, floor, threshold, (d) => d - turnedDown(d - threshold, ratio) + makeUp),
    dot: (d, down) => [clamp(1 - d / floor), clamp(1 - (Number.isNaN(down) ? d : d - down + makeUp) / floor)],
  };
};
const gate: Draw = (read, box, color) => {
  const floor = -80;
  const [threshold, depth] = [read('threshold'), read('depth')];
  const shut = threshold > floor;
  return {
    floor,
    scale: marksAt(floor),
    marks: levels(box, color, floor, threshold, (d) => (shut && d < threshold ? d - depth : d), shut ? [threshold - 0.01, threshold] : []),
    // Shut, it is quieter than the threshold, also while the dot is still on its way down.
    dot: (d, open) => (open < 0.5 ? [clamp(1 - Math.min(d, threshold) / floor), clamp(1 - (Math.min(d, threshold) - depth) / floor)] : [clamp(1 - d / floor), clamp(1 - d / floor)]),
  };
};

export const SCREENS: Record<string, Draw> = { eq, compressor, 'noise-gate': gate };
/** The picture of an effect, grey while it is switched off. */
export const screenOf = (kind: string, read: Read, box: Box, color: Rgb, rate = 96_000): Screen | undefined => SCREENS[kind]?.(read, box, read('on') >= 0.5 ? color : OFF, rate);
