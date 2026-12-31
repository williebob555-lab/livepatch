/* An Audio In or an App Mic with several channels, and the one cable between all of them and a mixer.
   In the core each channel is a block of its own, so each is a device with its own name for apps. `look.unit` holds
   them together, as with the jacks of the 828. Each channel of an Audio In goes into a strip of the mixer, and each
   App Mic hears a mix. The network cable is as many cables in the core as it carries channels,
   each marked with `look.net`. They are drawn as one wherever both ends have a network jack, and otherwise one by one. */
import type { Block, Cable, Edit } from '@livepatch/protocol';
import type { Room } from './block-settings.ts';
import { unused } from './blocks.ts';
import { newId, type Mirror } from './core.ts';
import { appChannelsOf, appOf, fitted, KINDS, lookOf, socket, titleOf, unitOf, word, type Look, type Piece } from './gear.ts';
import { MOST_MIXES } from './mixer.ts';

export type Some = [string, Block][];
/** How many channels fit into one Audio In or App Mic, and into a mixer. */
export const MOST_INPUTS = 16;
const MOST_STRIPS = 32;
export const isApp = (kind: string) => kind === 'app-in' || kind === 'app-out';

const isNet = (c: Cable) => (c.look as { net?: boolean } | null | undefined)?.net === true;
/** What a cable between an app's block and a mixer joins: that block, and the strip or the mix it is at. */
function link(m: Mirror, c: Cable): { app: string; mixer: string; at: string } | null {
  if (!('port' in c.from) || !('port' in c.to)) return null;
  const [from, to] = [m.patch.blocks[c.from.block]?.kind, m.patch.blocks[c.to.block]?.kind];
  const strip = from === 'app-in' && to === 'mixer' && c.to.port.match(/^strip\.([^/]+)\/in$/)?.[1];
  if (strip) return { app: c.from.block, mixer: c.to.block, at: strip };
  const mix = from === 'mixer' && to === 'app-out' && c.from.port.match(/^mix\.([^/]+)\/out$/)?.[1];
  return mix ? { app: c.to.block, mixer: c.from.block, at: mix } : null;
}
/** The network cable that this one is a part of: its name, its jacks, and the channel it carries. */
export function trunkOf(m: Mirror, c: Cable): { id: string; from: string; to: string; app: string } | null {
  const at = isNet(c) ? link(m, c) : null;
  if (!at) return null;
  const b = m.patch.blocks[at.app]!;
  const unit = unitOf(at.app, b);
  const ends = b.kind === 'app-in' ? { from: `${unit}:net`, to: `${at.mixer}:net` } : { from: `${at.mixer}:net-out`, to: `${unit}:net` };
  return { id: `net ${unit} ${at.mixer}`, app: at.app, ...ends };
}
/** The cables in the core that are drawn as this one. */
export function strands(m: Mirror, id: string): string[] {
  if (m.patch.cables[id]) return [id];
  return Object.entries(m.patch.cables).flatMap(([k, c]) => (trunkOf(m, c)?.id === id ? [k] : []));
}
/** The channels of an Audio In or an App Mic, from top to bottom. */
export function channelsIn(m: Mirror, unit: string): Some {
  const row = (b: Block) => lookOf(b).row ?? 0;
  return Object.entries(m.patch.blocks)
    .filter(([id, b]) => isApp(b.kind) && unitOf(id, b) === unit)
    .sort((a, b) => row(a[1]) - row(b[1]) || (a[0] < b[0] ? -1 : 1));
}
/** The mixers that the network cable of these channels goes to. A single channel has none yet, and any cable counts. */
function mixersOf(m: Mirror, all: Some): string[] {
  const own = new Set(all.map(([id]) => id));
  const found = Object.values(m.patch.cables).flatMap((c) => {
    const at = link(m, c);
    return at && own.has(at.app) && (isNet(c) || all.length === 1) ? [at.mixer] : [];
  });
  return [...new Set(found)];
}

/** Joins these channels with a mixer over the network. One that is there already keeps its strip or its mix. The others
    get the one they had before, the one of their name, a free one, or a new one. `gone` are cables that are pulled at the
    same time. Null when the mixer has no room for them. */
