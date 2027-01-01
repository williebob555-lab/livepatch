/* What plays from MIDI, makes it or sends it on. Each is a Eurorack module or a pedal with the same face. What their screens
   show besides the settings comes from the core (`Trace`), in the order of `trace` in crates/lp-core/src/blocks. */
import type { Mark } from '@livepatch/gear';
import type { Block } from '@livepatch/protocol';
import { el } from './chrome.ts';
import type { Mirror } from './core.ts';
import { gripsOf, type Piece } from './gear.ts';
import { bar, dot, Face, GRID, held, MIDDLE, WHITE, type Plan, type Print } from './modulation.ts';
import { rings, type Box, type Grip } from './screens.ts';
import { HIGH, line } from './synth.ts';

/** Grips on a part of the screen, with the places counted from the corner of the face. */
function grips(on: Face, box: Box, list: Grip[]): void {
  const { p, id, b, params } = on;
  p.drawn = [...(p.drawn ?? []), ...rings(box, WHITE, list).map((q) => ({ ...q, part: 'screen' }))];
  p.grips = [...(p.grips ?? []), ...gripsOf({ marks: [], scale: [], rings: [], grips: list }, box, id, b, params, 'screen')];
}
const moved = (box: Box) => (q: Mark): Mark & { part: string } => ({ ...q, x: q.x + box.x, y: q.y + box.y, part: 'screen' });

