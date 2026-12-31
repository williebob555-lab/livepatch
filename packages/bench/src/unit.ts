/* Custom blocks and their portals. The block is a `group` of the core. Its jacks are the `group-in` and `group-out`
   blocks inside it, so a jack and its portal are one thing and can't differ in name, colour or kind of signal. What it
   looks like is up to its skin (skins.ts). Nothing here may count on one of them. */
import { rgb, type Rgb } from '@livepatch/gear';
import { type Block, type Edit, type Param } from '@livepatch/protocol';
import type { Mirror } from './core.ts';
import { lookOf, type Piece } from './gear.ts';
import { skinOf, type Jack, type Place, type Say, type Signal, type Skin } from './skins.ts';

export const isUnit = (kind: string) => kind === 'group';
export const isPortal = (kind: string) => kind === 'group-in' || kind === 'group-out';

/** What the name of a jack begins with while it has no portal. */
export const DARK = '~';

/** What the unit remembers in its `look`. */
export interface Target {
  block: string;
  param: string;
}
export interface Board {
  /** Which of its sets of knobs a skin shows. */
  page?: number;
  ties?: Record<string, Target[]>;
}
interface PortalLook {
  /** The jack it was made for. A skin without that one gives it another. */
  port?: string;
  signal?: Signal;
  color?: string;
}
const boardOf = (b: Block): Board => (b.look as { board?: Board } | undefined)?.board ?? {};
const portalOf = (b: Block): PortalLook => (b.look ?? {}) as PortalLook;

export const portalsOf = (m: Mirror, unit: string) => Object.entries(m.patch.blocks).filter(([, b]) => b.within === unit && isPortal(b.kind));
export const portalColor = (b: Block): Rgb => rgb(lookOf(b).style?.color ?? portalOf(b).color ?? (b.kind === 'group-in' ? '#35d184' : '#4aa8ff'));
export const signalOf = (b: Block): Signal => portalOf(b).signal ?? 'audio';

const takes = (jack: Jack, b: Block) => jack.output === undefined || jack.output === (b.kind === 'group-out');
/** Which jack of a skin each portal gets: its own if there is one, or else the next that is free. */
export function seat(skin: Skin, portals: [string, Block][]): Map<string, Jack> {
  const at = new Map<string, Jack>();
  const left = new Set(skin.jacks);
  const list = [...portals].sort(([a], [b]) => (a < b ? -1 : 1));
  const give = (id: string, jack: Jack | undefined) => jack && left.delete(jack) && at.set(id, jack);
  for (const [id, b] of list) give(id, [...left].find((q) => q.id === portalOf(b).port && takes(q, b)));
  // The jacks for one way only go first, so that the spare ones last.
  for (const [id, b] of list) if (!at.has(id)) give(id, [...left].filter((q) => takes(q, b)).sort((p, q) => +(p.output === undefined) - +(q.output === undefined))[0]);
  return at;
}
export const seats = (m: Mirror, unit: string) => seat(skinOf(m.patch.blocks[unit]), portalsOf(m, unit));
/** Puts another skin on a block, with everything else as it is. Null when that one has too few jacks. */
export function wear(m: Mirror, unit: string, skin: Skin): Block | null {
  const b = m.patch.blocks[unit]!;
  const portals = portalsOf(m, unit);
  return seat(skin, portals).size < portals.length ? null : { ...b, look: { ...(b.look as object | undefined), skin: skin.id } };
}

