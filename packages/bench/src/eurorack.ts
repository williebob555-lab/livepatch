/* Modules after real ones, each with its panel as it is: what stands where was measured on pictures of them. 10 units are
   1 HP, and 260 are the height of a panel, so every one has its true proportions. Names and values stay those of the
   core's catalog. What is not printed on the real one, such as the value of a knob, is told beside the pointer. */
import { rgb, type Art, type Mark, type Rgb } from '@livepatch/gear';
import { toTravel, type Block, type Param } from '@livepatch/protocol';
import { el } from './chrome.ts';
import type { Mirror } from './core.ts';
import { fitted, say, valueOf, word, type Action, type Piece } from './gear.ts';
import { HIGH } from './synth.ts';

const [WHITE, BLACK, GREY]: [Rgb, Rgb, Rgb] = [[0.96, 0.965, 0.965], [0.07, 0.075, 0.08], [0.42, 0.44, 0.46]];
const [RED, TEAL, GREEN, YELLOW, BLUE] = ['#d8402f', '#1f9e92', '#2fdf6f', '#f4c61e', '#2b6fe0'].map(rgb) as [Rgb, Rgb, Rgb, Rgb, Rgb];
const LAMP = { red: rgb('#ff3a26'), green: rgb('#3df07c'), yellow: rgb('#ffc928'), white: rgb('#f2fbff'), dark: [0.34, 0.35, 0.36] as Rgb };

