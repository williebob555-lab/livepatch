/* A block that is let go on a cable goes into it: the cable ends at the block, and a second one leads from there to where the
   first one went. */
import type { Block, Cable, Edit, Signal } from '@livepatch/protocol';
import { type Mirror, newId } from './core.ts';
import type { Piece } from './gear.ts';
import type { Taps } from './share.ts';
import { isPortal, portalsOf, signalOf } from './unit.ts';

/** The jacks that a signal goes through a block by, as `block:port`. */
export interface Through {
  in: string;
  out: string;
  signal: Signal;
}
/** What a signal goes in at. A reset or a pitch is no such thing: what is behind it would not get the signal any more. */
const MAIN = /^(in\d*|a|b|gate)$/;
/** Where it comes out again. */
const MAIN_OUT = ['out', 'sum'];

/** The ways through a block, from each jack that a signal goes in at. */
function waysOf(m: Mirror, id: string, b: Block): Through[] {
  const ways: { in?: string | undefined; out?: string | undefined; signal: Signal }[] = [];
  const ports = m.kind(b.kind)?.ports ?? [];
  const out = ports.find((q) => q.direction === 'out' && MAIN_OUT.includes(q.id));
  // What adds up several has a way from each of them.
  for (const q of ports) if (out && q.direction === 'in' && MAIN.test(q.id) && q.signal === out.signal) ways.push({ in: q.id, out: out.id, signal: q.signal });
  // MIDI has one way through: what comes in, and what the block makes of it.
  const midi = (direction: 'in' | 'out') => ports.find((q) => q.signal === 'midi' && q.direction === direction)?.id;
  ways.push({ in: midi('in'), out: midi('out'), signal: 'midi' });
  // The jacks of a custom block are the portals in it.
  const portals = portalsOf(m, id).sort(([a], [c]) => (a < c ? -1 : 1));
  for (const signal of ['audio', 'cv'] as const) {
    const [into, from] = (['group-in', 'group-out'] as const).map((kind) => portals.find(([, q]) => q.kind === kind && signalOf(q) === signal)?.[0]);
    ways.push({ in: into, out: from, signal });
  }
  return isPortal(b.kind) ? [] : ways.flatMap((w) => (w.in && w.out ? [{ in: `${id}:${w.in}`, out: `${id}:${w.out}`, signal: w.signal }] : []));
}
const nameOf = (s: Cable['from'] | Cable['to']) => ('port' in s ? `${s.block}:${s.port}` : null);
/** The way through a block, if it has one and nothing uses it yet. */
export function throughOf(m: Mirror, id: string, b: Block): Through | null {
  const used = new Set(Object.values(m.patch.cables).flatMap((c) => [nameOf(c.from), nameOf(c.to)]));
  return waysOf(m, id, b).find((w) => !used.has(w.in) && !used.has(w.out)) ?? null;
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
type Look = { taps?: Taps } & Record<string, unknown>;
const lookOf = (c: Cable) => (c.look ?? {}) as Look;
const looks = (look: Look) => (Object.keys(look).length ? { look } : {});
/** Puts a block into a cable. How far CV moves a control, and its limits, stay at the end where the control is. */
export function insert(m: Mirror, id: string, way: Through): Edit[] {
  const c = m.patch.cables[id];
  if (!c) return [];
  const jack = (name: string) => ({ block: name.slice(0, name.indexOf(':')), port: name.slice(name.indexOf(':') + 1) });
  // Each half still hangs on what its own end hung on.
  const half = (side: 'from' | 'to') => {
    const { taps, ...look } = lookOf(c);
    return looks({ ...look, ...(taps?.[side] ? { taps: { [side]: taps[side] } } : {}) });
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

/** Takes blocks out of the cables that lead through them. With `join` what came in goes on to where it went. A cable between
    two of the blocks stays, and so does what moves their knobs. A block that nothing goes through, such as an oscillator,
    can only be unplugged, from everything. `joined` are the cables that close the gap. */
export function extract(m: Mirror, ids: string[], join: boolean): { edits: Edit[]; joined: string[] } {
  const inside = new Set(ids);
  const cables = Object.entries(m.patch.cables).filter(([, c]) => !c.wireless && !(c.look as { net?: boolean } | undefined)?.net);
  const out = (s: Cable['from'] | Cable['to']) => 'block' in s && !inside.has(s.block);
  const ways = ids.flatMap((id) => (m.patch.blocks[id] ? waysOf(m, id, m.patch.blocks[id]) : []));
  const into = cables.filter(([, c]) => out(c.from) && ways.some((w) => w.in === nameOf(c.to)));
  const away = cables.filter(([, c]) => out(c.to) && ways.some((w) => w.out === nameOf(c.from)));
  if (!join) {
    const loose = ways.length ? [...into, ...away] : cables.filter(([, c]) => out(c.from) !== out(c.to));
    return { edits: loose.map(([id]) => ({ edit: 'removeCable', id })), joined: [] };
  }
  /** The cables from outside whose signal comes out at this jack. */
  const before = (jack: string | null, seen: ReadonlySet<string>): [string, Cable][] => {
    if (!jack || seen.has(jack)) return [];
    const ins = ways.filter((w) => w.out === jack).map((w) => w.in);
    return cables.filter(([, c]) => ins.includes(nameOf(c.to) ?? '')).flatMap((q) => (out(q[1].from) ? [q] : before(nameOf(q[1].from), new Set([...seen, jack]))));
  };
  const gone = new Set<string>();
  const there = new Set(cables.map(([, c]) => JSON.stringify([c.from, c.to])));
  const added: Edit[] = [];
  const joined: string[] = [];
  for (const [last, c] of away) {
    const { look: _, ...rest } = c;
    for (const [first, b] of new Map(before(nameOf(c.from), new Set()))) {
      const ends = JSON.stringify([b.from, c.to]);
      // The first one keeps its name, so what branches off it stays where it is.
      const id = gone.has(first) ? newId('c') : first;
      gone.add(first).add(last);
      if (there.has(ends)) continue;
      there.add(ends);
      const { taps, ...look } = lookOf(b);
      const both = { ...(taps?.from ? { from: taps.from } : {}), ...(lookOf(c).taps?.to ? { to: lookOf(c).taps!.to } : {}) };
      added.push({ edit: 'addCable', id, cable: { ...rest, from: b.from, ...looks({ ...look, ...(Object.keys(both).length ? { taps: both } : {}) }) } });
      joined.push(id);
    }
  }
  return { edits: [...[...gone].map((id): Edit => ({ edit: 'removeCable', id })), ...added], joined };
}
