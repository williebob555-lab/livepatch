/* What each block looks like. Everything about its controls comes from the core's catalog. */
import { FADER, GRID, LOOKS, rgb, type Gear, type LookName, type Rgb, type Socket, type Word } from '@livepatch/gear';
import { toTravel, type Block, type Device, type Param, type Source, type Target } from '@livepatch/protocol';
import type { Mirror } from './core.ts';

/** The eight blocks, in the order of the list to add from. */
export const KINDS: Record<string, { title: string; about: string; look: LookName }> = {
  'app-in': { title: 'Audio In', about: 'Sound from an app', look: 'green' },
  'app-out': { title: 'App Mic', about: 'A microphone for an app', look: 'purple' },
  'hardware-in': { title: '828 In', about: 'Inputs of the 828', look: 'rack' },
  'hardware-out': { title: '828 Out', about: 'Outputs of the 828', look: 'rack' },
  mixer: { title: 'Mixer', about: 'Levels, pan, mute and solo', look: 'light' },
  eq: { title: 'EQ', about: 'Low cut, low, mid and high', look: 'orange' },
  compressor: { title: 'Compressor', about: 'Evens out loud and quiet', look: 'blue' },
  'noise-gate': { title: 'Noise Gate', about: 'Silence between the words', look: 'red' },
};
const MUTE = rgb('#ff5a48');
const SOLO = rgb('#f5c02c');
export const isHardware = (kind: string) => kind === 'hardware-in' || kind === 'hardware-out';
/** The 828 on the bench is one block of the core for each of its jacks. `unit` holds them together. */
export const unitOf = (id: string, b: Block) => (isHardware(b.kind) && (b.look as { unit?: string } | null)?.unit) || id;

/** What a control does, besides how it looks. */
export type Action =
  | { does: 'param'; block: string; param: string; spec: Param }
  | { does: 'channels'; block: string }
  | { does: 'addJack' | 'addStrip' };
