/* Sound all around: the Speakers block, which is a room with each speaker in its place, and the Panner, which puts a sound
   in it. In the core each speaker is a mix of the block, and all of them leave it in one cable, one channel for each. That
   goes into one row of the 828 Out, whose channels are in the order of the speakers. A 0 among them leads nowhere.
   Places are in metres from the middle of the room, to the right and to the front, as in speakers.rs. */
import { rgb, type Mark, type Rgb } from '@livepatch/gear';
import type { Block, Edit, Mix, Param } from '@livepatch/protocol';
import { count, fill, line as nameLine, type Room } from './block-settings.ts';
import { jackName, unused } from './blocks.ts';
import { el } from './chrome.ts';
import { newId, type Mirror } from './core.ts';
import { channelsOf, deviceOf, fitted, GLASS_INK, heading, gripsOf, key, KINDS, knob, lookOf, mainDevice, part, sides, unitOf, valueOf, width, word, type Hold, type Look, type Piece } from './gear.ts';
import { bar, dot, Face, GLASS, GREY, held, pale, WHITE, type Plan, type Print, type Scene } from './modulation.ts';
import { portName } from './ports.ts';
import type { Box, Grip } from './screens.ts';
import { HIGH, line } from './synth.ts';

export const SPEAKERS = 'speakers';
export const PANNER = 'panner';
const MOST = 32;
const TESTS = 32;

// -------------------------------------------------------------------- Layouts
/** Where speakers are usually put: degrees to the left of the front, and how high, 0 for the ears and 1 for the ceiling. */
interface Spot {
  name: string;
  at: number;
  up?: number;
  sub?: true;
}
const [L, R, C, SUB]: [Spot, Spot, Spot, Spot] = [{ name: 'Left', at: 30 }, { name: 'Right', at: -30 }, { name: 'Center', at: 0 }, { name: 'Sub', at: 14, sub: true }];
const around = (at: number, name: string, up = 0): Spot[] => [{ name: `${name} left`, at, up }, { name: `${name} right`, at: -at, up }];
/** In the order of the channels that films and games have. */
const LAYOUTS: [name: string, spots: Spot[]][] = [
  ['Stereo', [L, R]],
  ['2.1', [L, R, SUB]],
  ['Quad', [{ ...L, at: 45 }, { ...R, at: -45 }, ...around(135, 'Rear')]],
  ['5.1', [L, R, C, SUB, ...around(110, 'Surround')]],
  ['7.1', [L, R, C, SUB, ...around(142, 'Rear'), ...around(90, 'Side')]],
  ['5.1.4', [L, R, C, SUB, ...around(110, 'Surround'), ...around(45, 'Top front', 1), ...around(135, 'Top rear', 1)]],
  ['7.1.4', [L, R, C, SUB, ...around(142, 'Rear'), ...around(90, 'Side'), ...around(45, 'Top front', 1), ...around(135, 'Top rear', 1)]],
];
const round = (v: number) => Math.round(v * 100) / 100;
interface Hall {
  width: number;
  depth: number;
  height: number;
  ear: number;
  seat: [number, number];
}
const specOf = (m: Mirror, name: string): Param | undefined => m.kind(SPEAKERS)?.params.find((q) => q.id === name);
const ownOf = (m: Mirror, name: string): Param | undefined => m.kind(SPEAKERS)?.mix?.params.find((q) => q.id === name);
const read = (m: Mirror, b: Block | undefined, name: string): number => (b && specOf(m, name) ? valueOf(b, name, specOf(m, name)!) : { width: 4, depth: 5, height: 2.5, ear: 1.2 }[name] ?? 0);
const readOwn = (m: Mirror, b: Block, mix: string, name: string): number => (ownOf(m, name) ? valueOf(b, `mix.${mix}/${name}`, ownOf(m, name)!) : 0);
const hallOf = (m: Mirror, b: Block | undefined): Hall => ({ width: read(m, b, 'width'), depth: read(m, b, 'depth'), height: read(m, b, 'height'), ear: read(m, b, 'ear'), seat: [read(m, b, 'seatX'), read(m, b, 'seatY')] });
/** The speakers of a usual layout, in the room of this block. Those that are there keep their outputs, by their number. */
export function arrange(m: Mirror, name: string, b?: Block): { mixes: Mix[]; params: Record<string, number> } {
  const hall = hallOf(m, b);
  const far = 0.84 * (Math.min(hall.width, hall.depth) / 2);
  const params: Record<string, number> = Object.fromEntries(Object.entries(b?.params ?? {}).filter(([path]) => !path.startsWith('mix.')));
  const mixes = (LAYOUTS.find(([n]) => n === name) ?? LAYOUTS[0]!)[1].map((spot, i): Mix => {
    const id = b?.mixes?.[i]?.id ?? `s${i + 1}`;
    const turn = (spot.at / 180) * Math.PI;
    const put = (what: string, v: number) => void (params[`mix.${id}/${what}`] = round(v));
    put('x', held(hall.seat[0] - Math.sin(turn) * far * (spot.up ? 0.8 : 1), -hall.width / 2, hall.width / 2));
    put('y', held(hall.seat[1] + Math.cos(turn) * far * (spot.up ? 0.8 : 1), -hall.depth / 2, hall.depth / 2));
    put('z', spot.sub ? 0.3 : hall.ear + (spot.up ?? 0) * (hall.height - 0.1 - hall.ear));
    if (spot.sub) put('sub', 1);
    return { id, name: spot.name, channels: 1 };
  });
  return { mixes, params };
}
/** Edits from the speakers of a block to others, with the outputs going along. */
function become(m: Mirror, id: string, b: Block, next: { mixes: Mix[]; params: Record<string, number> }): Edit[] {
  const before = b.mixes ?? [];
  const gone = before.filter((q) => !next.mixes.some((n) => n.id === q.id));
  const edits: Edit[] = gone.map((q) => ({ edit: 'removeMix', id, mix: q.id }));
  next.mixes.forEach((q, index) => {
    const had = before.find((n) => n.id === q.id);
    if (!had) edits.push({ edit: 'addMix', id, mix: q, index });
    else if (had.name !== q.name) edits.push({ edit: 'renameMix', id, mix: q.id, name: q.name });
  });
  const stays = (path: string) => !gone.some((q) => path.startsWith(`mix.${q.id}/`));
  for (const path of new Set([...Object.keys(b.params ?? {}), ...Object.keys(next.params)])) if (stays(path) && b.params?.[path] !== next.params[path]) edits.push({ edit: 'setParam', id, param: path, value: next.params[path] ?? null });
  return [...edits, ...rowTo(m, id, next.mixes.map((q) => outputsOf(m, id)[before.findIndex((n) => n.id === q.id)] ?? 0))];
}

