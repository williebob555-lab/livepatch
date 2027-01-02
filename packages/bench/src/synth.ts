/* The modules of a synthesizer, in the form of Eurorack: all are as high as each other, stand side by side without a gap,
   and have small jacks in their face. Outputs stand on a light plate. What is where is in `PANELS`, everything about the
   values comes from the core's catalog. The sums of the pictures are those of the core (crates/lp-core/src/blocks). */
import { rgb, type Mark, type Rgb } from '@livepatch/gear';
import type { Block, Kind } from '@livepatch/protocol';
import { el } from './chrome.ts';
import type { Mirror } from './core.ts';
import { digitStages, drawDigit, drawGate, gateStages } from './logic.ts';
import { asTape } from './bodies.ts';
import { clocked, fitted, glass, gripsOf, key, knob, part, valueOf, word, type Piece } from './gear.ts';
import { rings, type Box, type Grip, type Read } from './screens.ts';

type Place = [id: string, x: number, y: number, r?: number];
interface Panel {
  w: number;
  knobs: Place[];
  jacks: Place[];
  /** Where its switch is, if it can be turned off. */
  switch?: [number, number];
  /** How high its screen is, if not as usual. */
  high?: number;
  /** The places on its screen that a hand can take. */
  grips?(read: Read): Grip[];
  /** Its screen is that of the pedal. */
  glass?: true;
  /** Other keys that it has. */
  keys?: [id: string, x: number, y: number][];
  /** What is on its screen. */
  draw?(read: Read, box: Box, color: Rgb): Mark[];
  /** What lights up on it, by what the core says of its work. */
  stages?(read: Read, box: Box, color: Rgb): Mark[][];
  /** The same for a number that means more than one thing. */
  lamps?(read: Read, box: Box, color: Rgb): (now: number) => Mark[];
  /** A level in place of a picture. */
  level?: string;
  /** Or words. */
  text?(b: Block, m: Mirror, id: string): string;
}
/** The keyboard that is set, or an empty text for any. */
const keyboardOf = (b: Block) => (b.config?.['keyboard'] as string | undefined) ?? '';
/** Which keyboard a MIDI In hears. */
export function keyboardSettings(m: Mirror, id: string): () => HTMLElement[] {
  return () => {
    const b = m.patch.blocks[id];
    if (!b) return [];
    const now = keyboardOf(b);
    const option = (value: string, textContent: string) => el('option', { value, textContent });
    const list = el('select', { ariaLabel: 'Keyboard' }, option('', 'Any keyboard'), ...m.keyboards.map((k) => option(k.id, k.name)), option('livepatch:apps', 'Ableton and other apps'));
    if (now && now !== 'livepatch:apps' && !m.keyboards.some((k) => k.id === now)) list.append(option(now, 'Unplugged'));
    list.value = now;
    list.onchange = () => void m.edit([{ edit: 'setConfig', id, key: 'keyboard', value: list.value }]);
    return [el('label', {}, 'Keyboard', list), el('small', { textContent: 'Its MIDI output has every key, for chords. Pitch and Gate play one note at a time, the newest key. A cable in its MIDI input takes the place of the keyboard.' })];
  };
}
export const HIGH = 260;
/** Heights of the screen, two rows of knobs and two of jacks. */
const SCREEN = { y: 36, h: 36 };
const [ONE, TWO, UPPER, LOWER] = [90, 144, 207, 243];
const MID = 114;
/** Rows of knobs below a higher screen. */
const [FIRST, SECOND] = [121, 180];
const R = 10;

/** Knobs side by side below a large screen. */
const row = (...ids: string[]): Place[] => ids.map((id, i) => [id, 26 + 37 * i, 128]);
const four = (...ids: string[]): Place[] => ids.map((id, i) => [id, 24 + 44 * i, 128]);

