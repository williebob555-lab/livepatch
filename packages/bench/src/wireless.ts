/* Wireless modules. In the core one is a cable with `wireless`, its channel: plugged into an output it sends, into an
   input it receives, and all that are on one channel are connected, whatever custom block they are in. Here each is a
   small piece of gear, that stands on its jack or lies on the bench. */
import { CAP, PACK, rgb, type Rgb } from '@livepatch/gear';
import type { Block, Cable, Edit, Jack, Loose } from '@livepatch/protocol';
import { el } from './chrome.ts';
import type { Mirror } from './core.ts';
import { piece, word, type End, type Piece } from './gear.ts';
import { isUnit, targetName } from './unit.ts';

export const WIRELESS = 'wireless';
export const isPack = (p: { kind: string }) => p.kind === WIRELESS;
/** A core of an older version has none. */
export const channelsOnAir = (m: Mirror) => m.catalog.wireless ?? 0;

const COLORS = ['#4aa8ff', '#ff9a3d', '#3ddc84', '#ff5fa2', '#ffd23c', '#b98cff', '#2fd6d0', '#ff6a55'].map(rgb);
export const colorOf = (channel: number): Rgb => COLORS[(channel - 1) % COLORS.length]!;
const css = (c: Rgb) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;

const isSet = (c: Cable) => (c.look as { set?: boolean } | null | undefined)?.set === true;
/** The jack or the parameter that a module is in, and what it does there. */
function plugOf(c: Cable): { jack: Jack | Moved; way: 'sends' | 'gets' } | null {
  if ('port' in c.from) return { jack: c.from, way: 'sends' };
  return 'block' in c.to ? { jack: c.to, way: 'gets' } : null;
}
type Moved = Extract<Cable['to'], { param: string }>;
export interface Module {
  id: string;
  channel: number;
  plug: ReturnType<typeof plugOf>;
}
export const modules = (m: Mirror): Module[] => Object.entries(m.patch.cables).flatMap(([id, c]) => (c.wireless ? [{ id, channel: c.wireless, plug: plugOf(c) }] : []));
/** The first block that sends on the channel of this module. */
export function senderOf(m: Mirror, c: Cable): Block | undefined {
  const from = modules(m).find((q) => q.channel === c.wireless && q.plug?.way === 'sends')?.plug?.jack;
  return from && m.patch.blocks[from.block];
}

/** The channel for a module that goes into a jack: one where somebody waits for it, or else one that nobody uses. */
export function nextChannel(m: Mirror, way: 'sends' | 'gets' | null, self = ''): number {
  const others = modules(m).filter((q) => q.id !== self);
  const on = (channel: number, what: 'sends' | 'gets') => others.some((q) => q.channel === channel && q.plug?.way === what);
  const all = Array.from({ length: channelsOnAir(m) }, (_, i) => i + 1);
  const waiting = way && all.find((c) => on(c, way === 'sends' ? 'gets' : 'sends') && !on(c, way));
  return waiting || all.find((c) => !others.some((q) => q.channel === c)) || 1;
}
/** Plugs a module in, pulls it out, or makes a new one. It keeps its channel once somebody chose it, or shares it, or when it was only just `pulled`. */
export function put(m: Mirror, id: string, to: Jack | Loose, output: boolean, pulled = false): Edit[] {
  const old = m.patch.cables[id];
  const way = 'block' in to ? (output ? 'sends' : 'gets') : null;
  // The end that is not in the jack has no place of its own.
  const free: Loose = { loose: { x: 0, y: 0 } };
  const ends = way === 'sends' ? { from: to, to: free } : { from: way ? free : (to as Loose), to };
  const shared = old && modules(m).some((q) => q.id !== id && q.channel === old.wireless);
  if (old && (pulled || isSet(old) || shared || plugOf(old) || !way)) return [{ edit: 'replug', id, ...ends }];
  return [...(old ? [{ edit: 'removeCable', id } as const] : []), { edit: 'addCable', id, cable: { ...ends, wireless: nextChannel(m, way, id) } }];
}
export function setChannel(m: Mirror, id: string, channel: number): Edit[] {
  const c = m.patch.cables[id];
  if (!c || c.wireless === channel) return [];
  if (plugOf(c) || isSet(c)) return [{ edit: 'setWireless', id, channel }];
  // It is in no jack yet, and has to remember that this was a choice.
  return [{ edit: 'removeCable', id }, { edit: 'addCable', id, cable: { ...c, wireless: channel, look: { set: true } } }];
}

/** Where it stands on a jack that faces this way. */
export function onJack({ x, y, dx, dy, front }: End): { x: number; y: number } {
  if (front) return { x: x - CAP.size / 2, y: y - CAP.size / 2 };
  const [w, h] = dx ? [PACK.long, PACK.wide] : [PACK.wide, PACK.long];
  return { x: x + (dx > 0 ? PACK.gap : dx ? -PACK.gap - w : -w / 2), y: y + (dy > 0 ? PACK.gap : dy ? -PACK.gap - h : -h / 2) };
}
/** Beyond a module on a jack there is another jack, for a cable. */
export const behind = <E extends End>(e: E): E => ({ ...e, x: e.x + e.dx * (PACK.gap + PACK.long), y: e.y + e.dy * (PACK.gap + PACK.long) });