type Model = 'soft' | 'ribbed' | 'trim' | 'encoder';
/** Puts the parts of one module on its panel. */
class Panel {
  readonly params: Param[];
  readonly art: Art[] = [];
  private readonly lights: { x: number; y: number; r: number; color: Rgb; on(now: number): boolean }[] = [];
  constructor(readonly p: Piece, readonly id: string, readonly b: Block, readonly m: Mirror, w: number) {
    this.params = m.kind(b.kind)?.params ?? [];
    Object.assign(p, { form: 'module', w, h: HIGH, plain: true, art: this.art, plates: [], tells: new Map() });
    p.names.set('name', { block: id });
    p.lamps = (now) => this.lights.filter((q) => q.on(now)).flatMap(({ x, y, r, color }) => shine(x, y, r, color));
  }
  /** The name, where the maker has printed that of the module. */
  name(x: number, y: number, size: number, most: number, color: Rgb = this.p.look.ink, least = 6): void {
    this.p.words.push(fitted(word(this.p, this.b.name, x, y, size, { font: 'heavy', names: 'name', part: 'name', color }), most, least));
  }
  text(text: string, x: number, y: number, size = 6, more: Parameters<typeof word>[5] = {}): void {
    this.p.words.push(word(this.p, text, x, y, size, more));
  }
  spec = (param: string) => this.params.find((q) => q.id === param);
  read = (param: string) => {
    const spec = this.spec(param);
    return spec ? valueOf(this.b, param, spec) : 0;
  };
  /** One after another, counted from 0. */
  choice = (param: string) => Math.round(this.read(param));
  set(param: string, value: number): void {
    void this.m.edit([{ edit: 'setParam', id: this.id, param, value }]);
  }
  knob(param: string, x: number, y: number, r: number, model: Model, color: Rgb = WHITE, id = param): void {
    const spec = this.spec(param);
    if (!spec) return;
    const value = valueOf(this.b, param, spec);
    this.p.controls.push({ id, type: 'knob', x, y, r, length: 0, value: toTravel(spec, value), model, lit: color });
    this.p.actions.set(id, { does: 'param', block: this.id, param, spec });
    this.p.tells!.set(id, `${spec.title} ${say(spec, value)}`);
  }
  /** Something that is pressed. Its size is that of the place a hand can take. */
  press(id: string, x: number, y: number, size: [number, number], model: string, color: Rgb | undefined, action: Action, tells?: string, scale = 1): void {
    this.p.controls.push({ id, type: 'key', x, y, r: size[0] / 2, length: size[1], value: 1, model, scale, ...(color ? { lit: color } : {}) });
    this.p.actions.set(id, action);
    if (tells) this.p.tells!.set(id, tells);
  }
  toggle(param: string, x: number, y: number, size: number, model: string, color: Rgb, scale = 1): void {
    const spec = this.spec(param);
    if (spec) this.press(param, x, y, [size, size], model, color, { does: 'param', block: this.id, param, spec }, `${spec.title} ${this.read(param) >= 0.5 ? 'on' : 'off'}`, scale);
  }
  lamp(x: number, y: number, color: Rgb, on: (now: number) => boolean, r = 2.6): void {
    this.p.plates!.push({ model: 'lens', x, y, color: LAMP.dark });
    this.lights.push({ x, y, r, color, on });
  }
  jack(port: string, x: number, y: number, label?: { text?: string; dy?: number; size?: number; color?: Rgb }): void {
    const spec = this.m.kind(this.b.kind)?.ports.find((q) => q.id === port);
    if (!spec) return;
    this.p.sockets.push({ id: `${this.id}:${port}`, x, y, dx: 0, dy: 0, output: spec.direction === 'out', front: true });
    if (!label) return;
    const key = `jack ${port}`;
    const usual = label.text ?? spec.title;
    this.p.names.set(`label ${key}`, { block: this.id, label: { id: key, usual } });
    this.p.words.push(fitted(word(this.p, this.p.style.labels?.[key] ?? usual, x, y + (label.dy ?? -12.4), label.size ?? 5.8, { names: `label ${key}`, ...(label.color ? { color: label.color } : {}) }), 27, 4));
  }
}
const shine = (x: number, y: number, r: number, color: Rgb): Mark[] => [[r * 2.9, 0.1], [r * 1.9, 0.22], [r, 1], [r * 0.5, 1]].map(([k, alpha], i) => ({ kind: 'bar', x: x - k!, y: y - k!, w: 2 * k!, h: 2 * k!, r: k!, alpha: alpha!, color: i === 3 ? (color.map((v) => v + (1 - v) * 0.65) as Rgb) : color }));
const bit = (k: number) => (now: number) => now >= 0 && ((now >> k) & 1) === 1;
const line = (wide: number, ...places: [number, number][]): Art => ({ line: places, wide });
const arc = (x: number, y: number, r: number, wide: number, color?: Rgb, from = -2.36, to = 2.36): Art => ({ circle: [x, y, r], from, to, wide, ...(color ? { color } : {}) });
/** Minus to the left of an amount, and plus to the right. */
const signs = (x: number, y: number, r: number): Art[] => [line(1, [x - r - 4, y + r], [x - r - 0.8, y + r]), line(1, [x + r + 0.8, y + r], [x + r + 4, y + r]), line(1, [x + r + 2.4, y + r - 1.6], [x + r + 2.4, y + r + 1.6])];
const dotted = (...places: [number, number][]): Art => ({ line: places, wide: 1, dots: true });

