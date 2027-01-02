/* What moves other things: the XY Pad, Curves, Chance, Dice and the Quantizer. Each is a Eurorack module or a pedal with the
   same face. What their screens show besides the settings comes from the core (`Trace`), in the order of `trace` in
   crates/lp-core/src/blocks. The sums are those of the core, so a change there belongs here too. */
import { rgb, type Mark, type Rgb, type Show, type Word } from '@livepatch/gear';
import type { Block, Edit, Param } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { fitted, foot, GLASS_INK, heading, key, KINDS, knob, part, sides, valueOf, word, type Hold, type Piece } from './gear.ts';
import type { Box } from './screens.ts';
import { HIGH, jacksOf, line, moduleName } from './synth.ts';

export const [WHITE, GLASS, GRID, MIDDLE, DIM, GREY]: [Rgb, Rgb, Rgb, Rgb, Rgb, Rgb] = [[1, 1, 1], rgb('#0b0d10'), rgb('#1d242b'), rgb('#3a444e'), rgb('#56616c'), rgb('#87919b')];
export const held = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v));
export const bar = (x: number, y: number, w: number, h: number, color: Rgb, alpha = 1, r = 0): Mark => ({ kind: 'bar', x, y, w, h, color, alpha, r });
export const dot = (x: number, y: number, r: number, color: Rgb, alpha = 1): Mark => bar(x - r, y - r, 2 * r, 2 * r, color, alpha, r);

export type Print = Omit<Word, 'part' | 'names'>;
/** A picture that goes on by itself, see `Piece.moving`. */
export interface Scene {
  marks: Mark[];
  words: Print[];
  /** Painted by the graphics card, below the marks. Its place counts from the corner of the box too. */
  show?: Omit<Show, 'id' | 'high' | 'over'>;
  /** It moves between what the core tells, so it is drawn with every picture of the window. */
  lively?: boolean;
  past: unknown;
  look: string;
}

