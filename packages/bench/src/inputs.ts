/* An Audio In with several channels, and the one cable that takes them all to a mixer.
   In the core each channel is an Audio In of its own, so each is a device with its own name for apps. `look.unit` holds
   them together, as with the jacks of the 828. The network cable is as many cables in the core as it carries channels,
   each marked with `look.net`. They are drawn as one wherever both ends have a network jack, and otherwise one by one. */
import type { Block, Cable, Edit } from '@livepatch/protocol';
import type { Room } from './block-settings.ts';
import { unused } from './blocks.ts';
import { newId, type Mirror } from './core.ts';
import { fitted, lookOf, socket, titleOf, unitOf, word, type Look, type Piece } from './gear.ts';

export type Some = [string, Block][];
/** How many channels fit into one Audio In, and into a mixer. */
export const MOST_INPUTS = 16;
const MOST_STRIPS = 32;

const isNet = (c: Cable) => (c.look as { net?: boolean } | null | undefined)?.net === true;
/** The channel of a mixer that this cable from an Audio In ends at. */
function strip(m: Mirror, c: Cable): { source: string; mixer: string; strip: string } | null {
  if (!('port' in c.from) || !('port' in c.to)) return null;
  const at = c.to.port.match(/^strip\.([^/]+)\/in$/)?.[1];
  if (!at || m.patch.blocks[c.from.block]?.kind !== 'app-in' || m.patch.blocks[c.to.block]?.kind !== 'mixer') return null;
  return { source: c.from.block, mixer: c.to.block, strip: at };
}
/** The network cable that this one is a part of: its name, and its jacks. */
export function trunkOf(m: Mirror, c: Cable): { id: string; from: string; to: string } | null {
  const at = isNet(c) ? strip(m, c) : null;
  if (!at) return null;
  const unit = unitOf(at.source, m.patch.blocks[at.source]!);
  return { id: `net ${unit} ${at.mixer}`, from: `${unit}:net`, to: `${at.mixer}:net` };
}
/** The cables in the core that are drawn as this one. */
export function strands(m: Mirror, id: string): string[] {
  if (m.patch.cables[id]) return [id];
  return Object.entries(m.patch.cables).flatMap(([k, c]) => (trunkOf(m, c)?.id === id ? [k] : []));
}
/** The channels of an Audio In, from top to bottom. */
export function channelsIn(m: Mirror, unit: string): Some {
  const row = (b: Block) => lookOf(b).row ?? 0;
  return Object.entries(m.patch.blocks)
    .filter(([id, b]) => b.kind === 'app-in' && unitOf(id, b) === unit)
    .sort((a, b) => row(a[1]) - row(b[1]) || (a[0] < b[0] ? -1 : 1));
}
/** The mixers that the network cable of these channels goes to. A single channel has none yet, and any cable counts. */
function mixersOf(m: Mirror, all: Some): string[] {
  const own = new Set(all.map(([id]) => id));
  const found = Object.values(m.patch.cables).flatMap((c) => {
    const at = strip(m, c);
    return at && own.has(at.source) && (isNet(c) || all.length === 1) ? [at.mixer] : [];
  });
  return [...new Set(found)];
}

/** Takes these channels to a mixer over the network. One that is there already keeps its channel strip. The others get
    the one they had before, the one of their name, a free one, or a new one. `gone` are cables that are pulled at the same time. Null when the
    mixer has no room for them. */
export function carry(m: Mirror, sources: Some, mixer: string, gone: ReadonlySet<string> = new Set()): { edits: Edit[]; then: Block } | null {
  const b = m.patch.blocks[mixer]!;
  const strips = [...(b.strips ?? [])];
  const edits: Edit[] = [];
  const cables = Object.entries(m.patch.cables).filter(([id]) => !gone.has(id));
  const taken = new Set(cables.flatMap(([, { to }]) => ('port' in to && to.block === mixer ? [to.port] : [])));
  const inlet = (id: string) => `strip.${id}/in`;
  // A strip that one of the others is about to come back to is not free.
  const kept = new Set(sources.map(([, q]) => lookOf(q).was?.[mixer]));
  for (const [id, block] of sources) {
    const own = cables.filter(([, c]) => {
      const at = strip(m, c);
      return at?.source === id && at.mixer === mixer;
    });
    // The same cable again, so nothing changes in the sound.
    for (const [cable, c] of own) if (!isNet(c)) edits.push({ edit: 'removeCable', id: cable }, { edit: 'addCable', id: cable, cable: { ...c, look: { ...(c.look as object | undefined), net: true } } });
    if (own.length) continue;
    const free = strips.filter((s) => !taken.has(inlet(s.id)));
    const before = lookOf(block).was?.[mixer];
    let to = free.find((s) => s.id === before) ?? free.find((s) => s.name === block.name) ?? free.find((s) => !s.name && !kept.has(s.id));
    if (!to) {
      if (strips.length >= MOST_STRIPS) return null;
      to = { id: newId('s'), name: '' };
      edits.push({ edit: 'addStrip', id: mixer, strip: to, index: strips.length });
      strips.push(to);
    }
    taken.add(inlet(to.id));
    edits.push({ edit: 'addCable', id: newId('c'), cable: { from: { block: id, port: 'out' }, to: { block: mixer, port: inlet(to.id) }, look: { net: true } } });
  }
  return { edits, then: { ...b, strips } };
}

