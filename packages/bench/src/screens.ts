/* What the screens of effects show. All are the same kind of picture: a thin line for the sound as it comes in, a strong
   one for what the effect makes of it, and between the two, filled, what it changes. Only a dot moves, where the sound is
   right now. The sums are those of the core's effects (crates/lp-core/src/blocks), so a change there belongs here too.
   A new effect gets a screen with one more entry in `SCREENS`. */
import { inVolts, size } from './units.ts';
import { rgb, type Mark, type Rgb } from '@livepatch/gear';
import { ECHOES } from './gear.ts';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** A place on a picture that a hand can take, to set what it stands for. */
export interface Grip {
  id: string;
  /** Where it is, from the lower left. It can be past the edge, for a value that the picture has no room for. */
  at: [number, number];
  /** Which way it goes. */
  way: 'across' | 'up' | 'both';
  /** It can be taken anywhere along the upright line through it, or up to this far beside that. */
  line?: boolean | number;
  /** The picture has a knot there already. */
  drawn?: boolean;
  /** How high it is where what it sets is 0, if that goes both ways. It catches there. */
  zero?(x: number): number;
  /** What to set, so that it comes to this place. Always the same parameters, also those that stay. */
  set(x: number, y: number): Record<string, number>;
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
  grips: Grip[];
  /** Rings that show where the grips are. Only for a screen that can be touched. */
  rings: Mark[];
  /** The level at the left edge. */
  floor?: number;
}
export type Draw = (read: Read, box: Box, color: Rgb, rate: number) => Screen;