export function buildPack(p: Piece, channel: number, way: 'sends' | 'gets' | null = null, dx = 1, dy = 0, channels = 2): void {
  const { long, wide, glass } = PACK;
  const color = colorOf(channel);
  if (way && !dx && !dy) {
    const { size } = CAP;
    Object.assign(p, { form: 'cap', w: size, h: size, pack: { dx, dy, way, color, wide: channels } });
    p.words.push(word(p, String(channel), size / 2, size / 2, channel > 9 ? 9 : 11.5, { font: 'heavy', middle: true, color }));
    return;
  }
  Object.assign(p, { form: 'pack', w: dx ? long : wide, h: dx ? wide : long, pack: { dx, dy, way, color, wide: channels } });
  /** From a distance to its jack to a place on it. */
  const at = (far: number): [number, number] => (dx ? [dx > 0 ? far : long - far, wide / 2] : [wide / 2, dy > 0 ? far : long - far]);
  // In the middle of the glass. The arrow beside it says which way the sound goes.
  const [x, y] = at((glass[0] + glass[1]) / 2);
  p.words.push(word(p, String(channel), x, y, channel > 9 ? 15 : 17, { font: 'heavy', middle: true, color }));
  const [mx, my] = at(glass[1] - 7);
  p.meters.push(dx ? { id: 'air', x: mx - 3, y: my - 12, w: 6, h: 24, upright: true, step: 6 } : { id: 'air', x: mx - 12, y: my - 3, w: 24, h: 6, upright: false, step: 6 });
}
/** The module as a piece of gear. Without an `end` to stand on it lies there by itself. */
export function packPiece(m: Mirror, id: string, channel: number, on: { end: End; output: boolean; base?: number; wide?: number } | null, lies = { x: 0, y: 0 }): Piece {
  const block: Block = { kind: WIRELESS, name: 'Wireless', at: on ? onJack(on.end) : lies, config: { channel, ...(on ? { way: on.output ? 'sends' : 'gets', dx: on.end.dx, dy: on.end.dy, wide: m.wide.get(id) ?? on.wide ?? 1 } : {}) } };
  const p = { ...piece(m, id, [[id, block]]), blocks: [], names: new Map() };
  if (on?.base !== undefined && p.pack) p.pack.base = on.base;
  return p;
}

/** What a person calls the jack that a module is in. */
export function jackText(m: Mirror, jack: Jack | Moved): string {
  const b = m.patch.blocks[jack.block];
  if (!b) return '';
  if ('param' in jack) return `${b.name}, ${targetName(m, jack)}`;
  const { port } = jack;
  if (isUnit(b.kind)) return `${b.name}, ${m.patch.blocks[port]?.name ?? port}`;
  const [, part, id] = port.match(/^(strip|mix)\.([^/]+)\//) ?? [];
  const i = b.strips?.findIndex((s) => s.id === id) ?? -1;
  if (part === 'strip' && i >= 0) return `${b.name}, ${b.strips![i]!.name || `Channel ${i + 1}`}${port.endsWith('/out') ? ' out' : ''}`;
  if (part === 'mix') return `${b.name}, ${b.mixes?.find((q) => q.id === id)?.name || 'mix'}`;
  return b.name;
}

/** The channel of a module, who else is on it, and the others to join. Null when it is gone. */
export function wirelessPanel(m: Mirror, id: string, remove: () => void, again: () => void): HTMLElement[] | null {
  const all = modules(m);
  const self = all.find((q) => q.id === id);
  if (!self) return null;
  const choose = async (channel: number) => {
    await m.edit(setChannel(m, id, channel));
    again();
  };
  const name = (q: Module) => (q.plug ? jackText(m, q.plug.jack) : 'In no jack');
  const does = { sends: 'Sends', gets: 'Gets' };
  const others = all.filter((q) => q.id !== id && q.plug);
  const row = (q: Module, text: string) => {
    const mark = el('b', { textContent: String(q.channel) });
    mark.style.color = css(colorOf(q.channel));
    return [mark, el('span', { textContent: name(q) }), el('small', { textContent: text })];
  };
  const grid = el('div', { className: 'lp-air' }, ...Array.from({ length: channelsOnAir(m) }, (_, i) => {
    const on = others.filter((q) => q.channel === i + 1);
    const button = el('button', { textContent: String(i + 1), ariaPressed: String(self.channel === i + 1), title: on.length ? on.map((q) => `${does[q.plug!.way]}: ${name(q)}`).join('\n') : 'Free' });
    if (on.length) button.style.boxShadow = `inset 0 -3px ${css(colorOf(i + 1))}`;
    button.onclick = () => void choose(i + 1);
    return button;
  }));
  const mates = others.filter((q) => q.channel === self.channel);
  const strangers = others.filter((q) => q.channel !== self.channel);
  const alone = self.plug?.way === 'sends' ? 'Nothing gets this channel yet.' : self.plug ? 'Nothing sends on this channel yet.' : 'Drag it onto any jack. An output sends, an input gets.';
  const out = el('button', { textContent: 'Remove module' });
  out.onclick = remove;
  return [
    el('strong', { textContent: self.plug ? `${self.plug.way === 'sends' ? 'Sends from' : 'Goes into'} ${name(self)}` : 'Wireless module' }),
    el('span', { textContent: 'Channel' }),
    grid,
    ...(mates.length ? [el('span', { textContent: 'On this channel' }), el('div', { className: 'lp-mates' }, ...mates.map((q) => el('div', {}, ...row(q, does[q.plug!.way]))))] : [el('small', { textContent: alone })]),
    ...(strangers.length ? [
      el('span', { textContent: 'Sync with' }),
      el('div', { className: 'lp-mates' }, ...strangers.map((q) => {
        const button = el('button', {}, ...row(q, does[q.plug!.way]));
        button.onclick = () => void choose(q.channel);
        return button;
      })),
    ] : []),
    out,
  ];
}