export const PANELS: Record<string, Panel> = {
  'midi-in': {
    w: 100,
    knobs: [['glide', 50, MID, 17]],
    jacks: [['midi', 18, UPPER], ['notes', 18, LOWER], ['pitch', 50, UPPER], ['gate', 82, UPPER], ['velocity', 50, LOWER], ['mod', 82, LOWER]],
    text: (b, { keyboards, patch }, block) => {
      if (Object.values(patch.cables).some((c) => 'port' in c.to && c.to.block === block && c.to.port === 'midi' && 'port' in c.from)) return 'MIDI cable';
      const id = keyboardOf(b);
      if (id === 'livepatch:apps') return 'Ableton, apps';
      if (id) return keyboards.find((k) => k.id === id)?.name ?? 'Unplugged';
      return keyboards.length ? 'Any keyboard' : 'No keyboard';
    },
  },
  oscillator: {
    w: 160,
    knobs: [['frequency', 38, MID, 20], ['fine', 86, ONE], ['width', 130, ONE], ['fmAmount', 86, TWO], ['pwmAmount', 130, TWO]],
    jacks: [['pitch', 26, UPPER], ['fm', 80, UPPER], ['pwm', 134, UPPER], ['sine', 26, LOWER], ['triangle', 62, LOWER], ['saw', 98, LOWER], ['pulse', 134, LOWER]],
    draw: (read, box, color) => {
      const width = read('width') / 100;
      const waves: [number, number][][] = [
        Array.from({ length: 13 }, (_, i): [number, number] => [i / 12, Math.sin((i / 6) * Math.PI)]),
        [[0, 0], [0.25, 1], [0.75, -1], [1, 0]],
        [[0, -1], [1, 1], [1, -1]],
        [[0, -1], [0, 1], [width, 1], [width, -1], [1, -1]],
      ];
      const each = box.w / 4;
      return waves.flatMap((wave, k) => line(wave.map(([x, y]): [number, number] => [box.x + each * (k + 0.14 + x * 0.72), box.y + box.h * (0.5 - y * 0.36)]), color));
    },
  },
  filter: {
    w: 140,
    knobs: [['cutoff', 36, MID, 20], ['resonance', 96, ONE], ['drive', 75, TWO], ['amount', 116, TWO]],
    jacks: [['in', 28, UPPER], ['pitch', 70, UPPER], ['cv', 112, UPPER], ['out', 112, LOWER]],
    draw: (read, box, color) => {
      const [cutoff, k] = [read('cutoff'), (read('resonance') / 100) * 3.9];
      const n = 60;
      const places = Array.from({ length: n + 1 }, (_, i): [number, number] => {
        const w = (20 * 1000 ** (i / n)) / cutoff;
        // Four poles in a row and the way back: 1 / ((1 + iw)^4 + k).
        const [re, im] = [1 - w * w, 2 * w];
        const [re4, im4] = [re * re - im * im + k, 2 * re * im];
        const decibels = 20 * Math.log10((1 + k * 0.5) / Math.hypot(re4, im4));
        return [box.x + (i / n) * box.w, box.y + box.h * Math.max(0.04, Math.min(1.2, (22 - decibels) / 62))];
      });
      return line(places.filter(([, y]) => y <= box.y + box.h), color);
    },
  },
  envelope: {
    w: 160,
    knobs: [['attack', 23, MID, 12], ['decay', 61, MID, 12], ['sustain', 99, MID, 12], ['release', 137, MID, 12]],
    jacks: [['gate', 28, LOWER], ['out', 132, LOWER]],
    draw: (read, box, color) => {
      // Each time takes as much room as its knob is turned.
      const long = (id: string) => 0.03 + (Math.log(read(id) / 0.001) / Math.log(10_000)) * 0.25;
      const [a, d, r, s] = [long('attack'), long('decay'), long('release'), read('sustain') / 100];
      const hold = Math.max(0.08, 1 - a - d - r);
      const bend = (t: number) => (Math.exp(-4 * t) - Math.exp(-4)) / (1 - Math.exp(-4));
      const steps = [0, 0.15, 0.3, 0.5, 0.75, 1];
      const places: [number, number][] = [
        ...steps.map((t): [number, number] => [a * t, (1 - Math.exp(-1.47 * t)) / 0.77]),
        ...steps.map((t): [number, number] => [a + d * t, s + (1 - s) * bend(t)]),
        ...steps.map((t): [number, number] => [a + d + hold + r * t, s * bend(t)]),
      ];
      return line(places.map(([x, y]): [number, number] => [box.x + (x / (a + d + hold + r)) * box.w, box.y + 2 + (box.h - 4) * (1 - y)]), color);
    },
  },
  vca: { w: 80, knobs: [['level', 40, ONE], ['amount', 40, TWO]], jacks: [['in', 22, UPPER], ['cv', 58, UPPER], ['out', 58, LOWER]], level: 'out' },
  eq: { w: 180, high: 60, glass: true, knobs: [['lowCut', 35, FIRST], ['low', 90, FIRST], ['mid', 145, FIRST], ['midFreq', 35, SECOND], ['high', 90, SECOND]], jacks: [['in', 35, LOWER], ['out', 145, LOWER]], switch: [145, SECOND] },
  compressor: { w: 180, high: 60, glass: true, knobs: [['threshold', 35, FIRST], ['ratio', 90, FIRST], ['attack', 145, FIRST], ['release', 35, SECOND], ['makeUp', 90, SECOND]], jacks: [['in', 35, LOWER], ['out', 145, LOWER]], switch: [145, SECOND] },
  'noise-gate': { w: 160, high: 60, glass: true, knobs: [['threshold', 40, FIRST], ['depth', 120, FIRST], ['hold', 40, SECOND], ['release', 120, SECOND]], jacks: [['in', 24, LOWER], ['gate', 100, LOWER], ['out', 136, LOWER]], switch: [62, 232] },
  gain: { w: 60, knobs: [['gain', 30, ONE + 4, 15]], jacks: [['in', 30, UPPER], ['out', 30, LOWER]], level: 'out', switch: [30, 160] },
  mix: { w: 120, knobs: [['level1', 23, MID, 12], ['level2', 60, MID, 12], ['level3', 97, MID, 12]], jacks: [['in1', 23, UPPER], ['in2', 60, UPPER], ['in3', 97, UPPER], ['out', 97, LOWER]], level: 'out' },
  noise: {
    w: 60,
    knobs: [],
    jacks: [['white', 30, 112], ['pink', 30, 168], ['red', 30, 224]],
    draw: (_, box, color) => {
      // Always the same picture: it only says what this is.
      const n = 20;
      return Array.from({ length: n }, (_, i): Mark => {
        const h = box.h * (0.16 + 0.8 * Math.abs(Math.sin(i * i * 12.9898 + 4) * 43.7 % 1));
        return { kind: 'bar', x: box.x + ((i + 0.5) / n) * box.w - 0.6, y: box.y + (box.h - h) / 2, w: 1.2, h, r: 0.6, color };
      });
    },
  },
  'sample-hold': {
    w: 100,
    knobs: [['glide', 50, MID, 17]],
    jacks: [['in', 26, UPPER], ['trigger', 74, UPPER], ['out', 74, LOWER]],
    draw: (read, box, color) => {
      const steps = [0.45, 0.85, 0.25, 0.65, 0.1, 0.5];
      const n = steps.length - 1;
      const glides = Math.min(1, read('glide') / 0.5);
      return line(steps.slice(1).flatMap((v, i): [number, number][] => [[i, steps[i]!], [i + glides, v], [i + 1, v]]).map(([x, y]) => [box.x + (x / n) * box.w, box.y + (1 - y) * box.h]), color);
    },
  },
  math: {
    w: 120,
    high: 52,
    knobs: [['amountA', 23, MID + 6, 12], ['amountB', 60, MID + 6, 12], ['offset', 97, MID + 6, 12]],
    jacks: [['a', 23, UPPER], ['b', 60, UPPER], ['sum', 23, LOWER], ['inverted', 60, LOWER], ['product', 97, LOWER]],
    // What comes out for each voltage in A, from -5 to 5 both ways, and thinner for B.
    draw: (read, box, color) => {
      const [x, y] = [(t: number) => box.x + t * box.w, (volts: number) => box.y + box.h * (0.5 - volts / 10)];
      const grey: Rgb = [0.2, 0.24, 0.28];
      const cross: Mark[] = [{ kind: 'bar', x: box.x, y: y(0) - 0.4, w: box.w, h: 0.8, color: grey }, { kind: 'bar', x: x(0.5) - 0.4, y: box.y, w: 0.8, h: box.h, color: grey }];
      const offset = read('offset');
      const of = (amount: number, thick: number, c: Rgb) => {
        const volts = (t: number) => (t - 0.5) * (amount / 10) + offset;
        const n = 40;
        return line(Array.from({ length: n + 1 }, (_, i): [number, number] => [x(i / n), y(Math.max(-5, Math.min(5, volts(i / n))))]), c, thick);
      };
      return [...cross, ...of(read('amountB'), 0.9, [0.45, 0.5, 0.55]), ...of(read('amountA'), 1.9, color)];
    },
    grips: (read) => {
      const [a, offset] = [read('amountA'), read('offset')];
      return [
        { id: 'offset', at: [0.5, 0.5 + offset / 10], way: 'up', zero: () => 0.5, set: (_, y) => ({ offset: (y - 0.5) * 10 }) },
        { id: 'amountA', at: [1, 0.5 + (a / 20 + offset) / 10], way: 'up', zero: () => 0.5 + offset / 10, set: (_, y) => ({ amountA: ((y - 0.5) * 10 - offset) * 20 }) },
      ];
    },
  },
  follower: {
    w: 120,
    high: 42,
    knobs: [['gain', 32, 103, 11], ['attack', 88, 103, 11], ['release', 32, 162, 11], ['threshold', 88, 162, 11]],
    jacks: [['in', 18, 228], ['out', 46, 228], ['inverted', 74, 228], ['gate', 102, 228]],
    // A column for each half volt, and a line where the gate opens.
    draw: (read, box) => [...columns(box).map((q): Mark => ({ ...q, color: [0.13, 0.16, 0.18] })), { kind: 'bar', x: box.x + (read('threshold') / 10) * box.w - 0.6, y: box.y, w: 1.2, h: box.h, r: 0.6, color: [0.95, 0.96, 0.97] }],
    lamps: (read, box, color) => (now) => (now >= 0 ? columns(box).slice(0, now & 31).map((q) => ({ ...q, color: now & 32 ? [1, 0.79, 0.24] as Rgb : color })) : []),
  },
  beat: {
    w: 120,
    high: 48,
    knobs: [['sense', 60, 112, 13], ['clocks', 32, 169, 11], ['speed', 88, 169, 11]],
    jacks: [['in', 24, 232], ['clock', 60, 232], ['beat', 96, 232]],
    draw: (_, box, color) => tempo(box).flatMap((at) => drawDigit(at, color)),
    // The tempo, and a lamp for the beat.
    lamps: (_, box, color) => (now) => {
      if (!(now > 0)) return [];
      const text = String(now >> 1).padStart(3, ' ');
      const r = Math.min(box.h * 0.09, 5);
      return [
        ...tempo(box).flatMap((at, k) => (text[k] === ' ' ? [] : digitStages(at, color)[Number(text[k])] ?? [])),
        ...(now & 1 ? [{ kind: 'bar' as const, x: box.x + box.w - 2 * r, y: box.y + box.h / 2 - r, w: 2 * r, h: 2 * r, r, color: [1, 0.79, 0.24] as Rgb }] : []),
      ];
    },
  },
  logic: {
    w: 60,
    high: 44,
    knobs: [['type', 30, 110, 12]],
    jacks: [['a', 16, UPPER], ['b', 44, UPPER], ['out', 30, LOWER]],
    draw: (read, box) => drawGate(Math.round(read('type')), box),
    stages: (read, box, color) => gateStages(Math.round(read('type')), box, color),
  },
  display: {
    w: 120,
    high: 140,
    knobs: [],
    jacks: [['bit1', 18, UPPER], ['bit2', 46, UPPER], ['bit4', 74, UPPER], ['bit8', 102, UPPER], ['minus', 18, LOWER], ['plus', 46, LOWER], ['lit', 102, LOWER]],
    draw: (_, box, color) => drawDigit(box, color),
    stages: (_, box, color) => digitStages(box, color),
  },
  delay: {
    w: 200,
    high: 64,
    glass: true,
    knobs: row('time', 'repeats', 'tone', 'wobble', 'mix'),
    jacks: [['in', 26, LOWER], ['clock', 66, LOWER], ['out', 174, LOWER]],
    keys: [['on', 100, 196]],
  },
  reverb: {
    w: 200,
    high: 64,
    glass: true,
    knobs: row('decay', 'preDelay', 'size', 'tone', 'mix'),
    jacks: [['in', 26, LOWER], ['out', 174, LOWER]],
    keys: [['freeze', 78, 196], ['on', 122, 196]],
  },
  looper: {
    w: 200,
    high: 64,
    glass: true,
    knobs: row('start', 'end', 'speed', 'keep', 'mix'),
    jacks: [['in', 26, LOWER], ['out', 174, LOWER]],
    keys: [['record', 62, 196], ['play', 100, 196], ['clear', 138, 196]],
  },
  wavefolder: { w: 180, high: 64, glass: true, knobs: four('fold', 'symmetry', 'edges', 'mix'), jacks: [['in', 26, LOWER], ['out', 154, LOWER]], keys: [['on', 90, 196]] },
  vowel: { w: 180, high: 64, glass: true, knobs: four('vowel', 'throat', 'focus', 'mix'), jacks: [['in', 26, LOWER], ['out', 154, LOWER]], keys: [['on', 90, 196]] },
  shifter: { w: 180, high: 64, glass: true, knobs: four('shift', 'fine', 'feedback', 'mix'), jacks: [['in', 26, LOWER], ['mirror', 118, LOWER], ['out', 154, LOWER]], keys: [['on', 72, 196]] },
  comb: { w: 180, high: 64, glass: true, knobs: four('tune', 'ring', 'tone', 'mix'), jacks: [['in', 26, LOWER], ['pitch', 66, LOWER], ['out', 154, LOWER]], keys: [['on', 90, 196]] },
  lfo: {
    w: 110,
    knobs: [['rate', 55, MID, 17]],
    jacks: [['reset', 22, UPPER], ['sine', 88, UPPER], ['triangle', 22, LOWER], ['square', 55, LOWER], ['random', 88, LOWER]],
    draw: (read, box, color) => {
      // More rounds the faster it turns, from half of one to six.
      const rounds = 0.5 * 12 ** (Math.log(read('rate') / 0.02) / Math.log(2500));
      const n = 64;
      return line(Array.from({ length: n + 1 }, (_, i): [number, number] => [box.x + (i / n) * box.w, box.y + box.h * (0.5 - 0.42 * Math.sin((i / n) * rounds * 2 * Math.PI))]), color);
    },
  },
};

