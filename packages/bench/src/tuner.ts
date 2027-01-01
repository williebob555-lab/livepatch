/* The tuner. The core says what it hears: the pitch in hertz, how sure that is, and where A4 and the tolerance stand with
   their CV. The name of the note and the five pictures are made here, from the same sums as its CV jacks (tuner.rs in
   crates/lp-core/src/blocks), so a picture that says "in tune" goes with a lock jack that is high. */
import { rgb, type Mark, type Rgb, type Word } from '@livepatch/gear';
import type { Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { fitted, foot, gripsOf, heading, key, KINDS, knob, part, sides, valueOf, type Piece } from './gear.ts';
import { rings, type Box, type Grip, type Read } from './screens.ts';
import { jacksOf, line, moduleName } from './synth.ts';

export const TUNER = 'tuner';
/** By the number of its `view`. */
export const VIEWS = ['Needle', 'Strobe', 'Bars', 'Ring', 'History'];
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const [GREEN, AMBER, RED] = [rgb('#3ddc84'), rgb('#ffc93c'), rgb('#ff5a48')];
const [WHITE, DIM, FAINT, GLASS]: [Rgb, Rgb, Rgb, Rgb] = [[1, 1, 1], rgb('#8b95a0'), rgb('#39424b'), rgb('#0b0d10')];
/** Cents at both ends of a picture. */
const MOST = 50;
/** How sure the core has to be for a note to be shown. */
const SURE = 0.15;

export interface Note {
  name: string;
  /** From the nearest note, -50 to 50. */
  cents: number;
}
/** What this pitch is called. Another name for the same sound, as for a trumpet in B flat, changes no cents. */
export function noteOf(hertz: number, a4: number, transpose = 0, flats = false): Note {
  const at = 69 + 12 * Math.log2(hertz / a4);
  const near = Math.round(at);
  const midi = near + Math.round(transpose);
  return { name: `${(flats ? FLATS : SHARPS)[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`, cents: (at - near) * 100 };
}

/** What a picture keeps from one moment to the next. Times are in seconds. */
interface Past {
  time: number;
  /** Where the pointer is, which has some weight. */
  needle: number;
  /** How far the stripes have gone, in the widest ones. */
  gone: number;
  /** The last seconds, as cents, or NaN where nothing was heard. */
  trail: [time: number, cents: number][];
}
interface Heard extends Past {
  live: boolean;
  cents: number;
  tolerance: number;
  color: Rgb;
}
interface View {
  /** What is always there. `tolerance` is the one that is set. */
  still(box: Box, tolerance: number): Mark[];
  moves(box: Box, now: Heard): Mark[];
  /** Where the tolerance can be dragged. Places are in the box, from its upper left. */
  edge?(box: Box, tolerance: number): { at: [number, number]; set(x: number, y: number): number };
}
const held = (cents: number) => Math.max(-MOST, Math.min(MOST, cents));
const dot = (x: number, y: number, r: number, color: Rgb): Mark => ({ kind: 'bar', x: x - r, y: y - r, w: 2 * r, h: 2 * r, r, color });
const colorOf = (cents: number, tolerance: number): Rgb => (Math.abs(cents) <= tolerance ? GREEN : Math.abs(cents) <= Math.max(15, tolerance * 3) ? AMBER : RED);

// -------------------------------------------------------------- needle and ring
/** A scale on a part of a circle, with its middle at the top. */
interface Dial {
  x: number;
  y: number;
  r: number;
  /** From the top to an end, in radians. */
  span: number;
}
const spot = ({ x, y, r, span }: Dial, cents: number, far = 1): [number, number] => {
  const a = (cents / MOST) * span;
  return [x + Math.sin(a) * r * far, y - Math.cos(a) * r * far];
};
function bow(dial: Dial, from: number, to: number, color: Rgb, thick: number): Mark[] {
  const n = Math.max(1, Math.ceil((Math.abs(to - from) / MOST) * dial.span * dial.r / 4));
  return line(Array.from({ length: n + 1 }, (_, i) => spot(dial, from + ((to - from) * i) / n)), color, thick);
}
const centsAt = ({ x, y, span }: Dial, px: number, py: number) => (Math.abs(Math.atan2(px - x, y - py)) / span) * MOST;

const needleOn = ({ w, h, x, y }: Box): Dial => {
  const span = 1;
  return { x: x + w / 2, y: y + h - 5, r: Math.min(h - 9, (w / 2 - 4) / Math.sin(span)), span };
};
const needle: View = {
  still(box, tolerance) {
    const dial = needleOn(box);
    const marks = [...bow(dial, -MOST, MOST, FAINT, 1.4), ...bow(dial, -tolerance, tolerance, GREEN, 3.4)];
    for (let c = -MOST; c <= MOST; c += 10) marks.push(...line([spot(dial, c), spot(dial, c, c % MOST ? 0.92 : 0.84)], c ? DIM : WHITE, c % MOST ? 0.9 : 1.5));
    return marks;
  },
  moves(box, { live, needle: at, color }) {
    const dial = needleOn(box);
    const tip = spot(dial, at, 0.95);
    const shaft: [number, number][] = [[dial.x, dial.y], tip];
    return [...line(shaft, GLASS, 5), ...line(shaft, live ? color : DIM, 2.3), dot(dial.x, dial.y, 4.6, live ? color : DIM), dot(dial.x, dial.y, 1.8, GLASS)];
  },
  edge(box, tolerance) {
    const dial = needleOn(box);
    return { at: spot(dial, tolerance), set: (x, y) => centsAt(dial, x, y) };
  },
};
const ringOn = ({ w, h, x, y }: Box): Dial => ({ x: x + w / 2, y: y + h / 2 + 1, r: Math.min(w, h) / 2 - 5, span: Math.PI * 0.8 });
const ring: View = {
  still(box, tolerance) {
    const dial = ringOn(box);
    return [...bow(dial, -MOST, MOST, FAINT, 5), ...bow(dial, -tolerance, tolerance, rgb('#1f7a4b'), 5), ...line([spot(dial, 0, 0.84), spot(dial, 0, 0.7)], WHITE, 1.5)];
  },
  moves(box, { live, needle: at, color }) {
    if (!live) return [];
    const dial = ringOn(box);
    // As much of it as the note is off, from the top.
    return [...bow(dial, 0, at, color, 5), dot(...spot(dial, at), 5, color), dot(...spot(dial, at), 2, GLASS)];
  },
  edge(box, tolerance) {
    const dial = ringOn(box);
    return { at: spot(dial, tolerance), set: (x, y) => centsAt(dial, x, y) };
  },
};

// ---------------------------------------------------------------------- strobe
/** As on a strobe tuner, each row has stripes half as wide. They stand still when the note is right, and the
    eye sees that better than whether something is in the middle. */
const ROWS = [1, 2, 4];
const WIDEST = 5;
/** Widest stripes that go by in a second at 50 cents. More would seem to turn back, at the pace of the levels. */
const PACE = 2.6;
const rowsIn = ({ x, y, w, h }: Box) => ROWS.map((fine, i) => ({ fine, x, w, y: y + 7 + (i * (h - 14)) / ROWS.length, h: (h - 14) / ROWS.length - 2 }));
const strobe: View = {
  still: (box) => {
    const middle = box.x + box.w / 2;
    return [
      ...rowsIn(box).map(({ x, y, w, h }): Mark => ({ kind: 'bar', x, y, w, h, r: 1.5, color: rgb('#171c21') })),
      ...[box.y, box.y + box.h - 5].map((y): Mark => ({ kind: 'bar', x: middle - 1, y, w: 2, h: 5, r: 1, color: WHITE })),
    ];
  },
  moves(box, { live, gone, color }) {
    return rowsIn(box).flatMap(({ fine, x, y, w, h }) => {
      const pitch = w / WIDEST / fine;
      const start = ((gone * w) / WIDEST) % pitch;
      const marks: Mark[] = [];
      for (let left = start - pitch; left < w; left += pitch) {
        const [a, b] = [Math.max(0, left), Math.min(w, left + pitch / 2)];
        // At rest it is hardly lit, or nothing would seem to be in tune.
        if (b - a > 0.3) marks.push({ kind: 'bar', x: x + a, y, w: b - a, h, r: Math.min(1, (b - a) / 2), color, alpha: live ? 0.92 : 0.16 });
      }
      return marks;
    });
  },
};

// ------------------------------------------------------------------------ bars
const SIDE = 10;
const lampsIn = ({ x, y, w, h }: Box) => Array.from({ length: 2 * SIDE + 1 }, (_, i) => {
  const step = w / (2 * SIDE + 1);
  const n = i - SIDE;
  const tall = h * (n ? 0.42 + 0.03 * Math.abs(n) : 0.95);
  return { n, mark: { kind: 'bar' as const, x: x + i * step + 0.7, y: y + (h - tall) / 2, w: step - 1.4, h: tall, r: 1.2 } };
});
const lampColor = (n: number): Rgb => (!n ? GREEN : Math.abs(n) <= 4 ? AMBER : RED);
const bars: View = {
  still: (box) => lampsIn(box).map(({ n, mark }) => ({ ...mark, color: lampColor(n), alpha: 0.15 })),
  moves(box, { live, needle: at, cents, tolerance }) {
    if (!live) return [];
    const right = Math.abs(cents) <= tolerance;
    // Out of tune there is always one lit that says to which side.
    const off = Math.sign(at) * Math.max(1, Math.round((Math.abs(at) / MOST) * SIDE));
    return lampsIn(box).filter(({ n }) => (right ? !n : n && Math.sign(n) === Math.sign(off) && Math.abs(n) <= Math.abs(off))).map(({ n, mark }) => ({ ...mark, color: lampColor(n) }));
  },
};

// --------------------------------------------------------------------- history
const SECONDS = 5;
const heightOf = ({ y, h }: Box, cents: number) => y + h / 2 - (held(cents) / MOST) * (h / 2 - 2);
const history: View = {
  still(box, tolerance) {
    const [top, bottom] = [heightOf(box, tolerance), heightOf(box, -tolerance)];
    return [
      { kind: 'bar', x: box.x, y: top, w: box.w, h: bottom - top, color: GREEN, alpha: 0.2 },
      ...[-MOST, -25, 25, MOST].map((c): Mark => ({ kind: 'bar', x: box.x, y: heightOf(box, c) - 0.4, w: box.w, h: 0.8, color: FAINT, alpha: 0.7 })),
      { kind: 'bar', x: box.x, y: heightOf(box, 0) - 0.5, w: box.w, h: 1, color: DIM },
    ];
  },
  moves(box, { trail, time, tolerance }) {
    const marks: Mark[] = [];
    const place = ([t, c]: [number, number]): [number, number] => [box.x + box.w * (1 - (time - t) / SECONDS), heightOf(box, c)];
    for (let i = 1; i < trail.length; i++) {
      const [a, b] = [trail[i - 1]!, trail[i]!];
      // A new note is another line.
      if (Number.isNaN(a[1]) || Number.isNaN(b[1]) || Math.abs(a[1] - b[1]) > 40 || place(a)[0] < box.x) continue;
      marks.push(...line([place(a), place(b)], colorOf(b[1], tolerance), 2));
    }
    return marks;
  },
  edge: (box, tolerance) => ({ at: [box.x + box.w - 8, heightOf(box, tolerance)], set: (_, y) => ((box.y + box.h / 2 - y) / (box.h / 2 - 2)) * MOST }),
};
const PICTURES = [needle, strobe, bars, ring, history];

// ------------------------------------------------------------------ the screen
/** The note stands on the left, and the picture has the rest. */
export function split({ w, h }: Box): { says: Box; shows: Box } {
  const wide = Math.round(w * 0.37);
  return { says: { x: 0, y: 0, w: wide, h }, shows: { x: wide + 4, y: 0, w: w - wide - 4, h } };
}
/** As on a piece, but from the corner of the screen. */
export type Print = Omit<Word, 'part' | 'names'>;
export interface Picture {
  marks: Mark[];
  words: Print[];
  /** Goes to the next call. */
  past: Past;
  /** The same for two pictures that look the same. */
  look: string;
}
function draw(read: Read, box: Box, told: Iterable<number> | undefined, time: number, last: Past | undefined): Picture {
  const [hertz = 0, sure = 0, a4 = 440, tolerance = 5] = told ?? [];
  const live = hertz > 0 && sure >= SURE;
  const { name, cents } = live ? noteOf(hertz, a4, read('transpose'), read('flats') >= 0.5) : { name: '–', cents: 0 };
  const before = last ?? { time, needle: -MOST, gone: 0, trail: [] };
  const seconds = Math.max(0, Math.min(0.2, time - before.time));
  // With nothing to show it falls back to its stop, like the needle of a meter without power.
  const aim = live ? held(cents) : -MOST;
  const near = before.needle + (aim - before.needle) * (1 - Math.exp(-seconds * (live ? 14 : 5)));
  const view = Math.max(0, Math.min(PICTURES.length - 1, Math.round(read('view'))));
  const past: Past = {
    time,
    needle: Math.abs(aim - near) < 0.05 || !last ? aim : near,
    gone: (before.gone + (live ? (cents / MOST) * PACE * seconds : 0)) % 1,
    trail: PICTURES[view] === history ? [...before.trail.filter(([t]) => time - t <= SECONDS), [time, live ? cents : NaN] as [number, number]] : [],
  };
  if (past.gone < 0) past.gone += 1;
  const color = live ? colorOf(cents, tolerance) : DIM;
  const { says, shows } = split(box);
  const middle = says.w / 2;
  const words: Print[] = [fitted({ text: name, x: middle, y: box.h * 0.33, size: box.h * 0.44, font: 'heavy', color }, says.w, 8)];
  if (live) {
    const off = cents.toFixed(1).replace('-0.0', '0.0').replace('-', '−');
    words.push(
      fitted({ text: `${cents >= 0.05 ? '+' : ''}${off} cents`, x: middle, y: box.h * 0.69, size: box.h * 0.15, color: WHITE }, says.w, 5),
      fitted({ text: `${hertz.toFixed(hertz < 1000 ? 2 : 1)} Hz`, x: middle, y: box.h * 0.89, size: box.h * 0.13, color: DIM }, says.w, 5),
    );
  }
  const marks = PICTURES[view]!.moves(shows, { ...past, live, cents: held(cents), tolerance, color });
  const moving = PICTURES[view] === history ? (past.trail.some(([, c]) => !Number.isNaN(c)) ? time : 0) : PICTURES[view] === strobe ? past.gone.toFixed(3) : past.needle.toFixed(1);
  return { marks, words, past, look: [words.map((q) => q.text).join(), moving, color.join(), tolerance].join(' ') };
}

/** Its screen in this pane. */
function screen(p: Piece, id: string, b: Block, m: Mirror, pane: Box): void {
  const params = m.kind(TUNER)?.params ?? [];
  const read: Read = (param) => {
    const spec = params.find((q) => q.id === param);
    return spec ? valueOf(b, param, spec) : 0;
  };
  const box: Box = { x: pane.x + 8, y: pane.y + 7, w: pane.w - 16, h: pane.h - 14 };
  const { shows } = split(box);
  const tolerance = read('tolerance');
  const view = PICTURES[Math.round(read('view'))] ?? needle;
  const edge = view.edge?.(shows, tolerance);
  // The grip counts from the lower left of the whole screen, 0 to 1.
  const grips: Grip[] = edge ? [{ id: 'tolerance', at: [edge.at[0] / box.w, 1 - edge.at[1] / box.h], way: view === history ? 'up' : 'both', set: (x, y) => ({ tolerance: edge.set(x * box.w, (1 - y) * box.h) }) }] : [];
  const onPane = (q: Mark) => ({ ...q, x: q.x + box.x, y: q.y + box.y, part: 'screen' });
  p.panes = [{ part: 'screen', ...pane }];
  p.drawn = [...view.still(shows, tolerance).map(onPane), ...rings(box, p.look.cable, grips).map((q) => ({ ...q, part: 'screen' }))];
  p.grips = gripsOf({ marks: [], scale: [], rings: [], grips }, box, id, b, params, 'screen');
  p.moving = { part: 'screen', ...box, block: id, sample: [110.35, 1, 440, tolerance], draw: (told, time, past) => draw(read, box, told, time, past as Past | undefined) };
}

export function buildTuner(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const kind = m.kind(TUNER);
  const params = kind?.params ?? [];
  const spec = (param: string) => params.find((q) => q.id === param);
  const knobs = ['a4', 'tolerance', 'transpose', 'speed', 'view'];
  if (!pedal) {
    Object.assign(p, { form: 'module', w: 220, h: 260 });
    moduleName(p, id, b.name);
    screen(p, id, b, m, { x: 10, y: 34, w: 200, h: 84 });
    knobs.forEach((param, i) => {
      const s = spec(param);
      if (s) knob(p, id, b, param, s, 26 + 42 * i, 140, 10, 42);
    });
    for (const [param, x] of [['flats', 84], ['mute', 136]] as const) {
      const s = spec(param);
      if (s) key(p, id, b, s, x, 190);
    }
    jacksOf(p, id, kind, [['in', 26, 243], ['out', 68, 243], ['pitch', 110, 243], ['cents', 152, 243], ['lock', 194, 243]]);
    return;
  }
  Object.assign(p, { w: 300, h: 280, round: 4.5 });
  sides(p, id, kind, [['in', 200], ['out', 140], ['pitch', 180], ['cents', 220], ['lock', 260]], 32);
  const pane: Box = { x: 14, y: 14, w: 272, h: 104 };
  screen(p, id, b, m, pane);
  part(p, 'screen', 'Screen', [pane.x, pane.y], [pane.x - 5, pane.y - 5, pane.x + pane.w + 5, pane.y + pane.h + 5]);
  knobs.forEach((param, i) => {
    const s = spec(param);
    if (!s) return;
    const [x, y] = [36 + 46 * i, 143];
    knob(p, id, b, param, s, x, y, 12, 44);
    part(p, param, p.style.labels?.[param] ?? s.title, [x, y], [x - 23, y - 20, x + 23, y + 35]);
  });
  const [flats, mute] = [spec('flats'), spec('mute')];
  if (flats) {
    key(p, id, b, flats, 152, 226);
    part(p, 'flats', flats.title, [152, 226], [131, 212, 173, 254]);
  }
  if (mute) {
    foot(p, id, b, mute, 212, 238, 17);
    p.words.push({ ...fitted({ text: p.style.labels?.['mute'] ?? mute.title, x: 212, y: 266, size: 8.5, color: p.look.ink }, 40, 6.5), part: 'mute', names: 'label mute' });
    p.names.set('label mute', { block: id, label: { id: 'mute', usual: mute.title } });
    part(p, 'mute', mute.title, [212, 238], [193, 197, 231, 273]);
  }
  heading(p, id, b.name, KINDS[TUNER]!.title, 14, 252, 112, 24);
  part(p, 'name', 'Name', [14, 252], [11, 226, 128, 268]);
}
