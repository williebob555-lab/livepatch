/* The first skin of a custom block: a Pod Go. */
import { LOOKS, rgb, UNIT, type LookName, type Rgb } from '@livepatch/gear';
import { toTravel, type Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { lookOf, say, valueOf, type Piece } from './gear.ts';
import type { Jack, Place, Say, Skin } from './skins.ts';
import { DARK, pageOf, portalColor, seats, targetName, tiesOf } from './unit.ts';

const back = { y: 0, dx: 0, dy: -1 };
/** The jacks in its back, in the order in which new portals take them, and room for more where the real one has its name. */
const JACKS: Jack[] = [
  { ...back, id: 'in', title: 'In', x: 520, output: false, color: '#35d184' },
  { ...back, id: 'left', title: 'Main L', x: 300, output: true, color: '#4aa8ff' },
  { ...back, id: 'right', title: 'Main R', x: 260, output: true, color: '#7f8cff' },
  { ...back, id: 'return', title: 'Return', x: 400, output: false, color: '#b27cf0' },
  { ...back, id: 'send', title: 'Send', x: 360, output: true, color: '#ff8f3a' },
  { ...back, id: 'exp', title: 'Exp 2', x: 460, output: false, color: '#f5c02c', signal: 'cv' },
  { ...back, id: 'amp', title: 'Amp', x: 220, output: true, color: '#ff5a48' },
  { ...back, id: 'phones', title: 'Phones', x: 160, output: true, color: '#5fd6e0' },
  { ...back, id: 'x580', title: '', x: 580, color: '#ff7ac0' },
  { ...back, id: 'x620', title: '', x: 620, color: '#c9e265' },
  { ...back, id: 'x660', title: '', x: 660, color: '#ffb199' },
];
/** The knobs under the screen, and how many sets of them there are. */
const KNOBS = 5;
const PAGES = 4;
/** The knobs beside the screen come after those of all pages. */
const [UPPER, LOWER, VOLUME] = ['k21', 'k22', 'k23'];
const knobKey = (page: number, i: number) => `k${1 + page * KNOBS + i}`;
const places = (page: number): Place[] => [
  ...Array.from({ length: KNOBS }, (_, i) => ({ key: knobKey(page, i), title: page ? `Knob ${i + 1}, page ${page + 1}` : `Knob ${i + 1}`, steps: false })),
  { key: UPPER, title: 'Upper knob', steps: false },
  { key: LOWER, title: 'Lower knob', steps: false },
  { key: VOLUME, title: 'Volume', steps: false },
  { key: 'pedal', title: 'Pedal', steps: false },
  ...Array.from({ length: 8 }, (_, i) => ({ key: `s${i + 1}`, title: `Footswitch ${i + 1}`, steps: true })),
];
const FEET: [number, number][] = [[55, 262], [190, 262], [325, 262], [460, 262], [55, 396], [190, 396], [325, 396], [460, 396]];
/** What is printed at a footswitch that has nothing to do yet. */
const PRINT = ['▲', 'C', 'D', 'MODE', '▼', 'A', 'B', 'TAP'];

function build(p: Piece, id: string, b: Block, m: Mirror, put: Say): void {
  Object.assign(p, { form: 'unit', w: UNIT.w, h: UNIT.h });
  const tied = (key: string) => (m.patch.blocks[id] ? tiesOf(m, id, key) : []);
  const { soft } = p.look;
  // The tall caps move over the face when the camera leans, up or down. Names keep out of their way on both sides.
  const knob = (key: string, x: number, y: number, r: number, usual: string) => {
    const ties = tied(key);
    const [t] = ties;
    p.controls.push({ id: key, type: 'knob', model: 'knob', x, y, r, length: 0, value: t ? toTravel(t.spec, valueOf(m.patch.blocks[t.block]!, t.param, t.spec)) : 0 });
    p.actions.set(key, t ? { does: 'param', ...t, also: ties.slice(1) } : { does: 'tie', key });
    if (t || usual) put(t ? targetName(m, t) : usual, x, r > 18 ? 92 : y + 26, r > 18 ? 8 : 7.5, { most: r > 18 ? 90 : 46, color: t ? p.look.ink : soft });
    return t;
  };
  const page = pageOf(b);
  for (let i = 0; i < KNOBS; i++) knob(knobKey(page, i), 96 + i * 47.5, 168, 14.5, '');
  knob(UPPER, 365, 49, 13.5, '');
  knob(LOWER, 365, 112, 13.5, '');
  knob(VOLUME, 460, 50, 21.5, 'Volume');
  const key = (name: string, text: string, x: number, y: number, action: Piece['actions'] extends Map<string, infer A> ? A : never) => {
    p.controls.push({ id: name, type: 'key', model: 'tab', x, y, r: 16, length: 33, value: 0 });
    p.actions.set(name, action);
    put(text, x + (x < 365 ? -2.5 : 2.5), y, 6.4, { most: 32 });
  };
  key('view', 'VIEW', 333, 49, { does: 'enter' });
  key('ties', 'ACTION', 397, 49, { does: 'ties' });
  key('back', '◂ PAGE', 333, 112, { does: 'page', by: -1 });
  key('next', 'PAGE ▸', 397, 112, { does: 'page', by: 1 });
  put(`${page + 1}/${PAGES}`, 365, 135, 6.4, { color: soft });
  p.names.set('name', { block: id });
  put(b.name, 318, 172, 22, { heavy: true, align: 'left', most: 206, names: 'name' });

  FEET.forEach(([x, y], i) => {
    const name = `s${i + 1}`;
    const ties = tied(name);
    const [t] = ties;
    const owner = t && m.patch.blocks[t.block]!;
    const on = t ? valueOf(owner!, t.param, t.spec) >= 0.5 : false;
    p.controls.push({ id: name, type: 'foot', x, y, r: 18, length: 0, value: on ? 1 : 0, lit: owner ? colorOf(owner) : rgb('#c8ced6') });
    p.actions.set(name, t ? { does: 'param', ...t, also: ties.slice(1) } : { does: 'tie', key: name });
    put(t ? (t.spec.id === 'on' ? owner!.name : targetName(m, t)) : PRINT[i]!, x, y + (i < 4 ? 41 : -39), t ? 11 : 13, { most: 122 });
  });
  const ties = tied('pedal');
  const [t] = ties;
  const value = t ? valueOf(m.patch.blocks[t.block]!, t.param, t.spec) : 0;
  p.lean = { near: [0, -70, UNIT.w, -6], to: -0.4 };
  p.controls.push({ id: 'pedal', type: 'pedal', x: UNIT.pedal.x, y: UNIT.pedal.y, r: UNIT.pedal.w / 2, length: UNIT.pedal.h, value: t ? toTravel(t.spec, value) : 0.5 });
  p.actions.set('pedal', t ? { does: 'param', ...t, also: ties.slice(1) } : { does: 'tie', key: 'pedal' });
  if (t) put(`${targetName(m, t)} ${say(t.spec, value)}`, 637, 421, 8, { most: 92 });

  const taken = seats(m, id);
  const there = new Map([...taken].map(([portal, jack]) => [jack.id, portal]));
  const lamp = (y: number, on: boolean, color: string) => p.plates!.push({ model: 'led', x: 459, y, color: on ? rgb(color) : rgb('#2c3036') });
  p.plates ??= [];
  lamp(110, ties.length > 0, '#4a78ff');
  lamp(123, there.has('exp'), '#58e08a');
  const label = (jack: Jack, title: string, color: Rgb, names?: string) => put(title.toUpperCase(), jack.x, 19, 7, { most: 38, color, ...(names ? { names } : {}) });
  for (const jack of JACKS) {
    const portal = there.get(jack.id);
    const { x, y, dx, dy } = jack;
    if (portal) {
      const q = m.patch.blocks[portal]!;
      p.sockets.push({ id: `${id}:${portal}`, x, y, dx, dy, output: q.kind === 'group-out', title: q.name, color: portalColor(q) });
      p.names.set(portal, { block: portal });
      label(jack, q.name, p.look.ink, portal);
    } else if (jack.output !== undefined) {
      p.sockets.push({ id: `${id}:${DARK}${jack.id}`, x, y, dx, dy, output: jack.output, title: jack.title, color: rgb(jack.color), free: true });
      label(jack, jack.title, soft);
    }
  }
}
function colorOf(b: Block): Rgb {
  const own = lookOf(b).style?.color;
  if (own) return rgb(own);
  const names: Record<string, LookName> = { eq: 'orange', compressor: 'blue', 'noise-gate': 'red', 'app-in': 'green', 'app-out': 'purple' };
  return LOOKS[names[b.kind] ?? 'light'].cable;
}

export const POD_GO: Skin = { id: 'pod-go', title: 'Pod Go', look: 'black', screen: UNIT.screen, jacks: JACKS, pages: PAGES, places, build };
