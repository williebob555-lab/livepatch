/* Several workspaces in one patch. All of them play at the same time, and the bench shows one. To the core a workspace is
   a `group` without jacks, so nothing about the sound has to know of it. Only its `look` says that it is no custom
   block. The first workspace is the level that was always there and has no block, so older patches open in it. */
import type { Binding, Block, Cable, Edit, Jack, Target } from '@livepatch/protocol';
import { el } from './chrome.ts';
import { newId, type Mirror } from './core.ts';
import { isApp } from './inputs.ts';
import { isUnit, retied } from './unit.ts';
import { channelsOnAir, modules } from './wireless.ts';

type Patched = Pick<Mirror, 'patch'>;
/** `first` is no workspace, but the sign that holds the name of the first one. */
type Role = 'workspace' | 'first';
const roleOf = (b: Block | undefined): Role | undefined => (b?.kind === 'group' ? (b.look as { workspace?: Role } | null | undefined)?.workspace : undefined);
export const USUAL = 'Main';

/** It is not gear, and lies on no bench. */
export const isPlace = (b: Block | undefined) => !!roleOf(b);
export interface Workspace {
  /** The level it is, which is null for the first. */
  id: string | null;
  name: string;
}
const signOf = (m: Patched) => Object.entries(m.patch.blocks).find(([, b]) => roleOf(b) === 'first');
/** All of them, in their order. */
export function workspaces(m: Patched): Workspace[] {
  const others = Object.entries(m.patch.blocks).filter(([, b]) => roleOf(b) === 'workspace').sort(([p, a], [q, b]) => a.at.x - b.at.x || (p < q ? -1 : 1));
  return [{ id: null, name: signOf(m)?.[1].name || USUAL }, ...others.map(([id, b]) => ({ id, name: b.name }))];
}
/** The workspace that a level is in. */
export function workspaceOf(m: Patched, level: string | null): string | null {
  let id = level;
  while (id && !isPlace(m.patch.blocks[id])) id = m.patch.blocks[id]?.within ?? null;
  return id;
}
/** The custom block whose inside a level is. None on the bench of a workspace. */
export const unitAt = (m: Patched, level: string | null): string | null => (level && !isPlace(m.patch.blocks[level]) ? level : null);
export const contents = (m: Patched, id: string | null) => Object.entries(m.patch.blocks).filter(([q, b]) => q !== id && !isPlace(b) && workspaceOf(m, q) === id);