// ---------------------------------------------------------------------- Plaits
/** What `model` is called, as in the core. */
export const MODELS = ['Two oscillators', 'Wave folder', 'FM', 'Formants', 'Overtones', 'Wavetable', 'Chords', 'Speech', 'Swarm', 'Filtered noise', 'Dust', 'String', 'Modal', 'Bass drum', 'Snare drum', 'Hi-hat'];
/** Its sign beside the lamp, 8 wide and 6 high around 0. */
const SIGNS: [number, number][][][] = [
  [[[-4, 2.5], [0, -2.5], [0, 2.5], [4, -2.5]]],
  [[[-4, 0], [-3, -2.5], [-1.5, 2.5], [0, -2.5], [1.5, 2.5], [3, -2.5], [4, 0]]],
  [[[-4, 2.5], [-4, -2.5], [-1.5, -2.5]], [[0, 2.5], [0, -2.5], [2, 0.5], [4, -2.5], [4, 2.5]]],
  [[[-4, 2.5], [-2, -2.5], [0, 2], [2, -0.5], [4, 2.5]]],
  [[[-3.5, 2.5], [-3.5, -2.5]], [[-1.2, 2.5], [-1.2, -0.8]], [[1.2, 2.5], [1.2, 0.4]], [[3.5, 2.5], [3.5, 1.4]]],
  [[[-4, -2.5], [4, -2.5], [4, 2.5], [-4, 2.5], [-4, -2.5]], [[0, -2.5], [0, 2.5]], [[-4, 0], [4, 0]]],
  [[[-3, 2], [3, 2]], [[-3, 0], [3, 0]], [[-3, -2], [3, -2]]],
  [[[-4, 0], [-1, -2.2], [1, -2.2], [4, 0], [1, 2.2], [-1, 2.2], [-4, 0], [4, 0]]],
  [[[-4, 1], [-2, -1.5], [-2, 1]], [[-1, 2.5], [1, 0], [1, 2.5]], [[1, -0.5], [3.5, -2.5], [3.5, 0]]],
  [[[-4, 0.5], [-3, -2], [-2, 2], [-1, -2.5], [0, 1], [1, -1.5], [2, 2.5], [3, -2], [4, 0.5]]],
  [[[-3.5, 1.5], [-3.3, 1.5]], [[-1, -1.8], [-0.8, -1.8]], [[1, 1], [1.2, 1]], [[3, -0.6], [3.2, -0.6]]],
  [[[-4, 0], [-2, -2], [0, 0], [2, 2], [4, 0]], [[-4, 0], [-2, 2], [0, 0], [2, -2], [4, 0]]],
  [[[-4, -2.5], [4, -2.5]], [[-3, 0], [3, 0]], [[-2, 2.5], [2, 2.5]]],
  [[[-3, -2.5], [3, -2.5], [3, 2.5], [-3, 2.5], [-3, -2.5]], [[-0.8, 0], [0.8, 0]]],
  [[[-4, -1.5], [4, -1.5], [4, 1.5], [-4, 1.5], [-4, -1.5]], [[-3, 2.8], [3, 2.8]]],
  [[[-4, -1], [4, -1]], [[-4, 1], [4, 1]], [[0, -2.5], [0, 2.8]]],
];
export function buildPlaits(p: Piece, id: string, b: Block, m: Mirror): void {
  const on = new Panel(p, id, b, m, 120);
  on.name(60, 15, 13, 74);
  const PINK = rgb('#d8407c');
  on.art.push(arc(24, 58, 21.5, 0.9), arc(96, 58, 21.5, 0.9), arc(22, 112, 17.5, 0.9), arc(98, 112, 17.5, 0.9));
  on.art.push(dotted([22, 131], [22, 151]), dotted([98, 131], [98, 151]), dotted([22, 169], [31.5, 177]), dotted([60, 169], [60, 177]), dotted([98, 169], [88.5, 177]));
  for (const x of [22, 60, 98]) on.art.push(...signs(x, 160, 7));
  for (let k = 0; k < 16; k++) for (const places of SIGNS[k]!) on.art.push({ line: places.map(([x, y]) => [(k < 8 ? 50.5 : 69.5) + x * 0.78, 51 + (k % 8) * 10.6 + y * 0.78]), wide: 0.85, color: k < 8 ? TEAL : PINK });
  on.art.push({ plate: [71.5, 203, 45, 29], r: 2.5, color: rgb('#3b3f43') });
  on.text('FREQUENCY', 24, 31, 6);
  on.text('HARMONICS', 96, 31, 6);
  on.text('TIMBRE', 22, 88.5, 6);
  on.text('MORPH', 98, 88.5, 6);
  on.knob('frequency', 24, 58, 17, 'soft');
  on.knob('harmonics', 96, 58, 17, 'soft');
  on.knob('timbre', 22, 112, 13.5, 'soft');
  on.knob('morph', 98, 112, 13.5, 'soft');
  for (const [param, x] of [['timbreAmount', 22], ['fmAmount', 60], ['morphAmount', 98]] as const) on.knob(param, x, 160, 6.3, 'trim');
  const now = on.choice('model');
  const turn = (by: number): Action => ({ does: 'view', go: () => on.set('model', (now + by + 16) % 16) });
  on.press('before', 51.5, 34, [13, 13], 'button', BLACK, turn(-1), `${now + 1}. ${MODELS[now]}`, 0.85);
  on.press('after', 68.5, 34, [13, 13], 'button', BLACK, turn(1), `${now + 1}. ${MODELS[now]}`, 0.85);
  for (let k = 0; k < 8; k++) for (const [from, color] of [[0, LAMP.green], [8, LAMP.red]] as const) {
    const lit = (at: number) => (at > 0 ? at - 1 : now) === k + from;
    if (from) p.lamps = ((before) => (at) => [...before!(at), ...(lit(at) ? shine(60, 51 + k * 10.6, 2.4, color) : [])])(p.lamps);
    else on.lamp(60, 51 + k * 10.6, color, lit, 2.4);
  }
  for (const [port, x, text] of [['modelCv', 15, 'MODEL'], ['timbreCv', 37.5, 'TIMBRE'], ['fm', 60, 'FM'], ['morphCv', 82.5, 'MORPH'], ['harmonicsCv', 105, 'HARMO']] as const) on.jack(port, x, 193, { text, dy: -11.6, size: 5.4 });
  for (const [port, x, text, out] of [['trigger', 15, 'TRIG', 0], ['level', 37.5, 'LEVEL', 0], ['pitch', 60, 'V/OCT', 0], ['out', 82.5, 'OUT', 1], ['aux', 105, 'AUX', 1]] as const) on.jack(port, x, 221, { text, dy: -11.6, size: 5.4, ...(out ? { color: WHITE } : {}) });
}