export function carry(m: Mirror, all: Some, mixer: string, gone: ReadonlySet<string> = new Set()): { edits: Edit[]; then: Block } | null {
  const b = m.patch.blocks[mixer]!;
  const mics = all[0]?.[1].kind === 'app-out';
  const spots: { id: string; name: string }[] = [...((mics ? b.mixes : b.strips) ?? [])];
  const main = b.mixes?.[0]?.id;
  const edits: Edit[] = [];
  const cables = Object.entries(m.patch.cables).filter(([id]) => !gone.has(id));
  const port = (id: string) => (mics ? `mix.${id}/out` : `strip.${id}/in`);
  const taken = new Set(cables.flatMap(([, { from, to }]) => { const end = mics ? from : to; return 'port' in end && end.block === mixer ? [end.port] : []; }));
  // One that another channel is about to come back to is not free.
  const kept = new Set(all.map(([, q]) => lookOf(q).was?.[mixer]));
  const added: { id: string; name: string }[] = [];
  for (const [id, block] of all) {
    const own = cables.filter(([, c]) => {
      const at = link(m, c);
      return at?.app === id && at.mixer === mixer;
    });
    // The same cable again, so nothing changes in the sound.
    for (const [cable, c] of own) if (!isNet(c)) edits.push({ edit: 'removeCable', id: cable }, { edit: 'addCable', id: cable, cable: { ...c, look: { ...(c.look as object | undefined), net: true } } });
    if (own.length) continue;
    const free = spots.filter((s) => !taken.has(port(s.id)));
    const before = lookOf(block).was?.[mixer];
    // A mix can go to several places, so an App Mic also gets the mix of its name when that one is in use. The first mix
    // is the one for the speakers, and goes to an App Mic only when somebody plugs it in there.
    let at = (mics ? spots : free).find((s) => s.id === before) ?? (mics ? spots : free).find((s) => s.name === block.name) ?? free.find((s) => !kept.has(s.id) && (mics ? s.id !== main : !s.name));
    if (!at) {
      if (spots.length >= (mics ? MOST_MIXES : MOST_STRIPS)) return null;
      at = { id: newId(mics ? 'm' : 's'), name: mics ? block.name : '' };
      edits.push(mics ? { edit: 'addMix', id: mixer, mix: { ...at, channels: 2 }, index: spots.length } : { edit: 'addStrip', id: mixer, strip: at, index: spots.length });
      spots.push(at);
      added.push(at);
    }
    taken.add(port(at.id));
    const [app, there] = [{ block: id, port: mics ? 'in' : 'out' }, { block: mixer, port: port(at.id) }];
    edits.push({ edit: 'addCable', id: newId('c'), cable: { from: mics ? there : app, to: mics ? app : there, look: { net: true } } });
  }
  return { edits, then: mics ? { ...b, mixes: [...(b.mixes ?? []), ...added.map((q) => ({ ...q, channels: 2 }))] } : { ...b, strips: [...(b.strips ?? []), ...added] } };
}

/** Pulls cables. A channel that was in a mixer over the network remembers its strip or mix, for when it is plugged in again. */
export function pull(m: Mirror, cables: string[]): Edit[] {
  const was = new Map<string, Record<string, string>>();
  for (const id of cables) {
    const c = m.patch.cables[id];
    const at = c && isNet(c) ? link(m, c) : null;
    if (at) was.set(at.app, { ...was.get(at.app), [at.mixer]: at.at });
  }
  return [...cables.map((id): Edit => ({ edit: 'removeCable', id })), ...[...was].map(([id, now]): Edit => ({ edit: 'setLook', id, look: { ...lookOf(m.patch.blocks[id]!), was: now } }))];
}

/** Where a channel is plugged into an app such as Ableton, the next one goes into the sockets after it. */
function nextOf(b: Block): Record<string, unknown> {
  const app = appOf(b);
  if (!app) return {};
  const now = appChannelsOf(b);
  const last = Math.max(...now);
  return { app, appChannels: now.map((_, i) => last + 1 + i), direct: true };
}
/** One more channel, which also goes wherever the network cable goes, if there is room. Null when the block is full. */
export function oneMore(m: Mirror, unit: string, room: Room): Edit[] | null {
  const all = channelsIn(m, unit);
  const last = all[all.length - 1]?.[1];
  if (!last || all.length >= MOST_INPUTS) return null;
  const id = newId('b');
  const { was: _, ...look } = lookOf(last);
  const next: Block = { kind: last.kind, name: unused(m, KINDS[last.kind]!.title), at: last.at, config: { channels: 2, ...nextOf(last) }, look: { ...look, unit, row: (lookOf(last).row ?? 0) + 1 }, ...(last.within ? { within: last.within } : {}) };
  const more: Some = [...all, [id, next]];
  const move = room(unit, more);
  if (move[0]?.edit === 'moveBlock') next.at = move[0].at;
  const edits: Edit[] = [{ edit: 'addBlock', id, block: next }, ...move];
  for (const mixer of mixersOf(m, all)) {
    // Several channels of which only some go there: the others stay as they are.
    const there = all.length === 1 ? more : more.filter(([k]) => k === id);
    const way = carry(m, there, mixer);
    if (!way) continue;
    edits.push(...way.edits, ...room(mixer, [[mixer, way.then]]));
  }
  return edits;
}

/** Makes one block of these channels. Their cables at mixers become network cables, and the channels stand in the
    order of the first mixer. `at` is where it goes. */