const GRID = rgb('#1d242b');
const BASE = rgb('#56616c');
const OFF = rgb('#87919b');
const GLASS = rgb('#0b0d10');
const clamp = (v: number) => Math.max(0, Math.min(1, v));
/** Where a function that only rises, or only falls, comes to this value, between `low` and `high`. */
function solve(f: (v: number) => number, wanted: number, low: number, high: number): number {
  const rises = f(high) >= f(low);
  let [a, b] = [low, high];
  for (let i = 0; i < 40; i++) {
    const mid = (a + b) / 2;
    if (f(mid) < wanted === rises) a = mid;
    else b = mid;
  }
  // At an end it is that end, and close to nothing it is nothing.
  const v = (a + b) / 2;
  return Math.abs(v - low) < 1e-6 ? low : Math.abs(v - high) < 1e-6 ? high : v;
}
/** A ring where a hand can take the line. The dot that goes with the sound is filled, so the two can be told apart. */
export function rings(box: Box, color: Rgb, grips: Grip[]): Mark[] {
  return grips.filter((g) => !g.drawn).flatMap(({ at }) => {
    const [x, y] = [box.x + clamp(at[0]) * box.w, box.y + (1 - clamp(at[1])) * box.h];
    return [{ kind: 'bar', x: x - 3.4, y: y - 3.4, w: 6.8, h: 6.8, r: 3.4, color: GLASS }, { kind: 'ring', x: x - 2.8, y: y - 2.8, w: 5.6, h: 5.6, r: 2.8, line: 0.8, color }] satisfies Mark[];
  });
}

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
export const [LOWEST, HIGHEST] = [20, 20_000];
/** Decibels at the upper edge. */
const MOST = 18;
export const along = (hertz: number) => Math.log(hertz / LOWEST) / Math.log(HIGHEST / LOWEST);
export type Band = { hertz: number; k: number; g: number; m: [number, number, number] };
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
  const hertz = (t: number) => LOWEST * (HIGHEST / LOWEST) ** clamp(t);
  // The line goes through the hand: the band gets what it needs for that, whatever the others do there.
  const gain = (param: string, at: number, y: number, more: Record<string, number> = {}) => {
    const v = solve((v) => gainAt(bandsOf((q) => (q === param ? v : (more[q] ?? read(q)))), at, rate), (y - 0.5) * 2 * MOST, -15, 15);
    return Math.abs(v) < 0.15 ? 0 : v;
  };
  const flat = (param: string, at: number) => 0.5 + gainAt(bandsOf((q) => (q === param ? 0 : read(q))), at, rate) / MOST / 2;
  const midAt = (x: number) => Math.max(100, Math.min(8000, hertz(x)));
  const grips: Grip[] = [
    { id: 'mid', at: [along(read('midFreq')), after(along(read('midFreq')))], way: 'both', drawn: true, zero: (x) => flat('mid', midAt(x)), set: (x, y) => {
      const midFreq = midAt(x);
      return { midFreq, mid: gain('mid', midFreq, y, { midFreq }) };
    } },
    { id: 'low', at: [along(80), after(along(80))], way: 'up', drawn: true, zero: () => flat('low', 80), set: (_, y) => ({ low: gain('low', 80, y) }) },
    { id: 'high', at: [along(12_000), after(along(12_000))], way: 'up', drawn: true, zero: () => flat('high', 12_000), set: (_, y) => ({ high: gain('high', 12_000, y) }) },
    // While it is off it waits at the left edge.
    { id: 'lowCut', at: cut > LOWEST ? [along(cut), after(along(cut))] : [0, clamp(after(0))], way: 'across', drawn: cut > LOWEST, set: (x) => ({ lowCut: Math.min(400, hertz(x)) }) },
  ];
  return { marks, grips, rings: rings(box, color, grips), scale: [{ text: '100', at: along(100) }, { text: '1k', at: along(1000) }, { text: '10k', at: along(10_000) }] };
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
const marksAt = (floor: number) => [-60, -40, -20, 0].filter((d) => d > floor).map((d) => ({ text: inVolts() ? size(10 * 10 ** (d / 20)) : String(d).replace('-', '−'), at: 1 - d / floor }));
const compressor: Draw = (read, box, color) => {
  const floor = -60;
  const [threshold, ratio, makeUp] = [read('threshold'), read('ratio'), read('makeUp')];
  const out = (d: number, r = ratio) => d - turnedDown(d - threshold, r) + makeUp;
  const at = (d: number) => 1 - d / floor;
  const grips: Grip[] = [
    { id: 'threshold', at: [at(threshold), at(out(threshold))], way: 'across', line: true, set: (x) => ({ threshold: floor * (1 - x) }) },
    // The right end of the line, once there is enough of it to turn down.
    ...(threshold < -6 ? [{ id: 'ratio', at: [1, at(out(0))] as [number, number], way: 'up' as const, set: (_: number, y: number) => ({ ratio: solve((r) => out(0, r), floor * (1 - y), 1, 20) }) }] : []),
    { id: 'makeUp', at: [0, at(floor + makeUp)], way: 'up', set: (_, y) => ({ makeUp: -floor * y }) },
  ];
  return {
    floor,
    grips,
    scale: marksAt(floor),
    rings: rings(box, color, grips),
    marks: levels(box, color, floor, threshold, out),
    dot: (d, down) => [clamp(1 - d / floor), clamp(1 - (Number.isNaN(down) ? d : d - down + makeUp) / floor)],
  };
};
const gate: Draw = (read, box, color) => {
  const floor = -80;
  const [threshold, depth] = [read('threshold'), read('depth')];
  const shut = threshold > floor;
  const at = (d: number) => 1 - d / floor;
  const grips: Grip[] = [
    { id: 'threshold', at: [at(threshold), at(threshold)], way: 'across', line: true, set: (x) => ({ threshold: floor * (1 - x) }) },
    // The lower end of the step. It can be pulled on below the picture.
    ...(shut ? [{ id: 'depth', at: [at(threshold), at(threshold - depth)] as [number, number], way: 'up' as const, set: (_: number, y: number) => ({ depth: threshold - floor * (1 - y) }) }] : []),
  ];
  return {
    floor,
    grips,
    scale: marksAt(floor),
    rings: rings(box, color, grips),
    marks: levels(box, color, floor, threshold, (d) => (shut && d < threshold ? d - depth : d), shut ? [threshold - 0.01, threshold] : []),
    // Shut, it is quieter than the threshold, also while the dot is still on its way down.
    dot: (d, open) => (open < 0.5 ? [clamp(1 - Math.min(d, threshold) / floor), clamp(1 - (Math.min(d, threshold) - depth) / floor)] : [clamp(1 - d / floor), clamp(1 - d / floor)]),
  };
};