export interface Piece extends Gear {
  kind: string;
  blocks: string[];
  actions: Map<string, Action>;
  /** Places that show and rename a name. */
  names: Map<string, { block: string; strip?: string }>;
}
export interface End {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

let pen: OffscreenCanvasRenderingContext2D | null = null;
function width(text: string, size: number, font: 'plain' | 'heavy'): number {
  pen ??= new OffscreenCanvas(8, 8).getContext('2d');
  if (!pen) return text.length * size * 0.6;
  pen.font = font === 'heavy' ? '900 100px "LivePatch Archivo", sans-serif' : '700 100px "LivePatch Inter", sans-serif';
  return (pen.measureText(text).width * size) / 100;
}
/** The text, smaller or cut off when it does not fit. */
function fitted(w: Word, most: number, least: number): Word {
  let { size, text } = w;
  const font = w.font ?? 'plain';
  while (size > least && width(text, size, font) > most) size -= 0.5;
  while (text.length > 2 && width(text, size, font) > most) text = `${text.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
  return { ...w, size, text };
}

export function say(p: Param, value: number): string {
  if (p.lowest !== null && value <= p.min) return p.lowest;
  const digits = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));
  const sign = (v: number) => (p.min < 0 && p.max > 0 && +digits(v) > 0 ? '+' : '');
  switch (p.unit) {
    case 'decibels':
      return `${sign(value)}${digits(value).replace('-0.0', '0.0')} dB`;
    case 'hertz':
      return value >= 1000 ? `${(value / 1000).toFixed(1)} kHz` : `${value.toFixed(0)} Hz`;
    case 'seconds':
      return value >= 1 ? `${value.toFixed(1)} s` : `${(value * 1000).toFixed(value < 0.01 ? 1 : 0)} ms`;
    case 'ratio':
      return `${value.toFixed(1)}:1`;
    case 'percent':
      if (p.id === 'pan') return Math.round(value) === 0 ? 'C' : `${Math.abs(value).toFixed(0)} ${value < 0 ? 'L' : 'R'}`;
      return `${value.toFixed(0)} %`;
    default:
      return digits(value);
  }
}
export const valueOf = (b: Block, path: string, spec: Param) => b.params?.[path] ?? spec.default;

/** The 828's whole device in one direction, or the system's default when there is no 828. */
export function mainDevice(devices: Device[], input: boolean): Device | undefined {
  const list = devices.filter((d) => d.direction === (input ? 'input' : 'output'));
  const named = list.filter((d) => /828/.test(`${d.id} ${d.name}`)).sort((a, b) => b.channels.length - a.channels.length);
  return named[0] ?? list.find((d) => d.isDefault);
}
export const deviceOf = (b: Block, devices: Device[]) => {
  const id = b.config?.['device'];
  const input = b.kind === 'hardware-in';
  return id ? devices.find((d) => d.id === id) : devices.find((d) => d.isDefault && d.direction === (input ? 'input' : 'output'));
};
export const channelsOf = (b: Block) => (b.config?.['channels'] as number[] | undefined) ?? [1, 2];

/** The channels of a jack, where they are known. An effect and a strip have as many as what is plugged in. */
export function wideOf(m: Mirror, jack: string): number | undefined {
  const [id, port] = [jack.slice(0, jack.indexOf(':')), jack.slice(jack.indexOf(':') + 1)];
  const b = m.patch.blocks[id];
  if (!b) return undefined;
  if (b.kind === 'app-in' || b.kind === 'app-out') return (b.config?.['channels'] as number | undefined) ?? 2;
  if (b.kind === 'hardware-in' || b.kind === 'hardware-out') return channelsOf(b).length || undefined;
  const mix = b.mixes?.find((q) => port === `mix.${q.id}/out`);
  if (mix) return mix.channels;
  const strip = b.kind === 'mixer' ? port : null;
  const at = (q: Source | Target) => 'port' in q && q.block === id && (strip === null || q.port === strip);
  const cables = Object.entries(m.patch.cables);
  const into = cables.filter(([, c]) => at(c.to));
  const wide = Math.max(0, ...(into.length ? into : cables.filter(([, c]) => at(c.from))).map(([k]) => m.wide.get(k) ?? 0));
  return wide || undefined;
}

/** Every piece of gear on the bench. */
export function pieces(m: Mirror): Piece[] {
  const units = new Map<string, [string, Block][]>();
  for (const [id, b] of Object.entries(m.patch.blocks)) {
    if (!KINDS[b.kind] || b.within) continue;
    const unit = unitOf(id, b);
    units.set(unit, [...(units.get(unit) ?? []), [id, b]]);
  }
  const all = [...units].map(([id, list]) => piece(m, id, list));
  for (const s of all.flatMap((p) => p.sockets)) s.wide = wideOf(m, s.id);
  return all;
}
/** The piece of gear that these blocks are, also when they are not in the patch yet. */
export function piece(m: Mirror, id: string, blocks: [string, Block][]): Piece {
  const row = (b: Block) => (b.look as { row?: number } | null)?.row ?? 0;
  const list = [...blocks];
  list.sort((a, b) => row(a[1]) - row(b[1]) || (a[0] < b[0] ? -1 : 1));
  const [first, b] = list[0]!;
  const { look, title } = KINDS[b.kind]!;
  const p: Piece = {
    id, kind: b.kind, look, form: 'pedal', x: Math.round(b.at.x), y: Math.round(b.at.y), w: 200, h: 260,
    controls: [], sockets: [], words: [], meters: [], rules: [], blocks: list.map((q) => q[0]), actions: new Map(), names: new Map(),
  };
  if (isHardware(b.kind)) rack(p, list, m, title);
  else if (b.kind === 'mixer') desk(p, first, b, m);
  else pedal(p, first, b, m, title);
  return p;
}
const word = (p: Piece, text: string, x: number, y: number, size: number, more: Partial<Word> = {}): Word => ({ text, x, y, size, color: LOOKS[p.look].ink, ...more });
const socket = (id: string, x: number, y: number, dx: number, dy: number, output: boolean): Socket => ({ id, x, y, dx, dy, output });
/** The block's own name, large. What kind it is stands above it, if the name does not say so. */
function heading(p: Piece, block: string, name: string, title: string, x: number, y: number, most: number, size: number): void {
  p.names.set('name', { block });
  p.words.push(fitted(word(p, name, x, y, size, { font: 'heavy', align: 'left', names: 'name' }), most, 12));
  if (!name.toLowerCase().startsWith(title.toLowerCase())) p.words.push(word(p, title, x, y - size * 0.5 - 8, 9.5, { align: 'left', color: LOOKS[p.look].soft }));
}
function knob(p: Piece, block: string, b: Block, path: string, spec: Param, x: number, y: number, r: number): void {
  const value = valueOf(b, path, spec);
  p.controls.push({ id: path, type: 'knob', x, y, r, length: 0, value: toTravel(spec, value) });
  p.actions.set(path, { does: 'param', block, param: path, spec });
  p.words.push(word(p, spec.title, x, y + r + 13, 9.5), word(p, say(spec, value), x, y + r + 24, 9.5, { color: LOOKS[p.look].soft }));
}

function pedal(p: Piece, id: string, b: Block, m: Mirror, title: string): void {
  const kind = m.kind(b.kind);
  const app = b.kind === 'app-in' || b.kind === 'app-out';
  if (app) p.h = 160;
  const middle = app ? 60 : 140;
  for (const port of kind?.ports ?? []) {
    const out = port.direction === 'out';
    p.sockets.push(socket(`${id}:${port.id}`, out ? p.w : 0, middle, out ? 1 : -1, 0, out));
    p.words.push(word(p, out ? 'OUT' : 'IN', out ? p.w - 21 : 21, middle, 8, { align: out ? 'right' : 'left' }));
  }
  if (app) {
    p.meters.push({ id: 'level', x: b.kind === 'app-in' ? 20 : 52, y: 42, w: 128, h: 36, upright: false });
    heading(p, id, b.name, title, 16, 124, 168, 26);
    return;
  }
  const knobs = (kind?.params ?? []).filter((q) => q.unit !== 'switch');
  const top = Math.ceil(knobs.length / 2);
  knobs.forEach((spec, i) => {
    const upper = i < top;
    const n = upper ? top : knobs.length - top;
    const k = upper ? i : i - top;
    const pitch = 62;
    knob(p, id, b, spec.id, spec, 100 + (k - (n - 1) / 2) * pitch, upper ? 40 : 140, 20);
  });
  const on = kind?.params.find((q) => q.id === 'on');
  if (on) {
    p.controls.push({ id: 'on', type: 'foot', x: 166, y: 232, r: 18, length: 0, value: valueOf(b, 'on', on) >= 0.5 ? 1 : 0 });
    p.actions.set('on', { does: 'param', block: id, param: 'on', spec: on });
  }
  if (b.kind !== 'eq') p.meters.push({ id: b.kind === 'compressor' ? 'reduction' : 'gate', x: 18, y: 236, w: 112, h: 8, upright: false, reduction: b.kind === 'compressor' });
  heading(p, id, b.name, title, 14, 214, 122, 25);
}

/** The 828: a row for each jack in use, with its name, the channels behind it and its level. */
function rack(p: Piece, list: [string, Block][], m: Mirror, title: string): void {
  const input = p.kind === 'hardware-in';
  const [HEAD, ROW] = [60, 40];
  Object.assign(p, { form: 'rack', w: 340, h: HEAD + ROW * list.length + 40 });
  p.words.push(word(p, title.toUpperCase(), input ? 18 : p.w - 18, 31, 22, { font: 'heavy', align: input ? 'left' : 'right' }));
  const device = deviceOf(list[0]![1], m.devices);
  if (!device || !/828/.test(`${device.id} ${device.name}`)) {
    p.words.push(fitted(word(p, device ? device.name : 'Not connected', input ? p.w - 18 : 18, 31, 10, { align: input ? 'right' : 'left', color: device ? LOOKS.rack.soft : rgb('#ff8a7a') }), 170, 9));
  }
  list.forEach(([id, b], i) => {
    const y = HEAD + ROW * i + 20;
    const flip = (x: number) => (input ? x : p.w - x);
    p.rules.push([12, y - 20, p.w - 12, y - 20]);
    p.sockets.push(socket(`${id}:${input ? 'out' : 'in'}`, input ? p.w : 0, y, input ? 1 : -1, 0, input));
    p.names.set(id, { block: id });
    p.words.push(fitted(word(p, b.name, flip(18), y, 13, { align: input ? 'left' : 'right', names: id }), 122, 10));
    const channels = channelsOf(b);
    p.controls.push({ id: `ch ${id}`, type: 'key', x: flip(172), y, r: 18, length: 29, value: 0 });
    p.actions.set(`ch ${id}`, { does: 'channels', block: id });
    p.words.push(word(p, channels.length ? channels.join('+') : 'pick', flip(172), y, 11, { color: rgb('#ffffff') }));
    p.meters.push({ id, x: input ? 208 : p.w - 208 - 96, y: y - 7, w: 96, h: 14, upright: false });
  });
  const y = p.h - 20;
  p.rules.push([12, y - 20, p.w - 12, y - 20]);
  p.controls.push({ id: 'more', type: 'key', x: p.w / 2, y, r: 16, length: 26, value: 0 });
  p.actions.set('more', { does: 'addJack' });
  p.words.push(word(p, '+', p.w / 2, y, 16, { color: rgb('#ffffff') }), word(p, input ? 'Input' : 'Output', p.w / 2 + 26, y, 10, { align: 'left' }));
}

/** A channel without a name is called after what is plugged into it. */
function plugged(m: Mirror, block: string, port: string): string | undefined {
  const c = Object.values(m.patch.cables).find(({ to }) => 'port' in to && to.block === block && to.port === port);
  return c && 'block' in c.from ? m.patch.blocks[c.from.block]?.name : undefined;
}
/** Channels side by side with their sockets at the back, and the sum at the right. */
function desk(p: Piece, id: string, b: Block, m: Mirror): void {
  const kind = m.kind('mixer');
  const strips = b.strips ?? [];
  const mix = b.mixes?.[0];
  const [LEFT, STRIP, MAIN] = [20, 80, 120];
  const end = LEFT + STRIP * strips.length;
  Object.assign(p, { form: 'desk', w: end + MAIN, h: 350 });
  const spec = (list: Param[] | undefined, name: string) => list?.find((q) => q.id === name);
  const fader = (path: string, s: Param | undefined, x: number) => {
    if (!s) return;
    const value = valueOf(b, path, s);
    p.controls.push({ id: path, type: 'fader', x, y: 250, r: 20, length: FADER, value: toTravel(s, value) });
    p.actions.set(path, { does: 'param', block: id, param: path, spec: s });
    p.words.push(word(p, say(s, value), x + 9, 332, 9.5, { color: LOOKS.light.soft }));
  };
  const key = (path: string, s: Param | undefined, letter: string, x: number, y: number, lit: Rgb) => {
    if (!s) return;
    const on = valueOf(b, path, s) >= 0.5;
    p.controls.push({ id: path, type: 'key', x, y, r: 13, length: 21, value: on ? 1 : 0, lit });
    p.actions.set(path, { does: 'param', block: id, param: path, spec: s });
    p.words.push(word(p, letter, x, y, 11, { color: on ? rgb('#14171a') : rgb('#ffffff') }));
  };
  strips.forEach((s, i) => {
    const x = LEFT + STRIP * (i + 0.5);
    const path = `strip.${s.id}/`;
    p.sockets.push(socket(`${id}:${path}in`, x, 0, 0, -1, false));
    p.names.set(s.id, { block: id, strip: s.id });
    p.words.push(fitted(word(p, s.name || plugged(m, id, `${path}in`) || `In ${i + 1}`, x, 30, 12, { names: s.id }), STRIP - 8, 9));
    const pan = spec(kind?.strip?.params, 'pan');
    if (pan) knob(p, id, b, `${path}pan`, pan, x, 68, 15);
    key(`${path}mute`, spec(kind?.strip?.params, 'mute'), 'M', x - 16, 140, MUTE);
    key(`${path}solo`, spec(kind?.strip?.params, 'solo'), 'S', x + 16, 140, SOLO);
    if (mix) fader(`${path}mix.${mix.id}/level`, spec(kind?.mix?.sends, 'level'), x - 9);
    p.meters.push({ id: `strip.${s.id}`, x: x + 18, y: 250 - FADER / 2, w: 8, h: FADER, upright: true });
    if (i) p.rules.push([LEFT + STRIP * i, 18, LEFT + STRIP * i, p.h - 14]);
  });
  p.rules.push([end, 18, end, p.h - 14]);
  heading(p, id, b.name, 'Mixer', end + 12, 34, MAIN - 26, 20);
  p.controls.push({ id: 'more', type: 'key', x: end + 28, y: 68, r: 14, length: 22, value: 0 });
  p.actions.set('more', { does: 'addStrip' });
  p.words.push(word(p, '+', end + 28, 68, 15, { color: rgb('#ffffff') }), word(p, 'Input', end + 48, 68, 10, { align: 'left' }));
  if (mix) {
    fader(`mix.${mix.id}/level`, spec(kind?.mix?.params, 'level'), end + 40);
    p.meters.push({ id: `mix.${mix.id}`, x: end + 66, y: 250 - FADER / 2, w: 18, h: FADER, upright: true });
    p.sockets.push(socket(`${id}:mix.${mix.id}/out`, p.w, 140, 1, 0, true));
    p.words.push(word(p, 'OUT', p.w - 20, 140, 9.5, { align: 'right' }));
  }
}
