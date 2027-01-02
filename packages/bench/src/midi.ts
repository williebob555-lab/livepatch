/* What plays from MIDI, makes it or sends it on. Each is a Eurorack module or a pedal with the same face. What their screens
   show besides the settings comes from the core (`Trace`), in the order of `trace` in crates/lp-core/src/blocks. */
import type { Mark, Rgb } from '@livepatch/gear';
import type { Block, Edit } from '@livepatch/protocol';
import { el } from './chrome.ts';
import type { Mirror } from './core.ts';
import { clockSettings } from './block-settings.ts';
import { fitted, gripsOf, word, type Piece } from './gear.ts';
import { bar, DIM, dot, Face, GLASS, GREY, GRID, held, MIDDLE, WHITE, type Plan, type Print } from './modulation.ts';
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

// --------------------------------------------------------- what they have in common
/** The name of each footswitch, under it. */
function named(on: Face, plan: Plan): void {
  on.lay(plan);
  for (const [param, x, y, r] of plan.feet ?? []) {
    const usual = on.spec(param)?.title ?? param;
    on.p.names.set(`label ${param}`, { block: on.id, label: { id: param, usual } });
    on.p.words.push(word(on.p, on.p.style.labels?.[param] ?? usual, x, y + r + 9, 9.5, { part: param, names: `label ${param}` }));
  }
}
/** So many notes at once the core tells of, as `SHOWN` in `notes.rs`. */
const SHOWN = 16;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nameOfNote = (note: number) => `${NAMES[((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`;
const BLACK = new Set([1, 3, 6, 8, 10]);
const pairs = (told: number[], from = 0) => Array.from({ length: SHOWN }, (_, i): [number, number] => [told[from + 2 * i] ?? -1, told[from + 2 * i + 1] ?? 0]).filter(([note]) => note >= 0);
const sampleOf = (...notes: number[]) => [...notes.flatMap((note, i) => [note, 0.9 - 0.06 * i]), ...Array.from({ length: SHOWN - notes.length }, () => [-1, 0]).flat()];
/** White keys from one C to another, each with its place. Notes outside are folded into it. */
function keysOf(w: number, h: number, low: number, octaves: number) {
  const white = w / (octaves * 7);
  const places = new Map<number, Box>();
  let x = 0;
  for (let note = low; note < low + octaves * 12; note++) {
    if (BLACK.has(note % 12)) places.set(note, { x: x - white * 0.32, y: 0, w: white * 0.64, h: h * 0.6 });
    else {
      places.set(note, { x: x + 0.4, y: 0, w: white - 0.8, h });
      x += white;
    }
  }
  const all = [...places].sort(([a], [b]) => +BLACK.has(a % 12) - +BLACK.has(b % 12));
  const fold = (note: number) => (note < low ? low + (note % 12) : note >= low + octaves * 12 ? low + (octaves - 1) * 12 + (note % 12) : note);
  return (lit: Rgb, sounds: [number, number][]): Mark[] => {
    const loud = new Map(sounds.map(([note, v]) => [fold(note), v]));
    return all.map(([note, q]) => {
      const on = loud.get(note);
      const black = BLACK.has(note % 12);
      return bar(q.x, q.y, q.w, q.h, on === undefined ? (black ? GLASS : IVORY) : lit, 1, black ? 1 : 1.5);
    });
  };
}
const IVORY: Rgb = [0.74, 0.77, 0.8];
/** A chord is best known by its name. One note, or what has none, is told by its notes. */
function called(notes: number[]): string {
  const sorted = [...new Set(notes)].sort((a, b) => a - b);
  if (!sorted.length) return '';
  if (sorted.length === 1) return nameOfNote(sorted[0]!);
  const classes = [...new Set(sorted.map((n) => n % 12))];
  // The lowest note is tried first as the root.
  for (const root of classes) {
    const shape = classes.map((c) => (c - root + 12) % 12).sort((a, b) => a - b).join();
    const found = SHAPES_OF[shape];
    if (found !== undefined) return `${NAMES[root]}${found}${root === classes[0] ? '' : `/${NAMES[classes[0]!]}`}`;
  }
  return sorted.slice(0, 4).map((n) => NAMES[n % 12]).join(' ');
}
const SHAPES_OF: Record<string, string> = { 0: '', '0,4,7': '', '0,3,7': 'm', '0,7': '5', '0,2,7': 'sus2', '0,5,7': 'sus4', '0,4,7,10': '7', '0,4,7,11': 'maj7', '0,3,7,10': 'm7', '0,2,4,7': 'add9', '0,2,3,7,10': 'm9', '0,3,6': 'dim', '0,3,6,10': 'm7♭5', '0,3,6,9': 'dim7', '0,4,8': 'aug', '0,2,4,7,10': '9', '0,2,4,7,11': 'maj9' };
const option = (value: string, textContent: string) => el('option', { value, textContent });
const isIn = (m: Mirror, id: string, port: string) => Object.values(m.patch.cables).some((c) => 'port' in c.to && c.to.block === id && c.to.port === port && (c.wireless || 'port' in c.from));