// ----------------------------------------------------------------- Poly Synth
/** As `VOICES` in `poly.rs`. */
const VOICES = 16;
const [LOWEST, HIGHEST] = [24, 108];
/** How much of its picture each time of the envelope can take. */
const QUARTER = 0.27;
const inTime = (seconds: number) => Math.log(seconds / 0.001) / Math.log(10_000);
const seconds = (part: number) => 0.001 * 10_000 ** held(part);
export const POLY_ROWS = [['shape', 'width', 'second', 'detune', 'blend', 'noise'], ['cutoff', 'resonance', 'amount', 'track', 'glide', 'voices'], ['attack', 'decay', 'sustain', 'release', 'spread', 'level']];
export function buildPoly(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const knobs = (left: number, apart: number, top: number, down: number, r: number): Plan['knobs'] => POLY_ROWS.flatMap((row, k) => row.map((param, i): Plan['knobs'][number] => [param, left + i * apart, top + k * down, r, apart - 4]));
  const plan: Plan = pedal
    ? { w: 460, h: 400, pane: { x: 14, y: 14, w: 432, h: 130 }, knobs: knobs(80, 60, 174, 68, 13), jacks: [['midi', 240], ['out', 240]], name: [14, 374, 430, 28], most: 30 }
    : { w: 500, h: HIGH, pane: { x: 10, y: 34, w: 212, h: 176 }, knobs: knobs(248, 45, 54, 64, 11), jacks: [['midi', 30, 243], ['out', 470, 243]] };
  on.lay(plan);
  const { pane } = plan;
  const lit = p.look.cable;
  // One beside the other on the pedal, and one above the other on the module.
  const [wave, filter, envelope, played]: Box[] = pedal
    ? [{ x: pane.x + 9, y: pane.y + 9, w: 92, h: 70 }, { x: pane.x + 117, y: pane.y + 9, w: 168, h: 70 }, { x: pane.x + 301, y: pane.y + 9, w: 122, h: 70 }, { x: pane.x + 9, y: pane.y + 92, w: pane.w - 18, h: 30 }]
    : [{ x: pane.x + 7, y: pane.y + 8, w: 54, h: 56 }, { x: pane.x + 73, y: pane.y + 8, w: 132, h: 56 }, { x: pane.x + 7, y: pane.y + 76, w: 198, h: 48 }, { x: pane.x + 7, y: pane.y + 138, w: 198, h: 30 }];
  const draw = (box: Box, marks: Mark[]) => { p.drawn = [...(p.drawn ?? []), ...marks.map(moved(box))]; };
  if (pedal) draw(pane, [bar(108.5, 9, 0.8, 70, GRID), bar(292.5, 9, 0.8, 70, GRID), bar(9, 85, pane.w - 18, 0.8, GRID)]);
  else draw(pane, [bar(66.5, 8, 0.8, 56, GRID), bar(7, 69.5, 198, 0.8, GRID), bar(7, 130.5, 198, 0.8, GRID)]);

  // Two rounds of the wave. Across it goes through the shapes, and up and down its width.
  const [shape, width] = [on.read('shape'), on.read('width') / 100];
  const one = (which: number, t: number) => (which === 0 ? Math.sin(2 * Math.PI * t) : which === 1 ? 1 - 4 * Math.abs(((t + 0.25) % 1) - 0.5) : which === 2 ? 2 * t - 1 : t < width ? 1 : -1);
  const low = Math.min(2, Math.floor(shape));
  const at = (t: number) => one(low, t) * (1 - shape + low) + one(low + 1, t) * (shape - low);
  const places: [number, number][] = [];
  for (let i = 0; i <= 96; i++) {
    const t = (i / 48) % 1;
    const y = wave!.h * (0.5 - at(t) * 0.4);
    const x = (i / 96) * wave!.w;
    // An edge is upright.
    const last = places[places.length - 1];
    if (last && Math.abs(last[1] - y) > wave!.h * 0.25) places.push([x, last[1]]);
    places.push([x, y]);
  }
  draw(wave!, [bar(0, wave!.h / 2 - 0.4, wave!.w, 0.8, MIDDLE), ...line(places, lit)]);
  const [s0, w0] = [shape / 3, on.read('width') / 100];
  on.hand(wave!, 'wave', [s0, w0], ['shape', 'width'], (path) => {
    const [[x0, y0], [x, y]] = [path[0]!, path[path.length - 1]!];
    // It goes on from where it was, by as much as the hand moved.
    return on.set({ shape: held(s0 + x - x0) * 3, width: 100 * (w0 + (y - y0) * 0.9) });
  });

  // What the filter lets through, 20 Hz to 20 kHz.
  const [cutoff, resonance] = [on.read('cutoff'), on.read('resonance') / 100];
  const k = resonance * 4.05;
  const curve: [number, number][] = [];
  for (let i = 0; i <= 64; i++) {
    const f = (20 * 1000 ** (i / 64)) / cutoff;
    const [re, im] = [1 - f * f, 2 * f];
    const decibels = 20 * Math.log10((1 + k * 0.5) / Math.hypot(re * re - im * im + k, 2 * re * im));
    const y = ((20 - decibels) / 58) * filter!.h;
    if (y <= filter!.h) curve.push([(i / 64) * filter!.w, Math.max(1, y)]);
  }
  draw(filter!, [...[1 / 3, 2 / 3].map((t) => bar(t * filter!.w - 0.4, 0, 0.8, filter!.h, GRID)), ...curve.map(([x, y]) => bar(x - 1, y, filter!.w / 64 + 0.4, filter!.h - y, lit, 0.14)).filter((q) => q.x >= 0 && q.x + q.w <= filter!.w), ...line(curve, lit)]);
  const [floor, room] = [0.42, 0.5];
  grips(on, filter!, [{ id: 'filter', at: [Math.log(cutoff / 20) / Math.log(1000), floor + resonance * room], way: 'both', set: (x, y) => ({ cutoff: 20 * 1000 ** held(x), resonance: held((y - floor) / room) * 100 }) }]);

  // How a note goes. Each time has its own stretch, so that no grip moves another.
  const [attack, decay, sustain, release] = [inTime(on.read('attack')) * QUARTER, inTime(on.read('decay')) * QUARTER, on.read('sustain') / 100, inTime(on.read('release')) * QUARTER];
  const steps = [0, 0.1, 0.2, 0.35, 0.5, 0.75, 1];
  const bend = (t: number) => (Math.exp(-4 * t) - Math.exp(-4)) / (1 - Math.exp(-4));
  const hold = 1 - QUARTER;
  const env: [number, number][] = [...steps.map((t): [number, number] => [attack * t, (1 - Math.exp(-1.47 * t)) / 0.77]), ...steps.map((t): [number, number] => [attack + decay * t, sustain + (1 - sustain) * bend(t)]), ...steps.map((t): [number, number] => [hold + release * t, sustain * bend(t)])];
  const tall = (v: number) => (1 - v) * (envelope!.h - 5) + 3;
  draw(envelope!, [bar(0, tall(0), envelope!.w, 0.8, MIDDLE), ...line(env.map(([x, v]): [number, number] => [x * envelope!.w, tall(v)]), lit)]);
  const up = (v: number) => 1 - tall(v) / envelope!.h;
  grips(on, envelope!, [
    { id: 'attack', at: [attack, up(1)], way: 'across', set: (x) => ({ attack: seconds(x / QUARTER) }) },
    { id: 'decay', at: [attack + decay, up(sustain)], way: 'both', set: (x, y) => ({ decay: seconds((x - attack) / QUARTER), sustain: held((y - up(0)) / (up(1) - up(0))) * 100 }) },
    { id: 'release', at: [hold + release, up(0)], way: 'across', set: (x) => ({ release: seconds((x - hold) / QUARTER) }) },
  ]);

  // The notes that sound, each where it is on a keyboard.
  const { w, h } = played!;
  const X = (note: number) => held((note - LOWEST) / (HIGHEST - LOWEST)) * (w - 5) + 2.5;
  const still: Mark[] = [bar(0, h - 0.8, w, 0.8, MIDDLE)];
  for (let n = LOWEST; n <= HIGHEST; n++) still.push(bar(X(n) - 0.4, h - (n % 12 ? 3 : 7), 0.8, n % 12 ? 3 : 7, n % 12 ? GRID : MIDDLE));
  const sample = [48, 0.9, 55, 0.7, 60, 0.85, 64, 0.75, 67, 0.95, 71, 0.6, ...Array.from({ length: VOICES - 6 }, () => [-1, 0]).flat()];
  on.show(played!, still, sample, (told) => {
    const marks: Mark[] = [];
    const words: Print[] = [];
    const look: string[] = [];
    for (let i = 0; i < VOICES; i++) {
      const [note = -1, level = 0] = [told[2 * i], told[2 * i + 1]];
      if (note < 0 || level < 0.004) continue;
      const x = X(note);
      const high = Math.max(2, Math.sqrt(level) * h);
      marks.push(bar(x - 2, h - high, 4, high, lit, 0.35 + 0.65 * Math.sqrt(level), 1.5), dot(x, h - high + 1, 2.6, WHITE, Math.sqrt(level)));
      look.push(`${x.toFixed(1)} ${high.toFixed(0)}`);
    }
    return { marks, words, past: null, look: look.join() };
  });
}
/** Sounds to start from. What they don't name goes back to the usual. */
const SOUNDS: [name: string, values: Record<string, number>][] = [
  ['Warm pad', { shape: 2, detune: 14, cutoff: 700, resonance: 12, amount: 20, attack: 0.6, decay: 2, sustain: 80, release: 1.6, spread: 80 }],
  ['Brass', { shape: 2, detune: 9, cutoff: 500, resonance: 10, amount: 55, attack: 0.05, decay: 0.5, sustain: 70, release: 0.2, spread: 30 }],
  ['Electric keys', { shape: 0.6, second: 12, detune: 2, blend: 28, cutoff: 1800, resonance: 0, amount: 25, attack: 0.002, decay: 1.6, sustain: 12, release: 0.35, spread: 40 }],
  ['Pluck', { shape: 3, width: 30, detune: 5, cutoff: 350, resonance: 35, amount: 65, attack: 0.001, decay: 0.28, sustain: 0, release: 0.3, spread: 60 }],
  ['Organ', { shape: 0, second: 12, detune: 0, blend: 45, cutoff: 6000, resonance: 0, amount: 0, attack: 0.004, decay: 0.1, sustain: 100, release: 0.05, spread: 15 }],
  ['Strings', { shape: 2.4, width: 35, detune: 18, cutoff: 1600, resonance: 5, amount: 10, attack: 0.25, decay: 1, sustain: 90, release: 0.7, spread: 90 }],
  ['Solo bass', { shape: 2.5, second: -12, detune: 4, blend: 50, cutoff: 220, resonance: 30, amount: 50, track: 30, glide: 0.06, attack: 0.002, decay: 0.4, sustain: 30, release: 0.12, voices: 1, spread: 0 }],
];
export const polySettings = (m: Mirror, id: string) => (): HTMLElement[] => {
  const all = m.kind('poly')?.params ?? [];
  const row = el('div', { className: 'lp-row' });
  for (const [name, values] of SOUNDS) {
    const key = el('button', { textContent: name });
    key.onclick = () => void m.edit(all.filter((q) => q.id !== 'level').map((q) => ({ edit: 'setParam', id, param: q.id, value: values[q.id] ?? null })));
    row.append(key);
  }
  return [el('label', { textContent: 'Start from' }), row, el('small', { textContent: 'These set every knob but Level. The strip and the wheel of a keyboard bend the notes and make them sway, and its pedal holds them.' })];
};