// -------------------------------------------------------------------- Outputs
type Jacks = 'out' | 'phones';
type OwnLook = Look & { rows?: Partial<Record<Jacks, string>> };
/** The row of the 828 Out that this jack leads to, or that it had before its cable was pulled. */
function rowOf(m: Mirror, id: string, port: Jacks, b = m.patch.blocks[id]): { row: string; cabled: boolean } | null {
  const isRow = (k: string | undefined) => !!k && m.patch.blocks[k]?.kind === 'hardware-out';
  const own = (b ? lookOf(b) : {}) as OwnLook;
  const to = Object.values(m.patch.cables).flatMap((c) => ('port' in c.from && c.from.block === id && c.from.port === port && 'port' in c.to && isRow(c.to.block) ? [c.to.block] : []));
  const kept = own.rows?.[port];
  const row = to.find((k) => k === kept) ?? to[0];
  if (row) return { row, cabled: true };
  return isRow(kept) ? { row: kept!, cabled: false } : null;
}
/** The output of each speaker, counted from 1. 0 is none. A block that is not in the patch yet has to be given. */
export function outputsOf(m: Mirror, id: string, b = m.patch.blocks[id]): number[] {
  const at = rowOf(m, id, 'out', b);
  const all = at ? channelsOf(m.patch.blocks[at.row]!) : [];
  return (b?.mixes ?? []).map((_, i) => all[i] ?? 0);
}
const phonesOf = (m: Mirror, id: string): number[] => {
  const at = rowOf(m, id, 'phones');
  return at ? channelsOf(m.patch.blocks[at.row]!) : [];
};
/** The same outputs for another number of speakers. Without a row there is nothing to do. */
function rowTo(m: Mirror, id: string, channels: number[]): Edit[] {
  const at = rowOf(m, id, 'out');
  return at && channelsOf(m.patch.blocks[at.row]!).join() !== channels.join() ? [{ edit: 'setConfig', id: at.row, key: 'channels', value: channels }] : [];
}
/** Leads a jack to these outputs: with the row that it has, or a new one on the 828 Out, and with a cable. */
function lead(m: Mirror, id: string, port: Jacks, channels: number[], room: Room): Edit[] {
  const b = m.patch.blocks[id]!;
  const at = rowOf(m, id, port);
  const edits: Edit[] = [];
  let row = at?.row;
  if (row) {
    edits.push({ edit: 'setConfig', id: row, key: 'channels', value: channels });
    const [old, device] = [m.patch.blocks[row]!, deviceOf(m.patch.blocks[row]!, m.devices)];
    if (port === 'phones' && old.name.startsWith(jackName(device, false, channelsOf(old)))) edits.push({ edit: 'renameBlock', id: row, name: unused(m, jackName(device, false, channels), row) });
  } else {
    row = newId('b');
    const level = b.within ?? null;
    const outs = Object.entries(m.patch.blocks).filter(([, q]) => q.kind === 'hardware-out' && (q.within ?? null) === level);
    const wanted = mainDevice(m.devices, false)?.id ?? '';
    const first = outs.find(([, q]) => (q.config?.['device'] ?? '') === wanted) ?? outs[0];
    const unit = first ? unitOf(first[0], first[1]) : row;
    const all = outs.filter(([k, q]) => unitOf(k, q) === unit).sort((p, q) => (lookOf(p[1]).row ?? 0) - (lookOf(q[1]).row ?? 0));
    const last = all[all.length - 1]?.[1];
    const device = last ? ((last.config?.['device'] as string | undefined) ?? '') : wanted;
    const { was: _, ...look } = last ? lookOf(last) : ({} as Look);
    const next: Block = {
      kind: 'hardware-out', name: port === 'out' ? b.name : unused(m, jackName(m.devices.find((d) => d.id === device), false, channels)), at: last?.at ?? { x: b.at.x + 620, y: b.at.y + 120 },
      config: { device, channels }, look: { ...look, unit, row: (last ? lookOf(last).row ?? 0 : -1) + 1 }, ...(level ? { within: level } : {}),
    };
    const move = room(unit, [...all, [row, next]]);
    if (move[0]?.edit === 'moveBlock') next.at = move[0].at;
    edits.push({ edit: 'addBlock', id: row, block: next }, ...move.filter((q) => !('id' in q) || q.id !== row));
  }
  if (!at?.cabled) edits.push({ edit: 'addCable', id: newId('c'), cable: { from: { block: id, port }, to: { block: row, port: 'in' } } });
  const look = lookOf(b) as OwnLook;
  if (look.rows?.[port] !== row) edits.push({ edit: 'setLook', id, look: { ...look, rows: { ...look.rows, [port]: row } } });
  return edits;
}
/** What an output is called beside a speaker. */
const outputName = (m: Mirror, id: string, c: number): string => {
  const at = rowOf(m, id, 'out');
  const device = at ? deviceOf(m.patch.blocks[at.row]!, m.devices) : mainDevice(m.devices, false);
  return c ? portName(device, [c]) ?? `Out ${c}` : 'No output';
};