export function freshWorkspace(m: Patched, wanted?: string): { id: string; edit: Edit } {
  const all = workspaces(m);
  const names = new Set(all.map((w) => w.name));
  let n = all.length + 1;
  while (names.has(`Workspace ${n}`)) n++;
  let name = wanted ?? `Workspace ${n}`;
  for (let k = 2; names.has(name); k++) name = `${wanted} ${k}`;
  const last = Math.max(0, ...all.map((w) => (w.id ? m.patch.blocks[w.id]!.at.x : 0)));
  const id = newId('b');
  return { id, edit: { edit: 'addBlock', id, block: { kind: 'group', name, at: { x: last + 1, y: 0 }, look: { workspace: 'workspace' } } } };
}
/** A patch to open beside the others. Its ids only have to differ from each other. */
export interface Preset {
  blocks: Record<string, Block>;
  cables: Record<string, Cable>;
  bindings?: Record<string, Binding>;
}
/** A workspace alone, as a patch of its own. What it is connected to elsewhere by wireless modules finds it again by the channel. */
export function packed(m: Patched, id: string | null): Required<Preset> {
  const blocks = Object.fromEntries(contents(m, id).map(([q, b]) => [q, structuredClone(b)]));
  const home = <T extends object>(o: T): T => {
    if (id && 'within' in o && o.within === id) delete o.within;
    return o;
  };
  const cables: Record<string, Cable> = {};
  for (const [q, c] of Object.entries(m.patch.cables)) if (liesIn(c, blocks, id)) cables[q] = { ...structuredClone(c), from: home(structuredClone(c.from)), to: home(structuredClone(c.to)) };
  for (const b of Object.values(blocks)) home(b);
  const bindings = Object.fromEntries(Object.entries(m.patch.bindings ?? {}).filter(([, b]) => blocks[b.block]).map(([q, b]) => [q, structuredClone(b)]));
  return { blocks, cables, bindings };
}
/** One that hangs on no block lies somewhere by itself. */
function liesIn({ from, to }: Cable, blocks: Record<string, Block>, id: string | null): boolean {
  const on = [from, to].flatMap((end) => ('block' in end ? [end.block] : []));
  const level = ('within' in from ? from.within : undefined) ?? ('within' in to ? to.within : undefined) ?? null;
  return on.length ? on.every((q) => blocks[q]) : level === id || !!(level && blocks[level]);
}
/** The edits that put `preset` in place of everything that is in a workspace. */
export function replaceWith(m: Patched, preset: Preset, id: string | null): Edit[] {
  const { blocks, cables } = m.patch;
  const gone = new Set(contents(m, id).map(([q]) => q));
  const own = Object.fromEntries([...gone].map((q) => [q, blocks[q]!]));
  // A block takes its cables along, and a custom block what is in it.
  const loose = Object.entries(cables).filter(([, c]) => !('block' in c.from) && !('block' in c.to) && liesIn(c, own, id)).map(([q]) => q);
  const tops = [...gone].filter((q) => !gone.has(blocks[q]!.within ?? ''));
  const left = {
    patch: {
      ...m.patch,
      blocks: Object.fromEntries(Object.entries(blocks).filter(([q]) => !gone.has(q))),
      cables: Object.fromEntries(Object.entries(cables).filter(([q, c]) => !loose.includes(q) && ![c.from, c.to].some((end) => 'block' in end && gone.has(end.block)))),
      bindings: Object.fromEntries(Object.entries(m.patch.bindings ?? {}).filter(([, b]) => !gone.has(b.block))),
    },
  };
  return [...loose.map((q): Edit => ({ edit: 'removeCable', id: q })), ...tops.map((q): Edit => ({ edit: 'removeBlock', id: q })), ...fillWith(left, preset, id)];
}
/** The edits that put a preset into a workspace. Its ids stay where they are free, so that one that is opened again is the same as before. */
export function fillWith(m: Patched, { blocks, cables, bindings = {} }: Preset, within: string | null): Edit[] {
  const ids = new Map(Object.keys(blocks).map((id) => [id, m.patch.blocks[id] ? newId('b') : id]));
  const wires = new Map(Object.entries(cables).map(([id, c]) => [id, m.patch.cables[id] ? newId(c.wireless ? 'w' : 'c') : id]));
  const inside = (was: string | undefined) => {
    const level = ids.get(was ?? '') ?? within;
    return level ? { within: level } : {};
  };
  const taken = new Set(Object.values(m.patch.blocks).map((b) => b.name));
  const edits: Edit[] = [];
  const put = (id: string) => {
    const mine = ids.get(id);
    const was = blocks[id];
    if (!mine || !was || done.has(id)) return;
    done.add(id);
    // What a block lies in has to be there before it.
    if (was.within) put(was.within);
    const { within: _, ...b } = structuredClone(was);
    // Two blocks of one name would be two devices of one name in other apps.
    if (isApp(b.kind)) for (let k = 2; taken.has(b.name); k++) b.name = `${was.name} ${k}`;
    taken.add(b.name);
    const look = (isUnit(b.kind) ? retied(b.look, ids) : b.look) as { unit?: string } | undefined;
    if (look?.unit) look.unit = ids.get(look.unit) ?? look.unit;
    edits.push({ edit: 'addBlock', id: mine, block: { ...b, ...(look ? { look } : {}), ...inside(was.within) } });
  };
  const done = new Set<string>();
  for (const id of Object.keys(blocks)) put(id);
  // A jack of a custom block is named by the portal inside. Others keep their name, also when a block here has the same id.
  const moved = <E extends Cable['from'] | Cable['to']>(end: E): E =>
    'block' in end ? { ...end, block: ids.get(end.block) ?? end.block, ...('port' in end && isUnit(blocks[end.block]?.kind ?? '') ? { port: ids.get(end.port) ?? end.port } : {}) } : { loose: end.loose, ...inside(end.within) } as E;
  for (const [id, was] of Object.entries(cables)) {
    const c = structuredClone(was);
    const { taps } = (c.look ?? {}) as { taps?: Record<string, { of: string } | undefined> };
    for (const tap of Object.values(taps ?? {})) if (tap) tap.of = wires.get(tap.of) ?? tap.of;
    edits.push({ edit: 'addCable', id: wires.get(id)!, cable: { ...c, from: moved(c.from), to: moved(c.to) } });
  }
  for (const [id, b] of Object.entries(bindings)) edits.push({ edit: 'addBinding', id: m.patch.bindings?.[id] ? newId('k') : id, binding: { ...structuredClone(b), block: ids.get(b.block) ?? b.block } });
  return edits;
}
export function renameWorkspace(m: Patched, id: string | null, name: string): Edit[] {
  if (id) return name ? [{ edit: 'renameBlock', id, name }] : [];
  const sign = signOf(m);
  if (!name || name === USUAL) return sign ? [{ edit: 'removeBlock', id: sign[0] }] : [];
  if (sign) return [{ edit: 'renameBlock', id: sign[0], name }];
  return [{ edit: 'addBlock', id: newId('b'), block: { kind: 'group', name, at: { x: 0, y: 0 }, look: { workspace: 'first' } } }];
}