// ------------------------------------------------------------------ MIDI to CV
const OUTS: [port: string, short: string][] = [['pitch', 'PIT'], ['gate', 'GATE'], ['velocity', 'VEL'], ['mod', 'MOD'], ['bend', 'BND'], ['pressure', 'PRS'], ['control1', 'A'], ['control2', 'B'], ['control3', 'C'], ['control4', 'D']];
export function buildMidiCv(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const numbers = ['number1', 'number2', 'number3', 'number4'];
  const plan: Plan = pedal
    ? { w: 320, h: 460, pane: { x: 14, y: 14, w: 224, h: 112 }, knobs: [['channel', 100, 166, 15, 60], ['glide', 190, 166, 15, 60], ...numbers.map((q, i): Plan['knobs'][number] => [q, 78 + 46 * i, 240, 12, 44])], jacks: [['midi', 200], ...OUTS.map(([port], i): [string, number] => [port, 20 + 40 * i]), ['notes', 420]], name: [14, 432, 250, 28], most: 40 }
    : { w: 220, h: HIGH, pane: { x: 10, y: 34, w: 200, h: 62 }, knobs: [['channel', 28, 120, 10, 36], ['glide', 64, 120, 10, 36], ...numbers.map((q, i): Plan['knobs'][number] => [q, 100 + 32 * i, 120, 10, 31])], jacks: [['midi', 20, 243], ...OUTS.slice(0, 6).map(([port], i): [string, number, number] => [port, 20 + 36 * i, 191]), ['notes', 56, 243], ...OUTS.slice(6).map(([port], i): [string, number, number] => [port, 92 + 36 * i, 243])] };
  named(on, plan);
  const { pane } = plan;
  const box: Box = { x: pane.x + 7, y: pane.y + 7, w: pane.w - 14, h: pane.h - 14 };
  const { w, h } = box;
  const lit = p.look.cable;
  const each = w / OUTS.length;
  const tall = h - (pedal ? 27 : 11);
  const top = pedal ? 15 : 0;
  // Pitch and bend go both ways from the middle, and the others up from the floor.
  const both = (port: string) => port === 'pitch' || port === 'bend';
  const still = OUTS.flatMap(([port], i) => [bar(i * each + 2, top, each - 4, tall, GRID, 1, 1.5), ...(both(port) ? [bar(i * each + 2, top + tall / 2 - 0.4, each - 4, 0.8, MIDDLE)] : [])]);
  on.show(box, still, [74, 1, 0.07, 1, 0.8, 0.35, 0.12, 0.2, 0.63, 0.3, 0.45, 0.8], (told) => {
    const values = told.slice(2);
    const marks: Mark[] = [];
    const words: Print[] = OUTS.map(([, short], i) => ({ text: short, x: (i + 0.5) * each, y: h - 3.5, size: 6.5, font: 'heavy', middle: true, color: GREY }));
    OUTS.forEach(([port], i) => {
      // Five octaves each way fill the pitch.
      const v = held(values[i] ?? 0, -1) * (both(port) ? 2 : 1);
      const long = Math.abs(held(v, -1)) * tall * (both(port) ? 0.5 : 1);
      const from = both(port) ? tall / 2 : tall;
      if (long > 0.3) marks.push(bar(i * each + 2, top + (v > 0 ? from - long : from), each - 4, long, lit, 1, 1.5));
    });
    const last = told[0] ?? -1;
    if (pedal) words.push({ text: last >= 0 ? `Last moved: CC ${last}` : values[1]! > 0.5 ? nameOfNote(Math.round(60 + values[0]! * 120)) : 'No controller moved yet', x: 1, y: 5, size: 9, font: 'heavy', align: 'left', color: last >= 0 ? WHITE : GREY });
    return { marks, words, past: null, look: [last, ...values.map((v) => Math.round(v * 200))].join() };
  });
}
/** Which controllers its four last jacks have. The one that a hand moved last can be taken. */
export const controlSettings = (m: Mirror, id: string) => (): HTMLElement[] => {
  const row = el('div', { className: 'lp-row' });
  ['A', 'B', 'C', 'D'].forEach((name, i) => {
    const key = el('button', { textContent: name });
    key.onclick = () => {
      const last = m.trace(id)?.[0] ?? -1;
      if (last >= 0) void m.edit([{ edit: 'setParam', id, param: `number${i + 1}`, value: last }]);
    };
    row.append(key);
  });
  return [el('label', { textContent: 'Put the knob that you moved last on' }), row, el('small', { textContent: 'Move a knob on your controller, then press A, B, C or D. That jack then follows the knob. Pitch, Gate and Velocity are those of the newest key, one at a time.' })];
};