/** The Speakers that a Panner plays on: those that its cable leads to, or else the first ones. As in compile.rs. */
export function roomOf(m: Mirror, id: string): [string, Block] | null {
  const all = Object.entries(m.patch.blocks).filter(([, b]) => b.kind === SPEAKERS).sort(([a], [b]) => (a < b ? -1 : 1));
  if (!all.length) return null;
  const to = Object.entries(m.patch.cables).sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([, c]) => ('port' in c.from && c.from.block === id && 'block' in c.to ? [c.to.block] : []));
  return all.find(([k]) => k === to.find((t) => all.some(([q]) => q === t))) ?? all[0]!;
}

// ----------------------------------------------------------------- The picture
/** How far the picture leans: what of a depth and of a height is seen. */
const [DEEP, TALL] = [0.6, 0.62];
/** A room in a box, seen from above and behind. The front is at the top. */
class View {
  private readonly far: number;
  private readonly unit: number;
  private readonly foot: number;
  constructor(private readonly hall: Hall, private readonly box: { w: number; h: number }) {
    this.far = 2 * Math.max(hall.width, hall.depth);
    const s = this.far / (this.far + hall.depth * TALL);
    const high = (hall.depth * DEEP + hall.height * TALL) * s;
    this.unit = Math.min((box.w * 0.94) / hall.width, (box.h * 0.95) / high);
    this.foot = box.h / 2 + (high * this.unit) / 2;
  }
  /** Right, front and up in metres, to a place in the box and how large things are there. */
  at(x: number, y: number, z = 0): { x: number; y: number; s: number } {
    const deep = y + this.hall.depth / 2;
    const s = this.far / (this.far + deep * TALL);
    return { x: this.box.w / 2 + x * s * this.unit, y: this.foot - (deep * DEEP + z * TALL) * s * this.unit, s };
  }
  /** The other way, for something at this height. */
  from(px: number, py: number, z: number): [number, number] {
    const v = (this.foot - py) / this.unit;
    const deep = (this.far * (v - z * TALL)) / (this.far * DEEP - v * TALL);
    const s = this.far / (this.far + deep * TALL);
    return [(px - this.box.w / 2) / (s * this.unit), deep - this.hall.depth / 2];
  }
  /** The floor with a line for each metre, and the corners of the walls. */
  room(): Mark[] {
    const { width, depth, height } = this.hall;
    const [w, d] = [width / 2, depth / 2];
    const join = (places: [number, number, number?][], color: Rgb, thick: number) => line(places.map((q): [number, number] => { const t = this.at(...q); return [t.x, t.y]; }), color, thick);
    const marks: Mark[] = [];
    for (let x = Math.ceil(-w + 0.01); x < w; x++) marks.push(...join([[x, -d], [x, d]], FLOOR, 0.7));
    for (let y = Math.ceil(-d + 0.01); y < d; y++) marks.push(...join([[-w, y], [w, y]], FLOOR, 0.7));
    marks.push(...join([[-w, d, height], [w, d, height]], WALL, 0.8), ...join([[-w, d], [-w, d, height]], WALL, 0.8), ...join([[w, d], [w, d, height]], WALL, 0.8));
    marks.push(...join([[-w, -d], [-w, d], [w, d], [w, -d], [-w, -d]], EDGE, 1.3));
    return marks;
  }
}
const [FLOOR, WALL, EDGE, CASE, CONE, WOOD] = ['#232c34', '#323e48', '#5d6c78', '#323b43', '#0e1113', '#5a6873'].map(rgb) as [Rgb, Rgb, Rgb, Rgb, Rgb, Rgb];
const blend = (a: Rgb, b: Rgb, k: number): Rgb => a.map((v, i) => v + (b[i]! - v) * k) as Rgb;
/** A level as light, from nothing at -50 dB to all at full level. */
const glow = (level: number) => held(1 + (20 * Math.log10(Math.max(level, 1e-6))) / 50);
/** A cabinet seen from the front, with its cones, and a shadow and a stem down to where it stands. */
function cabinet(view: View, [x, y, z]: [number, number, number], size: number, sub: boolean, light: number, lit: Rgb, quiet: boolean): Mark[] {
  const [foot, head] = [view.at(x, y), view.at(x, y, z)];
  const k = size * head.s;
  const [w, h] = sub ? [19 * k, 17 * k] : [13 * k, 20 * k];
  const marks: Mark[] = [bar(foot.x - 7 * k, foot.y - 2.4 * k, 14 * k, 4.8 * k, CONE, 0.75, 2.4 * k)];
  if (foot.y - head.y > h / 2) marks.push(bar(foot.x - 0.7, head.y, 1.4, foot.y - head.y, WOOD));
  if (light > 0.02) marks.push(bar(head.x - w / 2 - 5 * k, head.y - h / 2 - 5 * k, w + 10 * k, h + 10 * k, lit, 0.1 + 0.3 * light, 8 * k), bar(head.x - w / 2 - 2.5 * k, head.y - h / 2 - 2.5 * k, w + 5 * k, h + 5 * k, lit, 0.3 * light, 5 * k));
  marks.push(bar(head.x - w / 2, head.y - h / 2, w, h, quiet ? CONE : WOOD, 1, 2.4 * k), bar(head.x - w / 2 + 0.8, head.y - h / 2 + 0.8, w - 1.6, h - 1.6, CASE, quiet ? 0.5 : 1, 1.9 * k));
  // Its lid catches the light.
  marks.push(bar(head.x - w / 2 + 2 * k, head.y - h / 2 + 0.9, w - 4 * k, 1.5 * k, GREY, quiet ? 0.2 : 0.7, 0.7 * k));
  const cone = (cy: number, r: number) => [dot(head.x, head.y + cy * k, r * k, CONE), dot(head.x, head.y + cy * k, r * k * 0.68, quiet ? WOOD : blend(WOOD, lit, 0.25 + 0.75 * light))];
  marks.push(...(sub ? cone(0, 6.4) : [...cone(3.6, 4.5), ...cone(-5.4, 2.3)]));
  return marks;
}
/** A head with its two ears, from above. It looks to the front. */
function listener(view: View, [x, y]: [number, number], ear: number, k: number): Mark[] {
  const [foot, head] = [view.at(x, y), view.at(x, y, ear)];
  const r = 6.5 * k * head.s;
  return [
    bar(foot.x - 11 * k, foot.y - 3.5 * k, 22 * k, 7 * k, CONE, 0.75, 3.5 * k),
    bar(head.x - 11 * k, head.y + 1.5 * k, 22 * k, Math.max(8 * k, (foot.y - head.y) * 0.6), WOOD, 1, 7 * k),
    bar(head.x - r * 1.32, head.y - r * 0.55, r * 2.64, r * 1.1, GREY, 1, r * 0.5), dot(head.x, head.y, r, [0.78, 0.81, 0.84]), dot(head.x, head.y - r * 0.98, r * 0.24, [0.78, 0.81, 0.84]),
  ];
}
/** A sound in the room, with its place on the floor. */
function sound(view: View, [x, y, z]: [number, number, number], k: number, level: number, size: number, lit: Rgb): Mark[] {
  const [foot, head] = [view.at(x, y), view.at(x, y, z)];
  const r = 5.2 * k;
  const cloud = r + 3 + size * 26 * k + 9 * k * glow(level);
  return [
    dot(foot.x, foot.y, 2.2 * k, lit, 0.6), ...(foot.y - head.y > r ? [bar(foot.x - 0.5, head.y, 1, foot.y - head.y, lit, 0.5)] : []),
    dot(head.x, head.y, cloud, lit, 0.13 + 0.17 * glow(level)), dot(head.x, head.y, r + 1.4, GLASS), dot(head.x, head.y, r, lit), dot(head.x, head.y, r * 0.45, WHITE),
  ];
}
/** From percent of the room to metres. */
const placed = (hall: Hall, [x, y, z]: number[]): [number, number, number] => [(x! / 200) * hall.width, (y! / 200) * hall.depth, hall.ear + (z! > 0 ? (z! / 100) * Math.max(0, hall.height - hall.ear) : (z! / 100) * hall.ear)];
const spotsOf = (m: Mirror, b: Block) => (b.mixes ?? []).map((q) => {
  const own = (name: string) => readOwn(m, b, q.id, name);
  return { id: q.id, name: q.name, at: [own('x'), own('y'), own('z')] as [number, number, number], sub: own('sub') >= 0.5, mute: own('mute') >= 0.5, solo: own('solo') >= 0.5 };
});