/** A new portal on a free jack: on this one, or on the first that fits. None when all are taken. */
export function freshPortal(m: Mirror, unit: string, kind: string, port?: string): Block | null {
  const portals = portalsOf(m, unit);
  const block: Block = { kind, name: '', at: { x: 0, y: 0 }, within: unit, look: port ? { port } : {} };
  const id = '\uffff';
  const jack = seat(skinOf(m.patch.blocks[unit]), [...portals, [id, block]]).get(id);
  if (!jack) return null;
  const usual = jack.title || (kind === 'group-out' ? 'Out' : 'In');
  const names = new Set(portals.map(([, b]) => b.name));
  let name = usual;
  for (let n = 2; names.has(name); n++) name = `${usual} ${n}`;
  return { ...block, name, look: { port: jack.id, color: jack.color, ...(jack.signal ? { signal: jack.signal } : {}) } };
}
/** Where a portal stands inside when its jack was there first: what comes in at the left, what goes out at the right. */
export function portalPlace(m: Mirror, unit: string, kind: string): { x: number; y: number } {
  const inside = Object.values(m.patch.blocks).filter((b) => b.within === unit);
  const out = kind === 'group-out';
  const same = inside.filter((b) => b.kind === kind);
  if (same.length) return { x: same[0]!.at.x, y: Math.max(...same.map((b) => b.at.y)) + 200 };
  const others = inside.filter((b) => b.kind !== kind);
  if (!others.length) return { x: out ? 900 : 0, y: 0 };
  const xs = others.map((b) => b.at.x);
  return { x: out ? Math.max(...xs) + 560 : Math.min(...xs) - 360, y: Math.min(...others.map((b) => b.at.y)) + 60 };
}
/** A jack without a portal is called `<unit>:~<port>`. */
export function darkJack(m: Mirror, jack: string): { unit: string; port: string; kind: string } | null {
  const [unit, id] = jack.split(':');
  if (!unit || !id?.startsWith(DARK)) return null;
  const port = skinOf(m.patch.blocks[unit]).jacks.find((p) => p.id === id.slice(1));
  return port ? { unit, port: port.id, kind: port.output ? 'group-out' : 'group-in' } : null;
}
/** The portals that go when these cables are pulled: nothing else is plugged into them, inside or outside. */
export function idle(m: Pick<Mirror, 'patch'>, pulled: string[], staying: string[] = []): Edit[] {
  const gone = new Set(pulled);
  const ends = (id: string) => {
    const c = m.patch.cables[id];
    return c ? [c.from, c.to].flatMap((e) => ('port' in e ? [e] : [])) : [];
  };
  const about = new Set<string>();
  for (const id of pulled) for (const e of ends(id)) if (m.patch.blocks[e.block]?.kind === 'group') about.add(e.port);
  for (const id of staying) about.delete(id);
  for (const id of Object.keys(m.patch.cables)) {
    if (gone.has(id)) continue;
    for (const e of ends(id)) {
      about.delete(e.block);
      about.delete(e.port);
    }
  }
  return [...about].filter((id) => m.patch.blocks[id]).map((id) => ({ edit: 'removeBlock', id }));
}

// --------------------------------------------------------------- controls
/** The parameter behind a path such as `strip.a/pan`. */
export function specOf(m: Mirror, { block, param }: Target): Param | undefined {
  const b = m.patch.blocks[block];
  const kind = b && m.kind(b.kind);
  if (!b || !kind) return undefined;
  const id = param.slice(param.lastIndexOf('/') + 1);
  const strip = /^strip\.([^/]+)\//.exec(param)?.[1];
  const mix = /(?:^|\/)mix\.([^/]+)\//.exec(param)?.[1];
  if ((strip && !b.strips?.some((s) => s.id === strip)) || (mix && !b.mixes?.some((q) => q.id === mix))) return undefined;
  const list = strip ? (mix ? kind.mix?.sends : kind.strip?.params) : mix ? kind.mix?.params : kind.params;
  return list?.find((p) => p.id === id);
}
export function targetName(m: Mirror, t: Target): string {
  const b = m.patch.blocks[t.block];
  const spec = specOf(m, t);
  const strip = b?.strips?.findIndex((s) => t.param.startsWith(`strip.${s.id}/`)) ?? -1;
  const where = b && strip >= 0 ? `${b.strips![strip]!.name || `In ${strip + 1}`} ` : '';
  return `${where}${spec?.title ?? t.param}`;
}
export const pageOf = (b: Block) => Math.max(0, Math.min(skinOf(b).pages - 1, boardOf(b).page ?? 0));
/** What a control of the unit turns. Whatever is gone from the patch is left out. */
export const tiesOf = (m: Mirror, unit: string, key: string): (Target & { spec: Param })[] =>
  (boardOf(m.patch.blocks[unit]!).ties?.[key] ?? []).flatMap((t) => {
    const spec = specOf(m, t);
    return spec && inUnit(m, t.block, unit) ? [{ ...t, spec }] : [];
  });