/** On the real one these two are behind its buttons, so they are settings here. */
export const plaitsSettings = (m: Mirror, id: string) => (): HTMLElement[] => {
  const b = m.patch.blocks[id];
  const all = m.kind('plaits')?.params ?? [];
  if (!b) return [];
  return [
    ...(['colour', 'decay'] as const).flatMap((param) => {
      const spec = all.find((q) => q.id === param);
      if (!spec) return [];
      const value = valueOf(b, param, spec);
      const range = el('input', { type: 'range', min: String(spec.min), max: String(spec.max), step: '1', value: String(value), ariaLabel: spec.title });
      const text = (now: number) => `${spec.title}, ${say(spec, now)}`;
      const name = el('span', { textContent: text(value) });
      range.oninput = () => void (name.textContent = text(+range.value));
      range.onchange = () => void m.edit([{ edit: 'setParam', id, param, value: +range.value }]);
      return [el('label', {}, name, range)];
    }),
    el('small', { textContent: 'They shape a note that TRIG starts: how dull it gets as it fades, and how long it rings.' }),
  ];
};

// ---------------------------------------------------------------------- Clouds
export const BLENDS = ['mix', 'spread', 'feedback', 'reverb'];
export function buildClouds(p: Piece, id: string, b: Block, m: Mirror): void {
  const on = new Panel(p, id, b, m, 180);
  on.name(90, 15, 13, 130);
  on.toggle('freeze', 18, 39, 16, 'button', on.read('freeze') >= 0.5 ? LAMP.white : rgb('#8d9498'), 1.15);
  p.lamps = ((before) => (now) => [...before!(now), ...(bit(0)(now) ? shine(18, 39, 4.6, LAMP.white) : [])])(p.lamps);
  on.text('FREEZE', 18, 27, 5.6);
  for (let k = 0; k < 4; k++) on.lamp(48 + 25 * k, 39, k < 2 ? LAMP.green : k < 3 ? LAMP.yellow : LAMP.red, bit(k + 1), 2.8);
  const blend = Math.min(3, Math.max(0, on.choice('blend')));
  ['DRY/WET', 'SPREAD', 'FEEDBACK', 'REVERB'].forEach((text, k) => {
    on.text(text, 48 + 25 * k, 50, 4.5, { color: k === blend ? p.look.ink : GREY });
    if (k === blend) on.art.push({ plate: [48 + 25 * k - 8, 53.4, 16, 1.2], r: 0.6 });
  });
  on.press('which', 150, 39, [15, 15], 'button', WHITE, { does: 'view', go: () => on.set('blend', (blend + 1) % 4) }, `Blend turns ${on.spec(BLENDS[blend]!)?.title ?? ''}`);
  on.text('BLEND', 150, 27, 5.6);
  const label = (text: string, x: number, y: number, color?: Rgb) => {
    const w = text.length * 4.5 + 6;
    if (color) on.art.push({ plate: [x - w / 2, y - 4.4, w, 8.8], r: 2, color });
    on.text(text, x, y, 6, color ? { color: WHITE } : {});
  };
  for (const [param, text, x, color] of [['position', 'POSITION', 36, RED], ['size', 'SIZE', 90, TEAL], ['pitch', 'PITCH', 144, undefined]] as const) {
    on.art.push(arc(x, 82, 21.5, 0.9));
    on.knob(param, x, 82, 17, 'soft', color ?? WHITE);
    label(text, x, 108, color);
  }
  for (const [param, text, x, color] of [['gain', 'IN GAIN', 24, RED], ['density', 'DENSITY', 68, RED], ['texture', 'TEXTURE', 112, TEAL], [BLENDS[blend]!, 'BLEND', 156, undefined]] as const) {
    on.art.push(arc(x, 136, 17, 0.9));
    on.knob(param, x, 136, 13, 'soft', color ?? WHITE);
    label(text, x, 157, color);
  }
  on.art.push(line(0.9, [8, 168], [172, 168]), { plate: [119, 203, 58, 29], r: 2.5, color: rgb('#3b3f43') });
  const across = [18, 47, 76, 105, 134, 162];
  (['freezeGate', 'trigger', 'positionCv', 'sizeCv', 'pitchCv', 'blendCv'] as const).forEach((port, k) => on.jack(port, across[k]!, 192, { text: ['FREEZE', 'TRIG', 'POS.', 'SIZE', 'V/OCT', 'BLEND'][k]!, dy: -12 }));
  (['left', 'right', 'densityCv', 'textureCv', 'outLeft', 'outRight'] as const).forEach((port, k) => on.jack(port, across[k]!, 221, { text: ['IN L', 'IN R', 'DENS.', 'TEXT.', 'OUT L', 'OUT R'][k]!, dy: -11.8, ...(k > 3 ? { color: WHITE } : {}) }));
}

