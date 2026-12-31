/* A block that is let go on a cable goes into it: the cable ends at the block, and a second one leads from there to where the
   first one went. */
import type { Block, Cable, Edit, Signal } from '@livepatch/protocol';
import { type Mirror, newId } from './core.ts';
import type { Piece } from './gear.ts';
import { isPortal, portalsOf, signalOf } from './unit.ts';

/** The jacks that a signal goes through a block by, as `block:port`. */
export interface Through {
  in: string;
  out: string;
  signal: Signal;
}
/** What a signal goes in at. A reset or a pitch is no such thing: what is behind it would not get the signal any more. */
const MAIN = ['in', 'gate'];

/** The way through a block, if it has one and nothing uses it yet. */
export function throughOf(m: Mirror, id: string, b: Block): Through | null {
  const ways: { in?: string | undefined; out?: string | undefined; signal: Signal }[] = [];
  const ports = m.kind(b.kind)?.ports ?? [];
  const main = ports.find((q) => q.direction === 'in' && MAIN.includes(q.id));
  const out = main && ports.find((q) => q.direction === 'out' && q.id === 'out' && q.signal === main.signal);
  if (main && out) ways.push({ in: main.id, out: out.id, signal: main.signal });
  // The jacks of a custom block are the portals in it.
  const portals = portalsOf(m, id).sort(([a], [c]) => (a < c ? -1 : 1));
  for (const signal of ['audio', 'cv'] as const) {
    const [into, from] = (['group-in', 'group-out'] as const).map((kind) => portals.find(([, q]) => q.kind === kind && signalOf(q) === signal)?.[0]);
    ways.push({ in: into, out: from, signal });
  }
  const used = new Set(Object.values(m.patch.cables).flatMap((c) => [c.from, c.to].flatMap((s) => ('port' in s ? [`${s.block}:${s.port}`] : []))));
  for (const w of ways) {
    if (!w.in || !w.out || isPortal(b.kind)) continue;
    const way = { in: `${id}:${w.in}`, out: `${id}:${w.out}`, signal: w.signal };
    if (!used.has(way.in) && !used.has(way.out)) return way;
  }
  return null;
}
/** What goes through a cable that a block could go into. */
export function carries(m: Mirror, c: Cable | undefined): Signal | null {
  if (!c || c.wireless || !('port' in c.from) || 'loose' in c.to) return null;
  const { block, port } = c.from;
  const b = m.patch.blocks[block];
  const portal = m.patch.blocks[port];
  if (portal && isPortal(portal.kind)) return signalOf(portal);
  if (b && isPortal(b.kind)) return signalOf(b);
  return m.kind(b?.kind ?? '')?.ports.find((q) => q.id === port)?.signal ?? null;
}
/** Puts a block into a cable. How far CV moves a control, and its limits, stay at the end where the control is. */
export function insert(m: Mirror, id: string, way: Through): Edit[] {
  const c = m.patch.cables[id];
  if (!c) return [];
  const jack = (name: string) => ({ block: name.slice(0, name.indexOf(':')), port: name.slice(name.indexOf(':') + 1) });
  const { taps, ...look } = (c.look ?? {}) as { taps?: { from?: unknown; to?: unknown } };
  // Each half still hangs on what its own end hung on.
  const half = (side: 'from' | 'to') => {
    const own = { ...look, ...(taps?.[side] ? { taps: { [side]: taps[side] } } : {}) };
    return Object.keys(own).length ? { look: own } : {};
  };
  const { look: _, ...rest } = c;
  return [
    { edit: 'removeCable', id },
    { edit: 'addCable', id, cable: { from: c.from, to: jack(way.in), ...half('from') } },
    { edit: 'addCable', id: newId('c'), cable: { ...rest, from: jack(way.out), ...half('to') } },
  ];
}
/** How near to its middle a cable has to run, for a block to go into it. */
export const reachOf = (p: Piece) => Math.min(60, Math.min(p.w, p.h) * 0.35);
