// Writes calculator.json: a calculator for two digits, made of single gates.
//
//   node packages/bench/presets/calculator.mjs
//
// A press of a digit goes into A, or into B after + or -. Both are four Sample & Holds, one for each bit. Four full
// adders add them. For minus, B goes in inverted and with a carry, which is its two's complement. What comes out below 0 is
// turned back into a plain number, and 10 to 18 into two digits. crates/lp-core/tests/calculator.rs presses every sum.
import { writeFileSync } from 'node:fs';

const blocks = {};
const cables = {};
const ROW = 260;
const TYPES = ['and', 'or', 'xor', 'nand', 'nor', 'xnor', 'not'];
const WIDE = { logic: 60, 'sample-hold': 100, display: 120, keypad: 180 };
let at = { x: 0, y: 0 };
let color;
/** What comes next stands in this row, in this colour. */
const row = (y, x = 0) => (at = { x, y: y * ROW });
function add(id, kind, name, more = {}) {
  blocks[id] = { kind, name, at: { ...at }, ...more, ...(color ? { look: { style: { color } } } : {}) };
  at.x += WIDE[kind];
}
const wire = (from, to) => {
  const jack = (text) => ({ block: text.split('.')[0], port: text.split('.')[1] });
  cables[`c${Object.keys(cables).length + 1}`] = { from: jack(from), to: jack(to) };
};
/** A gate, and its inputs. What it is called is also its id. */
function gate(type, id, name, a, b) {
  add(id, 'logic', name, { params: { type: TYPES.indexOf(type) } });
  wire(a, `${id}.a`);
  if (b) wire(b, `${id}.b`);
  return `${id}.out`;
}
/** Keeps a bit from one trigger to the next. */
function memory(id, name, bit, trigger) {
  add(id, 'sample-hold', name);
  wire(bit, `${id}.in`);
  wire(trigger, `${id}.trigger`);
  return `${id}.out`;
}
const BITS = [1, 2, 4, 8];
const key = (port) => `keys.${port}`;

row(0);
add('keys', 'keypad', 'Keypad');
at.x = 360;
add('showA', 'display', 'A');
add('showSign', 'display', 'Sign');
add('showB', 'display', 'B');
at.x += 120;
add('showTens', 'display', 'Tens');
add('showOnes', 'display', 'Ones');

// Which key goes where.
row(1);
color = '#3f4650';
const sign = gate('or', 'sign', '+ or −', key('plus'), key('minus'));
const fresh = gate('or', 'fresh', 'or C', sign, key('clear'));
const other = gate('or', 'other', 'or =', fresh, key('equals'));
const any = gate('or', 'any', 'Any key', other, key('digit'));
color = '#0d8f8a';
const second = memory('second', 'Second', sign, other);
const minus = memory('minus', 'Minus', key('minus'), fresh);
const done = memory('done', 'Done', key('equals'), any);
color = '#3f4650';
const first = gate('not', 'first', 'First', second);
const toA = gate('and', 'toA', 'To A', first, key('digit'));
const clockA = gate('or', 'clockA', 'Set A', toA, key('clear'));
const toB = gate('and', 'toB', 'To B', second, key('digit'));
const clockB = gate('or', 'clockB', 'Set B', toB, fresh);
const lit = gate('or', 'lit', 'Show B', second, done);
const plus = gate('not', 'plus', 'Plus', minus);

// The two numbers.
row(2);
color = '#138a58';
const A = BITS.map((bit) => memory(`a${bit}`, `A ${bit}`, key(`bit${bit}`), clockA));
color = '#e8701a';
const B = BITS.map((bit) => memory(`b${bit}`, `B ${bit}`, key(`bit${bit}`), clockB));
// Inverted for minus.
const C = BITS.map((bit, i) => gate('xor', `n${bit}`, `± B ${bit}`, B[i], minus));

// Four full adders, each of five gates.
row(3);
let carry = minus;
const sum = BITS.map((bit, i) => {
  color = ['#1488d8', '#3f46cf'][i % 2];
  const half = gate('xor', `half${bit}`, `Half ${bit}`, A[i], C[i]);
  const s = gate('xor', `sum${bit}`, `Sum ${bit}`, half, carry);
  const both = gate('and', `both${bit}`, `Both ${bit}`, A[i], C[i]);
  const through = gate('and', `through${bit}`, `Pass ${bit}`, half, carry);
  carry = gate('or', `carry${bit}`, `Carry ${bit}`, both, through);
  return s;
});

// Below 0 it is turned around: every bit is inverted that has a 1 somewhere below it.
row(4);
color = '#c22274';
const short = gate('not', 'short', 'No carry', carry);
const below = gate('and', 'below', 'Below 0', short, minus);
const or2 = gate('or', 'or2', '1 or 2', sum[0], sum[1]);
const or4 = gate('or', 'or4', 'or 4', or2, sum[2]);
const size = [sum[0], ...[sum[0], or2, or4].map((lower, i) => {
  const turn = gate('and', `turn${BITS[i + 1]}`, `Turn ${BITS[i + 1]}`, below, lower);
  return gate('xor', `size${BITS[i + 1]}`, `Size ${BITS[i + 1]}`, sum[i + 1], turn);
})];
// From 10 on there is a second digit, and 6 more make the first one right.
color = '#5f9c1a';
const over = gate('and', 'over', 'Over 15', carry, plus);
const low = gate('or', 'low', '2 or 4', size[1], size[2]);
const high = gate('and', 'high', 'Over 9', size[3], low);
const ten = gate('or', 'ten', 'Ten', over, high);
const ones2 = gate('xor', 'ones2', 'Ones 2', size[1], ten);
const no2 = gate('not', 'no2', 'No 2', size[1]);
const fix4 = gate('and', 'fix4', 'Fix 4', no2, ten);
const ones4 = gate('xor', 'ones4', 'Ones 4', size[2], fix4);
const fix8 = gate('and', 'fix8', 'Fix 8', low, ten);
const ones8 = gate('xor', 'ones8', 'Ones 8', size[3], fix8);

const show = (display, bits, more) => {
  bits.forEach((bit, i) => wire(bit, `${display}.bit${BITS[i]}`));
  for (const [jack, from] of Object.entries(more)) wire(from, `${display}.${jack}`);
};
show('showA', A, {});
show('showSign', [], { minus, plus, lit });
show('showB', B, { lit });
// The place in front of the ones has a 1, a minus or nothing.
row(1, 1020);
color = '#3f4650';
const front = gate('or', 'front', '1 or −', ten, below);
const both = gate('and', 'showFront', 'Show it', front, done);
show('showTens', [ten], { minus: below, lit: both });
show('showOnes', [size[0], ones2, ones4, ones8], { lit: done });

writeFileSync(new URL('calculator.json', import.meta.url), `${JSON.stringify({ name: 'Calculator', blocks, cables })}\n`);
console.log(Object.keys(blocks).length, 'blocks,', Object.keys(cables).length, 'cables');