/** Pulls cables. A channel that was in a mixer over the network remembers its strip, for when it is plugged in again. */
export function pull(m: Mirror, cables: string[]): Edit[] {
  const was = new Map<string, Record<string, string>>();
  for (const id of cables) {
    const c = m.patch.cables[id];
    const at = c && isNet(c) ? strip(m, c) : null;
    if (at) was.set(at.source, { ...was.get(at.source), [at.mixer]: at.strip });
  }
  return [...cables.map((id): Edit => ({ edit: 'removeCable', id })), ...[...was].map(([id, now]): Edit => ({ edit: 'setLook', id, look: { ...lookOf(m.patch.blocks[id]!), was: now } }))];
}

/** One more channel, which also goes wherever the network cable goes. Null when there is no room for it. */
export function oneMore(m: Mirror, unit: string, room: Room): Edit[] | null {
  const all = channelsIn(m, unit);
  const last = all[all.length - 1]?.[1];
  if (!last || all.length >= MOST_INPUTS) return null;
  const id = newId('b');
  const { was: _, ...look } = lookOf(last);
  const next: Block = { kind: 'app-in', name: unused(m, 'Audio In'), at: last.at, config: { channels: 2 }, look: { ...look, unit, row: (lookOf(last).row ?? 0) + 1 }, ...(last.within ? { within: last.within } : {}) };
  const more: Some = [...all, [id, next]];
  const move = room(unit, more);
  if (move[0]?.edit === 'moveBlock') next.at = move[0].at;
  const edits: Edit[] = [{ edit: 'addBlock', id, block: next }, ...move];
  for (const mixer of mixersOf(m, all)) {
    // Several channels of which only some go there: the others stay as they are.
    const there = all.length === 1 ? more : more.filter(([k]) => k === id);
    const way = carry(m, there, mixer);
    if (!way) return null;
    edits.push(...way.edits, ...room(mixer, [[mixer, way.then]]));
  }
  return edits;
}

/** Makes one Audio In of these channels. Their cables to mixers become network cables, and the channels stand in the
    order of the first mixer. `at` is where it goes. */
export function combine(m: Mirror, all: Some, look: Look): { unit: string; blocks: Some; edits: Edit[] } {
  const place = new Map<string, number>();
  for (const c of Object.values(m.patch.cables)) {
    const at = strip(m, c);
    const n = at ? (m.patch.blocks[at.mixer]!.strips ?? []).findIndex((s) => s.id === at.strip) : -1;
    if (at && n >= 0) place.set(at.source, Math.min(n, place.get(at.source) ?? Infinity));
  }
  const nth = new Map(all.map(([id], i) => [id, i]));
  const order = [...all].sort(([a], [b]) => (place.get(a) ?? 1e6) - (place.get(b) ?? 1e6) || nth.get(a)! - nth.get(b)!);
  const unit = order[0]![0];
  const { title, style } = look;
  const blocks = order.map(([id, b], row): [string, Block] => [id, { ...b, look: { unit, row, ...(title ? { title } : {}), ...(style?.color ? { style: { color: style.color } } : {}) } }]);
  const edits = blocks.map(([id, b]): Edit => ({ edit: 'setLook', id, look: b.look }));
  for (const mixer of new Set(Object.values(m.patch.cables).flatMap((c) => strip(m, c)?.mixer ?? []))) {
    const there = blocks.filter(([id]) => Object.values(m.patch.cables).some((c) => strip(m, c)?.source === id && strip(m, c)?.mixer === mixer));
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

/** A row for each channel with its name, level and own jack, and below them the network jack for all. */
export function buildInputs(p: Piece, list: Some, m: Mirror): void {
  const [HEAD, ROW] = [60, 40];
  Object.assign(p, { form: 'rack', w: 320, h: HEAD + ROW * (list.length + 1) + 12 });
  const [first, b] = list[0]!;
  p.names.set('title', { block: first, title: true });
  p.words.push(fitted(word(p, lookOf(b).title || titleOf(b).toUpperCase(), 18, 31, 22, { font: 'heavy', align: 'left', names: 'title' }), 220, 12));
  if (list.length < MOST_INPUTS) {
    p.controls.push({ id: 'more', type: 'key', x: p.w - 32, y: 31, r: 14, length: 25, value: 0 });
    p.actions.set('more', { does: 'view', go: (room) => void m.edit(oneMore(m, p.id, room) ?? []) });
    p.words.push(word(p, '+', p.w - 32, 31, 17, { color: [1, 1, 1] }));
  }
  list.forEach(([id, q], i) => {
    const y = HEAD + ROW * i + 20;
    p.rules.push([12, y - 20, p.w - 12, y - 20]);
    p.sockets.push(socket(`${id}:out`, p.w, y, 1, 0, true));
    p.names.set(id, { block: id });
    p.words.push(fitted(word(p, q.name, 18, y, 14, { align: 'left', names: id }), 138, 10));
    p.meters.push({ id, x: 168, y: y - 7, w: 104, h: 14, upright: false });
  });
  const y = HEAD + ROW * list.length + 20;
  p.rules.push([12, y - 20, p.w - 12, y - 20]);
  p.sockets.push({ ...socket(`${p.id}:net`, p.w, y, 1, 0, true), net: true });
  p.words.push(word(p, 'All channels, one cable', 18, y, 11, { align: 'left', color: p.look.soft }), word(p, 'NET', p.w - 30, y, 11, { align: 'right' }));
}