// --------------------------------------------------------------------- Ripples
export function buildRipples(p: Piece, id: string, b: Block, m: Mirror): void {
  const on = new Panel(p, id, b, m, 80);
  on.name(40, 15, 12, 50);
  on.art.push(arc(26, 52, 21.5, 0.9), arc(60, 94, 17, 0.9), arc(16, 133, 9.6, 1.5, RED));
  on.art.push(...signs(40, 133, 7), dotted([40, 142], [40, 152]), dotted([16, 144], [16, 152]), dotted([60.9, 124], [63.5, 152]), { plate: [2.5, 205, 75, 28], r: 2.5, color: rgb('#3b3f43') });
  on.text('FREQUENCY', 22, 81, 5.6);
  on.text('RESO', 60, 118, 6);
  // Two slopes, as falling lines.
  on.art.push({ line: [[54, 41], [59, 41], [62, 49]], wide: 1 }, { line: [[54, 56], [59, 56], [66, 64]], wide: 1 });
  on.knob('frequency', 26, 52, 17, 'soft');
  on.knob('resonance', 60, 94, 13, 'soft');
  on.knob('level', 16, 133, 6.3, 'trim', rgb('#ff8a7a'));
  on.knob('fmAmount', 40, 133, 6.3, 'trim');
  on.toggle('steep', 70, 48, 14, on.read('steep') >= 0.5 ? 'slideUp' : 'slideDown', WHITE);
  p.tells!.set('steep', on.read('steep') >= 0.5 ? '24 dB an octave' : '12 dB an octave');
  for (const [port, x, y, text, out] of [
    ['in1', 16, 166, 'IN 1', 0], ['fm', 40, 166, 'FM', 0], ['resonanceCv', 64, 166, 'RES', 0],
    ['in2', 16, 194, 'IN 2', 0], ['pitch', 40, 194, 'V/OCT', 0], ['levelCv', 64, 194, 'LEVEL', 0],
    ['high', 16, 222, 'HP', 1], ['band', 40, 222, 'BP', 1], ['low', 64, 222, 'LP', 1],
  ] as const) on.jack(port, x, y, { text, dy: -11.6, size: 5.6, ...(out ? { color: WHITE } : {}) });
}