// ------------------------------------------------------------------- Speakers
/** Which speaker has the controls, by block. It is a view, so undo leaves it alone. */
const chosen = new Map<string, string>();
const SHORT: [RegExp, string][] = [[/^left$/i, 'L'], [/^right$/i, 'R'], [/^center$/i, 'C'], [/^sub/i, 'Sub']];
/** A few letters that fit beside a speaker in the room. */
const short = (name: string): string => SHORT.find(([is]) => is.test(name))?.[1] ?? (name.length <= 5 ? name : name.split(/\s+/).map((w) => w[0]!.toUpperCase()).join(''));
export function buildSpeakers(p: Piece, id: string, b: Block, m: Mirror): void {
  const kind = m.kind(SPEAKERS);
  Object.assign(p, { w: 480, h: 460, round: 4.5 });
  const pane: Box = { x: 14, y: 14, w: 452, h: 280 };
  const box: Box = { x: pane.x + 6, y: pane.y + 6, w: pane.w - 12, h: pane.h - 12 };
  const lit = p.look.cable;
  const hall = hallOf(m, b);
  const view = new View(hall, box);
  const all = spotsOf(m, b);
  const picked = all.find((q) => q.id === chosen.get(id)) ?? all[0];
  const solo = all.some((q) => q.solo);
  const outputs = outputsOf(m, id, b);
  p.panes = [{ part: 'screen', ...pane }];
  part(p, 'screen', 'Screen', [pane.x, pane.y], [pane.x - 5, pane.y - 5, pane.x + pane.w + 5, pane.y + pane.h + 5]);

  const still = view.room();
  // Who is farther away is behind.
  const order = all.map((q, i) => ({ ...q, i })).sort((a, c) => c.at[1] - a.at[1]);
  const sources = Object.entries(m.patch.blocks).filter(([k, q]) => q.kind === PANNER && roomOf(m, k)?.[0] === id);
  const draw = (told: number[]): Scene => {
    const [tested = 0, ...levels] = told;
    const marks: Mark[] = [...still];
    const words: Print[] = [];
    const seat = () => marks.push(...listener(view, hall.seat, hall.ear, 1));
    let sat = false;
    for (const q of order) {
      if (!sat && q.at[1] < hall.seat[1]) [sat] = [true, seat()];
      const quiet = q.mute || (solo && !q.solo);
      const head = view.at(...q.at);
      const level = levels[q.i] ?? 0;
      marks.push(...cabinet(view, q.at, 1.45, q.sub, quiet ? 0 : glow(level), lit, quiet));
      const [w, h] = q.sub ? [34, 31] : [26, 36];
      const mine = q.id === picked?.id;
      if (mine || tested === q.i + 1) marks.push({ kind: 'ring', x: head.x - w / 2, y: head.y - h / 2, w, h, r: 5, line: 1.4, color: tested === q.i + 1 ? lit : WHITE });
      const out = outputs[q.i]!;
      words.push({ text: short(q.name) || String(q.i + 1), x: head.x, y: head.y - h / 2 - 7, size: 9, font: 'heavy', middle: true, color: mine ? WHITE : quiet ? GREY : pale(lit, 0.55) });
      // What plays nowhere says so.
      if (!out) words.push({ text: 'no output', x: head.x, y: head.y + h / 2 + 7, size: 7, middle: true, color: AMBER });
    }
    if (!sat) seat();
    let moved = '';
    for (const [k, q] of sources) {
      const now = m.trace?.(k);
      const spec = (name: string) => m.kind(PANNER)?.params.find((s) => s.id === name);
      const own = (name: string) => (spec(name) ? valueOf(q, name, spec(name)!) : 0);
      const at = now && now.length >= 4 ? [now[0]!, now[1]!, now[2]!] : [own('x'), own('y'), own('z')];
      const color = rgb('#ffb638');
      marks.push(...sound(view, placed(hall, at), 1, now?.[3] ?? 0, own('size') / 100, color));
      const head = view.at(...placed(hall, at));
      words.push({ text: q.name, x: head.x, y: head.y + 15, size: 7.5, middle: true, color: pale(color, 0.4) });
      moved += [...at.map((v) => v.toFixed(1)), Math.round(glow(now?.[3] ?? 0) * 30)].join();
    }
    words.push({ text: 'FRONT', x: box.w / 2, y: Math.max(7, view.at(0, hall.depth / 2, hall.height).y - 7), size: 7.5, middle: true, color: GLASS_INK });
    return { marks, words, past: null, look: [tested, ...levels.map((v) => Math.round(glow(v) * 40)), moved].join() };
  };
  const set = JSON.stringify([b.params, b.mixes, outputs, picked?.id, sources.map(([k, q]) => [k, q.name, q.params])]);
  const sample = [0, ...all.map((_, i) => [0.32, 0.25, 0.12, 0.2][i % 4]!)];
  p.moving = { part: 'screen', ...box, block: id, sample, draw: (told) => { const now = draw(told ? [...told] : []); return { ...now, look: `${now.look} ${set}` }; } };

  // Speakers go to the hand, at the height that they have, and catch at the line through the seat.
  const share = (x: number, y: number): [number, number] => [x / box.w, 1 - y / box.h];
  const near = (v: number, to: number) => (Math.abs(v - to) < 0.06 ? to : v);
  const params = kind?.mix?.params ?? [];
  const holds: Hold[] = all.flatMap((q) => {
    const head = view.at(...q.at);
    const grip: Grip = {
      id: 'speaker', at: share(head.x, head.y), way: 'both', drawn: true,
      set: (x, y) => {
        const [mx, my] = view.from(x * box.w, (1 - y) * box.h, q.at[2]);
        return { x: round(held(near(mx, hall.seat[0]), -hall.width / 2, hall.width / 2)), y: round(held(near(my, hall.seat[1]), -hall.depth / 2, hall.depth / 2)) };
      },
    };
    return gripsOf({ marks: [], scale: [], rings: [], grips: [grip] }, box, id, b, params, 'screen', `mix.${q.id}/`).map((hold): Hold => ({
      ...hold,
      pick: () => void chosen.set(id, q.id),
      twice: () => [],
      wheel: (by) => [{ edit: 'setParam', id, param: `mix.${q.id}/z`, value: round(held(readOwn(m, m.patch.blocks[id] ?? b, q.id, 'z') + by * 0.1, 0, hall.height)) }],
      menu: () => [{ text: `Remove ${q.name || 'this speaker'}`, edits: without(m, id, q.id) }],
    }));
  });
  const sits = view.at(...hall.seat, hall.ear);
  const chair: Grip = {
    id: 'seat', at: share(sits.x, sits.y), way: 'both', drawn: true,
    set: (x, y) => {
      const [mx, my] = view.from(x * box.w, (1 - y) * box.h, hall.ear);
      return { seatX: round(held(near(mx, 0), -hall.width / 2, hall.width / 2)), seatY: round(held(near(my, 0), -hall.depth / 2, hall.depth / 2)) };
    },
  };
  p.grips = [...holds, ...gripsOf({ marks: [], scale: [], rings: [], grips: [chair] }, box, id, b, kind?.params ?? [], 'screen')];
  p.adds = {
    ...box,
    none: 'The room is full.',
    at: (x, y) => {
      if (all.length >= MOST) return null;
      const [mx, my] = view.from(x * box.w, (1 - y) * box.h, hall.ear);
      return more(m, id, [held(mx, -hall.width / 2, hall.width / 2), held(my, -hall.depth / 2, hall.depth / 2)]);
    },
  };

  // All of them together at the left, and the one that was picked at the right.
  sides(p, id, kind, [['in', 360], ['out', 340], ['phones', 400]], 40);
  const spec = (name: string) => kind?.params.find((q) => q.id === name);
  const [ROW, LOW] = [326, 394];
  ['level', 'phones', 'cross', 'echo'].forEach((name, i) => {
    const s = spec(name);
    const x = 78 + i * 50;
    if (!s) return;
    knob(p, id, b, name, s, x, ROW, 13, 49);
    part(p, name, p.style.labels?.[name] ?? s.title, [x, ROW], [x - 25, ROW - 20, x + 25, ROW + 39]);
  });
  const match = spec('match');
  if (match) {
    key(p, id, b, match, 228, LOW);
    part(p, 'match', match.title, [228, LOW], [208, LOW - 14, 248, LOW + 27]);
  }
  heading(p, id, b.name, KINDS[SPEAKERS]!.title, 14, 436, 230, 26);
  part(p, 'name', 'Name', [14, 436], [11, 410, 16 + Math.min(230, width(b.name, 26, 'heavy')), 452]);
  p.rules.push([256, 306, 256, 450]);
  const at = picked ? `mix.${picked.id}/` : '';
  const index = picked ? all.indexOf(picked) : -1;
  if (picked) {
    /** Each place has the same name whichever speaker it is for. */
    const put = (name: string, title: string, x: number, y: number) => {
      const s = ownOf(m, name);
      if (!s) return;
      const own = { ...s, id: at + name, title };
      const from = p.words.length;
      if (s.unit === 'switch') key(p, id, b, own, x, y, name === 'mute' ? RED : name === 'solo' ? AMBER : lit);
      else knob(p, id, b, at + name, own, x, y, 13, 50);
      p.actions.set(at + name, { does: 'param', block: id, param: at + name, spec: s });
      p.names.delete(`label ${at}${name}`);
      for (const w of p.words.slice(from)) {
        w.part = `speaker ${name}`;
        delete w.names;
      }
      p.controls[p.controls.length - 1]!.part = `speaker ${name}`;
      part(p, `speaker ${name}`, title, [x, y], [x - 24, y - 20, x + 24, y + (s.unit === 'switch' ? 27 : 39)]);
    };
    p.names.set('speaker', { block: id, mix: picked.id });
    p.words.push(fitted(word(p, picked.name || `Speaker ${index + 1}`, 270, 436, 18, { font: 'heavy', align: 'left', part: 'speaker', names: 'speaker' }), 126, 9));
    part(p, 'speaker', 'Name of the speaker', [270, 436], [267, 424, 398, 450]);
    put('level', 'Level', 288, ROW);
    put('z', 'Height', 338, ROW);
    // Its output, as on the 828, and the sound that says where it is.
    const press = (name: string, title: string, text: string, x: number, y: number, wide: number, on: boolean, go: (room: Room) => void, under: string) => {
      const high = wide > 11 ? 29 : 21;
      p.controls.push({ id: name, part: name, type: 'key', x, y, r: wide, length: high, value: on ? 1 : 0, lit });
      p.actions.set(name, { does: 'view', go });
      p.words.push(fitted(word(p, text, x, y, 9.5, { part: name, middle: true, color: on ? GLASS : WHITE }), 2 * wide - 5, 5.5), fitted(word(p, under, x, y + high / 2 + 10.5, 8.5, { part: name }), 2 * wide + 14, 6));
      part(p, name, title, [x, y], [x - wide - 4, y - 14, x + wide + 4, y + 27]);
    };
    const out = outputs[index]!;
    press('output', 'Output', out ? outputName(m, id, out) : 'Pick', 392, ROW, 18, false, () => undefined, 'Output');
    p.actions.set('output', { does: 'settings', block: id });
    put('mute', 'Mute', 280, LOW);
    put('solo', 'Solo', 320, LOW);
    put('sub', 'Sub', 360, LOW);
    press('test', 'Test sound', '♪', 400, LOW, 11, false, () => undefined, 'Test');
    const test = spec('test');
    if (test) p.actions.set('test', { does: 'view', go: () => void m.edit([{ edit: 'setParam', id, param: 'test', value: index + 1 + (Math.round(valueOf(m.patch.blocks[id] ?? b, 'test', test)) === index + 1 ? TESTS : 0) }]) });
  }
  p.tells = new Map([['test', 'Plays a sound from this speaker']]);
  // A speaker that is not picked now has no control here.
  p.stands = (param) => (param.startsWith('mix.') && at ? at + 'level' : 'level');
}
const [AMBER, RED] = [rgb('#ffc93c'), rgb('#ff5a48')];