export function combine(m: Mirror, all: Some, look: Look): { unit: string; blocks: Some; edits: Edit[] } {
  const place = new Map<string, number>();
  for (const c of Object.values(m.patch.cables)) {
    const at = link(m, c);
    const b = at && m.patch.blocks[at.mixer]!;
    const n = at ? [...(b?.strips ?? []), ...(b?.mixes ?? [])].findIndex((s) => s.id === at.at) : -1;
    if (at && n >= 0) place.set(at.app, Math.min(n, place.get(at.app) ?? Infinity));
  }
  const nth = new Map(all.map(([id], i) => [id, i]));
  const order = [...all].sort(([a], [b]) => (place.get(a) ?? 1e6) - (place.get(b) ?? 1e6) || nth.get(a)! - nth.get(b)!);
  const unit = order[0]![0];
  const { title, style } = look;
  const blocks = order.map(([id, b], row): [string, Block] => [id, { ...b, look: { unit, row, ...(title ? { title } : {}), ...(style?.color ? { style: { color: style.color } } : {}) } }]);
  const edits = blocks.map(([id, b]): Edit => ({ edit: 'setLook', id, look: b.look }));
  const links = Object.values(m.patch.cables).flatMap((c) => link(m, c) ?? []);
  for (const mixer of new Set(links.map((q) => q.mixer))) {
    const there = blocks.filter(([id]) => links.some((q) => q.app === id && q.mixer === mixer));
    edits.push(...(carry(m, there, mixer)?.edits ?? []));
  }
  return { unit, blocks, edits };
}
/** Makes a block of its own of one channel. Its cables stay. */
export function single(m: Mirror, id: string): { block: Block; edits: Edit[] } {
  const b = m.patch.blocks[id]!;
  const unit = unitOf(id, b);
  const { unit: _, row: __, title: ___, ...look } = lookOf(b);
  const rest = channelsIn(m, unit).filter(([k]) => k !== id);
  // The others can not go on under the name of a block that has left.
  const edits: Edit[] = unit === id ? rest.map(([k, q]) => ({ edit: 'setLook', id: k, look: { ...lookOf(q), unit: rest[0]![0] } })) : [];
  return { block: { ...b, look }, edits: [{ edit: 'setLook', id, look }, ...edits] };
}

/** The key that adds a channel. It is on the block from the first channel on. */
export function moreKey(p: Piece, m: Mirror, x: number, y: number, r: number): void {
  p.controls.push({ id: 'more', part: 'more', type: 'key', x, y, r, length: r * 2 - 3, value: 0 });
  p.actions.set('more', { does: 'view', go: (room) => void m.edit(oneMore(m, p.id, room) ?? []) });
  p.words.push(word(p, '+', x, y, 17, { part: 'more', color: [1, 1, 1] }));
}
/** A row for each channel with its name, level and own jack, and below them the network jack for all. The jacks of an
    App Mic are at the left, where its sound comes in. */
export function buildInputs(p: Piece, list: Some, m: Mirror): void {
  const [HEAD, ROW] = [60, 40];
  Object.assign(p, { form: 'rack', w: 320, h: HEAD + ROW * (list.length + 1) + 12 });
  const [first, b] = list[0]!;
  const mics = b.kind === 'app-out';
  const jack = (id: string, y: number) => socket(id, mics ? 0 : p.w, y, mics ? -1 : 1, 0, !mics);
  const from = mics ? 30 : 18;
  p.names.set('title', { block: first, title: true });
  p.words.push(fitted(word(p, lookOf(b).title || titleOf(b).toUpperCase(), 18, 31, 22, { font: 'heavy', align: 'left', names: 'title' }), 220, 12));
  if (list.length < MOST_INPUTS) moreKey(p, m, p.w - 32, 31, 14);
  list.forEach(([id, q], i) => {
    const y = HEAD + ROW * i + 20;
    p.rules.push([12, y - 20, p.w - 12, y - 20]);
    p.sockets.push(jack(`${id}:${mics ? 'in' : 'out'}`, y));
    p.names.set(id, { block: id });
    p.words.push(fitted(word(p, q.name, from, y, 14, { align: 'left', names: id }), 138, 10));
    p.meters.push({ id, x: mics ? 198 : 168, y: y - 7, w: 104, h: 14, upright: false });
  });
  const y = HEAD + ROW * list.length + 20;
  p.rules.push([12, y - 20, p.w - 12, y - 20]);
  p.sockets.push({ ...jack(`${p.id}:net`, y), net: true });
  p.words.push(word(p, mics ? 'All mics, one cable' : 'All channels, one cable', mics ? p.w - 18 : 18, y, 11, { align: mics ? 'right' : 'left', color: p.look.soft }), word(p, 'NET', mics ? 30 : p.w - 30, y, 11, { align: mics ? 'left' : 'right' }));
}