// -------------------------------------------------------------------- space
/** The sums of `shares` in the core: dry and wet are both whole in the middle. */
const dryOf = (mix: number) => Math.min(1, 2 - mix / 50);
const wetOf = (mix: number) => Math.min(1, mix / 50);
const decibels = (gain: number) => 20 * Math.log10(Math.max(gain, 1e-9));
/** What the mix has to be for this much wet sound. All the way up, it stays where there is as much of it. */
const mixFor = (wet: number, mix: number) => (wet >= 1 ? Math.max(50, mix) : wet * 50);
const post = (box: Box, x: number, high: number, wide: number, color: Rgb, alpha = 1): Mark[] => {
  const tall = clamp(high) * box.h;
  return tall < 1 ? [] : [{ kind: 'bar', x: x - wide / 2, y: box.y + box.h - tall, w: wide, h: tall, r: Math.min(wide, tall) / 2, color, alpha }];
};
const gridOf = (box: Box, across: number[], up: number[]): Mark[] => [
  ...across.map((t): Mark => ({ kind: 'bar', x: box.x + t * box.w - 0.4, y: box.y, w: 0.8, h: box.h, color: GRID })),
  ...up.map((v): Mark => ({ kind: 'bar', x: box.x, y: box.y + v * box.h - 0.4, w: box.w, h: 0.8, color: GRID })),
];
/** The dry sound can be turned down where all of the other is there. */
const dryGrip = (mix: number, floor: number): Grip[] =>
  mix < 50 ? [] : [{ id: 'dry', at: [0, clamp(1 - decibels(dryOf(mix)) / floor)], way: 'up', set: (_, y) => ({ mix: y <= 0 ? 100 : 100 - 50 * Math.min(1, 10 ** ((floor * (1 - y)) / 20)) }) }];

/** The note that is nearest to this many beats. */
const nearest = (beats: number) => ECHOES.reduce((best, [, b], i) => (Math.abs(b - beats) < Math.abs(ECHOES[best]![1] - beats) ? i : best), 0);
/** Each echo is a post where it comes, as high as it is loud. */
const delay: Draw = (read, box, color) => {
  const floor = -48;
  // With a clock it is a bar of four beats, and without one two seconds.
  const beat = read('clocked') >= 0.5;
  const LONG = beat ? 4 : 2;
  const [seconds, repeats, tone, wobble, mix] = ['time', 'repeats', 'tone', 'wobble', 'mix'].map(read) as [number, number, number, number, number];
  const high = (gain: number) => 1 - decibels(gain) / floor;
  const wet = wetOf(mix);
  const step = (beat ? ECHOES[Math.round(read('note'))]![1] : seconds) / LONG;
  const wide = Math.max(1.2, Math.min(5, step * box.w * 0.6));
  const marks = gridOf(box, [0.25, 0.5, 0.75], [0.25, 0.5, 0.75]);
  marks.push(...post(box, box.x + 2, high(dryOf(mix)), 4, BASE));
  // Each one goes through the tone once more, and gets duller.
  const dull = 0.72 + 0.28 * (Math.log(tone / 400) / Math.log(50));
  for (let n = 1; n * step <= 1.001 && n < 200; n++) {
    const tall = high(wet * (repeats / 100) ** (n - 1));
    if (tall <= 0) break;
    const x = box.x + n * step * box.w;
    const alpha = Math.max(0.3, dull ** (n - 1));
    const sway = (wobble / 100) * Math.min(5, 1.5 + n);
    if (sway > 0.2) for (const side of [-1, 1]) marks.push(...post(box, x + side * sway, tall - 0.04, wide, color, alpha * 0.35));
    marks.push(...post(box, x, tall, wide, color, alpha));
  }
  const first = high(wet);
  // The second echo says how many more there will be. Past the right edge, it is where the line between them leaves the picture.
  const n = Math.min(2, 1 / step);
  const fall = decibels(repeats / 100);
  const grips: Grip[] = [
    { id: 'time', at: [step, clamp(first)], way: 'both', set: (x, y) => ({ ...(beat ? { note: nearest(x * LONG) } : { time: Math.max(0.01, Math.min(LONG, x * LONG)) }), mix: y <= 0 ? 0 : mixFor(10 ** ((floor * (1 - y)) / 20), mix) }) },
    ...(n > 1.15 && first > 0 ? [{ id: 'repeats', at: [n * step, clamp(first - ((n - 1) * fall) / floor)] as [number, number], way: 'up' as const, set: (_: number, y: number) => ({ repeats: y <= 0 ? 0 : 100 * Math.min(1, 10 ** (((first - y) * floor) / (n - 1) / 20)) }) }] : []),
    ...dryGrip(mix, floor),
  ];
  return { marks, grips, rings: rings(box, color, grips), scale: beat ? [{ text: '1 beat', at: 0.25 }, { text: '2', at: 0.5 }, { text: '3', at: 0.75 }] : [{ text: '0.5 s', at: 0.25 }, { text: '1 s', at: 0.5 }, { text: '1.5 s', at: 0.75 }] };
};