// ------------------------------------------------------------------ CV to MIDI
export function buildCvMidi(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const plan: Plan = pedal
    ? { w: 240, h: 320, pane: { x: 14, y: 14, w: 212, h: 84 }, knobs: [['channel', 84, 142, 16, 56], ['loudness', 148, 142, 16, 56]], keys: [['bend', 116, 218]], jacks: [['pitch', 120], ['gate', 160], ['velocity', 200], ['mod', 240], ['midi', 180]], name: [14, 294, 210, 28], most: 34 }
    : { w: 140, h: HIGH, pane: { x: 10, y: 34, w: 120, h: 60 }, knobs: [['channel', 30, 120, 12, 44], ['loudness', 76, 120, 12, 44]], keys: [['bend', 118, 119]], jacks: [['pitch', 20, 191], ['gate', 53, 191], ['velocity', 87, 191], ['mod', 120, 191], ['midi', 120, 243]] };
  named(on, plan);
  noteScreen(on, plan.pane, sampleOf(64), 0, (notes) => (notes.length ? nameOfNote(notes[0]!) : ''));
}
/** A keyboard with what sounds, under its name. */
function noteScreen(on: Face, pane: Box, sample: number[], from: number, name: (notes: number[]) => string, rest = '–'): void {
  const box: Box = { x: pane.x + 7, y: pane.y + 6, w: pane.w - 14, h: pane.h - 13 };
  const { w, h } = box;
  const lit = on.p.look.cable;
  const high = h * 0.5;
  const octaves = Math.max(2, Math.round(w / 50));
  const draw = keysOf(w, high, 60 - 12 * Math.floor(octaves / 2), octaves);
  on.show(box, [], sample, (told) => {
    const sounds = pairs(told, from);
    const text = name(sounds.map(([note]) => note));
    const size = h * 0.34;
    return {
      marks: draw(lit, sounds).map((q) => ({ ...q, y: q.y + h - high })),
      words: [{ text: text || rest, x: w / 2, y: (h - high) / 2 - 0.5, size: text ? size : Math.min(size, 11), font: 'heavy', middle: true, color: text ? WHITE : GREY }],
      past: null, look: `${text} ${sounds.join()}`,
    };
  });
}