/** The workspaces where these edits changed something, said from the patch after them or the one before. */
export function touched(edits: Edit[], patches: Mirror['patch'][]): Set<string | null> {
  const found = new Set<string | null>();
  for (const edit of edits) {
    for (const patch of patches) {
      const m = { patch };
      const cable = patch.cables[edit.id];
      const ends = cable ? [cable.from, cable.to].flatMap((e) => ('block' in e ? [e.block] : 'within' in e && e.within ? [e.within] : [])) : [edit.id];
      const those = ends.filter((id) => patch.blocks[id] && roleOf(patch.blocks[id]) !== 'first');
      for (const id of those) found.add(workspaceOf(m, id));
      if (those.length) break;
    }
  }
  // One that is gone can't be shown.
  for (const id of found) if (id && !patches[0]!.blocks[id]) found.delete(id);
  return found;
}

/** Puts a workspace at another place, where 1 is right behind the first. */
export function placeWorkspace(m: Patched, id: string, place: number): Edit[] {
  const others = workspaces(m).flatMap((w) => (w.id ? [w.id] : []));
  const order = others.filter((q) => q !== id);
  order.splice(place - 1, 0, id);
  if (order.every((q, i) => q === others[i])) return [];
  return order.map((q, i) => ({ edit: 'moveBlock', id: q, at: { x: i + 1, y: 0 } }));
}
const nameOf = (end: Jack | Target) => ('port' in end ? `${end.block}:${end.port}` : 'param' in end ? `${end.block}:=${end.param}` : '');
/** Takes blocks along to another level, with the cables between them. A cable to something that stays becomes a pair of
    wireless modules, so it sounds as before. `cut` counts those that can't: MIDI, and what no free channel is left for. */