export interface Plan {
  w: number;
  h: number;
  pane: Box;
  knobs: [param: string, x: number, y: number, r: number, most: number][];
  keys?: [param: string, x: number, y: number][];
  feet?: [param: string, x: number, y: number, r: number][];
  /** In the face of a module: across and down. In the sides of a pedal: only down. */
  jacks: [port: string, x: number, y?: number][];
  /** Of a pedal: left end, height, room and size of its name, and room for the names of its jacks. */
  name?: [x: number, y: number, most: number, size: number];
  most?: number;
}
/** One block on its face. */
export class Face {
  readonly params: Param[];
  constructor(readonly p: Piece, readonly id: string, readonly b: Block, readonly m: Mirror) {
    this.params = m.kind(b.kind)?.params ?? [];
  }
  spec = (param: string) => this.params.find((q) => q.id === param);
  read = (param: string) => {
    const spec = this.spec(param);
    return spec ? valueOf(this.b, param, spec) : 0;
  };
  set = (values: Record<string, number>): Edit[] => Object.entries(values).flatMap(([param, value]) => {
    const spec = this.spec(param);
    return spec ? [{ edit: 'setParam', id: this.id, param, value: held(value, spec.min, spec.max) }] : [];
  });
  wired = (port: string) => Object.values(this.m.patch.cables).some((c) => 'port' in c.to && c.to.block === this.id && c.to.port === port && (c.wireless || 'port' in c.from));
  /** Everything but what is on the screen. */
  lay(plan: Plan): void {
    const { p, id, b } = this;
    const kind = this.m.kind(b.kind);
    if (plan.name) {
      const [x, y, most, size] = plan.name;
      Object.assign(p, { w: plan.w, h: plan.h, round: 4.5 });
      sides(p, id, kind, plan.jacks.map(([port, y]) => [port, y]), plan.most);
      heading(p, id, b.name, KINDS[b.kind]!.title, x, y, most, size);
      part(p, 'name', 'Name', [x, y], [x - 3, y - size * 0.5 - 12, x + most + 2, y + size * 0.5 + 3]);
    } else {
      Object.assign(p, { form: 'module', w: plan.w, h: HIGH });
      moduleName(p, id, b.name);
      jacksOf(p, id, kind, plan.jacks.map(([port, x, y]) => [port, x, y!]));
    }
    const { pane } = plan;
    p.panes = [{ part: 'screen', ...pane }];
    part(p, 'screen', 'Screen', [pane.x, pane.y], [pane.x - 5, pane.y - 5, pane.x + pane.w + 5, pane.y + pane.h + 5]);
    for (const [param, x, y, r, most] of plan.knobs) {
      const spec = this.spec(param);
      if (!spec) continue;
      knob(p, id, b, param, spec, x, y, r, most);
      part(p, param, p.style.labels?.[param] ?? spec.title, [x, y], [x - most / 2, y - r - 7, x + most / 2, y + r + 26]);
    }
    for (const [param, x, y] of plan.keys ?? []) {
      const spec = this.spec(param);
      if (!spec) continue;
      key(p, id, b, spec, x, y);
      part(p, param, p.style.labels?.[param] ?? spec.title, [x, y], [x - 20, y - 14, x + 20, y + 27]);
    }
    for (const [param, x, y, r] of plan.feet ?? []) {
      const spec = this.spec(param);
      if (spec) foot(p, id, b, spec, x, y, r);
    }
  }
  /** What is on the screen: `still` stays, and `draw` goes on by itself. Both count from the corner of `box`. */
  show(box: Box, still: Mark[], sample: number[], draw: (told: number[], time: number, past: unknown) => Scene): void {
    const { p, id } = this;
    // A setting changes the picture too, also while the sound rests.
    const set = JSON.stringify([this.b.params, p.look.cable]);
    p.drawn = [...(p.drawn ?? []), ...still.map((q) => ({ ...q, x: q.x + box.x, y: q.y + box.y, part: 'screen' }))];
    p.moving = { part: 'screen', ...box, block: id, sample, draw: (told, time, past) => {
      const now = draw(told ? [...told] : [], time, past);
      return { ...now, look: `${now.look} ${set}` };
    } };
  }
  /** A screen that is drawn on, anywhere. `now` is where its dot is, if it has one. */
  hand(box: Box, name: string, now: [number, number], params: string[], draws: (path: [number, number][], straight: boolean) => Edit[], more: Partial<Hold> = {}): void {
    this.p.grips = [...(this.p.grips ?? []), {
      ...box, id: name, part: 'screen', draws,
      grip: { id: name, at: now, way: 'both', drawn: true, set: () => ({}) },
      edits: (x, y) => draws([[x, y]], false),
      now: () => this.set(Object.fromEntries(params.map((param) => [param, this.read(param)]))),
      ...more,
    }];
  }
  words(list: [text: string, x: number, y: number][]): void {
    for (const [text, x, y] of list) this.p.words.push(word(this.p, text, x, y, 7.5, { part: 'screen', color: GLASS_INK }));
  }
}
/** The colour, nearer to white. */
export const pale = (c: Rgb, share = 0.5): Rgb => c.map((v) => v + (1 - v) * share) as Rgb;