// -------------------------------------------------------------------- MIDI Out
const instrumentOf = (b: Block) => (b.config?.['instrument'] as string | undefined) ?? '';
export function buildMidiOut(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const plan: Plan = pedal
    ? { w: 200, h: 260, pane: { x: 14, y: 14, w: 172, h: 84 }, knobs: [['channel', 100, 146, 20, 70]], jacks: [['midi', 140]], name: [14, 234, 172, 26], most: 30 }
    : { w: 110, h: HIGH, pane: { x: 8, y: 36, w: 94, h: 56 }, knobs: [['channel', 55, 134, 17, 70]], jacks: [['midi', 55, 235]] };
  named(on, plan);
  const to = instrumentOf(b);
  const there = m.instruments.find((q) => q.id === to)?.name;
  noteScreen(on, plan.pane, [5, ...sampleOf(55, 60, 64)], 1, () => (to ? there ?? 'Unplugged' : 'Ableton, apps'));
  p.moving!.draw = fits(p.moving!.draw, p.moving!.w, !to || !!there);
}
/** With a name that always fits. */
const fits = (draw: NonNullable<Piece['moving']>['draw'], most: number, there: boolean): typeof draw => (told, time, past) => {
  const now = draw(told, time, past);
  return { ...now, words: now.words.map((q) => ({ ...fitted({ ...q, size: Math.min(q.size, 14) }, most, 7), color: there ? WHITE : GREY })) };
};
export const midiOutSettings = (m: Mirror, id: string) => (): HTMLElement[] => {
  const b = m.patch.blocks[id];
  if (!b) return [];
  const now = instrumentOf(b);
  const list = el('select', { ariaLabel: 'Goes to' }, option('', 'Ableton and other apps'), ...m.instruments.map((q) => option(q.id, q.name)));
  if (now && !m.instruments.some((q) => q.id === now)) list.append(option(now, `${now.split(':')[0]} (unplugged)`));
  list.value = now;
  list.onchange = () => void m.edit([{ edit: 'setConfig', id, key: 'instrument', value: list.value || null }]);
  return [el('label', {}, 'Goes to', list), el('small', { textContent: now ? 'If it is unplugged, this waits until it is back.' : 'In Ableton it is the MIDI input “LivePatch”. Turn on Track there to play its instruments, and Sync to follow a Clock from here.' })];
};

// ----------------------------------------------------------------------- Clock
const APPS = 'livepatch:apps';
const NOBODY = 'livepatch:nobody';
export function buildClock(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const plan: Plan = pedal
    ? { w: 260, h: 340, pane: { x: 14, y: 14, w: 232, h: 104 }, knobs: [['tempo', 98, 166, 19, 64], ['clocks', 162, 166, 15, 60]], feet: [['run', 190, 282, 18]], jacks: [['midi', 160], ['clock', 200], ['notes', 160], ['clockOut', 200], ['reset', 240], ['gate', 280]], name: [14, 314, 130, 30], most: 34 }
    : { w: 150, h: HIGH, pane: { x: 10, y: 34, w: 130, h: 72 }, knobs: [['tempo', 32, 133, 15, 50], ['clocks', 84, 133, 11, 50]], keys: [['run', 126, 131]], jacks: [['midi', 24, 200], ['clock', 62, 200], ['notes', 24, 243], ['clockOut', 58, 243], ['reset', 92, 243], ['gate', 126, 243]] };
  named(on, plan);
  const { pane } = plan;
  const box: Box = { x: pane.x + 8, y: pane.y + 7, w: pane.w - 16, h: pane.h - 14 };
  const { w, h } = box;
  const lit = p.look.cable;
  const runs = on.read('run') >= 0.5;
  const r = h * 0.075;
  on.show(box, [], [on.read('tempo'), 1.1, +runs, 0], ([bpm = on.read('tempo'), beat = 0, goes = 0, source = 0]) => {
    const marks: Mark[] = [];
    const from = source === 1 ? (goes || bpm ? 'FROM MIDI' : 'WAITS FOR MIDI') : source === 2 ? 'FROM THE CLOCK JACK' : 'ITS OWN TEMPO';
    const text = bpm > 0 ? bpm.toFixed(source ? 1 : 0) : '– –';
    const words: Print[] = [
      { text, x: 0, y: h * 0.36, size: h * 0.56, font: 'heavy', align: 'left', color: goes ? WHITE : GREY },
      { text: 'BPM', x: w, y: h * 0.48, size: h * 0.15, font: 'heavy', align: 'right', color: GREY },
      { text: from, x: 0, y: h - 2.5, size: pedal ? 8 : 6.5, font: 'heavy', align: 'left', color: source ? lit : GREY },
    ];
    for (let i = 0; i < 4; i++) {
      const now = goes > 0.5 && Math.floor(beat) === i;
      // Each fades until the next.
      marks.push(dot(w - (3 - i) * r * 3.1 - r, r + 1, now ? r * (1.1 - 0.3 * (beat % 1)) : r * 0.7, now ? (i ? lit : WHITE) : MIDDLE, 1));
    }
    return { marks, words, past: null, look: `${text} ${goes} ${source} ${goes ? Math.floor(beat * 8) : ''}` };
  });
}
export const midiClockSettings = (m: Mirror, id: string) => (): HTMLElement[] => {
  const b = m.patch.blocks[id];
  if (!b) return [];
  const now = (b.config?.['keyboard'] as string | undefined) || APPS;
  const list = el('select', { ariaLabel: 'Follows' }, option(APPS, 'Ableton and other apps'), ...m.keyboards.map((q) => option(q.id, q.name)), option(NOBODY, 'Nothing, it always leads'));
  if (![...list.options].some((q) => q.value === now)) list.append(option(now, 'Unplugged'));
  list.value = now;
  list.onchange = () => void m.edit([{ edit: 'setConfig', id, key: 'keyboard', value: list.value === APPS ? null : list.value }]);
  return [
    el('label', {}, 'Follows', list),
    el('small', { textContent: 'It goes by its own tempo until a MIDI clock comes in from there. In Ableton, turn on Sync for the MIDI output “LivePatch” and Ableton leads. For this to lead, connect its MIDI jack to a MIDI Out, and turn on Sync for the MIDI input “LivePatch”.' }),
    ...clockSettings(m, id, 'This is for a cable in its Clock jack, which leads before anything else.')(),
  ];
};