// ------------------------------------------------------------------------- STO
export function buildSto(p: Piece, id: string, b: Block, m: Mirror): void {
  const on = new Panel(p, id, b, m, 80);
  const dark = { color: WHITE };
  on.art.push({ plate: [3, 15, 74, 27], r: 5 });
  for (const [port, x, text] of [['shaped', 16, 'SHAPE'], ['sub', 40, 'SUB'], ['sine', 64, 'SINE']] as const) on.jack(port, x, 32, { text, dy: -11.4, size: 5.6, ...dark });
  // Marks for the eye along the large knob, thicker to the right.
  for (let k = 0; k <= 10; k++) {
    const a = (k / 5 - 1) * 2.36;
    on.art.push({ line: [25, 29].map((r): [number, number] => [37 + Math.sin(a) * r, 80 - Math.cos(a) * r]), wide: 0.8 + k * 0.14 });
  }
  on.knob('frequency', 37, 80, 20.5, 'ribbed');
  on.text('FREQ', 37, 111, 6.5);
  on.name(20, 125, 15, 34);
  on.knob('fine', 57, 122, 7, 'trim');
  on.text('FINE', 57, 135, 5.6);
  // The line from a knob to the jack that it is the amount of.
  for (const [param, port, y, text] of [['linearAmount', 'linear', 148, 'LIN'], ['shape', 'shapeCv', 194, 'SHAPE']] as const) {
    on.art.push({ line: [[23, y], [44, y], [52, y + 13], [65, y + 13]], wide: 3 }, { plate: [52, y - 0.5, 26, 23.5], r: 5 }, arc(23, y, 13.6, 1.1));
    on.knob(param, 23, y, 10, 'ribbed');
    on.jack(port, 65, y + 13.6, { text, dy: -10, size: 5, ...dark });
  }
  on.jack('sync', 65, 184, { text: 'SYNC', dy: -9.6, size: 5 });
  on.art.push({ plate: [3, 218, 26, 27], r: 5 });
  on.jack('expo', 16, 235, { text: 'EXPO', dy: -11.4, size: 5.4, ...dark });
  on.jack('pitch', 40, 235, { text: '1V/OCT', dy: -11.4, size: 4.8 });
  on.jack('subGate', 65, 235, { text: 'S-GATE', dy: -11.4, size: 5.4 });
}

