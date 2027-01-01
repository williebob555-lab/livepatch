/* The Parametric EQ: eight bands, of which one at a time has the knobs. All of them are dots on the screen: across is the
   frequency, up is the gain, or for a cut how much it rings. The sums are those of parametric.rs in crates/lp-core/src/blocks,
   and so is the order of what the core tells. */
import { inVolts } from './units.ts';
import { rgb, type Mark, type Rgb, type Word } from '@livepatch/gear';
import type { Block, Edit, Param } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { fitted, foot, GLASS_INK, gripsOf, heading, key, KINDS, knob, part, sides, valueOf, width, word, type Hold, type Piece } from './gear.ts';
import { along, gainAt, HIGHEST, LOWEST, type Band, type Box, type Grip, type Read } from './screens.ts';
import { jacksOf, line, moduleName } from './synth.ts';

export const PARAMETRIC = 'parametric-eq';
const BANDS = 8;
/** By the number of a band's `type`, and by that of its `slope`. */
export const TYPES = ['Low cut', 'Low shelf', 'Bell', 'High shelf', 'High cut', 'Notch', 'Band pass'];
export const SLOPES = ['12 dB/oct', '24 dB/oct', '36 dB/oct', '48 dB/oct'];
const [LOW_CUT, LOW_SHELF, BELL, HIGH_SHELF, HIGH_CUT, NOTCH] = [0, 1, 2, 3, 4, 5];
const COLORS = ['#ff6b5e', '#ff9f43', '#ffd23f', '#6ee07a', '#35d0c0', '#58a6ff', '#a78bfa', '#f472b6'].map(rgb);
const [WHITE, GLASS, GRID, ZERO, GREY, SOUND]: [Rgb, Rgb, Rgb, Rgb, Rgb, Rgb] = [[1, 1, 1], rgb('#0b0d10'), rgb('#1d242b'), rgb('#56616c'), rgb('#87919b'), rgb('#5b7186')];
/** Decibels from the middle of the screen to its upper edge. */
const MOST = 20;
/** The sound behind the curve: what stands at the lower and the upper edge, in decibels. A cut for each octave below
    1 kHz and a lift for each above it, because music has less there and it would look empty. */
const [FLOOR, CEILING, TILT] = [-84, 0, 3];
/** How much of its height it falls in a second. */
const FALL = 0.9;

export interface Filter {
  on: boolean;
  type: number;
  hertz: number;
  gain: number;
  q: number;
  /** Stages of 12 dB per octave, less one. */
  slope: number;
}
const hasGain = (type: number) => type === LOW_SHELF || type === BELL || type === HIGH_SHELF;
const isCut = (type: number) => type === LOW_CUT || type === HIGH_CUT;
/** What one band does, as `gainAt` takes it. */
export function partsOf({ on, type, hertz, gain, q, slope }: Filter): Band[] {
  if (!on || (hasGain(type) && !gain)) return [];
  const a = 10 ** (gain / 40);
  if (type === LOW_SHELF) return [{ hertz, k: 1 / q, g: 1 / Math.sqrt(a), m: [1, (a - 1) / q, a * a - 1] }];
  if (type === HIGH_SHELF) return [{ hertz, k: 1 / q, g: Math.sqrt(a), m: [a * a, ((1 - a) * a) / q, 1 - a * a] }];
  if (type === BELL) return [{ hertz, k: 1 / (q * a), g: 1, m: [1, (a * a - 1) / (q * a), 0] }];
  if (!isCut(type)) return [{ hertz, k: 1 / q, g: 1, m: type === NOTCH ? [1, -1 / q, 0] : [0, 1 / q, 0] }];
  const n = slope + 1;
  return Array.from({ length: n }, (_, i) => {
    const k = (2 * Math.cos(((2 * (n - 1 - i) + 1) * Math.PI) / (4 * n))) / (i ? 1 : q * Math.SQRT2);
    return { hertz, k, g: 1, m: type === LOW_CUT ? [1, -k, -1] : [0, 0, 1] };
  });
}