// --------------------------------------------------------------------- XY Pad
/** Where the sources stand, right and up, as in `xy.rs`. */
const CORNERS: [port: string, x: number, y: number][] = [['a', -1, 1], ['b', 1, 1], ['c', -1, -1], ['d', 1, -1], ['e', 0, 1], ['f', 1, 0], ['g', 0, -1], ['h', -1, 0]];
const VOLTS = 5;
export function buildXy(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const plan: Plan = pedal
    ? { w: 340, h: 400, pane: { x: 54, y: 14, w: 232, h: 232 }, knobs: [['x', 92, 280, 13, 50], ['y', 150, 280, 13, 50], ['glide', 208, 280, 13, 50]], keys: [['even', 262, 280]], jacks: [...'abcdefgh'].map((port, i): [string, number] => [port, 40 + 40 * i]).concat([['out', 80], ['x', 160], ['y', 200]]), name: [54, 370, 230, 28], most: 26 }
    : { w: 260, h: HIGH, pane: { x: 10, y: 34, w: 148, h: 148 }, knobs: [['x', 185, 58, 12, 44], ['y', 234, 58, 12, 44], ['glide', 185, 132, 12, 44]], keys: [['even', 234, 130]], jacks: [['a', 27, 207], ['b', 65, 207], ['c', 103, 207], ['d', 141, 207], ['e', 27, 243], ['f', 65, 243], ['g', 103, 243], ['h', 141, 243], ['x', 185, 207], ['y', 234, 207], ['out', 234, 243]] };
  on.lay(plan);
  const { pane } = plan;
  const box: Box = { x: pane.x + 7, y: pane.y + 7, w: pane.w - 14, h: pane.h - 14 };
  const { w, h } = box;
  const lit = p.look.cable;
  // The letters stand a little inside, and the dot goes all the way.
  const rim = pedal ? 13 : 9;
  const at = (x: number, y: number): [number, number] => [((x + 1) / 2) * w, ((1 - y) / 2) * h];
  const grid: Mark[] = [0.25, 0.5, 0.75].flatMap((t) => [bar(t * w - 0.4, 0, 0.8, h, t === 0.5 ? MIDDLE : GRID), bar(0, t * h - 0.4, w, 0.8, t === 0.5 ? MIDDLE : GRID)]);
  const there = CORNERS.map(([port]) => on.wired(port));
  const place = [on.read('x') / VOLTS, on.read('y') / VOLTS] as [number, number];
  const sample = [place[0] * VOLTS, place[1] * VOLTS, ...CORNERS.map(() => 0)];
  on.show(box, grid, sample, (told) => {
    const now = told.length ? told : sample;
    const [x, y] = at(now[0]! / VOLTS, now[1]! / VOLTS);
    const [sx, sy] = at(...place);
    const marks: Mark[] = [];
    const words: Print[] = [];
    const gains = CORNERS.map((_, i) => now[2 + i] ?? 0);
    CORNERS.forEach(([port, px, py], i) => {
      const [cx, cy] = [rim + ((px + 1) / 2) * (w - 2 * rim), rim + ((1 - py) / 2) * (h - 2 * rim)];
      const gain = gains[i]!;
      if (there[i] && gain > 0.01) marks.push(...line([[cx, cy], [x, y]], lit, 0.8 + gain * 2.6).map((q) => ({ ...q, alpha: 0.15 + 0.5 * gain })));
      marks.push(dot(cx, cy, rim - 1, there[i] ? lit : GRID, there[i] ? 0.25 + 0.75 * gain : 1));
      words.push({ text: port.toUpperCase(), x: cx, y: cy, size: pedal ? 12 : 9, font: 'heavy', middle: true, color: there[i] ? (gain > 0.35 ? GLASS : WHITE) : DIM });
    });
    marks.push(bar(x - 0.4, 0, 0.8, h, WHITE, 0.3), bar(0, y - 0.4, w, 0.8, WHITE, 0.3));
    const r = pedal ? 8 : 6;
    // Where the hand put it, while the glide or a CV has it elsewhere.
    if (Math.hypot(x - sx, y - sy) > 1) marks.push({ kind: 'ring', x: sx - r, y: sy - r, w: 2 * r, h: 2 * r, r, line: 1, color: GREY });
    marks.push(dot(x, y, r + 1.5, GLASS), dot(x, y, r, WHITE), dot(x, y, r * 0.5, lit));
    return { marks, words, past: null, look: [x, y, sx, sy, ...gains.map((v) => v * 50)].map(Math.round).join() };
  });
  // It comes to the hand at once, and catches at the middle.
  const near = (v: number) => (Math.abs(v - 0.5) < 0.018 ? 0.5 : held(v));
  on.hand(box, 'dot', [(place[0] + 1) / 2, (place[1] + 1) / 2], ['x', 'y'], (path) => {
    const [x, y] = path[path.length - 1]!;
    return on.set({ x: (near(x) * 2 - 1) * VOLTS, y: (near(y) * 2 - 1) * VOLTS });
  });
}