/** How the room dies away. The time gets narrower to the right, so that a short one and a long one both have room. */
const reverb: Draw = (read, box, color) => {
  const [LONG, floor] = [20, -60];
  const [decay, size, pre, tone, mix, freeze] = ['decay', 'size', 'preDelay', 'tone', 'mix', 'freeze'].map(read) as [number, number, number, number, number, number];
  const along = (seconds: number) => Math.sqrt(seconds / LONG);
  const frozen = freeze >= 0.5;
  const top = 1 - decibels(wetOf(mix)) / floor;
  const level = (t: number) => (t < along(pre) ? 0 : frozen ? top : top - (t * t * LONG - pre) / decay);
  const marks = gridOf(box, [1, 2, 5, 10].map(along), [1 / 3, 2 / 3]);
  // The larger the room, the farther its walls are from each other.
  const gap = 2.6 + size * 0.055;
  const bright = 0.2 + 0.45 * (Math.log(tone / 400) / Math.log(50));
  for (let x = along(pre) * box.w + gap / 2; x < box.w; x += gap) marks.push(...post(box, box.x + x, level(x / box.w), 1.5, color, bright));
  const X = (t: number) => box.x + t * box.w;
  const Y = (v: number) => box.y + (1 - clamp(v)) * box.h;
  const last = frozen ? 1 : Math.min(1, along(pre + decay * Math.max(0, top)));
  const from = along(pre);
  const steps = Math.max(2, Math.round(((last - from) * box.w) / 3));
  if (top > 0) for (let i = 0; i < steps; i++) {
    const [a, b] = [from + ((last - from) * i) / steps, from + ((last - from) * (i + 1)) / steps];
    const [x0, y0, x1, y1] = [X(a), Y(level(a)), X(b), Y(level(b))];
    const long = Math.hypot(x1 - x0, y1 - y0) + 2.2;
    marks.push({ kind: 'bar', x: (x0 + x1 - long) / 2, y: (y0 + y1 - 2.2) / 2, w: long, h: 2.2, r: 1.1, turn: Math.atan2(y1 - y0, x1 - x0), color });
  }
  marks.push(...post(box, box.x + 2, 1 - decibels(dryOf(mix)) / floor, 4, BASE));
  const grips: Grip[] = [
    // Half of the way down.
    ...(frozen || top <= 0.05 ? [] : [{ id: 'decay', at: [along(pre + (decay * top) / 2), top / 2] as [number, number], way: 'across' as const, set: (x: number) => ({ decay: Math.max(0.2, Math.min(20, ((Math.max(0, x) ** 2 * LONG - pre) * 2) / top)) }) }]),
    { id: 'preDelay', at: [from, clamp(top)], way: 'both', set: (x, y) => ({ preDelay: Math.min(0.25, Math.max(0, x) ** 2 * LONG), mix: y <= 0 ? 0 : mixFor(10 ** ((floor * (1 - y)) / 20), mix) }) },
    ...(from > 0.07 ? dryGrip(mix, floor) : []),
  ];
  return { marks, grips, rings: rings(box, color, grips), scale: [{ text: '1 s', at: along(1) }, { text: '5', at: along(5) }, { text: '10', at: along(10) }] };
};