// ----------------------------------------------------------------------- Maths
export function buildMaths(p: Piece, id: string, b: Block, m: Mirror): void {
  const on = new Panel(p, id, b, m, 200);
  const dark = { color: WHITE };
  on.name(100, 14, 15, 60);
  for (const side of [0, 1]) {
    const n = side ? 4 : 1;
    const x = (at: number) => (side ? 200 - at : at);
    const has = (at: number, y: number, w: number, h: number, r: number): Art => ({ plate: [side ? 200 - at - w : at, y, w, h], r });
    on.jack(`in${n}`, x(14), 32, { text: 'SIGNAL', dy: -11.6, size: 5 });
    on.jack(`trigger${n}`, x(38), 32, { text: 'TRIG', dy: -11.6, size: 5 });
    on.lamp(x(33), 52, LAMP.yellow, bit(side), 2.6);
    on.toggle(`cycle${n}`, x(18), 64, 20, 'pad', rgb('#33363a'));
    on.text('CYCLE', x(18), 79, 5);
    // A big arrow up, and one down, with the knob in each.
    const arrow = (y: number, up: number): Art => ({ line: [[x(58), y - up * 27], [x(79), y - up * 9], [x(71), y - up * 9], [x(71), y + up * 12.5], [x(45), y + up * 12.5], [x(45), y - up * 9], [x(37), y - up * 9]] });
    on.art.push(arrow(73, 1), arrow(114, -1));
    on.knob(`rise${n}`, x(58), 71, 11, 'ribbed');
    on.knob(`fall${n}`, x(58), 116, 11, 'ribbed');
    on.text('RISE', x(58), 90.2, 5.4, { color: p.look.ink });
    on.text('FALL', x(58), 97, 5.4, { color: p.look.ink });
    // The curve: what it is like to the left and to the right of its knob.
    on.art.push(arc(x(58), 163, 14.2, 1));
    on.art.push({ line: [0, 0.25, 0.5, 0.75, 1].map((t): [number, number] => [x(58) - 20 + 8 * t, 180 - 8 * Math.sqrt(t)]), wide: 1.1 }, { line: [0, 0.25, 0.5, 0.75, 1].map((t): [number, number] => [x(58) + 12 + 8 * t, 180 - 8 * t * t]), wide: 1.1 });
    on.knob(`curve${n}`, x(58), 163, 10, 'ribbed');
    on.text('LOG', x(58) - 16, 185, 4.6);
    on.text('EXP', x(58) + 16, 185, 4.6);
    for (const [port, at, y, text] of [[`riseCv${n}`, 13, 101, 'RISE'], [`bothCv${n}`, 25, 125, 'BOTH'], [`fallCv${n}`, 13, 149, 'FALL'], [`cycleCv${n}`, 25, 173, 'CYCLE']] as const) on.jack(port, x(at), y, { text, dy: -10.6, size: 4.8 });
    on.art.push(has(28, 191, 24, 47, 5));
    on.jack(side ? 'eoc' : 'eor', x(14), 228, { text: side ? 'EOC' : 'EOR', dy: -11.4, size: 5.2 });
    on.lamp(x(14), 206, LAMP.yellow, bit(2 + side), 2.6);
    on.jack(`unity${n}`, x(40), 228, { text: 'UNITY', dy: -11.4, size: 4.8, ...dark });
    on.lamp(x(40), 205, LAMP.green, bit(4 + side), 2.6);
  }
  on.jack('in2', 70, 32, { text: '2', dy: -11.6, size: 5.6 });
  on.jack('in3', 130, 32, { text: '3', dy: -11.6, size: 5.6 });
  on.art.push({ line: [[70, 40], [70, 46], [86, 46], [94, 82]], wide: 1.1 }, { line: [[130, 40], [130, 46], [114, 46], [106, 120]], wide: 1.1 });
  for (const [n, y] of [[1, 48], [2, 88], [3, 127], [4, 166]] as const) {
    on.art.push(arc(100, y, 12.6, 1), ...signs(100, y, 10.8));
    on.knob(`amount${n}`, 100, y, 8.5, 'ribbed');
    on.text(String(n), 100, y + 16.5, 6);
  }
  on.art.push({ plate: [54, 191, 92, 24], r: 5 }, { plate: [64, 217, 72, 25], r: 5 });
  for (const [n, x] of [[1, 66], [2, 88.6], [3, 111.4], [4, 134]] as const) on.jack(`out${n}`, x, 205.5, { text: String(n), dy: -10.6, size: 5, ...dark });
  for (const [port, x, text] of [['or', 77, 'OR'], ['sum', 100, 'SUM'], ['inv', 123, 'INV']] as const) on.jack(port, x, 231.5, { text, dy: -10.6, size: 5, ...dark });
  on.lamp(58, 231, LAMP.red, bit(6), 2.4);
  on.lamp(142, 231, LAMP.green, bit(7), 2.4);
}

