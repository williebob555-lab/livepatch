/* Two bodies for one block: a pedal with jacks in its sides, and a module for the rack. What it does, its settings and its
   cables are the same in both, so it can change at any time. Which one a block wears is `look.body`. `BODIES`
   has the kinds with several, the first being what comes out of the Library. */
import type { Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { fitted, heading, KINDS, knob, lookOf, part, socket, valueOf, word, type Piece } from './gear.ts';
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
export const BODIES: Record<string, Body[]> = { gain: [gain, module], mix: [mix, module] };