/** The ends of the part that is played. The loop itself comes from the core, see `Piece.wave`. */
const looper: Draw = (read, box, color) => {
  const [start, end] = [read('start') / 100, read('end') / 100];
  const [low, high] = [Math.min(start, end), Math.max(start, end)];
  const marks = gridOf(box, [0.25, 0.5, 0.75], [0.5]);
  for (const t of [start, end]) marks.push({ kind: 'bar', x: box.x + t * box.w - 0.7, y: box.y, w: 1.4, h: box.h, color });
  const wide = high - low;
  const grips: Grip[] = [
    { id: 'start', at: [start, 1], way: 'across', line: true, set: (x) => ({ start: clamp(x) * 100 }) },
    { id: 'end', at: [end, 1], way: 'across', line: true, set: (x) => ({ end: clamp(x) * 100 }) },
    // Takes both along.
    ...(wide < 0.999 ? [{ id: 'part', at: [(low + high) / 2, 0] as [number, number], way: 'across' as const, set: (x: number) => {
      const from = Math.max(0, Math.min(1 - wide, x - wide / 2));
      return { start: 100 * (start <= end ? from : from + wide), end: 100 * (start <= end ? from + wide : from) };
    } }] : []),
  ];
  if (wide < 0.999) marks.push({ kind: 'bar', x: box.x + low * box.w, y: box.y + box.h - 1.2, w: wide * box.w, h: 1.2, color });
  return { marks, grips, rings: rings(box, color, grips), scale: [] };
};

// ----------------------------------------------------------------- manglers
/** A line through these places, which are from 0 to 1, from the lower left. */
function trail(box: Box, places: [number, number][], color: Rgb, thick = 2.2): Mark[] {
  return places.slice(1).flatMap(([t1, v1], i): Mark[] => {
    const [t0, v0] = places[i]!;
    if (v0 <= 0 && v1 <= 0) return [];
    const [x0, y0, x1, y1] = [box.x + t0 * box.w, box.y + (1 - clamp(v0)) * box.h, box.x + t1 * box.w, box.y + (1 - clamp(v1)) * box.h];
    const long = Math.hypot(x1 - x0, y1 - y0) + thick;
    return [{ kind: 'bar', x: (x0 + x1 - long) / 2, y: (y0 + y1 - thick) / 2, w: long, h: thick, r: thick / 2, turn: Math.atan2(y1 - y0, x1 - x0), color }];
  });
}
/** What an effect makes of a sound, with its share of the mix. */
const mixed = (mix: number, dry: number, wet: number) => dry * dryOf(mix) + wet * wetOf(mix);