export function inUnit(m: Mirror, block: string, unit: string): boolean {
  for (let b = m.patch.blocks[block]; b?.within; b = m.patch.blocks[b.within]) if (b.within === unit) return true;
  return false;
}
const withBoard = (m: Mirror, unit: string, change: Partial<Board>): Edit => {
  const b = m.patch.blocks[unit]!;
  return { edit: 'setLook', id: unit, look: { ...(b.look as object | undefined), board: { ...boardOf(b), ...change } } };
};
export function tie(m: Mirror, unit: string, key: string, targets: Target[]): Edit {
  const { [key]: _, ...rest } = boardOf(m.patch.blocks[unit]!).ties ?? {};
  const plain = targets.map(({ block, param }) => ({ block, param }));
  return withBoard(m, unit, { ties: plain.length ? { ...rest, [key]: plain } : rest });
}
export function turnPage(m: Mirror, unit: string, by: number): Edit {
  const b = m.patch.blocks[unit]!;
  const { pages } = skinOf(b);
  return withBoard(m, unit, { page: (pageOf(b) + by + pages) % pages });
}
/** Everything on the unit that can be tied to something, as it is now. */
export const placesOf = (b: Block): Place[] => skinOf(b).places(pageOf(b));
/** The look of a copied unit, with its ties going to the copies. */
export function retied(look: unknown, names: Map<string, string>): unknown {
  const board = (look as { board?: Board } | undefined)?.board;
  if (!board?.ties) return look;
  const ties = Object.fromEntries(Object.entries(board.ties).map(([key, list]) => [key, list.map((t) => ({ ...t, block: names.get(t.block) ?? t.block }))]));
  return { ...(look as object), board: { ...board, ties } };
}

/** Everything inside a unit that its controls could turn, by block. */
export function choices(m: Mirror, unit: string, steps: boolean): { block: string; name: string; targets: Target[] }[] {
  const all: { block: string; name: string; targets: Target[] }[] = [];
  for (const [id, b] of Object.entries(m.patch.blocks)) {
    if (b.within !== unit || isPortal(b.kind)) continue;
    const kind = m.kind(b.kind);
    let targets: Target[] = [];
    if (isUnit(b.kind)) {
      // Another unit offers what its own controls turn.
      const seen = new Set<string>();
      for (const list of Object.values(boardOf(b).ties ?? {})) {
        for (const t of list) if (!seen.has(`${t.block} ${t.param}`)) seen.add(`${t.block} ${t.param}`), targets.push(t);
      }
    } else if (kind) {
      const at = (list: Param[] | undefined, before: string) => (list ?? []).forEach((p) => targets.push({ block: id, param: before + p.id }));
      at(kind.params, '');
      for (const s of b.strips ?? []) {
        at(kind.strip?.params, `strip.${s.id}/`);
        for (const q of b.mixes ?? []) at(kind.mix?.sends, `strip.${s.id}/mix.${q.id}/`);
      }
      for (const q of b.mixes ?? []) at(kind.mix?.params, `mix.${q.id}/`);
    }
    targets = targets.filter((t) => (specOf(m, t)?.unit === 'switch') === steps && specOf(m, t));
    if (targets.length) all.push({ block: id, name: b.name, targets });
  }
  return all;
}

// ------------------------------------------------------------------ faces
export function buildUnit(p: Piece, id: string, b: Block, m: Mirror, put: Say): void {
  const skin = skinOf(b);
  p.screen = { ...skin.screen };
  skin.build(p, id, b, m, put);
}
export function buildPortal(p: Piece, id: string, b: Block, m: Mirror, put: Say): void {
  const input = b.kind === 'group-in';
  const color = portalColor(b);
  Object.assign(p, { form: 'portal', w: 120, h: 120 });
  p.look = { ...p.look, cable: color };
  p.sockets.push({ id: `${id}:${input ? 'out' : 'in'}`, x: input ? 120 : 0, y: 60, dx: input ? 1 : -1, dy: 0, output: input, color });
  p.names.set('name', { block: id });
  put(b.name, 60, -26, 19, { heavy: true, most: 200, names: 'name' });
  const jack = b.within && seats(m, b.within).get(id)?.title;
  const kind = `${signalOf(b) === 'cv' ? 'CV ' : ''}${input ? 'from' : 'to'} the outside`;
  put(jack && jack !== b.name ? `${jack} · ${kind}` : kind, 60, -9, 9, { most: 160 });
}