/** One more speaker, here or beside the last. */
function more(m: Mirror, id: string, at?: [number, number]): Edit[] {
  const b = m.patch.blocks[id]!;
  const all = b.mixes ?? [];
  const hall = hallOf(m, b);
  const mix: Mix = { id: newId('m'), name: `Speaker ${all.length + 1}`, channels: 1 };
  const [x, y] = at ?? [0, hall.depth / 2 - 0.4];
  chosen.set(id, mix.id);
  const put = (name: string, value: number): Edit => ({ edit: 'setParam', id, param: `mix.${mix.id}/${name}`, value: round(value) });
  return [{ edit: 'addMix', id, mix, index: all.length }, put('x', x), put('y', y), put('z', hall.ear), ...rowTo(m, id, [...outputsOf(m, id), 0])];
}
function without(m: Mirror, id: string, mix: string): Edit[] {
  const all = m.patch.blocks[id]!.mixes ?? [];
  if (all.length < 2) return [];
  const outputs = outputsOf(m, id).filter((_, i) => all[i]!.id !== mix);
  return [{ edit: 'removeMix', id, mix }, ...rowTo(m, id, outputs)];
}

/** What the outputs are used for elsewhere, by their number. */
function usedBy(m: Mirror, device: string, but: (string | undefined)[]): Map<number, string> {
  const used = new Map<number, string>();
  for (const [k, q] of Object.entries(m.patch.blocks)) {
    if (q.kind !== 'hardware-out' || but.includes(k) || ((q.config?.['device'] as string | undefined) ?? '') !== device) continue;
    for (const c of channelsOf(q)) if (c) used.set(c, q.name);
  }
  return used;
}
export function speakersSettings(m: Mirror, id: string, room: Room): () => HTMLElement[] {
  /** The speaker whose output is being chosen, or the headphones. */
  let open: string | null = null;
  const show = (): HTMLElement[] => {
    const b = m.patch.blocks[id];
    if (!b) return [];
    const all = b.mixes ?? [];
    const act = (edits: Edit[]) => void (edits.length && m.edit(edits));
    const outputs = outputsOf(m, id);
    const own = rowOf(m, id, 'out');
    const ears = rowOf(m, id, 'phones');
    const device = own ? deviceOf(m.patch.blocks[own.row]!, m.devices) : mainDevice(m.devices, false);
    const used = usedBy(m, device?.id ?? '', [own?.row, ears?.row]);
    const toggle = (which: string, button: HTMLElement) => {
      open = open === which ? null : which;
      fill(button.closest('.lp-set')!, show());
    };
    /** Buttons for each output, or each pair. */
    const pick = (now: number, wide: 1 | 2, choose: (c: number) => void) => {
      const list = el('div', { className: 'lp-list lp-named' });
      const total = device?.channels.length ?? 0;
      for (let c = 1; c + wide - 1 <= total; c += wide) {
        const those = wide === 2 ? [c, c + 1] : [c];
        const other = outputs.findIndex((q, i) => those.includes(q) && (wide === 2 || all[i]!.id !== open));
        const note = other >= 0 ? all[other]!.name : those.map((q) => used.get(q)).find(Boolean);
        const button = el('button', { ariaPressed: String(now === c), title: note ? `Also ${note}` : '' }, el('span', { textContent: portName(device, those) ?? `Out ${those.join('+')}` }), el('small', { textContent: note ?? those.join('+') }));
        button.onclick = () => choose(c);
        list.append(button);
      }
      const none = el('button', { textContent: 'None', ariaPressed: String(!now) });
      none.onclick = () => choose(0);
      return el('div', { className: 'lp-channels' }, el('div', { className: 'lp-row' }, none), total ? list : el('small', { textContent: 'No outputs are connected.' }));
    };
    const usual = el('select', { ariaLabel: 'Arrangement' }, el('option', { value: '', textContent: `${all.length} speakers` }), ...LAYOUTS.map(([name]) => el('option', { value: name, textContent: name })));
    const is = LAYOUTS.find(([, spots]) => spots.length === all.length && spots.every((q, i) => q.name === all[i]!.name));
    usual.value = is?.[0] ?? '';
    usual.onchange = () => usual.value && act(become(m, id, b, arrange(m, usual.value, b)));
    const rows = all.flatMap((q, i) => {
      const c = outputs[i]!;
      const which = el('button', { className: 'lp-which', textContent: c ? outputName(m, id, c) : 'Pick', ariaLabel: `Output of ${q.name}`, ariaExpanded: String(open === q.id) });
      which.onclick = () => toggle(q.id, which);
      const row = nameLine(q.name, `Speaker ${i + 1}`, q.name || `speaker ${i + 1}`, (name) => act([{ edit: 'renameMix', id, mix: q.id, name }]), all.length > 1 ? () => act(without(m, id, q.id)) : null, which);
      // An output has one speaker, so the one that had it is without.
      const choose = (to: number) => act(lead(m, id, 'out', outputs.map((had, k) => (k === i ? to : had === to ? 0 : had)), room));
      return open === q.id ? [row, pick(c, 1, choose)] : [row];
    });
    const now = phonesOf(m, id);
    const phones = el('button', { className: 'lp-which', textContent: now.length ? portName(device, now) ?? now.join('+') : 'Pick', ariaLabel: 'Output of the headphones', ariaExpanded: String(open === 'phones') });
    phones.onclick = () => toggle('phones', phones);
    const unplug = (): Edit[] => Object.entries(m.patch.cables).flatMap(([k, c]): Edit[] => ('port' in c.from && c.from.block === id && c.from.port === 'phones' ? [{ edit: 'removeCable', id: k }] : []));
    const size = (name: string, title: string) => {
      const s = specOf(m, name);
      if (!s) return [];
      const field = el('input', { type: 'number', value: String(round(valueOf(b, name, s))), min: String(s.min), max: String(s.max), step: '0.1', ariaLabel: `${title} in metres` });
      field.onkeydown = (e) => e.stopPropagation();
      field.onchange = () => Number.isFinite(field.valueAsNumber) && act([{ edit: 'setParam', id, param: name, value: held(field.valueAsNumber, s.min, s.max) }]);
      return [el('label', {}, `${title} (m)`, field)];
    };
    return [
      el('label', {}, 'Arrangement', usual),
      count('Speakers', all.length, all.length > 1 ? () => act(without(m, id, all[all.length - 1]!.id)) : null, all.length < MOST ? () => act(more(m, id)) : null),
      ...rows,
      el('div', { className: 'lp-count' }, el('span', { textContent: 'Headphones' }), phones),
      ...(open === 'phones' ? [pick(now[0] ?? 0, 2, (c) => act(c ? lead(m, id, 'phones', [c, c + 1], room) : unplug()))] : []),
      ...size('width', 'Room width'), ...size('depth', 'Room depth'), ...size('height', 'Room height'), ...size('ear', 'Ear height'),
      el('small', { textContent: 'Drag the speakers and the seat in the room. The wheel over a speaker sets its height, and a double click on the floor adds one. With Align on, near speakers wait for the far ones, so that all arrive together.' }),
    ];
  };
  return show;
}