/** Across is what goes in, up is what comes out, both from -5 to 5 volts. */
const wavefolder: Draw = (read, box, color) => {
  const [fold, symmetry, edges, mix] = ['fold', 'symmetry', 'edges', 'mix'].map(read) as [number, number, number, number];
  const gain = 20 ** (fold / 100);
  const lean = symmetry / 100;
  const of = (u: number) => {
    const sharp = Math.abs(((((u - 1) % 4) + 4) % 4) - 2) - 1;
    const round = Math.sin((u * Math.PI) / 2);
    return round + ((sharp - round) * edges) / 100;
  };
  // `t` from 0 to 1 is from -1 to 1 of what is turned at the first fold.
  const out = (t: number) => 0.5 + mixed(mix, 2 * t - 1, of((2 * t - 1) * gain + lean)) / 2;
  // Every turn has its place in the line, or a quick one would be cut off.
  const turns: number[] = [];
  for (let u = Math.ceil((-gain + lean - 1) / 2) * 2 + 1; u <= gain + lean; u += 2) turns.push((u - lean) / gain / 2 + 0.5);
  const marks = picture({ box, color, across: [0.25, 0.5, 0.75], up: [0.25, 0.5, 0.75], before: (t) => t, after: out, bends: turns.filter((t) => t > 0 && t < 1) });
  const turn = (1 - lean) / gain / 2 + 0.5;
  const grips: Grip[] = [
    // The first turn. The nearer it is to the middle, the more there are.
    { id: 'fold', at: [turn, clamp(out(Math.min(1, turn)))], way: 'across', set: (x) => ({ fold: x <= 0.5 ? 100 : Math.max(0, Math.min(100, (100 * Math.log(Math.max(1e-6, 1 - lean) / (2 * x - 1))) / Math.log(20))) }) },
    // How high the line is in the middle, where it is quiet.
    { id: 'symmetry', at: [0.5, clamp(out(0.5))], way: 'up', zero: () => 0.5, set: (_, y) => ({ symmetry: solve((s) => mixed(Math.max(mix, 1), 0, of(s / 100)) / 2 + 0.5, y, -100, 100) }) },
  ];
  return { marks, grips, rings: rings(box, color, grips), scale: [{ text: '−5 V', at: 0.06 }, { text: '0', at: 0.5 }, { text: '5 V', at: 0.95 }], dot: (d) => {
    const t = 0.5 + Math.min(0.5, 10 ** (d / 20));
    return [t, clamp(out(t))];
  } };
};

export const VOWELS = ['A', 'E', 'I', 'O', 'U'];
/** As in `vowel.rs`: where the four resonances of each vowel are, and how loud. */
const MOUTHS: [hertz: number, decibels: number][][] = [
  [[700, 0], [1220, -3], [2600, -12], [3300, -18]],
  [[440, 0], [1850, -6], [2500, -10], [3400, -18]],
  [[280, 0], [2250, -8], [2900, -11], [3500, -18]],
  [[450, 0], [800, -4], [2550, -18], [3300, -22]],
  [[310, 0], [620, -8], [2400, -22], [3250, -26]],
];
const vowel: Draw = (read, box, color, rate) => {
  const [which, throat, focus, mix] = ['vowel', 'throat', 'focus', 'mix'].map(read) as [number, number, number, number];
  const [LOW, HIGH, floor, top] = [100, 8000, -36, 18];
  const at = (hertz: number) => Math.log(hertz / LOW) / Math.log(HIGH / LOW);
  const w = (hertz: number) => Math.tan(Math.PI * Math.min(hertz / rate, 0.45));
  const first = Math.min(3, Math.floor(which));
  const t = which - first;
  const mouth = (up = throat): [number, number][] => MOUTHS[first]!.map(([f0, d0], n) => {
    const [f1, d1] = MOUTHS[first + 1]![n]!;
    return [f0 * (f1 / f0) ** t * 2 ** (up / 12), d0 + (d1 - d0) * t];
  });
  const narrow = (focus: number) => 2.5 * 10 ** (focus / 100);
  /** In decibels. All of it with the dry sound beside it, as what comes out is their sum. */
  const level = (hertz: number, f = focus, all = mouth()) => {
    const k = 1 / narrow(f);
    let [re, im] = [0, 0];
    all.forEach(([peak, loud], n) => {
      const x = w(hertz) / w(peak);
      // A band of a state variable filter: i·k·x / (1 - x² + i·k·x).
      const [a, b] = [1 - x * x, k * x];
      const gain = (((n % 2 ? -1 : 1) * 10 ** (loud / 20) * 1.6) / Math.sqrt(k)) * (b / (a * a + b * b));
      re += gain * b;
      im += gain * a;
    });
    return decibels(Math.hypot(mixed(mix, 1, re), im * wetOf(mix)));
  };
  const up = (d: number) => (d - floor) / (top - floor);
  const out = (t: number) => up(level(LOW * (HIGH / LOW) ** t));
  const main = mouth()[0]![0];
  const marks = picture({ box, color, across: [200, 500, 1000, 2000, 5000].map(at), up: [1 / 3, 2 / 3], before: () => up(0), after: out, bends: mouth().map(([f]) => at(f)).filter((t) => t > 0 && t < 1) });
  // The letters stand below the picture, and the mark moves along them.
  const place = (v: number) => 0.06 + 0.22 * v;
  const grips: Grip[] = [
    { id: 'vowel', at: [place(which), 0], way: 'across', set: (x) => {
      const v = Math.max(0, Math.min(4, (x - 0.06) / 0.22));
      // It rests at a letter.
      return { vowel: Math.abs(v - Math.round(v)) < 0.07 ? Math.round(v) : v };
    } },
    { id: 'throat', at: [at(main), clamp(up(level(main)))], way: 'both', zero: () => -1, set: (x, y) => {
      const throat = Math.max(-12, Math.min(12, 12 * Math.log2((LOW * (HIGH / LOW) ** x) / mouth(0)[0]![0])));
      const all = mouth(throat);
      return { throat, focus: solve((f) => up(level(all[0]![0], f, all)), y, 0, 100) };
    } },
  ];
  return { marks, grips, rings: rings(box, color, grips), scale: VOWELS.map((text, i) => ({ text, at: place(i) })) };
};