const columns = (box: Box): Omit<Mark, 'color'>[] => Array.from({ length: 20 }, (_, i) => {
  const h = box.h * (0.3 + 0.7 * ((i + 1) / 20));
  return { kind: 'bar', x: box.x + (i / 20) * box.w + 0.7, y: box.y + box.h - h, w: box.w / 20 - 1.4, h, r: 0.8 };
});
/** The places of three digits, with room for the lamp beside them. */
const tempo = (box: Box): Box[] => [0, 1, 2].map((k) => ({ x: box.x + (k * box.w * 0.84) / 3, y: box.y, w: (box.w * 0.84) / 3, h: box.h }));
export function line(places: [number, number][], color: Rgb, thick = 1.9): Mark[] {
  return places.slice(1).map(([x1, y1], i) => {
    const [x0, y0] = places[i]!;
    const long = Math.hypot(x1 - x0, y1 - y0) + thick;
    return { kind: 'bar', x: (x0 + x1 - long) / 2, y: (y0 + y1 - thick) / 2, w: long, h: thick, r: thick / 2, turn: Math.atan2(y1 - y0, x1 - x0), color };
  });
}

export function buildModule(p: Piece, id: string, b: Block, m: Mirror): void {
  const panel = PANELS[b.kind]!;
  const kind = m.kind(b.kind);
  const { w } = panel;
  Object.assign(p, { form: 'module', w, h: HIGH });
  moduleName(p, id, b.name);

  const read = (param: string) => {
    const spec = kind?.params.find((q) => q.id === param);
    return spec ? valueOf(b, param, spec) : 0;
  };
  const pane: Box = { x: 10, y: SCREEN.y, w: w - 20, h: panel.high ?? SCREEN.h };
  const lit = p.look.cable;
  if (panel.glass) glass(p, id, b, m, pane);
  else if (panel.level) p.meters.push({ id: 'level', x: pane.x + 4, y: pane.y + 10, w: pane.w - 8, h: 16, upright: false });
  else {
    p.panes = [{ part: 'screen', ...pane }];
    const box: Box = { x: pane.x + 6, y: pane.y + 5, w: pane.w - 12, h: pane.h - 10 };
    if (panel.draw) p.drawn = panel.draw(read, box, lit);
    if (panel.stages) p.stages = panel.stages(read, box, lit);
    if (panel.lamps) p.lamps = panel.lamps(read, box, lit);
    if (panel.grips) {
      const grips = panel.grips(read);
      p.drawn = [...(p.drawn ?? []), ...rings(box, lit, grips)];
      p.grips = gripsOf({ marks: [], scale: [], rings: [], grips }, box, id, b, kind?.params ?? [], 'screen');
    }
    if (panel.text) p.words.push(fitted(word(p, panel.text(b, m, id), w / 2, pane.y + pane.h / 2, 10, { color: lit }), pane.w - 10, 6));
  }
  const beat = b.kind === 'delay' && clocked(m, id);
  for (const [place, x, y, r = R] of panel.knobs) {
    const param = beat && place === 'time' ? 'note' : place;
    const spec = kind?.params.find((q) => q.id === param);
    if (!spec) continue;
    knob(p, id, b, param, spec, x, y, r, Math.min(['envelope', 'mix', 'math', 'delay', 'reverb', 'looper'].includes(b.kind) ? 36 : 44, w - 10));
    part(p, param, p.style.labels?.[param] ?? spec.title, [x, y], [x - 20, y - 20, x + 20, y + 35]);
  }
  const on = panel.switch && kind?.params.find((q) => q.id === 'on');
  if (on) {
    const [x, y] = panel.switch!;
    p.controls.push({ id: 'on', type: 'key', x, y, r: 11, length: 21, value: valueOf(b, 'on', on) >= 0.5 ? 1 : 0, lit });
    p.actions.set('on', { does: 'param', block: id, param: 'on', spec: on });
    p.words.push(word(p, 'ON', x, y + 19, 7.5));
  }
  for (const [param, x, y] of panel.keys ?? []) {
    const spec = kind?.params.find((q) => q.id === param);
    if (!spec) continue;
    key(p, id, b, spec, x, y, lit);
    if (b.kind === 'looper') asTape(p, param);
  }
  jacksOf(p, id, kind, panel.jacks);
}
/** What a module is called, above everything else on it. */
export function moduleName(p: Piece, id: string, name: string): void {
  p.names.set('name', { block: id });
  p.words.push(fitted(word(p, name, p.w / 2, 18, 17, { font: 'heavy', names: 'name', part: 'name' }), p.w - 14, 8));
}
/** Jacks in the face, each with its name above it. */
export function jacksOf(p: Piece, id: string, kind: Kind | undefined, places: Place[]): void {
  for (const [port, x, y] of places) {
    const spec = kind?.ports.find((q) => q.id === port);
    if (!spec) continue;
    const output = spec.direction === 'out';
    p.sockets.push({ id: `${id}:${port}`, x, y, dx: 0, dy: 0, output, front: true });
    const label = `jack ${port}`;
    p.names.set(`label ${label}`, { block: id, label: { id: label, usual: spec.title || (output ? 'Out' : 'In') } });
    p.words.push(fitted(word(p, p.style.labels?.[label] ?? (spec.title || (output ? 'Out' : 'In')), x, y - 15.5, 7.5, { names: `label ${label}`, ...(output ? { color: rgb(p.look.body) } : {}) }), 29, 5.5));
  }
}