// ----------------------------------------------------------------- Arpeggiator
export const ORDERS = ['Up', 'Down', 'Up & down', 'As played', 'Random', 'Chord'];
export function buildArp(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const own = !on.wired('clock');
  const plan: Plan = pedal
    ? { w: 300, h: 340, pane: { x: 14, y: 14, w: 272, h: 104 }, knobs: [['order', 84, 156, 15, 60], ['octaves', 150, 156, 15, 60], ['gate', 216, 156, 15, 60], ...(own ? [['tempo', 150, 226, 15, 60] as Plan['knobs'][number]] : [])], feet: [['hold', 254, 290, 18]], jacks: [['midi', 180], ['clock', 220], ['notes', 200]], name: [14, 314, 200, 28], most: 30 }
    : { w: 190, h: HIGH, pane: { x: 10, y: 34, w: 170, h: 74 }, knobs: [['order', 30, 136, 12, 50], ['octaves', 74, 136, 12, 42], ['gate', 118, 136, 12, 42], ...(own ? [['tempo', 30, 196, 12, 50] as Plan['knobs'][number]] : [])], keys: [['hold', 162, 134]], jacks: [['midi', 84, 243], ['clock', 124, 243], ['notes', 166, 243]] };
  named(on, plan);
  const { pane } = plan;
  const box: Box = { x: pane.x + 8, y: pane.y + 8, w: pane.w - 16, h: pane.h - 16 };
  const { w, h } = box;
  const lit = p.look.cable;
  const sample = [2, 1, 8, 60, 64, 67, 71, 72, 76, 79, 83, ...Array.from({ length: 24 }, () => -1)];
  on.show(box, [], sample, (told) => {
    const [place = -1, sounds = 0, count = 0] = told;
    const notes = told.slice(3, 3 + count).filter((note) => note >= 0);
    if (!notes.length) return { marks: [], words: [{ text: 'Hold some keys', x: w / 2, y: h / 2, size: 11, font: 'heavy', middle: true, color: GREY }], past: null, look: 'none' };
    const [low, high] = [Math.min(...notes), Math.max(...notes)];
    const each = Math.min(w / notes.length, w / 6);
    const tall = Math.max(4, Math.min(8, h / (high - low + 1)));
    const marks = notes.map((note, i) => {
      const y = high === low ? (h - tall) / 2 : (1 - (note - low) / (high - low)) * (h - tall);
      const now = i === place;
      return bar(i * each + 1, y, each - 2, tall, now ? WHITE : lit, now ? 1 : 0.55, 2);
    });
    if (place >= 0 && sounds) marks.unshift(bar(place * each, 0, each, h, lit, 0.16, 2));
    return { marks, words: [], past: null, look: [place, sounds, ...notes].join() };
  });
}