// --------------------------------------------------------------------- Curves
const POINTS = 64;
/** A point of a curve is drawn, and has no control of its own. */
export const isPoint = (param: string) => /^point\d+$/.test(param);
const FORMS: [name: string, f: (t: number) => number][] = [
  ['a sine', (t) => 5 * Math.sin(2 * Math.PI * t)],
  ['a triangle', (t) => 5 - 20 * Math.abs(((t + 0.25) % 1) - 0.5)],
  ['a ramp up', (t) => -5 + (10 * t * POINTS) / (POINTS - 1)],
  ['a ramp down', (t) => 5 - (10 * t * POINTS) / (POINTS - 1)],
  ['a pluck', (t) => (t < 0.03 ? -5 + (10 * t) / 0.03 : -5 + 10 * Math.exp(-5 * (t - 0.03)) * (1 - held((t - 0.8) * 5)))],
  ['a flat line', () => 0],
];
export function buildCurves(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const time = on.wired('clock') ? 'length' : 'time';
  const plan: Plan = pedal
    ? { w: 360, h: 300, pane: { x: 14, y: 14, w: 332, h: 132 }, knobs: [[time, 110, 182, 15, 60], ['steps', 180, 182, 15, 60]], keys: [['loop', 244, 180]], jacks: [['clock', 180], ['trigger', 220], ['out', 180], ['up', 220], ['end', 260]], name: [14, 276, 260, 26], most: 34 }
    : { w: 300, h: HIGH, pane: { x: 10, y: 34, w: 280, h: 104 }, knobs: [[time, 60, 168, 12, 56], ['steps', 130, 168, 12, 56]], keys: [['loop', 200, 166]], jacks: [['clock', 28, 243], ['trigger', 66, 243], ['out', 192, 243], ['up', 232, 243], ['end', 272, 243]] };
  on.lay(plan);
  const { pane } = plan;
  const box: Box = { x: pane.x + 6, y: pane.y + 7, w: pane.w - 12, h: pane.h - 14 };
  const { w, h } = box;
  const lit = p.look.cable;
  const round = on.read('loop') >= 0.5;
  const steps = Math.round(on.read('steps'));
  const points = Array.from({ length: POINTS }, (_, i) => on.read(`point${i + 1}`));
  /** In volts, as `curve` in the core. */
  const curve = (t: number): number => {
    const place = (steps > 1 ? (Math.min(steps - 1, Math.floor(t * steps)) + 0.5) / steps : t) * POINTS;
    const i = Math.min(POINTS - 1, Math.floor(place));
    const next = points[i + 1] ?? (round ? points[0]! : points[i]!);
    return points[i]! + (next - points[i]!) * (place - i);
  };
  const Y = (volts: number) => (0.5 - volts / 10) * h;
  const still: Mark[] = [0.25, 0.5, 0.75].map((t) => bar(t * w - 0.4, 0, 0.8, h, GRID));
  still.push(...[-2.5, 0, 2.5].map((v) => bar(0, Y(v) - 0.4, w, 0.8, v ? GRID : MIDDLE)));
  const columns = Math.round(w / 3);
  for (let i = 0; i < columns; i++) {
    const y = Y(curve((i + 0.5) / columns));
    if (Math.abs(y - h / 2) > 0.5) still.push(bar((i * w) / columns, Math.min(y, h / 2), w / columns, Math.abs(y - h / 2), lit, 0.2));
  }
  const places: [number, number][] = steps > 1
    ? Array.from({ length: steps }, (_, i) => [[(i / steps) * w, Y(curve((i + 0.5) / steps))], [((i + 1) / steps) * w, Y(curve((i + 0.5) / steps))]] as [number, number][]).flat()
    : Array.from({ length: POINTS + 1 }, (_, i) => [(i / POINTS) * w, Y(i < POINTS ? points[i]! : round ? points[0]! : points[POINTS - 1]!)]);
  still.push(...line(places, lit, 2.2));
  on.show(box, still, [0.3, curve(0.3)], ([at = -1, volts = 0]) => {
    const waits = at < 0;
    const [x, y] = [(waits ? 1 : at) * w, Y(volts)];
    const marks = [...(waits ? [] : [bar(x - 0.6, 0, 1.2, h, WHITE, 0.45)]), dot(x, y, 4.6, GLASS), dot(x, y, 3.4, waits ? GREY : WHITE)];
    return { marks, words: [], past: null, look: `${waits} ${Math.round(x * 2)} ${Math.round(y * 2)}` };
  });
  const all = Array.from({ length: POINTS }, (_, i) => `point${i + 1}`);
  const write = (values: number[]) => on.set(Object.fromEntries(values.map((v, i) => [`point${i + 1}`, Math.round(held(v, -VOLTS, VOLTS) * 100) / 100])));
  on.hand(box, 'curve', [0.5, 0.5], all, (path, straight) => {
    const values = [...points];
    const went = straight && path.length > 1 ? [path[0]!, path[path.length - 1]!] : path;
    const at = (x: number) => held(x * POINTS, 0, POINTS - 1);
    const volts = (y: number) => (held(y) - 0.5) * 10;
    went.forEach(([x1, y1], k) => {
      const [x0, y0] = went[Math.max(0, k - 1)]!;
      const [from, to] = [at(x0), at(x1)];
      // Each point that the hand went over, and the one that is nearest to it now.
      for (let i = Math.ceil(Math.min(from, to)); i <= Math.max(from, to); i++) values[i] = volts(from === to ? y1 : y0 + ((y1 - y0) * (i - from)) / (to - from));
      values[Math.round(to)] = volts(y1);
    });
    return write(values);
  }, {
    // Two quick dabs are only that.
    twice: () => [],
    menu: () => [
      ...FORMS.map(([name, f]) => ({ text: `Start from ${name}`, edits: write(all.map((_, i) => f(i / POINTS))) })),
      { text: 'Smooth it', edits: write(points.map((v, i) => { const near = (k: number) => points[round ? (i + k + POINTS) % POINTS : held(i + k, 0, POINTS - 1)]!; return (near(-2) + 2 * near(-1) + 2 * v + 2 * near(1) + near(2)) / 8; })) },
      { text: 'Turn it upside down', edits: write(points.map((v) => -v)) },
      { text: 'Turn it back to front', edits: write([...points].reverse()) },
    ],
  });
}

