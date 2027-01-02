/* What only shows something: the Scope, the Spectrum, the Stereo View and the Visualizer. Sound goes through them as it is.
   The core measures it while a window is open (scope.rs, spectrum.rs, stereo.rs and visualizer.rs, whose `trace` has the
   order of the numbers here), and the pictures are made here. What moves as a whole is painted by the graphics card,
   see `shows.ts` in packages/gear. */
import { BALLS, rgb, ROWS, SHOWS, type Mark, type Rgb } from '@livepatch/gear';
import type { Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { gripsOf, type Piece } from './gear.ts';
import { bar, dot, Face, GREY, GRID, held, MIDDLE, pale, WHITE, type Plan, type Print, type Scene } from './modulation.ts';
import { rings, type Box } from './screens.ts';
import { HIGH, line } from './synth.ts';
import { noteOf } from './tuner.ts';

export const LAYOUTS = ['Both', 'Split', 'A against B'];
export const STYLES = ['Bars', 'Line', 'Waterfall'];
export const SCENES = ['Hills', 'Tunnel', 'Mercury', 'Marbles'];

const [AMBER, RED] = [rgb('#ffc93c'), rgb('#ff5a48')];
const print = (text: string, x: number, y: number, color: Rgb, align?: 'left' | 'right', size = 8): Print => ({ text, x, y, size, color, ...(align ? { align } : {}) });
/** The same for two lists that look the same. */
const sumOf = (list: ArrayLike<number>, fine: number) => {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum = (sum * 31 + Math.round(list[i]! * fine)) | 0;
  return sum;
};
const inside = ({ x, y, w, h }: Box, side: number, foot = side): Box => ({ x: x + side, y: y + side, w: w - 2 * side, h: h - side - foot });

/** Knobs in a row below the screen, and the key or foot that holds the picture. */
function plan(pedal: boolean, wide: number, knobs: string[], ins: string[], holds = true): Plan {
  if (!pedal) {
    const all = knobs.length + (holds ? 1 : 0);
    const each = Math.min(44, (wide - 12) / all);
    const first = wide / 2 - ((all - 1) * each) / 2;
    return {
      w: wide, h: HIGH, pane: { x: 10, y: 34, w: wide - 20, h: 126 },
      knobs: knobs.map((id, i) => [id, first + i * each, 180, 10, Math.floor(each)]),
      keys: holds ? [['hold', first + knobs.length * each, 178]] : [],
      jacks: [...ins.map((id, i): [string, number, number] => [id, 26 + 42 * i, 243]), ['out', wide - 26, 243]],
    };
  }
  const high = holds ? 300 : 340;
  const screen = holds ? 130 : 196;
  const row = screen + 42;
  // The names of the jacks are at both sides of the knobs.
  const each = Math.min(48, (wide - 124) / Math.max(1, knobs.length - 1));
  const first = wide / 2 - ((knobs.length - 1) * each) / 2;
  const jack = holds ? 180 : 240;
  return {
    w: wide, h: high, pane: { x: 14, y: 14, w: wide - 28, h: screen },
    knobs: knobs.map((id, i) => [id, first + i * each, row, 12, Math.min(48, Math.floor(each))]),
    feet: holds ? [['hold', wide - 44, 258, 16]] : [],
    jacks: [...ins.map((id, i): [string, number] => [id, jack + 40 * i]), ['out', jack]],
    name: [14, high - 28, wide - (holds ? 90 : 28), 26],
    most: 24,
  };
}

// ---------------------------------------------------------------------- Scope
const WAVE = 256;
/** Places on the screen, from the upper left, as one line. Upright where a column is higher than it is wide. */
function wave(columns: number[], first: number, { x, y, w, h }: Box, range: number, color: Rgb): Mark[] {
  const place = (v: number) => y + h / 2 - held(v / range, -1, 1) * (h / 2 - 1);
  const marks: Mark[] = [];
  let before: [number, number] | null = null;
  for (let i = 0; i < WAVE; i++) {
    const [low, high] = [columns[4 * i + first]!, columns[4 * i + first + 1]!];
    const across = x + ((i + 0.5) / WAVE) * w;
    const [top, foot] = [place(high), place(low)];
    const now: [number, number] = [across, (top + foot) / 2];
    if (foot - top > 2.2) marks.push(bar(across - 0.9, top - 0.9, 1.8, foot - top + 1.8, color, 1, 0.9));
    if (before) marks.push(...line([before, now], color, 1.8));
    before = foot - top > 2.2 ? null : now;
  }
  return marks;
}
const spell = (volts: number) => `${volts.toFixed(volts < 1 ? 2 : 1)} V`;
export function buildScope(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const planned = plan(pedal, pedal ? 320 : 280, ['time', 'rangeA', 'rangeB', 'trigger', 'layout'], ['a', 'b']);
  on.lay(planned);
  const box = inside(planned.pane, 6, 16);
  const { w, h } = box;
  const [first, second] = [p.look.cable, AMBER];
  const layout = Math.round(on.read('layout'));
  const quick = on.read('time') < 0.1;
  // Square when one is against the other, so that two equal ones make a true circle.
  const square: Box = { x: (w - h) / 2, y: 0, w: h, h };
  const halves: Box[] = [{ x: 0, y: 0, w, h: h / 2 - 2 }, { x: 0, y: h / 2 + 2, w, h: h / 2 - 2 }];
  const at: Box = layout === 1 ? halves[0]! : { x: 0, y: 0, w, h };
  const still: Mark[] = layout === 2
    ? [0.25, 0.5, 0.75].flatMap((t) => [bar(square.x + t * h - 0.4, 0, 0.8, h, t === 0.5 ? MIDDLE : GRID), bar(square.x, t * h - 0.4, h, 0.8, t === 0.5 ? MIDDLE : GRID)])
    : [
      ...Array.from({ length: 9 }, (_, i) => bar((w * (i + 1)) / 10 - 0.4, 0, 0.8, h, GRID)),
      ...(layout === 1 ? halves.map((q) => bar(0, q.y + q.h / 2 - 0.4, w, 0.8, MIDDLE)) : [0.25, 0.5, 0.75].map((t) => bar(0, t * h - 0.4, w, 0.8, t === 0.5 ? MIDDLE : GRID))),
    ];
  if (quick && layout !== 2) {
    const range = on.read('rangeA');
    const up = (v: number) => 1 - (at.y + at.h / 2 - held(v / range, -1, 1) * (at.h / 2 - 1)) / h;
    const grips = [{ id: 'trigger', at: [0, up(on.read('trigger'))] as [number, number], way: 'up' as const, zero: () => up(0), set: (_: number, y: number) => ({ trigger: (((at.y + at.h / 2 - (1 - y) * h) / (at.h / 2 - 1)) * range) }) }];
    still.push(...rings({ x: 0, y: 0, w, h }, first, grips));
    p.grips = gripsOf({ marks: [], scale: [], rings: [], grips }, box, id, b, on.params, 'screen');
  }
  const sample = [0.02, 5, 5, 0, layout, 0, 110, 1, ...Array.from({ length: WAVE }, (_, i) => {
    const t = (i / WAVE) * 2 * Math.PI;
    const [v, q] = [3.6 * Math.sin(2 * t) + 0.9 * Math.sin(6 * t), 2.4 * Math.cos(3 * t)];
    return [v, v, q, q];
  }).flat()];
  on.show(box, still, sample, (told): Scene => {
    if (told.length < 8 + 4 * WAVE) return { marks: [], words: [], past: null, look: 'rests' };
    const [time = 0, rangeA = 5, rangeB = 5, , , hold = 0, hertz = 0, both = 0] = told;
    const columns = told.slice(8);
    const marks: Mark[] = [];
    if (layout === 2) {
      const places = Array.from({ length: WAVE }, (_, i): [number, number] => [square.x + (0.5 + held(columns[4 * i]! / rangeA, -1, 1) / 2) * h, (0.5 - held(columns[4 * i + 2]! / rangeB, -1, 1) / 2) * h]);
      marks.push(...line(places, first, 1.6));
    } else {
      if (both) marks.push(...wave(columns, 2, layout === 1 ? halves[1]! : at, rangeB, second));
      marks.push(...wave(columns, 0, at, rangeA, first));
    }
    const tall = (k: number) => {
      let [low, high] = [Infinity, -Infinity];
      for (let i = 0; i < WAVE; i++) [low, high] = [Math.min(low, columns[4 * i + k]!), Math.max(high, columns[4 * i + k + 1]!)];
      return high - low;
    };
    const words: Print[] = [];
    const [a, c] = [tall(0), tall(2)];
    // Below the picture, where no wave runs through them. From the lowest to the highest point.
    const foot = h + 8;
    if (a > 0.02) words.push(print(spell(a), 3, foot, pale(first, 0.35), 'left'));
    if (both && c > 0.02) words.push(print(spell(c), 46, foot, pale(second, 0.35), 'left'));
    if (a > 0.02 && hertz > 0 && quick) words.push(print(`${hertz < 1000 ? hertz.toFixed(1) : hertz.toFixed(0)} Hz`, w / 2 + 8, foot, WHITE));
    words.push(hold >= 0.5 ? print('Held', w - 3, foot, RED, 'right') : print(time >= 1 ? `${time.toFixed(1)} s` : `${(time * 1000).toFixed(time < 0.01 ? 1 : 0)} ms`, w - 3, foot, GREY, 'right'));
    return { marks, words, past: null, look: `${sumOf(columns, 50)} ${words.map((q) => q.text).join()}` };
  });
}

// ------------------------------------------------------------------- Spectrum
const PARTS = 120;
const [LOW, HIGH_END] = [20, 20_000];
const along = (hertz: number) => Math.log(hertz / LOW) / Math.log(HIGH_END / LOW);
/** What goes on behind a picture of rows. */
interface Rows {
  rows: Uint8Array;
  head: number;
  /** Rows since there was something in one. */
  empty: number;
}
const noRows = (columns: number): Rows => ({ rows: new Uint8Array(columns * ROWS), head: 0, empty: ROWS });
/** As many rows as the time has room for. It ends once all of them are empty. */
function feed(past: Rows, now: number[], more: number): void {
  const columns = now.length;
  const loud = now.some((v) => v > 0.01);
  if (!loud && past.empty >= ROWS) return;
  const to = past.head + Math.min(more, ROWS);
  for (let i = Math.floor(past.head); i <= Math.floor(to); i++) {
    for (let k = 0; k < columns; k++) past.rows[(i % ROWS) * columns + k] = Math.round(255 * held(now[k]!));
    if (i > past.head) past.empty = loud ? 0 : past.empty + 1;
  }
  past.head = to;
  if (loud) past.empty = 0;
}
/** For the pictures in the Library: as if the sound had been going on. */
function before(past: Rows, now: number[]): void {
  for (let i = 0; i < ROWS; i++) feed(past, now.map((v, k) => v * (0.55 + 0.45 * Math.sin(i * 0.23 + k * 0.4) * Math.cos(i * 0.11 - k * 0.17))), 1);
}
interface Falling extends Rows {
  time: number;
  now: number[];
  tops: number[];
}
export function buildSpectrum(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const planned = plan(pedal, pedal ? 300 : 280, ['style', 'fall', 'tilt', 'range'], ['in']);
  on.lay(planned);
  const box = inside(planned.pane, 6, 16);
  const { w, h } = box;
  const lit = p.look.cable;
  const style = Math.round(on.read('style'));
  const still: Mark[] = style === 2 ? [] : [
    ...[50, 100, 200, 500, 1000, 2000, 5000, 10_000].map((f) => bar(along(f) * w - 0.4, 0, 0.8, h, GRID)),
    ...[0.25, 0.5, 0.75].map((t) => bar(0, t * h - 0.4, w, 0.8, GRID)),
  ];
  on.words(([[100, '100'], [1000, '1k'], [10_000, '10k']] as const).map(([f, text]) => [text, box.x + along(f) * w, planned.pane.y + planned.pane.h - 8]));
  const sample = [style, 0.4, 3, 72, 0, 110, ...Array.from({ length: PARTS }, (_, i) => {
    const t = i / PARTS;
    return -14 - 34 * t - 16 * Math.abs(Math.sin(i * 0.37)) * (0.4 + t) + 9 * Math.exp(-(((t - 0.25) / 0.06) ** 2));
  })];
  on.show(box, still, sample, (told, time, last): Scene => {
    const [, fall = 0.4, tilt = 0, range = 72, hold = 0, strongest = 0] = told;
    const was = last as Falling | undefined;
    const past: Falling = was ?? { ...noRows(PARTS), time, now: Array<number>(PARTS).fill(0), tops: Array<number>(PARTS).fill(0) };
    const seconds = held(time - past.time, 0, 0.1);
    past.time = time;
    const frozen = hold >= 0.5;
    if (!frozen) {
      for (let i = 0; i < PARTS; i++) {
        const octaves = (along(LOW * (HIGH_END / LOW) ** ((i + 0.5) / PARTS)) - along(1000)) * Math.log2(HIGH_END / LOW);
        const d = told[6 + i] ?? -120;
        const aim = d <= -119 ? 0 : held(1 + (d + tilt * octaves) / range);
        // Up at once, and down through the whole picture in this time.
        past.now[i] = was ? Math.max(aim, past.now[i]! - seconds / fall) : aim;
        past.tops[i] = Math.max(past.now[i]!, past.tops[i]! - seconds / (fall * 6 + 1));
      }
      if (!was && time === 0 && told.length) before(past, past.now);
      else feed(past, past.now, seconds * 30);
    }
    const marks: Mark[] = [];
    if (style === 0) {
      const each = 3;
      const wide = (w / PARTS) * each;
      for (let i = 0; i < PARTS; i += each) {
        const [v, top] = [Math.max(...past.now.slice(i, i + each)), Math.max(...past.tops.slice(i, i + each))];
        const x = (i / each) * wide;
        marks.push(bar(x + 0.6, h - Math.max(1, v * h), wide - 1.2, Math.max(1, v * h), lit, 0.55 + 0.45 * v, 1));
        if (top > 0.015) marks.push(bar(x + 0.6, h - top * h - 0.7, wide - 1.2, 1.4, WHITE, 0.85, 0.7));
      }
    } else if (style === 1) {
      const wide = w / PARTS;
      past.now.forEach((v, i) => v > 0 && marks.push(bar(i * wide, h * (1 - v), wide, h * v, lit, 0.28)));
      marks.push(...line(past.tops.map((v, i): [number, number] => [(i + 0.5) * wide, h * (1 - v)]), GREY, 0.9), ...line(past.now.map((v, i): [number, number] => [(i + 0.5) * wide, h * (1 - v)]), lit, 2));
    }
    const words: Print[] = [];
    if (frozen) words.push(print('Held', w - 3, 6, RED, 'right'));
    else if (strongest > 0) words.push(print(`${noteOf(strongest, 440).name}   ${strongest < 1000 ? strongest.toFixed(0) : (strongest / 1000).toFixed(2)} ${strongest < 1000 ? 'Hz' : 'kHz'}`, w - 3, 6, WHITE, 'right'));
    const moves = `${sumOf(past.now, 200)} ${sumOf(past.tops, 200)}`;
    return {
      marks, words, past,
      look: `${style} ${moves} ${style === 2 ? past.head.toFixed(1) : ''} ${words.map((q) => q.text).join()}`,
      ...(style === 2 ? { show: { x: 0, y: 0, w, h, scene: SHOWS.waterfall, time: 0, parts: [0, 0, 0], color: lit, hue: 0, rows: past.rows, head: past.head } } : {}),
    };
  });
}

// ---------------------------------------------------------------- Stereo View
const DOTS = 256;
interface Trail {
  sets: { time: number; sum: number; dots: number[] }[];
}
export function buildStereo(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const planned = plan(pedal, pedal ? 220 : 180, ['zoom', 'trail'], ['in']);
  on.lay(planned);
  const box = inside(planned.pane, 6, 7);
  const { w, h } = box;
  const lit = p.look.cable;
  // The picture stands on its corner: what is the same on both sides goes straight up.
  const r = (h - 17) / 2;
  const [cx, cy] = [w / 2, r];
  const [left, right] = [4, w - 4];
  const foot = h - 10;
  const reach = w - 28;
  const at = (alike: number) => w / 2 + (held(alike, -1, 1) * reach) / 2;
  const still: Mark[] = [
    ...line([[cx, cy - r], [cx + r, cy], [cx, cy + r], [cx - r, cy], [cx, cy - r]], MIDDLE, 1),
    ...line([[cx - r / 2, cy - r / 2], [cx + r / 2, cy + r / 2]], GRID, 0.9), ...line([[cx + r / 2, cy - r / 2], [cx - r / 2, cy + r / 2]], GRID, 0.9),
    bar(at(-1), foot - 1, reach, 2, GRID, 1, 1), bar(at(0) - 0.5, foot - 3, 1, 6, GREY),
    ...[left, right].map((x) => bar(x - 2, 0, 4, 2 * r, GRID, 1, 2)),
  ];
  const k = planned.pane.y + 6 + foot + 8;
  on.words([['Against', box.x + at(-1) + 12, k], ['Wide', box.x + at(0), k], ['Mono', box.x + at(1) - 9, k]]);
  const sample = [6, 0.15, 0, 0.55, 0.3, 0.27, ...Array.from({ length: DOTS }, (_, i) => {
    const [a, c] = [Math.sin(i * 0.31) * 0.34, Math.sin(i * 1.7) * Math.cos(i * 0.13) * 0.2];
    return [a + c, a - c];
  }).flat()];
  on.show(box, still, sample, (told, time, last): Scene => {
    if (told.length < 6 + 2 * DOTS) return { marks: [], words: [], past: last, look: 'rests' };
    const [zoom = 0, trail = 0.15, hold = 0, alike = 0, l = 0, r_ = 0] = told;
    const loud = Math.max(l, r_) > 1e-4;
    const dots = told.slice(6);
    const sum = sumOf(dots, 2000);
    const old = (last as Trail | undefined)?.sets ?? [];
    const frozen = hold >= 0.5;
    const newest = old.at(-1);
    const sets = (newest?.sum === sum ? old : [...old, { time, sum, dots }]).filter((s, i, all) => i === all.length - 1 || frozen || time - s.time < trail).slice(-7);
    const gain = (10 ** (zoom / 20)) * r;
    const marks: Mark[] = [];
    sets.forEach((s, i) => {
      const fresh = i === sets.length - 1;
      const alpha = fresh ? 0.95 : Math.max(0.08, 0.5 * (1 - (frozen ? sets.length - 1 - i : ((time - s.time) / trail) * 7) / 7));
      const size = fresh ? 1 : 0.85;
      for (let q = 0; q < DOTS; q++) {
        const [a, c] = [s.dots[2 * q]!, s.dots[2 * q + 1]!];
        if (!a && !c) continue;
        let [x, y] = [((c - a) / 2) * gain, (-(a + c) / 2) * gain];
        // What is too loud for the picture stays at its edge.
        const far = (Math.abs(x) + Math.abs(y)) / r;
        if (far > 1) [x, y] = [x / far, y / far];
        marks.push(dot(cx + x, cy + y, size, fresh ? pale(lit, 0.35) : lit, alpha));
      }
    });
    // From -60 dB.
    const tall = (v: number) => held(1 + (20 * Math.log10(Math.max(v, 1e-6))) / 60) * 2 * r;
    for (const [x, v] of [[left, l], [right, r_]] as const) if (tall(v) > 1) marks.push(bar(x - 2, 2 * r - tall(v), 4, tall(v), lit, 1, 2));
    if (loud) marks.push(bar(at(alike) - 2.5, foot - 4.5, 5, 9, alike < -0.1 ? RED : WHITE, 1, 2.5));
    const words = frozen ? [print('Held', w - 12, 5, RED, 'right')] : [];
    const aged = sets.length > 1 && !frozen ? time.toFixed(2) : '';
    return { marks, words, past: { sets } satisfies Trail, look: `${sum} ${alike.toFixed(2)} ${tall(l).toFixed(0)} ${tall(r_).toFixed(0)} ${zoom} ${aged} ${frozen}` };
  });
}

// ----------------------------------------------------------------- Visualizer
const BANDS = 48;
/** A marble, in heights of the picture. */
interface Marble {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
}
interface Dance extends Rows {
  time: number;
  moved: number;
  hits: number;
  now: number[];
  parts: [number, number, number];
  marbles: Marble[];
  pistons: number[];
}
/** Where a piston rests, and how far it comes up. */
const [REST, STROKE] = [0.13, 0.36];
const PULL = 3.4;
/** One step of the marbles: they fall, the pistons throw them, and they push each other away. */
export function toss(all: Marble[], pistons: number[], before: number[], wide: number, seconds: number, hit: boolean): void {
  const each = wide / BALLS;
  all.forEach((q, i) => {
    if (hit) q.vx += (((i * 7) % 5) - 2) * 0.11;
    q.vy -= PULL * seconds;
    q.x += q.vx * seconds;
    q.y += q.vy * seconds;
    if (q.x < q.r || q.x > wide - q.r) [q.x, q.vx] = [held(q.x, q.r, wide - q.r), -q.vx * 0.7];
    if (q.y > 1 - q.r) [q.y, q.vy] = [1 - q.r, -Math.abs(q.vy) * 0.4];
    const k = held(Math.floor(q.x / each), 0, BALLS - 1);
    const floor = pistons[k]! + q.r;
    if (q.y < floor) {
      const lifts = Math.max(0, (pistons[k]! - before[k]!) / seconds);
      q.y = floor;
      // Hardly any fall is none, or it would tremble for ever.
      q.vy = Math.max(lifts * 1.15, q.vy < -0.25 ? -q.vy * 0.45 : 0);
      // It finds its way back to the middle of the plate.
      q.vx = q.vx * Math.exp(-3 * seconds) + ((k + 0.5) * each - q.x) * 5 * seconds;
      if (!q.vy && Math.abs(q.vx) < 0.004 && Math.abs((k + 0.5) * each - q.x) < 0.01) q.vx = 0;
    }
  });
  for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) {
    const [a, b] = [all[i]!, all[k]!];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const far = Math.hypot(dx, dy) || 1e-3;
    const into = a.r + b.r - far;
    if (into <= 0) continue;
    const [nx, ny] = [far > 1e-3 ? dx / far : 1, dy / far];
    [a.x, a.y, b.x, b.y] = [a.x - (nx * into) / 2, a.y - (ny * into) / 2, b.x + (nx * into) / 2, b.y + (ny * into) / 2];
    const meet = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (meet < 0) {
      const push = -meet * 0.85;
      [a.vx, a.vy, b.vx, b.vy] = [a.vx - nx * push, a.vy - ny * push, b.vx + nx * push, b.vy + ny * push];
    }
  }
}
export function buildVisualizer(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const planned = plan(pedal, pedal ? 360 : 320, ['scene', 'color', 'motion', 'react'], ['in'], false);
  on.lay(planned);
  // A click shows the next one.
  p.touches = { ...planned.pane, at: () => ({ go: () => void m.edit(on.set({ scene: (Math.round(on.read('scene')) + 1) % SCENES.length })) }) };
  const box = inside(planned.pane, 3);
  const { w, h } = box;
  const wide = w / h;
  const sample = [on.read('scene'), on.read('color'), 50, 100, 0.8, 0.6, 0.5, 3, ...Array.from({ length: BANDS }, (_, i) => -6 - 22 * Math.abs(Math.sin(i * 0.45)) - i * 0.3)];
  on.show(box, [], sample, (told, time, last): Scene => {
    const [scene = on.read('scene'), color = on.read('color'), motion = 50, react = 100, bass = 0, middle = 0, highs = 0, hits = 0] = told;
    const was = last as Dance | undefined;
    const past: Dance = was ?? {
      ...noRows(BANDS), time, moved: 7, hits, now: Array<number>(BANDS).fill(0), parts: [0, 0, 0], pistons: Array<number>(BALLS).fill(REST),
      marbles: Array.from({ length: BALLS }, (_, i) => ({ x: ((i + 0.5) / BALLS) * wide, y: REST + 0.06, r: Math.min(0.085, (wide / BALLS) * (0.3 + 0.06 * ((i * 5) % 3))), vx: 0, vy: 0 })),
    };
    const seconds = held(time - past.time, 0, 0.1);
    past.time = time;
    const much = react / 100;
    const library = !was && time === 0 && told.length > 0;
    // The core tells it about 30 times in a second, and the picture goes there smoothly. It rises more quickly than it falls.
    const toward = (from: number, to: number, falls: number) => (library ? to : from + (to - from) * (1 - Math.exp(-seconds * (to > from ? 45 : falls))));
    for (let i = 0; i < BANDS; i++) {
      const d = told[8 + i] ?? -120;
      // The higher parts are quieter, and should be seen as well.
      past.now[i] = toward(past.now[i]!, d <= -119 ? 0 : held(1 + (d + i * 0.55) / 42) ** 1.5 * much, 9);
      if (past.now[i]! < 1e-3) past.now[i] = 0;
    }
    past.parts = ([bass, middle, highs] as const).map((v, i) => {
      const to = toward(past.parts[i]!, held(v * much, 0, 1.5), 10);
      return to < 1e-3 ? 0 : to;
    }) as Dance['parts'];
    const loud = held(past.parts[0] + past.parts[1] / 2, 0, 1);
    // In silence everything comes to rest, and then there is nothing to draw.
    past.moved = (past.moved + seconds * loud * (0.1 + motion / 30)) % 10_000;
    if (library) before(past, past.now);
    else feed(past, past.now, seconds * (16 + motion * 0.5));
    const which = held(Math.round(scene), 0, SCENES.length - 1);
    if (which === SHOWS.marbles) {
      const hit = hits !== past.hits;
      const aims = past.pistons.map((_, k) => REST + STROKE * held(Math.max(...past.now.slice(Math.floor((k * 40) / BALLS), Math.floor(((k + 1) * 40) / BALLS))), 0, 1.3));
      if (library) {
        past.pistons = aims;
        past.marbles.forEach((q, i) => (q.y = aims[i]! + q.r + 0.11 * ((i * 7) % 4)));
      }
      const steps = Math.ceil(seconds * 240);
      for (let i = 0; i < steps; i++) {
        const old = past.pistons;
        past.pistons = old.map((v, k) => {
          const next = v + (aims[k]! - v) * (1 - Math.exp(-(seconds / steps) * 38));
          return Math.abs(aims[k]! - next) < 1e-4 ? aims[k]! : next;
        });
        toss(past.marbles, past.pistons, old, wide, seconds / steps, hit && !i);
      }
    }
    past.hits = hits;
    const moves = [past.moved.toFixed(3), past.head.toFixed(2), past.parts.map((v) => v.toFixed(2)), sumOf(past.now, 200), which === SHOWS.marbles ? past.marbles.map((q) => `${q.x.toFixed(3)} ${q.y.toFixed(3)}`).join() : ''].join(' ');
    const still = past.empty >= ROWS && !loud && (which !== SHOWS.marbles || past.marbles.every((q) => !q.vx && !q.vy));
    return {
      marks: [], words: [], past, lively: !still, look: `${which} ${color.toFixed(1)} ${moves}`,
      show: { x: 0, y: 0, w, h, scene: which, time: past.moved, parts: past.parts, color: p.look.cable, hue: color / 100, rows: past.rows, head: past.head, balls: past.marbles.map((q) => [q.x, q.y, q.r]), pistons: past.pistons },
    };
  });
}
