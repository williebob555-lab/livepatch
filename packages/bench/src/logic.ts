/* The parts of a computer: a gate, the keys of a calculator, and a digit of seven segments. What is high lights up, and is
   told by the core as one number for each of them (`reading` in crates/lp-core/src/blocks). */
import { rgb, SINK, type Mark, type Rgb } from '@livepatch/gear';
import type { Block } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { fitted, heading, KINDS, part, sides, word, type Piece } from './gear.ts';
import { handsOf } from './piano.ts';
import type { Box } from './screens.ts';
import { HIGH, jacksOf, line } from './synth.ts';

// ------------------------------------------------------------------------ gate
/** By the number of its type, as in `TYPES` of the core. */
export const GATES = ['AND', 'OR', 'XOR', 'NAND', 'NOR', 'XNOR', 'NOT'];
const REST = rgb('#66717c');
const WHITE: Rgb = [1, 1, 1];
type Path = [x: number, y: number][];
const arc = (n: number, at: (t: number) => [number, number]): Path => Array.from({ length: n + 1 }, (_, i) => at(i / n));

/** The symbol of a gate, 36 wide and 24 high, in three parts: both inputs, and the gate with its output. */
function symbol(type: number): { a: Path[]; b: Path[]; out: Path[] } {
  const name = GATES[type] ?? 'AND';
  const turned = name.startsWith('N') || name === 'XNOR';
  const body: Path[] = [];
  let [left, tip] = [9, 27];
  // How far the back of an OR bends in.
  const bend = (y: number) => 3.4 * (1 - ((y - 12) / 9) ** 2);
  if (name.endsWith('AND')) body.push([[18, 3], [9, 3], [9, 21], [18, 21]], arc(8, (t) => [18 + 9 * Math.sin(t * Math.PI), 12 - 9 * Math.cos(t * Math.PI)]));
  else if (name === 'NOT') body.push([[9, 3], [25, 12], [9, 21], [9, 3]]), (tip = 25);
  else {
    body.push(arc(6, (t) => [8 + bend(3 + 18 * t), 3 + 18 * t]));
    for (const s of [-1, 1]) body.push(arc(6, (t) => [8 + 19 * t, 12 + s * 9 * (1 - t ** 2.2)]));
    if (name.startsWith('X')) body.push(arc(6, (t) => [4.6 + bend(3 + 18 * t), 3 + 18 * t])), (left = 4.6 + bend(7));
    else left = 8 + bend(7);
  }
  if (turned) {
    body.push(arc(8, (t) => [tip + 2.2 - 2.2 * Math.cos(2 * Math.PI * t), 12 + 2.2 * Math.sin(2 * Math.PI * t)]));
    tip += 4.4;
  }
  const into = (y: number): Path[] => [[[0, y], [left, y]]];
  return { a: into(name === 'NOT' ? 12 : 7), b: name === 'NOT' ? [] : into(17), out: [...body, [[tip, 12], [36, 12]]] };
}
const SYMBOL = { w: 36, h: 24 };
/** In the middle of the box, and as large as it can be. */
function strokes(paths: Path[], box: Box, color: Rgb, thick: number): Mark[] {
  const k = Math.min(box.w / SYMBOL.w, box.h / SYMBOL.h);
  const [x0, y0] = [box.x + (box.w - SYMBOL.w * k) / 2, box.y + (box.h - SYMBOL.h * k) / 2];
  return paths.flatMap((path) => line(path.map(([x, y]) => [x0 + x * k, y0 + y * k]), color, thick * k));
}
export function drawGate(type: number, box: Box): Mark[] {
  const { a, b, out } = symbol(type);
  return strokes([...a, ...b, ...out], box, REST, 1.5);
}
/** What of it is lit: 1 for A, 2 for B and 4 for the output, added up. */
export function gateStages(type: number, box: Box, color: Rgb): Mark[][] {
  const { a, b, out } = symbol(type);
  return Array.from({ length: 8 }, (_, high) => [[a, 1], [b, 2], [out, 4]].flatMap(([paths, bit]) => (high & (bit as number) ? strokes(paths as Path[], box, color, 2) : [])));
}

// --------------------------------------------------------------------- display
/** Which of its segments each number lights, as bits from the top one clockwise, and the one in the middle last. */
const DIGITS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];
function segments({ x, y, w, h }: Box, color: Rgb, alpha = 1): Mark[] {
  const thick = w * 0.17;
  const gap = thick * 0.16;
  const half = (h - thick) / 2;
  const flat = (at: number): Mark => ({ kind: 'bar', x: x + thick / 2 + gap, y: y + at, w: w - thick - 2 * gap, h: thick, r: thick * 0.42, color, alpha });
  const upright = (left: number, at: number): Mark => ({ kind: 'bar', x: x + left, y: y + thick / 2 + at + gap, w: thick, h: half - 2 * gap, r: thick * 0.42, color, alpha });
  return [flat(0), upright(w - thick, 0), upright(w - thick, half), flat(2 * half), upright(0, half), upright(0, 0), flat(half)];
}
/** Where the digit is on its screen. */
function digit(box: Box): Box {
  const h = Math.min(box.h, box.w * 1.75) * 0.9;
  const w = h * 0.56;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}