// --------------------------------------------------------------------- Chance
const GATES = 12;
export function buildChance(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const plan: Plan = pedal
    ? { w: 200, h: 240, pane: { x: 14, y: 14, w: 172, h: 56 }, knobs: [['chance', 82, 112, 20, 60]], keys: [['latch', 134, 112]], jacks: [['in', 120], ['yes', 120], ['no', 160]], name: [14, 214, 172, 26], most: 24 }
    : { w: 110, h: HIGH, pane: { x: 10, y: 36, w: 90, h: 46 }, knobs: [['chance', 55, 114, 16, 60]], keys: [['latch', 55, 184]], jacks: [['in', 20, 243], ['yes', 55, 243], ['no', 90, 243]] };
  on.lay(plan);
  const { pane } = plan;
  const box: Box = { x: pane.x + 7, y: pane.y + 7, w: pane.w - 14, h: pane.h - 14 };
  const { w, h } = box;
  const lit = p.look.cable;
  const [yes, no] = [h * 0.22, h * 0.78];
  const n = pedal ? GATES : 7;
  const sample = [1, 9, 1, -1, 1, 1, -1, 1, -1, -1, 1, 1, -1, 1];
  // The gates of the past, each on the way that it went. The newest is at the right.
  on.show(box, [bar(0, yes - 0.4, w, 0.8, MIDDLE), bar(0, no - 0.4, w, 0.8, MIDDLE)], sample, (told) => {
    const [high = 0, count = 0, ...past] = told;
    const marks: Mark[] = [];
    past.slice(0, Math.min(n, count)).forEach((went, i) => {
      const x = w - 5 - (i * (w - 10)) / (n - 1);
      const r = i ? 2.8 : 4.4;
      const up = went > 0;
      const now = !i && high > 0.5;
      marks.push(dot(x, up ? yes : no, now ? r + 1 : r, now ? WHITE : up ? lit : GREY, i ? 1 - (0.7 * i) / n : 1));
    });
    return { marks, words: [], past: null, look: `${high} ${count} ${past.join()}` };
  });
}