// ------------------------------------------------------- Pamela's PRO Workout
export const RATES = ['/512', '/256', '/128', '/64', '/32', '/16', '/12', '/8', '/6', '/5', '/4', '/3', '/2', '/1.5', '×1', '×1.3', '×1.5', '×2', '×2.7', '×3', '×4', '×5', '×6', '×8', '×12', '×16', '×24', '×32', '×48'];
export const WAVES = ['Gate', 'Triangle', 'Sine', 'Trapezoid', 'Hump', 'Falling', 'Rising', 'Random', 'Smooth'];
export const SCALES = ['Off', 'Semitones', 'Major', 'Minor', 'Major 5', 'Minor 5', 'Dorian', 'Fifths', 'Octaves'];
export const GOALS = ['Off', ...['CV1', 'CV2'].flatMap((cv) => ['level', 'offset', 'width', 'phase', 'chance', 'rate'].map((to) => `${cv} ${to}`))];
/** What its screen goes through: for the clock, and for each output. */
const PAGES = { clock: ['bpm', 'pulses'], output: ['rate', 'wave', 'level', 'offset', 'width', 'phase', 'steps', 'hits', 'rotate', 'chance', 'loop', 'scale', 'swing', 'cv'] };
/** Where the screen of each one is: the output, with 0 for the clock, and the page. It is not part of the patch. */
const shown = new Map<string, { output: number; page: number }>();
export function buildPamela(p: Piece, id: string, b: Block, m: Mirror): void {
  const on = new Panel(p, id, b, m, 80);
  const at = shown.get(id) ?? { output: 0, page: 0 };
  const pages = at.output ? PAGES.output : PAGES.clock;
  const show = (output: number, page: number): void => void shown.set(id, { output, page });
  for (const [port, x, text] of [['clock', 11, 'Clk'], ['runGate', 30.5, 'Run'], ['cv1', 50, 'CV1'], ['cv2', 69.5, 'CV2']] as const) on.jack(port, x, 32, { text, dy: -11.8, size: 5.8 });
  on.art.push(line(1, [5, 46], [75, 46]));

  const screen = { x: 11, y: 54, w: 58, h: 36 };
  const color = rgb('#ff4a38');
  p.panes = [{ part: 'screen', ...screen }];
  const param = at.output ? `${pages[at.page]}${at.output}` : pages[at.page]!;
  const spec = on.spec(param);
  const value = spec ? say(spec, valueOf(b, param, spec)) : '';
  const mid = screen.x + screen.w / 2;
  p.words.push(word(p, at.output ? `Output ${at.output}` : 'Clock', mid, screen.y + 7.5, 5.6, { color, part: 'screen' }), fitted(word(p, value, mid, screen.y + 18.5, 11, { color, part: 'screen', font: 'heavy' }), 50, 5), word(p, `‹ ${spec?.title ?? ''} ›`, mid, screen.y + 30, 6, { color, part: 'screen' }));
  for (const [name, by, x] of [['previous', -1, mid - 15], ['next', 1, mid + 15]] as const) on.press(name, x, screen.y + screen.h / 2, [26, 32], 'bare', undefined, { does: 'view', go: () => show(at.output, (at.page + by + pages.length) % pages.length) });

  const runs = on.read('run') >= 0.5;
  on.toggle('run', 20, 122, 19, 'pad', YELLOW, 0.95);
  p.tells!.set('run', runs ? 'Running' : 'Stopped');
  on.text('Start/Stop', 21, 138, 5.4);
  on.knob(param, 58, 120, 15, 'encoder', BLUE, 'encoder');
  p.tells!.delete('encoder');
  on.name(40, 149, 9, 72, p.look.ink, 4.6);
  on.art.push(line(1, [5, 157], [75, 157]));
  for (let n = 1; n <= 8; n++) {
    const [x, y] = [11 + 19.5 * ((n - 1) % 4), n < 5 ? 167 : 208];
    on.lamp(x, y, LAMP.green, bit(n - 1), 2.6);
    on.press(`output ${n}`, x, y, [17, 13], 'bare', undefined, { does: 'view', go: () => (at.output === n ? show(0, 0) : show(n, at.output ? at.page : 0)) }, at.output === n ? 'Back to the clock' : `Show output ${n}`);
    // The one on the screen has a plate behind its number.
    if (at.output === n) on.art.push({ plate: [x - 8.5, y - 5.6, 17, 11.2], r: 4, color: rgb('#f0b7ae') });
    on.jack(`out${n}`, x, y + 19);
    on.text(String(n), x + 6, y, 5);
  }
}
/** Which output of it is on its screen, and what of that. Tests set it too. */
export const turnTo = (id: string, output: number, page: number): void => void shown.set(id, { output, page });
