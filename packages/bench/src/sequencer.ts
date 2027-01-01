/* The Sequencer module: a melody of eight steps on a screen, with a knob for each note and a key that makes it a rest. */
import { rgb, type Mark, type Rgb } from '@livepatch/gear';
import { toTravel, type Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { fitted, foot, gripsOf, heading, KINDS, knob, part, say, sides, valueOf, word, type Piece } from './gear.ts';
import { rings, type Box, type Grip } from './screens.ts';
import { HIGH, jacksOf } from './synth.ts';

const STEPS = 8;
/** As wide as the Keyboard. */
const W = 350;
const EACH = 30;
const GRID = rgb('#1d242b');
const MIDDLE = rgb('#3a444e');
const DIM = rgb('#56616c');
const WHITE: Rgb = [1, 1, 1];
/** From lower left, for a note of -24 to 24 semitones. */
const high = (note: number) => 0.5 + Math.round(note) / 48;

/** As a pedal its name is below, its jacks are in the sides, and a foot starts and stops it. */
export function buildSequencer(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  // The same face, moved by this much.
  const [dx, dy] = pedal ? [50, -18] : [0, 0];
  const PANE: Box = { x: 10 + dx, y: 36 + dy, w: STEPS * EACH + 8, h: 80 };
  const PICTURE: Box = { x: PANE.x + 4, y: PANE.y + 7, w: STEPS * EACH, h: PANE.h - 14 };
  const [NOTES, KEYS, RIGHT] = [142 + dy, 184 + dy, 304 + dx];
  const params = m.kind(b.kind)?.params ?? [];
  const of = (param: string) => params.find((q) => q.id === param);
  const read = (param: string) => {
    const spec = of(param);
    return spec ? valueOf(b, param, spec) : 0;
  };
  const lit = p.look.cable;
  if (pedal) {
    Object.assign(p, { w: 460, h: 240, round: 4.5 });
    heading(p, id, b.name, KINDS[b.kind]!.title, 16, 214, 340, 24);
    part(p, 'name', 'Name', [16, 214], [12, 190, 360, 230]);
    sides(p, id, m.kind(b.kind), [['clock', 60], ['reset', 100], ['clockOut', 60], ['pitch', 100], ['gate', 140]], 33);
  } else {
    Object.assign(p, { form: 'module', w: W, h: HIGH });
    p.names.set('name', { block: id });
    p.words.push(fitted(word(p, b.name, W / 2, 18, 17, { font: 'heavy', names: 'name', part: 'name' }), W - 60, 8));
  }

  p.panes = [{ part: 'screen', ...PANE }];
  const steps = Math.round(read('steps'));
  const bar = (x: number, y: number, w: number, h: number, color: Rgb, alpha = 1): Mark => ({ kind: 'bar', x, y, w, h, color, alpha });
  const marks: Mark[] = [-24, -12, 0, 12, 24].map((note) => bar(PICTURE.x, PICTURE.y + (1 - high(note)) * PICTURE.h - 0.4, PICTURE.w, 0.8, note ? GRID : MIDDLE));
  const grips: Grip[] = [];
  const stages: Mark[][] = [];
  for (let i = 0; i < STEPS; i++) {
    const [note, on] = [read(`note${i + 1}`), read(`on${i + 1}`) >= 0.5];
    const left = PICTURE.x + i * EACH;
    const y = PICTURE.y + (1 - high(note)) * PICTURE.h;
    const plays = i < steps;
    // Down to the bottom, so that the melody reads as a shape. A rest is only a thin line.
    if (on) marks.push(bar(left + 3, y, EACH - 6, PICTURE.y + PICTURE.h - y, lit, plays ? 0.2 : 0.06));
    marks.push({ ...bar(left + 3, y - (on ? 2 : 0.6), EACH - 6, on ? 4 : 1.2, plays && on ? lit : DIM), r: on ? 2 : 0.6 });
    stages.push([
      bar(left + 1, PANE.y + 2, EACH - 2, PANE.h - 4, WHITE, 0.13),
      ...(on ? [{ ...bar(left + 3, y - 2, EACH - 6, 4, WHITE), r: 2 }] : []),
    ]);
    grips.push({ id: `note${i + 1}`, at: [(i + 0.5) / STEPS, high(note)], way: 'up', line: EACH / 2, drawn: true, set: (_, to) => ({ [`note${i + 1}`]: Math.round((to - 0.5) * 48) }) });
  }
  // Where it starts again.
  if (steps < STEPS) marks.push(bar(PICTURE.x + steps * EACH - 0.6, PANE.y + 2, 1.2, PANE.h - 4, WHITE, 0.5));
  p.drawn = [...marks, ...rings(PICTURE, lit, grips)];
  p.stages = stages;
  p.grips = gripsOf({ marks: [], scale: [], rings: [], grips }, PICTURE, id, b, params, 'screen');
  part(p, 'screen', 'Screen', [PANE.x, PANE.y], [PANE.x - 4, PANE.y - 4, PANE.x + PANE.w + 4, PANE.y + PANE.h + 4]);

  for (let i = 0; i < STEPS; i++) {
    const x = PICTURE.x + (i + 0.5) * EACH;
    const [note, on] = [of(`note${i + 1}`), of(`on${i + 1}`)];
    if (note) {
      const value = valueOf(b, note.id, note);
      p.controls.push({ id: note.id, type: 'knob', x, y: NOTES, r: 9, length: 0, value: toTravel(note, value) });
      p.actions.set(note.id, { does: 'param', block: id, param: note.id, spec: note });
      p.words.push(fitted(word(p, say(note, value), x, NOTES + 20, 8.5, { color: p.look.soft }), EACH - 4, 6.5));
    }
    if (on) {
      p.controls.push({ id: on.id, type: 'key', x, y: KEYS, r: 11, length: 21, value: valueOf(b, on.id, on) >= 0.5 ? 1 : 0, lit });
      p.actions.set(on.id, { does: 'param', block: id, param: on.id, spec: on });
      p.words.push(word(p, String(i + 1), x, KEYS + 18, 8));
    }
  }

  for (const [param, x, y, r] of [['tempo', RIGHT, 58 + dy, 18], ['steps', RIGHT - 22, 124 + dy, 11], ['gate', RIGHT + 22, 124 + dy, 11], ['glide', pedal ? RIGHT : RIGHT - 22, KEYS, 11]] as const) {
    const spec = of(param);
    if (!spec) continue;
    knob(p, id, b, param, spec, x, y, r, 43);
    part(p, param, p.style.labels?.[param] ?? spec.title, [x, y], [x - 21, y - r - 6, x + 21, y + r + 26]);
  }
  const run = of('run');
  if (run && pedal) foot(p, id, b, run, 424, 206);
  else if (run) {
    p.controls.push({ id: 'run', type: 'key', x: RIGHT + 22, y: KEYS, r: 11, length: 21, value: valueOf(b, 'run', run) >= 0.5 ? 1 : 0, lit });
    p.actions.set('run', { does: 'param', block: id, param: 'run', spec: run });
    p.names.set('label run', { block: id, label: { id: 'run', usual: run.title } });
    p.words.push(fitted(word(p, p.style.labels?.['run'] ?? run.title, RIGHT + 22, KEYS + 23, 8.5, { names: 'label run' }), 40, 6.5));
  }
  if (!pedal) jacksOf(p, id, m.kind(b.kind), [['clock', 29, 243], ['reset', 65, 243], ['clockOut', 254, 243], ['pitch', 290, 243], ['gate', 326, 243]]);
}