// ----------------------------------------------------------------------- Dice
/** With this many sides it stops anywhere. */
export const ANY = 21;
/** Places of the pips, in thirds of a die from its middle. */
const PIPS: [number, number][][] = [[], [[0, 0]], [[-1, 1], [1, -1]], [[-1, 1], [0, 0], [1, -1]], [[-1, -1], [1, -1], [-1, 1], [1, 1]], [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]]];
/** How long it tumbles, in seconds. */
const TUMBLE = 0.22;
interface Thrown {
  count: number;
  since: number;
}
export function buildDice(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const plan: Plan = pedal
    ? { w: 240, h: 320, pane: { x: 14, y: 14, w: 212, h: 92 }, knobs: [['sides', 72, 132, 12, 46], ['low', 120, 132, 12, 46], ['high', 168, 132, 12, 46], ['loop', 72, 194, 12, 46], ['change', 120, 194, 12, 46], ['glide', 168, 194, 12, 46]], feet: [['roll', 200, 278, 18]], jacks: [['trigger', 160], ['out', 160]], name: [14, 294, 150, 28], most: 26 }
    : { w: 150, h: HIGH, pane: { x: 10, y: 34, w: 130, h: 62 }, knobs: [['sides', 27, 117, 10, 46], ['low', 75, 117, 10, 46], ['high', 123, 117, 10, 46], ['loop', 27, 175, 10, 46], ['change', 75, 175, 10, 46], ['glide', 123, 175, 10, 46]], keys: [['roll', 75, 231]], jacks: [['trigger', 24, 243], ['out', 126, 243]] };
  on.lay(plan);
  // It rolls on the press, and is no step to undo. There is nothing that stays on.
  const roll = p.actions.get('roll');
  if (roll?.does === 'param') roll.now = true;
  for (const c of p.controls) if (c.id === 'roll') c.value = 0;
  const { pane } = plan;
  const box: Box = { x: pane.x + 7, y: pane.y + 7, w: pane.w - 14, h: pane.h - 14 };
  const { w, h } = box;
  const lit = p.look.cable;
  const [sides, low, high, loop] = ['sides', 'low', 'high', 'loop'].map(on.read) as [number, number, number, number];
  const count = Math.round(sides);
  const any = count >= ANY;
  const face = (thrown: number) => Math.min(count - 1, Math.floor(thrown * count));
  const share = (thrown: number) => (any ? thrown : face(thrown) / (count - 1));
  const size = h * 0.84;
  const middle: [number, number] = [h / 2, h / 2];
  const row = loop >= 1.5 ? Math.round(loop) : pedal ? 12 : 8;
  const left = h + 8;
  const each = (w - left) / row;
  const throws = [0.75, 0.3, 0.9, 0.1, 0.55, 0.7, 0.2, 0.95, 0.4, 0.6, 0.05, 0.8, 0.35, 0.5, 0.65, 0.15];
  const [volts0, volts1] = [low, high];
  on.show(box, [], [0, ...throws], (told, time, before) => {
    const [at = 0, ...past] = told.length ? told : [0, ...throws];
    const last = before as Thrown | undefined;
    const since = last && last.count !== at ? time : last?.since ?? -Infinity;
    const gone = (time - since) / TUMBLE;
    const rolls = gone < 1;
    const turn = rolls ? (1 - gone) ** 2 * Math.PI * 1.5 : 0;
    const k = size * (rolls ? 1 - 0.18 * Math.sin(gone * Math.PI) : 1);
    const [x, y] = middle;
    // While it tumbles it shows other faces.
    const thrown = rolls && gone < 0.7 ? past[1 + Math.floor(gone * 8)]! : past[0]!;
    const marks: Mark[] = [{ ...bar(x - k / 2, y - k / 2, k, k, [0.96, 0.96, 0.94], 1, k * 0.2), turn }];
    const words: Print[] = [];
    const pips = any || count > 6 ? null : PIPS[face(thrown) + 1]!;
    if (pips) {
      const [cos, sin] = [Math.cos(turn) * k * 0.27, Math.sin(turn) * k * 0.27];
      for (const [px, py] of pips) marks.push(dot(x + px * cos - py * sin, y + px * sin + py * cos, k * 0.095, GLASS));
    } else if (!rolls || gone >= 0.7) words.push({ text: any ? (volts0 + (volts1 - volts0) * thrown).toFixed(1).replace('-', '−').replace('−0.0', '0.0') : String(face(thrown) + 1), x, y, size: size * (any ? 0.34 : 0.5), font: 'heavy', middle: true, color: GLASS });
    // The last throws. Each has its place, so that a loop stands still and the light goes through it.
    for (let i = 0; i < row; i++) {
      const slot = (((at - i) % row) + row) % row;
      const tall = 3 + share(past[i] ?? 0) * (h - 3);
      marks.push(bar(left + slot * each + each * 0.14, h - tall, each * 0.72, tall, i ? lit : WHITE, i ? 0.8 : 1, 1));
    }
    return { marks, words, past: { count: at, since } satisfies Thrown, look: `${at} ${rolls ? gone.toFixed(2) : ''}` };
  });
}