export function carryOver(m: Mirror, ids: Set<string>, to: string | null, at: (id: string) => { x: number; y: number }): { edits: Edit[]; cut: number; sent: number } {
  const { blocks, cables } = m.patch;
  /** With what is inside of them. */
  const going = (id: string | undefined) => {
    for (let q = id; q; q = blocks[q]?.within) if (ids.has(q)) return true;
    return false;
  };
  const edits: Edit[] = [];
  const split: [string, Cable][] = [];
  for (const [id, c] of Object.entries(cables)) {
    if (c.wireless || !('block' in c.from) || !('block' in c.to)) continue;
    // CV reaches a parameter on any level, but a cable that is seen on neither could not be pulled.
    if (going(c.from.block) !== going(c.to.block)) split.push([id, c]);
  }
  const into = new Map<string, Set<string>>();
  const out = new Map<string, Set<string>>();
  for (const [, c] of split) {
    const [a, b] = [nameOf(c.from), nameOf(c.to)];
    into.set(b, (into.get(b) ?? new Set()).add(a));
    out.set(a, (out.get(a) ?? new Set()).add(b));
  }
  const air = modules(m).flatMap((q) => (q.plug ? [{ channel: q.channel, jack: nameOf(q.plug.jack), way: q.plug.way }] : []));
  const used = new Set(modules(m).map((q) => q.channel));
  const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((q) => b.has(q));
  const isMidi = (c: Cable) => {
    const kind = 'port' in c.from && blocks[c.from.block];
    if (!kind) return false;
    const port = (c.from as Jack).port;
    const inner = kind.kind === 'group' ? blocks[port]?.kind : undefined;
    return inner ? inner.includes('midi') : m.kind(kind.kind)?.ports.find((p) => p.id === port)?.signal === 'midi';
  };
  const loose = { loose: { x: 0, y: 0 } };
  let [cut, sent] = [0, 0];
  for (const [id, c] of split) {
    edits.push({ edit: 'removeCable', id });
    const [a, b] = [nameOf(c.from), nameOf(c.to)];
    const sources = into.get(b)!;
    // All on one channel hear all that send there. So whatever shares an input has to go to the same inputs everywhere.
    const fits = [...sources].every((q) => same(out.get(q)!, out.get(a)!));
    const sends = air.find((q) => q.jack === a && q.way === 'sends')?.channel;
    const gets = air.find((q) => q.jack === b && q.way === 'gets')?.channel;
    const mates = air.find((q) => q.way === 'sends' && sources.has(q.jack))?.channel;
    const free = Array.from({ length: channelsOnAir(m) }, (_, i) => i + 1).find((q) => !used.has(q));
    const channel = sends ?? gets ?? mates ?? free;
    const others = air.some((q) => q.channel === channel && ((q.way === 'sends' && !sources.has(q.jack)) || (q.way === 'gets' && !out.get(a)!.has(q.jack) && sends === undefined)));
    if (!fits || !channel || isMidi(c) || others || (gets !== undefined && gets !== channel)) {
      cut++;
      continue;
    }
    used.add(channel);
    sent++;
    if (sends === undefined) {
      edits.push({ edit: 'addCable', id: newId('w'), cable: { from: c.from, to: loose, wireless: channel } });
      air.push({ channel, jack: a, way: 'sends' });
    }
    if (gets === undefined) {
      const { amount, lowest, highest, only } = c;
      edits.push({ edit: 'addCable', id: newId('w'), cable: { from: loose, to: c.to, wireless: channel, ...(amount !== undefined ? { amount } : {}), ...(lowest !== undefined ? { lowest } : {}), ...(highest !== undefined ? { highest } : {}), ...(only ? { only } : {}) } });
      air.push({ channel, jack: b, way: 'gets' });
    }
  }
  for (const id of ids) edits.push({ edit: 'setWithin', id, within: to }, { edit: 'moveBlock', id, at: at(id) });
  return { edits, cut, sent };
}

/** A tab for each workspace, as in a browser. A lamp in it says whether something in there makes a sound. */
export class Tabs {
  readonly element = el('nav', { className: 'lp-tabs', ariaLabel: 'Workspaces' });
  private made = '';
  private tabs = new Map<string | null, { tab: HTMLElement; lamp: HTMLElement; until: number }>();
  private all: Workspace[] = [];
  /** A name is being typed, or a tab is in the hand. Both would be lost if the tabs were drawn anew. */
  private busy = false;
  private later: (() => void) | null = null;
  constructor(private readonly hands: { go(id: string | null): void; add(): void; close(id: string): void; /** What can be done with a tab, below this place of the page. */ menu(id: string | null, x: number, y: number): void; /** The saved ones. */ saved(x: number, y: number): void; rename(id: string | null, name: string): void; /** Puts a tab at this place, where 1 is right behind the first. */ put(id: string, place: number): void }) {
    // The keys go on working on the bench after a click here.
    this.element.onmousedown = (e) => e.target instanceof HTMLInputElement || e.preventDefault();
  }

