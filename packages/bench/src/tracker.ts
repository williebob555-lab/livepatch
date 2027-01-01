/* The pitch tracker. Its screen shows the note that it hears, the line that goes out of its Pitch jack in the last
   seconds, and how loud that is against where the gate opens. The core says all of it (tracker.rs in
   crates/lp-core/src/blocks). */
import { rgb, type Mark, type Rgb } from '@livepatch/gear';
import type { Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { fitted, gripsOf, heading, key, KINDS, knob, part, sides, valueOf, type Piece } from './gear.ts';
import { rings, type Box, type Grip, type Read } from './screens.ts';
import { jacksOf, line, moduleName } from './synth.ts';
import { noteOf, split, type Picture, type Print } from './tuner.ts';

export const TRACKER = 'tracker';
const [WHITE, DIM, FAINT, OPEN]: [Rgb, Rgb, Rgb, Rgb] = [[1, 1, 1], rgb('#8b95a0'), rgb('#20262c'), rgb('#ffc93c')];
const SECONDS = 4;
/** So many semitones are seen at least. */
const SPAN = 14;
/** Which of the twelve are black keys. */
const BLACK = [1, 3, 6, 8, 10];

interface Past {
  time: number;
  /** The pitch in semitones from middle C, or NaN while the gate is shut, and how loud. */
  trail: [time: number, pitch: number, level: number][];
  /** The lowest semitone in the picture, and how many there are. */
  low: number;
  span: number;
}

/** A share of the bar for a level from 0 to 1: 50 decibels of it. */
const along = (level: number) => Math.max(0, Math.min(1, 1 + (20 * Math.log10(Math.max(level, 1e-6))) / 50));
const levelAt = (share: number) => 10 ** (((share - 1) * 50) / 20);

/** The line has the room above the bar. */
function rooms(box: Box): { roll: Box; bar: Box } {
  const high = Math.max(5, box.h * 0.09);
  return { roll: { ...box, h: box.h - high - 5 }, bar: { ...box, y: box.y + box.h - high, h: high } };
}

function draw(box: Box, told: Iterable<number> | undefined, time: number, last: Past | undefined): Picture {
  const [hertz = 0, gate = 0, level = 0, threshold = 0.04, pitch = 0] = told ?? [];
  const open = gate > 0.5 && hertz > 0;
  const { says, shows } = split(box);
  const { roll, bar } = rooms(shows);
  const trail: Past['trail'] = [...(last?.trail ?? []).filter(([t]) => time - t <= SECONDS), [time, open ? pitch * 120 : NaN, level]];

  // It moves and grows slowly to where the notes are.
  const notes = trail.flatMap(([, n]) => (Number.isNaN(n) ? [] : [n]));
  const [least, most] = notes.length ? [Math.min(...notes) - 2, Math.max(...notes) + 2] : [last?.low ?? -7, (last?.low ?? -7) + (last?.span ?? SPAN)];
  const span = Math.max(SPAN, most - least);
  const low = (least + most - span) / 2;
  const way = last ? 1 - Math.exp(-Math.max(0, Math.min(0.2, time - last.time)) * 6) : 1;
  const past: Past = { time, trail, low: last ? last.low + (low - last.low) * way : low, span: last ? last.span + (span - last.span) * way : span };

  const marks: Mark[] = [];
  const each = roll.h / past.span;
  const height = (note: number) => roll.y + roll.h - (note - past.low) * each;
  for (let note = Math.ceil(past.low - 0.5); note <= past.low + past.span + 0.5; note++) {
    const key = ((note % 12) + 12) % 12;
    const [top, bottom] = [Math.max(roll.y, height(note + 0.5)), Math.min(roll.y + roll.h, height(note - 0.5))];
    if (!BLACK.includes(key) && bottom - top > 0.5) marks.push({ kind: 'bar', x: roll.x, y: top + 0.3, w: roll.w, h: bottom - top - 0.6, color: FAINT, alpha: key ? 0.75 : 1 });
  }
  const at = ([t, note]: Past['trail'][number]): [number, number] => [roll.x + roll.w * (1 - (time - t) / SECONDS), Math.max(roll.y, Math.min(roll.y + roll.h, height(note)))];
  for (let i = 1; i < trail.length; i++) {
    const [a, b] = [trail[i - 1]!, trail[i]!];
    // Between two notes there is no line, so that a melody reads as notes.
    if (Number.isNaN(a[1]) || Number.isNaN(b[1]) || Math.abs(a[1] - b[1]) > 0.8) continue;
    marks.push(...line([at(a), at(b)], OPEN, 1.4 + 2.4 * along(b[2])));
  }
  const loud = along(level) * bar.w;
  if (loud > 1) marks.push({ kind: 'bar', x: bar.x, y: bar.y, w: loud, h: bar.h, r: Math.min(1.5, loud / 2), color: open ? OPEN : DIM });
  const edge = bar.x + along(threshold) * bar.w;
  marks.push({ kind: 'bar', x: edge - 0.7, y: bar.y - 2, w: 1.4, h: bar.h + 3, r: 0.7, color: WHITE });

  const heard = hertz > 0 ? noteOf(hertz, 440) : null;
  const middle = says.w / 2;
  const words: Print[] = [fitted({ text: heard?.name ?? '–', x: middle, y: box.h * 0.38, size: box.h * 0.46, font: 'heavy', color: open ? OPEN : DIM }, says.w, 8)];
  if (heard) words.push(fitted({ text: `${hertz.toFixed(1)} Hz`, x: middle, y: box.h * 0.8, size: box.h * 0.15, color: open ? WHITE : DIM }, says.w, 5));
  return { marks, words, past: past as unknown as Picture['past'], look: [words.map((q) => q.text).join(), open, loud.toFixed(1), threshold.toFixed(4), notes.length ? time : 0].join(' ') };
}

function screen(p: Piece, id: string, b: Block, m: Mirror, pane: Box): void {
  const params = m.kind(TRACKER)?.params ?? [];
  const read: Read = (param) => {
    const spec = params.find((q) => q.id === param);
    return spec ? valueOf(b, param, spec) : 0;
  };
  const box: Box = { x: pane.x + 8, y: pane.y + 7, w: pane.w - 16, h: pane.h - 14 };
  const { bar } = rooms(split(box).shows);
  // The grip counts from the lower left of the whole screen, 0 to 1. The knob is in volts.
  const grips: Grip[] = [{ id: 'threshold', at: [(bar.x + along(read('threshold') / 10) * bar.w) / box.w, 1 - (bar.y + bar.h / 2) / box.h], way: 'across', set: (x) => ({ threshold: 10 * levelAt((x * box.w - bar.x) / bar.w) }) }];
  p.panes = [{ part: 'screen', ...pane }];
  p.drawn = [
    { kind: 'bar', x: box.x + bar.x, y: box.y + bar.y, w: bar.w, h: bar.h, r: 1.5, color: FAINT, part: 'screen' },
    ...rings(box, p.look.cable, grips).map((q) => ({ ...q, part: 'screen' })),
  ];
  p.grips = gripsOf({ marks: [], scale: [], rings: [], grips }, box, id, b, params, 'screen');
  p.moving = { part: 'screen', ...box, block: id, sample: [196, 1, 0.3, 0.04, -0.0417], draw: (told, time, past) => draw(box, told, time, past as unknown as Past | undefined) };
}

export function buildTracker(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const kind = m.kind(TRACKER);
  const spec = (param: string) => kind?.params.find((q) => q.id === param);
  const knobs = ['gain', 'threshold', 'lowest', 'glide'];
  const snap = spec('snap');
  if (!pedal) {
    Object.assign(p, { form: 'module', w: 180, h: 260 });
    moduleName(p, id, b.name);
    screen(p, id, b, m, { x: 10, y: 34, w: 160, h: 80 });
    knobs.forEach((param, i) => {
      const s = spec(param);
      if (s) knob(p, id, b, param, s, 27 + 42 * i, 137, 10, 42);
    });
    if (snap) key(p, id, b, snap, 90, 188);
    jacksOf(p, id, kind, [['in', 27, 243], ['pitch', 69, 243], ['gate', 111, 243], ['level', 153, 243]]);
    return;
  }
  Object.assign(p, { w: 260, h: 260, round: 4.5 });
  sides(p, id, kind, [['in', 180], ['pitch', 140], ['gate', 180], ['level', 220]], 36);
  const pane: Box = { x: 14, y: 14, w: 232, h: 96 };
  screen(p, id, b, m, pane);
  part(p, 'screen', 'Screen', [pane.x, pane.y], [pane.x - 5, pane.y - 5, pane.x + pane.w + 5, pane.y + pane.h + 5]);
  knobs.forEach((param, i) => {
    const s = spec(param);
    if (!s) return;
    const [x, y] = [36 + 49 * i, 135];
    knob(p, id, b, param, s, x, y, 12, 47);
    part(p, param, p.style.labels?.[param] ?? s.title, [x, y], [x - 24, y - 20, x + 24, y + 35]);
  });
  if (snap) {
    key(p, id, b, snap, 183, 208);
    part(p, 'snap', snap.title, [183, 208], [162, 194, 204, 236]);
  }
  heading(p, id, b.name, KINDS[TRACKER]!.title, 14, 234, 146, 22);
  part(p, 'name', 'Name', [14, 234], [11, 211, 162, 250]);
}