// --------------------------------------------------------------------- Panner
export function buildPanner(p: Piece, id: string, b: Block, m: Mirror, pedal = false): void {
  const on = new Face(p, id, b, m);
  const plan: Plan = pedal
    ? { w: 340, h: 380, pane: { x: 14, y: 14, w: 312, h: 176 }, knobs: [['x', 86, 224, 13, 50], ['y', 142, 224, 13, 50], ['z', 198, 224, 13, 50], ['size', 254, 224, 13, 50], ['width', 114, 290, 13, 50], ['glide', 170, 290, 13, 50], ['level', 226, 290, 13, 50]], jacks: [['in', 200], ['x', 240], ['y', 280], ['z', 320], ['out', 240]], name: [50, 354, 270, 26], most: 24 }
    : { w: 260, h: HIGH, pane: { x: 10, y: 34, w: 240, h: 104 }, knobs: [['x', 29, 160, 10, 34], ['y', 63, 160, 10, 34], ['z', 97, 160, 10, 34], ['size', 131, 160, 10, 34], ['width', 165, 160, 10, 34], ['glide', 199, 160, 10, 34], ['level', 233, 160, 10, 34]], jacks: [['in', 28, 243], ['x', 72, 243], ['y', 110, 243], ['z', 148, 243], ['out', 232, 243]] };
  on.lay(plan);
  const { pane } = plan;
  const box: Box = { x: pane.x + 6, y: pane.y + 6, w: pane.w - 12, h: pane.h - 12 };
  const lit = p.look.cable;
  const room = roomOf(m, id)?.[1];
  const hall = hallOf(m, room);
  const view = new View(hall, box);
  const k = pedal ? 0.85 : 0.62;
  const spots = room ? spotsOf(m, room) : [-1.5, 1.5].map((x) => ({ at: [x, 1.5, 1.2] as [number, number, number], sub: false, mute: false }));
  const still = view.room();
  const order = [...spots].sort((a, c) => c.at[1] - a.at[1]);
  const mine = [on.read('x'), on.read('y'), on.read('z')];
  const size = on.read('size') / 100;
  const set = JSON.stringify([room?.params, room?.mixes]);
  on.show(box, still, [...mine, 0.3], (told): Scene => {
    const now = told.length >= 4 ? told : [...mine, 0];
    const marks: Mark[] = [];
    const here = placed(hall, now);
    for (const q of order) marks.push(...cabinet(view, q.at, 1.1 * k, q.sub, 0, lit, q.mute || q.sub));
    marks.push(...listener(view, hall.seat, hall.ear, k));
    // Where the hand put it, while the glide or a CV has it elsewhere.
    const [hand, at] = [view.at(...placed(hall, mine)), view.at(...here)];
    if (Math.hypot(hand.x - at.x, hand.y - at.y) > 1.5) marks.push({ kind: 'ring', x: hand.x - 5, y: hand.y - 5, w: 10, h: 10, r: 5, line: 1, color: GREY });
    marks.push(...sound(view, here, k * 1.15, now[3]!, size, lit));
    return { marks, words: [], past: null, look: [...now.slice(0, 3).map((v) => v.toFixed(1)), Math.round(glow(now[3]!) * 30), set].join() };
  });
  const head = view.at(...placed(hall, mine));
  const near = (v: number) => (Math.abs(v) < 3 ? 0 : held(v, -100, 100));
  on.hand(box, 'sound', [head.x / box.w, 1 - head.y / box.h], ['x', 'y'], (path) => {
    const [x, y] = path[path.length - 1]!;
    const [mx, my] = view.from(x * box.w, (1 - y) * box.h, placed(hall, mine)[2]);
    return on.set({ x: round(near((mx / hall.width) * 200)), y: round(near((my / hall.depth) * 200)) });
  }, {
    wheel: (by) => on.set({ z: round(held(valueOf(m.patch.blocks[id] ?? b, 'z', on.spec('z')!) + by * 5, -100, 100)) }),
  });
}