/** Which band has the knobs, by block. It is a view, as which mix a mixer shows, so undo leaves it alone. */
const chosen = new Map<string, number>();
const NAMES = ['band', 'type', 'freq', 'gain', 'q', 'slope'] as const;
const filterOf = (read: Read, n: number): Filter => {
  const [on, type, hertz, gain, q, slope] = NAMES.map((name) => read(name + n)) as [number, number, number, number, number, number];
  return { on: on >= 0.5, type: Math.round(type), hertz, gain, q, slope: Math.round(slope) };
};
const all = <T>(make: (n: number) => T): T[] => Array.from({ length: BANDS }, (_, i) => make(i + 1));
/** How high its dot is, in decibels. That of a cut is on the curve, where it bends. */
const highOf = ({ type, gain, q }: Filter) => (hasGain(type) ? gain : isCut(type) ? 20 * Math.log10(q) : 0);
const up = (decibels: number) => 0.5 + decibels / MOST / 2;
const held = (v: number) => Math.max(0, Math.min(1, v));
const hertzAt = (x: number) => LOWEST * (HIGHEST / LOWEST) ** held(x);

interface Past {
  time: number;
  /** How high each part of the sound stands. */
  sound: number[];
}
export interface Screen {
  marks: Mark[];
  words: Omit<Word, 'part' | 'names'>[];
  past: Past;
  look: string;
}