  show(all: Workspace[], now: string | null): void {
    if (this.busy) return void (this.later = () => this.show(all, now));
    const made = JSON.stringify([all, now]);
    if (made === this.made) return;
    this.made = made;
    this.all = all;
    const before = this.tabs;
    this.tabs = new Map();
    const tabs = all.map(({ id, name }, i) => {
      const old = before.get(id);
      const lamp = el('i', { className: old?.lamp.className ?? '' });
      const open = el('button', { className: 'lp-open', title: `${name}${i < 9 ? ` (Ctrl+${i + 1})` : ''}. Double-click to rename, right-click for more` }, lamp, el('span', { textContent: name }));
      open.ariaCurrent = String(id === now);
      const tab = el('div', { className: 'lp-tab' }, open);
      tab.classList.toggle('lp-now', id === now);
      // A double click ends on the tab as it was drawn by its first click.
      open.ondblclick = () => this.name(id);
      // By key. The mouse has gone there when it was pressed.
      open.onclick = (e) => e.detail || this.hands.go(id);
      if (id) {
        const close = el('button', { className: 'lp-close', textContent: '×', title: 'Close, with everything in it', ariaLabel: `Close ${name}` });
        close.onclick = () => this.hands.close(id);
        tab.append(close);
        tab.onauxclick = (e) => e.button === 1 && this.hands.close(id);
      }
      open.onpointerdown = (e) => e.button === 0 && this.press(id, e);
      tab.oncontextmenu = (e) => {
        e.preventDefault();
        if (this.busy) return;
        const r = tab.getBoundingClientRect();
        this.hands.menu(id, r.left, r.bottom);
      };
      this.tabs.set(id, { tab, lamp, until: old?.until ?? 0 });
      return tab;
    });
    const more = el('button', { className: 'lp-more', textContent: '+', title: 'New workspace (Ctrl+T)', ariaLabel: 'New workspace' });
    more.onclick = () => this.hands.add();
    const saved = el('button', { className: 'lp-more lp-saved', title: 'Saved workspaces (Ctrl+O)', ariaLabel: 'Saved workspaces' }, 'Saved');
    saved.onclick = () => {
      const r = saved.getBoundingClientRect();
      this.hands.saved(r.left, r.bottom);
    };
    this.element.replaceChildren(...tabs, more, saved);
    this.tabs.get(now)?.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  private free(): void {
    this.busy = false;
    const { later } = this;
    this.later = null;
    later?.();
  }
  /** Goes there, and takes the tab along to another place. The first stays the first. */
  private press(id: string | null, down: PointerEvent): void {
    this.hands.go(id);
    const own = id && this.tabs.get(id)?.tab;
    if (!own || this.busy) return;
    const gone = new AbortController();
    const others = this.all.flatMap((w) => (w.id && w.id !== id ? [this.tabs.get(w.id)!.tab] : []));
    const was = own.getBoundingClientRect();
    let moved = false;
    const place = (x: number) => 1 + others.filter((q) => q.getBoundingClientRect().left + q.offsetWidth / 2 < was.left + was.width / 2 + x).length;
    const on = <K extends 'pointermove' | 'pointerup' | 'pointercancel'>(name: K, f: (e: PointerEvent) => void) => window.addEventListener(name, f, { signal: gone.signal });
    on('pointermove', (e) => {
      const x = e.clientX - down.clientX;
      if (!moved && Math.abs(x) < 6) return;
      this.busy = moved = true;
      own.classList.add('lp-held');
      own.style.transform = `translateX(${x}px)`;
    });
    const end = (e: PointerEvent) => {
      gone.abort();
      if (!moved) return;
      own.classList.remove('lp-held');
      own.style.transform = '';
      if (e.type === 'pointerup') this.hands.put(id!, place(e.clientX - down.clientX));
      this.free();
    };
    on('pointerup', end);
    on('pointercancel', end);
  }
  /** Where the list of the saved ones belongs, or the menu of a tab. */
  below(id?: string | null): { x: number; y: number } {
    const r = (id === undefined ? this.element.querySelector('.lp-saved') : this.tabs.get(id)?.tab)?.getBoundingClientRect();
    return { x: r?.left ?? 0, y: r?.bottom ?? 0 };
  }
  /** Lets the name be typed in the tab. */
  name(id: string | null): void {
    const tab = this.tabs.get(id)?.tab;
    const label = tab?.querySelector('span');
    if (!tab || !label || this.busy) return;
    this.busy = true;
    const field = el('input', { value: label.textContent, maxLength: 60, ariaLabel: 'Name of the workspace', placeholder: id ? '' : USUAL, spellcheck: false });
    const open = tab.querySelector<HTMLElement>('.lp-open')!;
    open.hidden = true;
    tab.prepend(field);
    let over = false;
    const end = (keep: boolean) => {
      if (over) return;
      over = true;
      const name = field.value.trim();
      const was = label.textContent;
      field.remove();
      open.hidden = false;
      if (keep && name !== was) this.hands.rename(id, name);
      this.free();
      if (document.activeElement === document.body) this.hands.go(id);
    };
    field.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') end(true);
      else if (e.key === 'Escape') end(false);
    };
    field.onblur = () => end(true);
    field.focus();
    field.select();
  }
  /** The workspace whose tab is at this place of the page. */
  at(x: number, y: number): Workspace['id'] | undefined {
    for (const [id, { tab }] of this.tabs) {
      const r = tab.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return id;
    }
    return undefined;
  }
  /** Marks the tab that gear is held over. */
  aim(id: string | null | undefined): void {
    for (const [q, { tab }] of this.tabs) tab.classList.toggle('lp-aim', q === id);
  }
  light(m: Mirror): void {
    const loud = new Set<string | null>();
    for (const [id, c] of Object.entries(m.patch.cables)) {
      const block = 'block' in c.from ? c.from.block : 'block' in c.to ? c.to.block : null;
      if (block && m.peaks(id).some((v) => v > 0.001)) loud.add(workspaceOf(m, block));
    }
    const time = performance.now();
    for (const [id, tab] of this.tabs) {
      if (loud.has(id)) tab.until = time + 400;
      const on = time < tab.until;
      if (tab.lamp.classList.contains('lp-on') !== on) tab.lamp.classList.toggle('lp-on', on);
    }
  }
}
/** How high the row of tabs is. */
export const TABS = 36;
/* `--tabs`, `--tab` and `--tab-ink` come from what is around the bench, if there is something. */
export const TABS_STYLE = `
.lp-tabs { box-sizing: border-box; display: flex; flex: none; align-items: flex-end; height: ${TABS}px; padding: 5px 10px 0; overflow: auto hidden; scrollbar-width: none; background: var(--tabs, #07090c); color: var(--tab-ink, #b4bfcc); font: 600 13px/1.4 "LivePatch Inter", system-ui, sans-serif; user-select: none; }
.lp-bench > .lp-tabs { position: absolute; left: 0; right: 0; top: 0; z-index: 1; }
.lp-tab { position: relative; display: flex; align-items: center; flex: 0 1 200px; min-width: 76px; height: 31px; border-radius: 9px 9px 0 0; }
.lp-tab:not(.lp-now)::after { content: ''; position: absolute; right: 0; top: 8px; bottom: 8px; width: 1px; background: currentColor; opacity: .25; }
.lp-tab:has(+ .lp-now)::after { opacity: 0 !important; }
.lp-tab:not(.lp-now):hover { background: #ffffff14; }
.lp-tab.lp-now { background: var(--tab, #12161c); color: #fff; }
.lp-tab.lp-aim { background: #1f7ae0; color: #fff; }
.lp-tab.lp-held { z-index: 2; box-shadow: 0 2px 12px #0009; }
.lp-tabs button { font: inherit; color: inherit; background: none; border: 0; border-radius: 6px; cursor: pointer; }
.lp-tabs button:focus-visible { outline: 2px solid #8cc4ff; outline-offset: -3px; }
.lp-tabs .lp-open { display: flex; align-items: center; gap: 9px; flex: 1; min-width: 0; height: 100%; padding: 0 4px 0 14px; text-align: left; touch-action: none; }
.lp-tabs .lp-open:hover { background: none; }
.lp-tabs .lp-open[hidden] { display: none; }
.lp-open span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lp-tabs .lp-close { flex: none; width: 20px; height: 20px; margin-right: 8px; padding: 0; font-size: 16px; line-height: 18px; opacity: .7; }
.lp-tabs .lp-close:hover, .lp-tabs .lp-more:hover { background: #ffffff26; opacity: 1; }
.lp-tabs input { flex: 1; min-width: 0; width: 0; margin: 0 8px; padding: 2px 6px; font: inherit; color: #fff; background: #0e1217; border: 1px solid #8cc4ff; border-radius: 5px; outline: none; }
.lp-tabs i { flex: none; width: 7px; height: 7px; border-radius: 50%; background: #ffffff2b; }
.lp-tabs i.lp-on { background: #3ddc84; box-shadow: 0 0 6px #3ddc84aa; }
.lp-tabs .lp-more { flex: none; width: 28px; height: 26px; margin: 0 0 3px 6px; padding: 0; font-size: 18px; line-height: 22px; }
.lp-tabs .lp-saved { width: auto; margin-left: auto; padding: 0 10px; font-size: 13px; }
.lp-tabs .lp-saved::after { content: '▾'; margin-left: 6px; opacity: .7; }
`;