/** Three tones of a sound, thin, and where each of them goes. Across is from 0 to 4 kHz. */
const shifter: Draw = (read, box, color) => {
  const [shift, fine, feedback, mix] = ['shift', 'fine', 'feedback', 'mix'].map(read) as [number, number, number, number];
  const [WIDE, floor] = [4000, -36];
  const high = (gain: number) => 1 - decibels(gain) / floor;
  const marks = gridOf(box, [0.25, 0.5, 0.75], [1 / 3, 2 / 3]);
  const by = shift + fine;
  const again = (feedback / 100) * 0.95;
  const wet = wetOf(mix) * Math.sqrt(1 - again ** 2);
  const X = (hertz: number) => box.x + (hertz / WIDE) * box.w;
  const tones: [number, number][] = [[1000, 0.5], [2000, 0.9], [3000, 0.3]];
  // What was there, as thin as it is when nothing of it is heard.
  for (const [hertz, loud] of tones) marks.push(...post(box, X(hertz), high(loud), 1.2, BASE), ...(mix < 100 ? post(box, X(hertz), high(loud * dryOf(mix)), 4, BASE) : []));
  for (const [hertz, loud] of tones) {
    for (let n = 1; n < 40; n++) {
      const tall = high(loud * wet * again ** (n - 1));
      // Below 0 it comes up again on the other side.
      const to = Math.abs(hertz + n * by);
      if (tall <= 0 || (n > 1 && Math.abs(by) < 20)) break;
      if (to <= WIDE) marks.push(...post(box, X(to), tall, 4, color, n === 1 ? 1 : 0.45));
    }
  }
  const grips: Grip[] = [
    { id: 'shift', at: [(2000 + by) / WIDE, clamp(high(0.9 * wet))], way: 'both', set: (x, y) => ({ shift: Math.max(-2000, Math.min(2000, x * WIDE - 2000 - fine)), mix: y <= 0 ? 0 : mixFor(10 ** ((floor * (1 - y)) / 20) / 0.9 / Math.sqrt(1 - again ** 2), mix) }) },
  ];
  return { marks, grips, rings: rings(box, color, grips), scale: [{ text: '1 kHz', at: 0.25 }, { text: '2', at: 0.5 }, { text: '3', at: 0.75 }] };
};