/** Its screen, and what hands can do there. */
function screen(p: Piece, id: string, b: Block, m: Mirror, pane: Box, picked: number): void {
  const params = m.kind(PARAMETRIC)?.params ?? [];
  const read: Read = (param) => {
    const spec = params.find((q) => q.id === param);
    return spec ? valueOf(b, param, spec) : 0;
  };
  const rate = m.status?.rate || 96_000;
  const box: Box = { x: pane.x + 8, y: pane.y + 6, w: pane.w - 30, h: pane.h - 20 };
  const works = read('on') >= 0.5;
  const filters = all((n) => filterOf(read, n));
  const output = read('output');

  // What does not move. Everything here counts from the corner of the box.
  const [X, Y] = [(t: number) => t * box.w, (decibels: number) => (1 - held(up(decibels))) * box.h];
  const curve = (list: Filter[], color: Rgb, thick: number): Mark[] => {
    const bands = list.flatMap(partsOf);
    const sharp = list.filter((f) => f.on).flatMap((f) => [-0.02, -0.005, 0, 0.005, 0.02].map((d) => along(f.hertz) + d)).filter((t) => t > 0 && t < 1);
    const steps = Math.round(box.w / 2.5);
    const places = [...Array.from({ length: steps + 1 }, (_, i) => i / steps), ...sharp].sort((a, b) => a - b).map((t): [number, number] => [t, gainAt(bands, hertzAt(t), rate) + output]);
    // Below the picture there is nothing to see. Above it the line stays at the edge.
    const runs: [number, number][][] = [[]];
    for (const [t, d] of places) {
      if (d > -MOST) runs[runs.length - 1]!.push([X(t), Y(d)]);
      else if (runs[runs.length - 1]!.length) {
        runs[runs.length - 1]!.push([X(t), box.h]);
        runs.push([]);
      }
    }
    return runs.flatMap((run) => line(run, color, thick));
  };
  const grid: Mark[] = [
    ...[50, 100, 200, 500, 1000, 2000, 5000, 10_000].map((f): Mark => ({ kind: 'bar', x: X(along(f)) - 0.4, y: 0, w: 0.8, h: box.h, color: GRID })),
    ...[-12, -6, 0, 6, 12].map((d): Mark => ({ kind: 'bar', x: 0, y: Y(d) - 0.4, w: box.w, h: 0.8, color: d ? GRID : ZERO })),
  ];
  const dots = (list: Filter[], alpha: number): Mark[] => list.flatMap((f, i): Mark[] => {
    if (!f.on) return [];
    const [x, y, r] = [X(along(f.hertz)), Y(highOf(f)), i + 1 === picked ? 6.4 : 5];
    const dot = (r: number, color: Rgb): Mark => ({ kind: 'bar', x: x - r, y: y - r, w: 2 * r, h: 2 * r, r, color, alpha });
    return [...(i + 1 === picked ? [dot(r + 1.5, WHITE)] : []), dot(r, works ? COLORS[i]! : GREY)];
  });
  const own = filters[picked - 1]!;
  const fill: Mark[] = [];
  if (works && own.on) {
    const bands = partsOf(own);
    const n = Math.round(box.w / 2);
    for (let i = 0; i < n; i++) {
      const [zero, y] = [Y(0), Y(gainAt(bands, hertzAt((i + 0.5) / n), rate))];
      if (Math.abs(zero - y) > 0.4) fill.push({ kind: 'bar', x: (i * box.w) / n, y: Math.min(zero, y), w: box.w / n, h: Math.abs(zero - y), color: COLORS[picked - 1]!, alpha: 0.28 });
    }
  }
  const still = [...fill, ...curve(filters, works ? WHITE : GREY, 2), ...dots(filters, 1)];
  const words = filters.flatMap((f, i) => (f.on ? [{ text: String(i + 1), x: X(along(f.hertz)), y: Y(highOf(f)), size: i + 1 === picked ? 8.5 : 7, font: 'heavy' as const, middle: true, color: GLASS }] : []));
  const set = filters.map((f) => (f.on ? [f.type, f.hertz, f.gain, f.q, f.slope] : [-1, 0, 0, 0, 0]));

  const draw = (told: Iterable<number> | undefined, time: number, last: Past | undefined): Screen => {
    const numbers = told ? [...told] : [];
    const live = numbers[0] === 1;
    const seconds = last ? Math.max(0, Math.min(0.2, time - last.time)) : 1;
    const columns = numbers.slice(1 + BANDS * 5);
    const sound = Array.from({ length: Math.max(columns.length, last?.sound.length ?? 0) }, (_, i, { length } = columns) => {
      const octaves = Math.log2(hertzAt((i + 0.5) / (length || 1)) / 1000);
      const now = live && columns[i] !== undefined ? held((columns[i]! + TILT * octaves - FLOOR) / (CEILING - FLOOR)) : 0;
      return Math.max(now, (last?.sound[i] ?? 0) - FALL * seconds);
    });
    const marks: Mark[] = [...grid];
    sound.forEach((v, i) => v * box.h > 0.5 && marks.push({ kind: 'bar', x: (i * box.w) / sound.length, y: box.h * (1 - v), w: box.w / sound.length - 0.6, h: box.h * v, color: SOUND, alpha: 0.42 }));
    // Where CV has the bands now, see-through like the ghost of a knob.
    let moved = '';
    if (live) {
      const now = all((n): Filter => {
        const [type, hertz, gain, q, slope] = numbers.slice(1 + (n - 1) * 5, 1 + n * 5) as [number, number, number, number, number];
        return { on: type >= 0, type: Math.max(0, Math.round(type)), hertz, gain, q, slope: Math.round(slope) };
      });
      const other = (f: Filter, i: number) => {
        const [type, hertz, gain, q, slope] = set[i]!;
        return f.on !== type! >= 0 || (f.on && (f.type !== type || Math.abs(Math.log(f.hertz / hertz!)) > 0.004 || (hasGain(f.type) && Math.abs(f.gain - gain!) > 0.05) || Math.abs(Math.log(f.q / q!)) > 0.01 || (isCut(f.type) && f.slope !== slope)));
      };
      const ghosts = now.map((f, i) => ({ ...f, on: f.on && steered.has(i + 1) && other(f, i) }));
      if (now.some((f, i) => steered.has(i + 1) && other(f, i))) {
        const list = now.map((f, i) => (steered.has(i + 1) ? f : filters[i]!));
        marks.push(...curve(list, WHITE, 2).map((q) => ({ ...q, alpha: 0.45 })), ...dots(ghosts, 0.5));
        moved = now.map((f) => [f.on, f.type, f.hertz.toFixed(f.hertz < 200 ? 1 : 0), f.gain.toFixed(1), f.q.toFixed(2), f.slope].join()).join();
      }
    }
    return { marks: [...marks, ...still], words, past: { time, sound }, look: [sound.map((v) => Math.round(v * box.h * 2)).join(), moved].join(' ') };
  };
  // Without this, a knob that is turned would show a ghost for as long as the core is behind the hand.
  const steered = new Set(Object.values(m.patch.cables).flatMap((c) => ('param' in c.to && c.to.block === id ? [Number(c.to.param.match(/^(?:band|type|freq|gain|q|slope)(\d)$/)?.[1])] : [])));

  const pick = (n: number) => () => void chosen.set(id, n);
  const grips = filters.flatMap((f, i): (Grip & { n: number })[] => {
    const n = i + 1;
    if (!f.on) return [];
    return [{
      n, id: `band ${n}`, at: [along(f.hertz), up(highOf(f))], way: hasGain(f.type) || isCut(f.type) ? 'both' : 'across', drawn: true,
      ...(hasGain(f.type) ? { zero: () => 0.5 } : isCut(f.type) ? { zero: () => up(20 * Math.log10(0.71)) } : {}),
      set: (x, y) => {
        const decibels = (y - 0.5) * 2 * MOST;
        return { [`freq${n}`]: hertzAt(x), ...(hasGain(f.type) ? { [`gain${n}`]: Math.abs(decibels) < 0.05 ? 0 : decibels } : isCut(f.type) ? { [`q${n}`]: 10 ** (decibels / 20) } : {}) };
      },
    }];
  });
  const to = (values: Record<string, number | null>): Edit[] => Object.entries(values).map(([param, value]) => ({ edit: 'setParam', id, param, value }));
  const first = (n: number): Edit[] => to({ [`band${n}`]: 0 });
  p.panes = [{ part: 'screen', ...pane }];
  p.grips = gripsOf({ marks: [], scale: [], rings: [], grips }, box, id, b, params, 'screen').map((hold, i): Hold => {
    const { n } = grips[i]!;
    const f = filters[n - 1]!;
    return {
      ...hold,
      pick: pick(n),
      twice: () => first(n),
      wheel: (by) => {
        const spec = params.find((q) => q.id === `q${n}`)!;
        const now = valueOf(m.patch.blocks[id] ?? b, spec.id, spec);
        return to({ [spec.id]: Math.max(spec.min, Math.min(spec.max, now * 2 ** by)) });
      },
      menu: () => [
        ...TYPES.flatMap((title, type) => (type === f.type ? [] : [{ text: `Make band ${n} a ${title.toLowerCase()}`, edits: to({ [`type${n}`]: type }) }])),
        { text: `Turn band ${n} off`, edits: first(n) },
      ],
    };
  });
  p.adds = {
    ...box,
    none: 'All eight bands are in use. Double-click a dot to free one.',
    at: (x, y) => {
      const free = filters.findIndex((f) => !f.on) + 1;
      if (!free) return null;
      chosen.set(id, free);
      return to({ [`band${free}`]: 1, [`type${free}`]: BELL, [`freq${free}`]: hertzAt(x), [`gain${free}`]: Math.max(-18, Math.min(18, (y - 0.5) * 2 * MOST)), [`q${free}`]: 1 });
    },
  };
  const say = (text: string, x: number, y: number) => p.words.push(word(p, text, x, y, 7.5, { part: 'screen', color: GLASS_INK }));
  for (const [text, f] of [['50', 50], ['100', 100], ['200', 200], ['500', 500], ['1k', 1000], ['2k', 2000], ['5k', 5000], ['10k', 10_000]] as const) say(text, box.x + X(along(f)), pane.y + pane.h - 7);
  for (const d of [12, 6, 0, -6, -12]) say(inVolts() ? `${Math.round(100 * 10 ** (d / 20))}%` : d > 0 ? `+${d}` : String(d).replace('-', '−'), pane.x + pane.w - 11, box.y + Y(d));
  // Without the core, as in the Library, some sound of its own.
  const sample = [1, ...set.flat(), ...Array.from({ length: 96 }, (_, i) => -38 - 9 * Math.sin(i * 0.7) ** 2 - 7 * Math.sin(i * 0.23 + 1) - ((i - 40) / 12) ** 2 - TILT * Math.log2(hertzAt((i + 0.5) / 96) / 1000))];
  p.moving = { part: 'screen', ...box, block: id, sample, draw: (told, time, past) => draw(told, time, past as Past | undefined) };
}

