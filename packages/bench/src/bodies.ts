/* Two bodies for one block: a pedal with jacks in its sides, and a module for the rack. What it does, its settings and its
   cables are the same in both, so it can change at any time. Which one a block wears is `look.body`. `BODIES`
   has the kinds with several, the first being what comes out of the Library. */
import type { Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { rgb } from '@livepatch/gear';
import { fitted, GLASS_INK, gripsOf, heading, key, KINDS, knob, lookOf, part, pedal, socket, valueOf, word, type Piece } from './gear.ts';
import { screenOf, type Box } from './screens.ts';
import { buildModule } from './synth.ts';

export interface Body {
  id: string;
  title: string;
  build(p: Piece, id: string, b: Block, m: Mirror): void;
}
export const bodyOf = (b: Block): Body | undefined => {
  const all = BODIES[b.kind];
  return all?.find((q) => q.id === lookOf(b).body) ?? all?.[0];
};
const module: Body = { id: 'module', title: 'Eurorack module', build: buildModule };

/** A jack in the side, with its name beside it on the face. */
function jack(p: Piece, id: string, b: Block, m: Mirror, port: string, y: number): void {
  const spec = m.kind(b.kind)?.ports.find((q) => q.id === port);
  if (!spec) return;
  const out = spec.direction === 'out';
  const key = `jack ${port}`;
  const usual = (spec.title || port).toUpperCase();
  p.sockets.push(socket(`${id}:${port}`, out ? p.w : 0, y, out ? 1 : -1, 0, out));
  p.names.set(`label ${key}`, { block: id, label: { id: key, usual } });
  p.words.push(fitted(word(p, p.style.labels?.[key] ?? usual, out ? p.w - 21 : 21, y, 8.5, { part: key, align: out ? 'right' : 'left', names: `label ${key}` }), 24, 6));
}
function turn(p: Piece, id: string, b: Block, m: Mirror, param: string, x: number, y: number, r: number): void {
  const spec = m.kind(b.kind)?.params.find((q) => q.id === param);
  if (!spec) return;
  knob(p, id, b, param, spec, x, y, r);
  part(p, param, p.style.labels?.[param] ?? spec.title, [x, y], [x - 32, y - r - 8, x + 32, y + r + 30]);
}
/** One knob needs no more than half a pedal. */
const gain: Body = {
  id: 'pedal',
  title: 'pedal',
  build(p, id, b, m) {
    Object.assign(p, { w: 140, h: 160 });
    jack(p, id, b, m, 'in', 60);
    jack(p, id, b, m, 'out', 60);
    turn(p, id, b, m, 'gain', 70, 48, 25);
    const on = m.kind(b.kind)?.params.find((q) => q.id === 'on');
    if (on) {
      p.controls.push({ id: 'on', part: 'on', type: 'foot', x: 112, y: 132, r: 15, length: 0, value: valueOf(b, 'on', on) >= 0.5 ? 1 : 0 });
      p.actions.set('on', { does: 'param', block: id, param: 'on', spec: on });
      part(p, 'on', 'On and off', [112, 132], [94, 98, 130, 150]);
    }
    heading(p, id, b.name, KINDS[b.kind]!.title, 12, 134, 78, 22);
    part(p, 'name', 'Name', [12, 134], [9, 112, 92, 148]);
  },
};
/** Each input has its knob in the same line. */
const mix: Body = {
  id: 'pedal',
  title: 'pedal',
  build(p, id, b, m) {
    Object.assign(p, { w: 160, h: 280 });
    [1, 2, 3].forEach((n, i) => {
      jack(p, id, b, m, `in${n}`, 40 + 80 * i);
      turn(p, id, b, m, `level${n}`, 80, 34 + 80 * i, 17);
    });
    jack(p, id, b, m, 'out', 120);
    heading(p, id, b.name, KINDS[b.kind]!.title, 14, 256, 132, 24);
    part(p, 'name', 'Name', [14, 256], [11, 242, 149, 270]);
  },
};
/** An effect with a screen, as the EQ has it. */
const screened: Body = { id: 'pedal', title: 'pedal', build: (p, id, b, m) => pedal(p, id, b, m, KINDS[b.kind]!.title) };

/** The screen of an effect in this place, with what can be dragged on it. */
export function glass(p: Piece, id: string, b: Block, m: Mirror, pane: Box): void {
  const params = m.kind(b.kind)?.params ?? [];
  const read = (param: string) => {
    const spec = params.find((q) => q.id === param);
    return spec ? valueOf(b, param, spec) : 1;
  };
  const box: Box = { x: pane.x + 7, y: pane.y + 6, w: pane.w - 14, h: pane.h - 21 };
  const screen = screenOf(b.kind, read, box, p.look.cable, m.status?.rate || undefined);
  if (!screen) return;
  p.panes = [{ part: 'screen', ...pane }];
  p.drawn = [...screen.marks, ...screen.rings].map((q) => ({ ...q, part: 'screen' }));
  for (const { text, at } of screen.scale) p.words.push(word(p, text, box.x + at * box.w, pane.y + pane.h - 7.5, 7.5, { part: 'screen', color: GLASS_INK }));
  p.grips = gripsOf(screen, box, id, b, params, 'screen');
  if (b.kind === 'looper') {
    const [start, end] = [read('start') / 100, read('end') / 100];
    p.wave = { part: 'screen', ...box, block: id, from: Math.min(start, end), to: Math.max(start, end), color: AMBER };
  }
  part(p, 'screen', 'Screen', [pane.x, pane.y], [pane.x - 5, pane.y - 5, pane.x + pane.w + 5, pane.y + pane.h + 5]);
}
const [RED, GREEN, AMBER] = [rgb('#ff3b2f'), rgb('#3ddc84'), rgb('#ffb02e')];
/** Makes a control one of the keys of a tape machine. Clear only ever turns, so it has no light. */
export function asTape(p: Piece, param: string): void {
  const c = p.controls.find((q) => q.id === param);
  const action = p.actions.get(param);
  if (!c || action?.does !== 'param') return;
  action.now = true;
  if (param === 'clear') c.value = 0;
  else c.lit = param === 'record' ? RED : GREEN;
}
/** Wide, for the loop, with a footswitch each to record and to play. */
const looper: Body = {
  id: 'pedal',
  title: 'pedal',
  build(p, id, b, m) {
    Object.assign(p, { w: 300, h: 260, round: 4.5 });
    jack(p, id, b, m, 'in', 180);
    jack(p, id, b, m, 'out', 180);
    glass(p, id, b, m, { x: 14, y: 14, w: 272, h: 88 });
    ['start', 'end', 'speed', 'keep', 'mix'].forEach((param, i) => {
      const spec = m.kind(b.kind)?.params.find((q) => q.id === param);
      if (!spec) return;
      const [x, y] = [150 + (i - 2) * 52, 127];
      knob(p, id, b, param, spec, x, y, 12, 50);
      part(p, param, p.style.labels?.[param] ?? spec.title, [x, y], [x - 26, y - 20, x + 26, y + 37]);
    });
    for (const [param, x] of [['record', 178], ['play', 246]] as const) {
      const spec = m.kind(b.kind)?.params.find((q) => q.id === param);
      if (!spec) continue;
      p.controls.push({ id: param, part: param, type: 'foot', x, y: 222, r: 18, length: 0, value: valueOf(b, param, spec) >= 0.5 ? 1 : 0 });
      p.actions.set(param, { does: 'param', block: id, param, spec });
      asTape(p, param);
      p.names.set(`label ${param}`, { block: id, label: { id: param, usual: spec.title } });
      p.words.push(fitted(word(p, p.style.labels?.[param] ?? spec.title, x, 186, 10, { part: param, names: `label ${param}` }), 60, 7));
      part(p, param, spec.title, [x, 222], [x - 28, 178, x + 28, 250]);
    }
    const clear = m.kind(b.kind)?.params.find((q) => q.id === 'clear');
    if (clear) {
      key(p, id, b, clear, 126, 212);
      asTape(p, 'clear');
      part(p, 'clear', clear.title, [126, 212], [106, 198, 146, 240]);
    }
    heading(p, id, b.name, KINDS[b.kind]!.title, 14, 234, 92, 22);
    part(p, 'name', 'Name', [14, 234], [11, 211, 106, 250]);
  },
};
export const BODIES: Record<string, Body[]> = { gain: [gain, module], mix: [mix, module], delay: [screened, module], reverb: [screened, module], looper: [looper, module] };