/** Its teeth stand at the note and all multiples of it. */
const comb: Draw = (read, box, color, rate) => {
  const [tune, ring, tone, mix] = ['tune', 'ring', 'tone', 'mix'].map(read) as [number, number, number, number];
  const [floor, top] = [-24, 30];
  const up = (d: number) => (d - floor) / (top - floor);
  const around = (r: number) => Math.sign(r) * (1 - (1 - Math.abs(r) / 100) ** 2) * 0.998;
  const dulled = (hertz: number) => {
    const d = 1 - Math.exp((-2 * Math.PI * tone) / rate);
    const w = (2 * Math.PI * Math.min(hertz, rate / 2)) / rate;
    return d / Math.hypot(1 - (1 - d) * Math.cos(w), (1 - d) * Math.sin(w));
  };
  /** How loud it is where the echo comes back with the sound (1), or against it (-1). */
  const level = (hertz: number, turn: number, r = ring) => {
    const fb = around(r);
    const g = fb * dulled(hertz);
    // `turn` is the cosine between the two.
    const size = (1 - fb * fb) ** 0.22;
    const [a, b] = [1 - g * turn, g * Math.sqrt(Math.max(0, 1 - turn * turn))];
    const over = a * a + b * b;
    return decibels(Math.hypot(mixed(mix, 1, (size * a) / over), ((size * b) / over) * wetOf(mix)));
  };
  const hertz = (t: number) => LOWEST * (HIGHEST / LOWEST) ** t;
  const marks = gridOf(box, [100, 1000, 10_000].map(along), [up(0)].map((v) => 1 - v));
  // As long as the teeth stand apart they are drawn one by one, and then as one piece from their feet to their heads.
  const apart = (n: number) => (along((n + 1) * tune) - along(n * tune)) * box.w;
  let last = 1;
  while (last < 60 && apart(last) > 7) last++;
  const places: [number, number][] = [];
  const end = Math.min(1, along((last + 0.5) * tune));
  for (let i = 0; i <= Math.ceil(along(tune / 2) * box.w / 4); i++) {
    const f = hertz((i * 4) / box.w);
    if (f < tune / 2) places.push([along(f), up(level(f, Math.cos((2 * Math.PI * f) / tune)))]);
  }
  const fine = [0, 0.15, 0.27, 0.36, 0.42, 0.46, 0.5, 0.54, 0.58, 0.64, 0.73, 0.85];
  for (let n = 1; n <= last; n++) for (const part of fine) {
    const f = (n - 0.5 + part) * tune;
    places.push([along(f), up(level(f, Math.cos(2 * Math.PI * (n - 0.5 + part))))]);
  }
  marks.push(...trail(box, places.filter(([t]) => t >= 0 && t <= end), color, 1.8));
  for (let x = end * box.w + 2.5; x < box.w; x += 3.4) {
    const f = hertz(x / box.w);
    const [a, b] = [clamp(up(level(f, 1))), clamp(up(level(f, -1)))];
    const tall = Math.max(1.4, Math.abs(a - b) * box.h);
    marks.push({ kind: 'bar', x: box.x + x - 0.8, y: box.y + (1 - Math.max(a, b)) * box.h, w: 1.6, h: tall, r: 0.8, color, alpha: 0.75 });
  }
  const grips: Grip[] = [
    { id: 'tune', at: [along(tune), clamp(up(level(tune, 1)))], way: 'both', zero: () => up(0), set: (x, y) => {
      const to = Math.max(20, Math.min(4000, hertz(x)));
      return { tune: to, ring: solve((r) => up(level(to, 1, r)), y, -100, mix > 0 ? 100 : ring) };
    } },
  ];
  return { marks, grips, rings: rings(box, color, grips), scale: [{ text: '100', at: along(100) }, { text: '1k', at: along(1000) }, { text: '10k', at: along(10_000) }] };
};

export const SCREENS: Record<string, Draw> = { eq, compressor, 'noise-gate': gate, delay, reverb, looper, wavefolder, vowel, shifter, comb };
/** The picture of an effect, grey while it is switched off. */
export const screenOf = (kind: string, read: Read, box: Box, color: Rgb, rate = 96_000): Screen | undefined => SCREENS[kind]?.(read, box, read('on') >= 0.5 ? color : OFF, rate);