// ------------------------------------------------------------------ Quantizer
export const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** Counted in semitones from the root. */
const SCALES: [name: string, tones: number[]][] = [
  ['minor pentatonic', [0, 3, 5, 7, 10]],
  ['major pentatonic', [0, 2, 4, 7, 9]],
  ['blues', [0, 3, 5, 6, 7, 10]],
  ['major', [0, 2, 4, 5, 7, 9, 11]],
  ['minor', [0, 2, 3, 5, 7, 8, 10]],
  ['harmonic minor', [0, 2, 3, 5, 7, 8, 11]],
  ['dorian', [0, 2, 3, 5, 7, 9, 10]],
  ['phrygian', [0, 1, 3, 5, 7, 8, 10]],
  ['lydian', [0, 2, 4, 6, 7, 9, 11]],
  ['mixolydian', [0, 2, 4, 5, 7, 9, 10]],
  ['whole tones', [0, 2, 4, 6, 8, 10]],
  ['major chord', [0, 4, 7]],
  ['minor chord', [0, 3, 7]],
  ['fifths', [0, 7]],
  ['all notes', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
];
const PAST = 64;
const BLACK = [1, 3, 6, 8, 10];
interface Window {
  low: number;
  high: number;
  time: number;
}
export function buildQuantizer(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const plan: Plan = pedal
    ? { w: 320, h: 320, pane: { x: 14, y: 14, w: 292, h: 104 }, knobs: [['root', 85, 222, 12, 48], ['amount', 135, 222, 12, 48], ['octave', 185, 222, 12, 48], ['glide', 235, 222, 12, 48]], jacks: [['in', 180], ['trigger', 220], ['out', 180], ['changed', 220]], name: [14, 296, 290, 26], most: 32 }
    : { w: 210, h: HIGH, pane: { x: 10, y: 34, w: 190, h: 72 }, knobs: [['root', 30, 180, 10, 46], ['amount', 80, 180, 10, 46], ['octave', 130, 180, 10, 46], ['glide', 180, 180, 10, 46]], jacks: [['in', 24, 243], ['trigger', 60, 243], ['out', 150, 243], ['changed', 186, 243]] };
  on.lay(plan);
  const { pane } = plan;
  const lit = p.look.cable;
  const root = Math.round(on.read('root')) % 12;
  const has = Array.from({ length: 12 }, (_, i) => on.read(`tone${i + 1}`) >= 0.5);
  const tones = has.flatMap((yes, i) => (yes ? [i] : []));
  const inScale = (note: number) => has[(((note - root) % 12) + 12) % 12]!;

  // The name of the scale, and the keys beside it that go to the next.
  const found = SCALES.findIndex(([, list]) => list.join() === tones.join());
  const name = !tones.length ? 'No scale' : found < 0 ? `${ROOTS[root]}, own scale` : SCALES[found]![0] === 'all notes' ? 'All notes' : `${ROOTS[root]} ${SCALES[found]![0]}`;
  const top = pane.y + 11;
  p.words.push(fitted(word(p, name, pane.x + pane.w / 2, top, pedal ? 11 : 9.5, { part: 'screen', color: WHITE }), pane.w - 60, 6.5));
  for (const [sign, by, x] of [['‹', -1, pane.x + 13], ['›', 1, pane.x + pane.w - 13]] as const) {
    const next = SCALES[(Math.max(found, by > 0 ? -1 : 0) + by + SCALES.length) % SCALES.length]!;
    p.controls.push({ id: `scale ${by}`, part: 'screen', type: 'key', x, y: top, r: 11, length: 18, value: 1, model: 'bare' });
    p.actions.set(`scale ${by}`, { does: 'view', go: () => void m.edit(on.set(Object.fromEntries(has.map((_, i) => [`tone${i + 1}`, next[1].includes(i) ? 1 : 0])))) });
    p.words.push(word(p, sign, x, top, 15, { part: 'screen', color: GREY, middle: true }));
  }
  p.tells = new Map([-1, 1].map((by) => [`scale ${by}`, by < 0 ? 'The scale before' : 'The next scale']));

  // What comes in, thin, and the notes that it makes of it.
  const box: Box = { x: pane.x + 7, y: pane.y + 22, w: pane.w - 50, h: pane.h - 29 };
  const { w, h } = box;
  const sample = [0, 7, ...Array.from({ length: PAST }, (_, i) => 6 + 7 * Math.sin(i / 9) + 2 * Math.sin(i / 3.1)).flatMap((v) => {
    const near = Array.from({ length: 30 }, (_, k) => k - 9).filter(inScale).sort((a, c) => Math.abs(a - v) - Math.abs(c - v))[0];
    return [v, near ?? v];
  })];
  on.show(box, [], sample, (told, time, before) => {
    const last = before as Window | undefined;
    const [count = 0, note = 0, ...rest] = told;
    const past = Array.from({ length: Math.floor(rest.length / 2) }, (_, i): [number, number] => [rest[2 * i]!, rest[2 * i + 1]!]);
    const both = past.length ? past.flat() : [0];
    // An octave and a half at least, and it goes along slowly.
    const [least, most] = [Math.min(...both), Math.max(...both)];
    const wide = Math.max(18, most - least + 2);
    const aim = { low: (least + most - wide) / 2, high: (least + most + wide) / 2 };
    const part = last ? 1 - Math.exp(-Math.max(0, time - last.time) * 6) : 1;
    const window: Window = { low: last ? last.low + (aim.low - last.low) * part : aim.low, high: last ? last.high + (aim.high - last.high) * part : aim.high, time };
    const Y = (semitones: number) => held((window.high - semitones) / (window.high - window.low)) * h;
    const X = (i: number) => (i / Math.max(1, past.length - 1)) * w;
    const marks: Mark[] = [];
    if (window.high - window.low < 50) for (let n = Math.ceil(window.low); n <= window.high; n++) if (inScale(n)) marks.push(bar(0, Y(n) - 0.4, w, 0.8, (((n - root) % 12) + 12) % 12 ? GRID : MIDDLE));
    marks.push(...line(past.map(([v], i): [number, number] => [X(i), Y(v)]), DIM, 0.9));
    // Each note once, as a bar for as long as it lasted.
    let from = 0;
    past.forEach(([, n], i) => {
      if (i + 1 < past.length && past[i + 1]![1] === n && tones.length) return;
      const ends = Math.min(w, X(i + 1));
      marks.push(bar(X(from), Y(n) - 1.3, Math.max(2.2, ends - X(from)), 2.6, i + 1 === past.length ? pale(lit) : lit, 1, 1.3));
      from = i + 1;
    });
    const octave = Math.round(on.read('octave'));
    const text = told.length && tones.length ? `${ROOTS[((Math.round(note) % 12) + 12) % 12]}${4 + octave + Math.floor(Math.round(note) / 12)}` : '–';
    const words: Print[] = [{ text, x: w + 20, y: h / 2, size: pedal ? 19 : 15, font: 'heavy', middle: true, color: lit }];
    return { marks, words, past: window, look: `${count} ${text} ${window.low.toFixed(1)} ${window.high.toFixed(1)}` };
  });

  // The twelve notes, as the keys of a piano. The one that it plays has a ring.
  const pitch = pedal ? 28 : 27;
  const [blacks, whites] = pedal ? [140, 172] : [121, 147];
  const first = plan.w / 2 - 3 * pitch;
  const spots = ROOTS.map((_, note): [number, number] => {
    const before = [0, 2, 4, 5, 7, 9, 11].filter((q) => q < note).length;
    return BLACK.includes(note) ? [first + (before - 0.5) * pitch, blacks] : [first + before * pitch, whites];
  });
  ROOTS.forEach((letter, note) => {
    const spec = on.spec(`tone${((note - root + 12) % 12) + 1}`);
    if (!spec) return;
    const [x, y] = spots[note]!;
    const yes = inScale(note);
    p.controls.push({ id: spec.id, part: 'notes', type: 'key', x, y, r: 11, length: 21, value: yes ? 1 : 0, lit: note === root ? WHITE : lit });
    p.actions.set(spec.id, { does: 'param', block: id, param: spec.id, spec });
    p.words.push(word(p, letter, x, y, letter.length > 1 ? 8 : 9.5, { font: 'heavy', part: 'notes', middle: true, color: yes ? GLASS : WHITE }));
  });
  part(p, 'notes', 'Notes', [first, blacks], [first - 16, blacks - 15, first + 6 * pitch + 16, whites + 15]);
  p.lamps = (note) => {
    const at = spots[note];
    return at ? [{ kind: 'ring', part: 'notes', x: at[0] - 13, y: at[1] - 12.5, w: 26, h: 25, r: 5, line: 1.3, color: p.look.ink }] : [];
  };
}