// ----------------------------------------------------------------------- Chord
/** As in `chord.rs`. */
export const CHORDS = ['Major', 'Minor', 'Fifth', 'Sus2', 'Sus4', '7th', 'Maj7', 'Min7', 'Add9', 'Min9', 'Dim', 'Octave'].map((name): [string] => [name]);
export const INVERSIONS = ['Root', '1st', '2nd', '3rd'];
export const KEYS = ['Any', 'Major', 'Minor'];
export function buildChord(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  // In a key, the chord comes from there, and the root says which key it is.
  const inKey = on.read('key') >= 0.5;
  const first = inKey ? 'root' : 'chord';
  const plan: Plan = pedal
    ? { w: 260, h: 330, pane: { x: 14, y: 14, w: 232, h: 100 }, knobs: [['key', 80, 156, 15, 56], [first, 180, 156, 15, 60], ['inversion', 80, 226, 15, 56], ['strum', 180, 226, 15, 56]], jacks: [['midi', 200], ['notes', 200]], name: [14, 304, 232, 28], most: 30 }
    : { w: 160, h: HIGH, pane: { x: 10, y: 34, w: 140, h: 78 }, knobs: [['key', 30, 140, 12, 46], [first, 82, 140, 12, 48], ['inversion', 30, 206, 12, 48], ['strum', 82, 206, 12, 46]], jacks: [['midi', 134, 170], ['notes', 134, 243]] };
  named(on, plan);
  noteScreen(on, plan.pane, sampleOf(60, 64, 67, 71), 0, called, 'Press a key');
}