interface Plan {
  pane: Box;
  /** The row of bands: its height, the middle of the first, and from one to the next. */
  bands: [y: number, x: number, step: number];
  /** The knobs: their height and size, the key of the band, and the four knobs. */
  row: { y: number; r: number; on: number; knobs: [number, number, number, number]; output: number; most: number };
}
const PEDAL: Plan = { pane: { x: 14, y: 14, w: 412, h: 154 }, bands: [189, 80, 40], row: { y: 228, r: 13, on: 76, knobs: [128, 184, 240, 296], output: 368, most: 54 } };
const MODULE: Plan = { pane: { x: 10, y: 32, w: 360, h: 102 }, bands: [150, 57, 38], row: { y: 184, r: 10, on: 30, knobs: [88, 142, 196, 250], output: 312, most: 50 } };

export function buildParametric(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const kind = m.kind(PARAMETRIC);
  const spec = (param: string) => kind?.params.find((q) => q.id === param);
  const isOn = (n: number) => {
    const s = spec(`band${n}`);
    return !!s && valueOf(b, s.id, s) >= 0.5;
  };
  const picked = chosen.get(id) ?? (all((n) => n).find((n) => isOn(n) && n > 2) ?? 3);
  const { pane, bands, row } = pedal ? PEDAL : MODULE;
  if (pedal) {
    Object.assign(p, { w: 440, h: 320, round: 4.5 });
    sides(p, id, kind, [['in', 220], ['out', 220]]);
  } else {
    Object.assign(p, { form: 'module', w: 380, h: 260 });
    moduleName(p, id, b.name);
  }
  screen(p, id, b, m, pane, picked);
  part(p, 'screen', 'Screen', [pane.x, pane.y], [pane.x - 5, pane.y - 5, pane.x + pane.w + 5, pane.y + pane.h + 5]);

  // One key for each band. It is lit while the band is on, and the line below it says which one has the knobs.
  const [high, left, step] = bands;
  p.drawn = [];
  for (let n = 1; n <= BANDS; n++) {
    const [x, on, color] = [left + (n - 1) * step, isOn(n), COLORS[n - 1]!];
    p.controls.push({ id: `pick ${n}`, part: 'bands', type: 'key', x, y: high, r: 11, length: 21, value: on ? 1 : 0, lit: color });
    p.actions.set(`pick ${n}`, { does: 'view', go: () => void chosen.set(id, n) });
    p.words.push(word(p, String(n), x, high, 10, { font: 'heavy', part: 'bands', middle: true, color: on ? GLASS : WHITE }));
    if (n === picked) p.drawn.push({ kind: 'ring', part: 'bands', x: x - 13.5, y: high - 13, w: 27, h: 26, r: 5, line: 1.3, color: p.look.ink });
  }
  part(p, 'bands', 'Bands', [left, high], [left - 15, high - 15, left + 7 * step + 15, high + 15]);

  const { y, r, most } = row;
  /** Each place has the same name whatever band it is for. */
  const put = (param: string, name: string, title: string, x: number) => {
    const s = spec(param);
    if (!s) return;
    const words = p.words.length;
    if (s.unit === 'switch') key(p, id, b, { ...s, title }, x, y, COLORS[picked - 1]!);
    else knob(p, id, b, param, { ...s, title }, x, y, r, most);
    const label = p.style.labels?.[name];
    p.controls[p.controls.length - 1]!.part = name;
    p.actions.set(param, { does: 'param', block: id, param, spec: s });
    p.names.delete(`label ${param}`);
    p.names.set(`label ${name}`, { block: id, label: { id: name, usual: title } });
    p.words.slice(words).forEach((w, i) => Object.assign(w, { part: name, ...(i ? {} : { names: `label ${name}`, ...(label ? fitted({ ...w, text: label }, most, 6.5) : {}) }) }));
    part(p, name, label ?? title, [x, y], [x - most / 2, y - r - 7, x + most / 2, y + r + (s.unit === 'switch' ? 16 : 26)]);
  };
  const type = Math.round(valueOf(b, `type${picked}`, spec(`type${picked}`) ?? ({ default: BELL } as Param)));
  put(`band${picked}`, 'band', `Band ${picked}`, row.on);
  put(`type${picked}`, 'type', 'Type', row.knobs[0]);
  put(`freq${picked}`, 'freq', 'Freq', row.knobs[1]);
  // A cut has no gain, but it can be steeper.
  if (hasGain(type)) put(`gain${picked}`, 'gain', 'Gain', row.knobs[2]);
  else if (isCut(type)) put(`slope${picked}`, 'gain', 'Slope', row.knobs[2]);
  put(`q${picked}`, 'q', 'Q', row.knobs[3]);
  put('output', 'output', 'Output', row.output);
  p.stands = (param) => `pick ${param.match(/\d$/)?.[0]}`;

  const on = spec('on');
  if (!pedal) {
    if (on) key(p, id, b, on, 190, 232);
    jacksOf(p, id, kind, [['in', 30, 243], ['out', 350, 243]]);
    return;
  }
  if (on) foot(p, id, b, on, 404, 291);
  const title = KINDS[PARAMETRIC]!.title;
  heading(p, id, b.name, title, 14, 298, 340, 24);
  part(p, 'name', 'Name', [14, 298], [11, 274, 16 + Math.min(340, width(b.name, 24, 'heavy')), 313]);
}