export const drawDigit = (box: Box, color: Rgb): Mark[] => segments(digit(box), color, 0.09);
/** The numbers up to 15, and then a minus and a plus. */
export function digitStages(box: Box, color: Rgb): Mark[][] {
  const at = digit(box);
  const light = color.map((v) => v + (1 - v) * 0.12) as Rgb;
  const lit = (bits: number) => segments(at, light).filter((_, i) => (bits >> i) & 1);
  const [minus] = lit(0x40);
  const long = minus!.w;
  const post: Mark = { ...minus!, x: at.x + (at.w - minus!.h) / 2, y: at.y + (at.h - long) / 2, w: minus!.h, h: long };
  return [...DIGITS.map(lit), lit(0x40), [...lit(0x40), post]];
}

// ---------------------------------------------------------------------- keypad
export const KEYPAD = 'keypad';
const KEY = 40;
/** What is on each key, as the core numbers them, and where: column, row, and how many columns wide. */
const KEYS: [print: string, x: number, y: number, wide?: number][] = [
  ['0', 0, 3, 2],
  ...Array.from({ length: 9 }, (_, i): [string, number, number] => [String(i + 1), i % 3, 2 - Math.floor(i / 3)]),
  ['+', 3, 3], ['−', 3, 2], ['=', 2, 3], ['C', 3, 1],
];
/** The computer's keys that stand for others than the digits. */
const TYPED: Record<string, number> = { '+': 10, '-': 11, '=': 12, Enter: 12, c: 13, C: 13, Delete: 13, Backspace: 13 };
export const padKey = (key: string): number => (/^\d$/.test(key) ? Number(key) : TYPED[key] ?? -1);
const [DARK, GREY, RED] = [rgb('#25282d'), rgb('#59626c'), rgb('#c22f2a')];

export function buildKeypad(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  // The pedal is as tall as its nine jacks need, so its keys are larger.
  const [W, LEFT, TOP, PITCH, size] = pedal ? [320, 20, 56, 66, 1.5] : [180, 30, 56, 34, 1];
  const wideKey = KEY * size;
  const kind = m.kind(KEYPAD);
  const hands = handsOf(m);
  if (pedal) {
    Object.assign(p, { w: W, h: 400, round: 4.5 });
    heading(p, id, b.name, KINDS[b.kind]!.title, 16, 376, 200, 26);
    part(p, 'name', 'Name', [16, 376], [12, 350, 300, 392]);
    part(p, 'keys', 'Keys', [LEFT, TOP], [LEFT - 6, TOP - 28, LEFT + 4 * wideKey, TOP + 3 * PITCH + 28]);
    sides(p, id, kind, [['bit1', 40], ['bit2', 80], ['bit4', 120], ['bit8', 160], ['digit', 200], ['plus', 240], ['minus', 280], ['equals', 320], ['clear', 360]], 34);
  } else {
    Object.assign(p, { form: 'module', w: W, h: HIGH });
    p.names.set('name', { block: id });
    p.words.push(fitted(word(p, b.name, W / 2, 21, 17, { font: 'heavy', names: 'name', part: 'name' }), W - 50, 8));
  }
  const first = pedal ? LEFT + wideKey / 2 - 4 : LEFT;
  const sounds = m.reading(id);
  const key = (name: string, print: string, x: number, y: number, wide: number, color: Rgb, down: boolean) => {
    const at = { x: first + (x + (wide - 1) / 2) * wideKey, y: TOP + y * PITCH };
    p.controls.push({ id: name, type: 'key', ...at, r: ((wide * KEY - 7) / 2) * size, length: 27 * size, scale: size, value: 1, lit: color, model: wide > 1 ? 'widePad' : 'padKey', part: 'keys', ...(down ? { sunk: SINK } : {}) });
    p.words.push(word(p, print, at.x, at.y, (print.length > 1 ? 10 : 17) * size, { font: 'heavy', part: 'keys', color: WHITE }));
  };
  KEYS.forEach(([print, x, y, wide = 1], i) => {
    const down = hands.down(id, i) || sounds === i;
    key(`key ${i}`, print, x, y, wide, down ? p.look.cable : i < 10 ? DARK : print === 'C' ? RED : GREY, down);
    p.actions.set(`key ${i}`, { does: 'play', block: id, key: i });
  });
  const typing = hands.typing === id;
  key('type', 'TYPE', 3, 0, 1, typing ? p.look.cable : DARK, false);
  p.actions.set('type', { does: 'view', go: () => hands.listen(id) });
  if (!pedal) jacksOf(p, id, kind, [['bit1', 22, 207], ['bit2', 56, 207], ['bit4', 90, 207], ['bit8', 124, 207], ['digit', 158, 207], ['plus', 39, 243], ['minus', 73, 243], ['equals', 107, 243], ['clear', 141, 243]]);
}