// ------------------------------------------------------------------ Piano Roll
/** As in `roll.rs`. */
const TICKS = 96;
const MOST_NOTES = 512;
export const GRIDS: [name: string, ticks: number][] = [['Off', 1], ['1/4', 96], ['1/8', 48], ['1/16', 24], ['1/32', 12], ['1/8 T', 32], ['1/16 T', 16]];
/** So many keys are in the picture. */
const SEEN = 24;
type Note = [key: number, start: number, length: number, velocity: number];
/** The note that a hand has just made, which a second click leaves alone. */
let fresh = { block: '', time: 0 };
/** The last place that a hand took on each roll, for the second click. */
const taken = new Map<string, [number, number]>();
export function buildRoll(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const own = !on.wired('clock');
  const knobs = (x: number, y: number, r: number, apart: number): Plan['knobs'] => [...(own ? ['tempo'] : []), 'bars', 'grid'].map((param, i) => [param, x + i * apart, y, r, apart - 4]);
  const plan: Plan = pedal
    ? { w: 560, h: 400, pane: { x: 14, y: 14, w: 532, h: 236 }, knobs: knobs(90, 288, 15, 62), feet: [['record', 420, 340, 18], ['run', 490, 340, 18]], jacks: [['midi', 280], ['clock', 320], ['reset', 360], ['notes', 280]], name: [60, 372, 280, 30], most: 30 }
    : { w: 500, h: HIGH, pane: { x: 10, y: 32, w: 480, h: 162 }, knobs: knobs(186, 212, 11, 52), keys: [['record', 350, 216], ['run', 396, 216]], jacks: [['midi', 30, 236], ['clock', 74, 236], ['reset', 118, 236], ['notes', 466, 236]] };
  named(on, plan);
  const { pane } = plan;
  const lit = p.look.cable;
  const strip = pedal ? 30 : 24;
  const pad = pedal ? 8 : 6;
  const box: Box = { x: pane.x + pad + strip + 2, y: pane.y + pad, w: pane.w - 2 * pad - strip - 2, h: pane.h - 2 * pad };
  const { w, h } = box;
  const bars = Math.round(on.read('bars'));
  const total = bars * 4 * TICKS;
  const grid = GRIDS[Math.round(on.read('grid'))]?.[1] ?? 24;
  const bottom = Math.round(on.read('bottom'));
  const row = h / SEEN;
  const X = (tick: number) => (tick / total) * w;
  const Y = (key: number) => h - (key - bottom + 1) * row;
  const notes = ((b.config?.['notes'] as Note[] | undefined) ?? []).filter((n) => Array.isArray(n) && n.length === 4);

  // The keys at the left. A hand there moves the picture up and down.
  const keys: Mark[] = [];
  const back: Mark[] = [];
  for (let key = bottom; key < bottom + SEEN; key++) {
    const black = BLACK.has(key % 12);
    keys.push({ ...bar(box.x - strip - 2, box.y + Y(key) + 0.3, strip * (black ? 0.62 : 1), row - 0.6, black ? MIDDLE : IVORY, 1, 1), part: 'screen' } as Mark);
    if (black) back.push(bar(0, Y(key), w, row, GRID, 0.55));
    if (key % 12 === 0) {
      back.push(bar(0, Y(key) + row - 0.3, w, 0.6, MIDDLE));
      on.p.words.push(word(p, nameOfNote(key), box.x - 4, box.y + Y(key) + row / 2, Math.min(6.5, row * 0.85), { part: 'screen', color: GLASS, align: 'right', font: 'heavy' }));
    }
  }
  p.drawn = [...(p.drawn ?? []), ...keys];
  // As many lines as can be told apart.
  const step = [grid, 24, 48, 96, 384].find((t) => t >= grid && t > 1 && X(t) >= 5) ?? 384;
  for (let tick = 0; tick < total; tick += step) back.push(bar(X(tick) - 0.3, 0, tick % 384 ? 0.6 : 1, h, tick % 384 === 0 ? DIM : tick % 96 === 0 ? MIDDLE : GRID));
  const seen = ([key, start]: Note) => key >= bottom && key < bottom + SEEN && start < total;
  const wide = (n: Note) => Math.max(2.4, Math.min(X(n[2]), w - X(n[1])) - 0.8);
  // What lies above or below shows as a line at the edge, so that no note is lost.
  const beyond = notes.filter((n) => n[1] < total && !seen(n)).map((n) => bar(X(n[1]), n[0] < bottom ? h - 1.6 : 0, wide(n), 1.6, lit, 0.8));
  const still = [...back, ...notes.filter(seen).map((n) => bar(X(n[1]) + 0.4, Y(n[0]) + 0.5, wide(n), row - 1, lit, 0.4 + 0.6 * (n[3] / 127), 1.5)), ...beyond];
  const records = on.read('record') >= 0.5;
  on.show(box, still, [5.5, 1, 0, ...sampleOf()], (told) => {
    const [beat = 0, runs = 0] = told;
    const x = held((beat * TICKS) / total) * w;
    const marks: Mark[] = [];
    const sounds = pairs(told, 3).filter(([key]) => key >= bottom && key < bottom + SEEN);
    for (const [key] of sounds) marks.push(bar(0, Y(key), w, row, lit, 0.16));
    for (const n of notes) if (runs && seen(n) && n[1] <= beat * TICKS && n[1] + n[2] > beat * TICKS) marks.push(bar(X(n[1]) + 0.4, Y(n[0]) + 0.5, wide(n), row - 1, WHITE, 1, 1.5));
    if (runs || beat > 0) marks.push(bar(x - 0.7, 0, 1.4, h, records ? RED : WHITE, runs ? 1 : 0.5));
    const words: Print[] = notes.length || sounds.length || runs > 0.5 && records ? [] : [{ text: records ? 'Play something' : 'Draw notes here, or press Record', x: w / 2, y: h / 2, size: 12, font: 'heavy', middle: true, color: GREY }];
    return { marks, words, past: null, look: [Math.round(x * 2), runs, notes.length, ...sounds.map(([key]) => key)].join() };
  });

  const write = (list: Note[]): Edit[] => [{ edit: 'setConfig', id, key: 'notes', value: list.length ? list : null }];
  const keyAt = (y: number) => held(bottom + Math.floor(held(y, 0, 0.9999) * SEEN), 0, 127);
  /** The one under a place, and whether that is its end. The last drawn lies on top. */
  const at = (x: number, y: number) => {
    const tick = x * total;
    // A short note can be taken beside it too.
    const reach = (2.5 / w) * total;
    const i = notes.findLastIndex((n) => n[0] === keyAt(y) && tick >= n[1] && tick <= n[1] + Math.max(n[2], reach * 2));
    if (i < 0) return null;
    const n = notes[i]!;
    return { i, end: tick > n[1] + n[2] - Math.min(n[2] * 0.35, reach * 2.4) };
  };
  const down = (tick: number) => Math.floor(tick / grid + 1e-6) * grid;
  const near = (tick: number) => Math.round(tick / grid) * grid;
  const usual = grid === 1 ? 24 : grid;
  on.hand(box, 'notes', [0.5, 0.5], [], (path) => {
    const [[x0, y0], [x, y]] = [path[0]!, path[path.length - 1]!];
    if (path.length === 1) taken.set(id, [x0, y0]);
    const hit = at(x0, y0);
    if (!hit) {
      if (notes.length >= MOST_NOTES) return write(notes);
      fresh = { block: id, time: performance.now() };
      const start = held(down(x0 * total), 0, total - 1);
      // It lasts to where the hand is, and is one step long at least.
      const length = Math.max(usual, Math.min(total, down(x * total) + usual) - start);
      return write([...notes, [keyAt(y0), start, length, 100]]);
    }
    const n = notes[hit.i]!;
    const by = (x - x0) * total;
    const moved = Math.abs(x - x0) * w > 2;
    const next: Note = hit.end
      ? [n[0], n[1], moved ? held(near(n[1] + n[2] + by) - n[1], Math.min(usual, n[2]), total - n[1]) : n[2], n[3]]
      : [held(n[0] + keyAt(y) - keyAt(y0), 0, 127), moved ? held(near(n[1] + by), 0, Math.max(0, total - usual)) : n[1], n[2], n[3]];
    return write([...notes.filter((_, k) => k !== hit.i), next]);
  }, {
    now: () => write(notes),
    // Twice on a note takes it away.
    twice: () => {
      const last = taken.get(id);
      const hit = last && at(...last);
      if (!hit || (fresh.block === id && performance.now() - fresh.time < 600)) return [];
      return write(notes.filter((_, k) => k !== hit.i));
    },
    wheel: (by) => on.set({ bottom: held(bottom + by * 3, 0, 128 - SEEN) }),
    menu: () => {
      const higher = (by: number) => write(notes.map(([key, ...rest]) => [key + by, ...rest]));
      const fits = (by: number) => notes.length > 0 && notes.every(([key]) => key + by >= 0 && key + by < 128);
      return [
        ...(notes.length ? [{ text: 'Show all notes', edits: fit(on, notes) }] : []),
        ...(fits(12) ? [{ text: 'An octave higher', edits: [...higher(12), ...on.set({ bottom: bottom + 12 })] }] : []),
        ...(fits(-12) ? [{ text: 'An octave lower', edits: [...higher(-12), ...on.set({ bottom: bottom - 12 })] }] : []),
        ...(notes.length && grid > 1 ? [{ text: 'Move all to the grid', edits: write(notes.map(([key, start, length, v]) => [key, near(start) % total, Math.max(usual, near(length)), v])) }] : []),
        ...(notes.length && bars <= 8 && 2 * notes.length <= MOST_NOTES ? [{ text: 'Twice as long, with a copy', edits: [...write([...notes, ...notes.filter((n) => n[1] < total).map(([key, start, length, v]): Note => [key, start + total, length, v])]), ...on.set({ bars: bars * 2 })] }] : []),
        ...(notes.length ? [{ text: 'Remove all notes', edits: write([]) }] : []),
      ];
    },
  });
  const beside: Box = { x: box.x - strip - 2, y: box.y, w: strip, h };
  on.hand(beside, 'keys', [0.5, 0.5], ['bottom'], (path) => on.set({ bottom: held(Math.round(bottom - (path[path.length - 1]![1] - path[0]![1]) * SEEN), 0, 128 - SEEN) }), { twice: () => (notes.length ? fit(on, notes) : on.set({ bottom: 48 })) });
}
/** The middle of all notes in the middle of the picture. */
const fit = (on: Face, notes: Note[]): Edit[] => {
  const keys = notes.map(([key]) => key);
  return on.set({ bottom: held(Math.round((Math.min(...keys) + Math.max(...keys) - SEEN + 1) / 2), 0, 128 - SEEN) });
};
const RED: Rgb = [1, 0.24, 0.2];
export const rollSettings = (m: Mirror, id: string) => (): HTMLElement[] => [
  el('small', { textContent: 'Press on the picture for a note, and pull it to its length. Drag a note to move it, or its end to change how long it is. Two clicks remove it. Drag the keys at the left to see higher or lower ones. While Record is on, all that comes in through the MIDI jack stays, each time round.' }),
  ...(isIn(m, id, 'clock') ? clockSettings(m, id, 'How fast the clock in its Clock jack ticks.')() : []),
];
