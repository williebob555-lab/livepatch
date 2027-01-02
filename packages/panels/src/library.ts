/* The library: every block, to be dragged or clicked onto the bench. Laid out, searched and carried as LiveBench's parts
   (packages/workspace/src/panels/parts-panel.tsx and src/search.ts). */
import { BODIES, el, fresh, isPortal, KINDS, knows, piece, PRESETS, still, type Bench, type Mirror, type Preset } from '@livepatch/bench';
import { Paint, Stage, type Mark } from '@livepatch/gear';
import { icon, tip } from './parts.ts';

/** What a block is called while it is dragged out of another window. */
export const DRAG = 'application/x-livepatch-block';
/** Pixels a section may still be away from the top and already count as the current one. */
const NEARLY_THERE = 40;
/** A colour for each group of blocks, in their order. LiveBench's, for its kinds of parts. */
const COLORS = ['#46b3a0', '#dba24e', '#8b9af0', '#e0705a', '#b48be0', '#a9bd4f', '#d97bb2', '#6fa9d0'];

interface Found {
  id: string;
  title: string;
  about: string;
  group: string;
  /** Other words to find it by. */
  also: string[];
  picture: string;
  /** A whole patch, which opens in a tab of its own. */
  preset?: Preset;
  /** One that was saved under this name. */
  saved?: string;
}

export class Library {
  readonly input = el('input', { type: 'search', placeholder: 'Find a block', ariaLabel: 'Find a block', spellcheck: false });
  private readonly list = el('div', { className: 'pn-list' });
  private readonly tabs = el('nav', { className: 'pn-tabs', ariaLabel: 'Kinds of blocks' });
  readonly element = el('div', { className: 'pn-panel pn-library' }, el('label', { className: 'pn-search' }, icon('search'), this.input), el('div', { className: 'pn-library-body' }, this.list, this.tabs));
  private readonly pictures = new Map<string, string>();
  private kinds = '';
  private tray: HTMLElement | null = null;
  private readonly stop: () => void;
  /** Ends what is being carried, if anything is. */
  private drop = () => {};

  constructor(private readonly bench: Bench) {
    bench.bay = this.element;
    this.stop = bench.on((what) => {
      if (what === 'patch') this.stock();
      else if (what === 'saved') this.show();
      else if (what === 'returning') this.offer();
    });
    this.input.oninput = () => this.show();
    this.input.onkeydown = (e) => {
      const first = this.found()[0];
      if (e.key === 'Enter' && first) this.take(first);
      if (e.key === 'Escape') {
        this.input.value = '';
        this.show();
      }
    };
    this.list.onscroll = () => this.follow();
    this.show();
  }
  close(): void {
    this.drop();
    this.stop();
    this.bench.bay = null;
  }

  /** Takes in the blocks that the core knows. */
  private stock(): void {
    const { mirror } = this.bench;
    if (!mirror?.up) return;
    const kinds = Object.keys(KINDS).filter((id) => knows(mirror, id)).join();
    if (kinds === this.kinds) return;
    this.kinds = kinds;
    photograph(mirror, kinds.split(','), this.pictures);
    this.show();
  }
  private all(): Found[] {
    const known = new Set(this.kinds.split(','));
    const blocks = Object.entries(KINDS).flatMap(([id, { title, about, group, also }]) => (known.has(id) ? [{ id, title, about, group, picture: id, also: [...also.split(' '), ...(BODIES[id] ?? []).flatMap(({ title }) => title.toLowerCase().split(' ')), group] }] : []));
    const patches = PRESETS.filter(({ preset }) => Object.values(preset.blocks).every(({ kind }) => known.has(kind)));
    return [...blocks, ...patches.map(({ id, title, about, also, shows, preset }) => ({ id: `preset ${id}`, title, about, group: 'Patches', picture: shows, also: also.split(' '), preset })), ...this.kept()];
  }
  private kept(): Found[] {
    if (!this.kinds) return [];
    return (this.bench.mirror?.saved ?? []).map(({ name, blocks, picture }) => ({ id: `saved ${name}`, title: name, about: `Saved by you, with ${blocks} block${blocks === 1 ? '' : 's'}. Opens in a tab of its own, or shows its tab when it is open.`, group: 'Patches', also: ['saved', 'workspace', 'patch'], picture: picture?.startsWith('data:image/') ? picture : '', saved: name }));
  }
  private opening = false;
  /** Puts a block on the bench, or opens a patch beside what is there. */
  private async take({ id, title, preset, saved }: Found): Promise<void> {
    if (saved !== undefined) return this.bench.openSaved(saved);
    if (!preset) return this.bench.add(id);
    if (this.opening) return;
    this.opening = true;
    try {
      await this.bench.openTab(title, preset);
    } finally {
      this.opening = false;
    }
  }
  /** What fits the words, the best first. */
  private found(): Found[] {
    const words = this.input.value.toLowerCase().split(/\s+/).filter(Boolean);
    return this.all()
      .map((block) => ({ block, score: match(words, block.title, block.also, block.about) }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ block }) => block);
  }
  private show(): void {
    const groups = [...new Set(this.all().map(({ group }) => group))];
    const color = (e: HTMLElement, group: string) => {
      e.style.setProperty('--category', COLORS[groups.indexOf(group) % COLORS.length]!);
      return e;
    };
    if (this.input.value.trim()) {
      const found = this.found();
      this.list.replaceChildren(found.length ? el('div', { className: 'pn-tiles' }, ...found.map((b) => this.tile(b))) : el('p', { className: 'pn-hint', textContent: `No block matches “${this.input.value}”. Try what it does, such as “loud” or “microphone”.` }));
    } else {
      this.list.replaceChildren(...groups.map((group) => {
        const section = el('section', {}, el('h3', { className: 'pn-section-title', textContent: group }), el('div', { className: 'pn-tiles' }, ...this.all().filter((b) => b.group === group).map((b) => this.tile(b))));
        section.dataset['group'] = group;
        return color(section, group);
      }));
      if (!groups.length) this.list.append(el('p', { className: 'pn-hint', textContent: 'The blocks appear when LivePatch’s sound is on.' }));
    }
    this.tabs.replaceChildren(...groups.map((group) => {
      const tab = el('button', { type: 'button', title: group }, el('span', { textContent: group }));
      tab.dataset['group'] = group;
      tab.onclick = () => {
        this.input.value = '';
        this.show();
        this.list.scrollBy({ top: this.top(group) });
      };
      return color(tab, group);
    }));
    this.follow();
  }
  /** Where a group starts within the scrolled content. */
  private top(group: string): number {
    const section = [...this.list.children].find((e) => (e as HTMLElement).dataset['group'] === group);
    return section ? section.getBoundingClientRect().top - this.list.getBoundingClientRect().top : 0;
  }
  private follow(): void {
    const tabs = [...this.tabs.children] as HTMLElement[];
    const passed = this.input.value.trim() ? [] : tabs.filter((tab) => this.top(tab.dataset['group']!) <= NEARLY_THERE);
    for (const tab of tabs) tab.toggleAttribute('aria-current', tab === passed[passed.length - 1]);
  }

  private tile(found: Found): HTMLElement {
    const { id, title, about } = found;
    const picture = el('img', { src: this.pictures.get(found.picture) ?? found.picture, alt: '', draggable: false });
    const tile = el('button', { type: 'button', className: 'pn-tile' }, picture, el('span', { textContent: title }));
    tile.dataset['kind'] = id;
    tip(tile, title, about);
    if (found.saved !== undefined) tile.classList.add('pn-kept');
    if (found.preset || found.saved !== undefined) {
      tile.onclick = () => void this.take(found);
      return tile;
    }
    tile.onpointerdown = (e) => {
      if (e.button !== 0) return;
      // In a window of its own, the system carries it to the bench.
      tile.draggable = tile.ownerDocument !== document;
      if (tile.draggable) return;
      tile.releasePointerCapture(e.pointerId);
      this.carry(id, e);
    };
    tile.ondragstart = (e) => {
      if (tile.ownerDocument === document) return e.preventDefault();
      e.dataTransfer?.setData(DRAG, id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer?.setDragImage(picture, picture.width / 2, picture.height / 2);
      inHand = id;
    };
    tile.ondragend = () => {
      inHand = null;
      this.bench.carry(id, null);
    };
    tile.onkeydown = (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      this.bench.add(id);
    };
    return tile;
  }
  /** Press, drag and let go. Or click it, move and click again. Back in the library, or with Escape, it is put back. */
  private carry(id: string, down: PointerEvent): void {
    this.drop();
    const gone = new AbortController();
    const options = { signal: gone.signal, capture: true };
    const ghost = el('img', { className: 'pn-carried', src: this.pictures.get(id) ?? '', alt: '', hidden: true });
    document.body.append(ghost);
    let moved = false;
    let wasOut = false;
    this.drop = () => {
      gone.abort();
      ghost.remove();
      this.bench.carry(id, null);
      this.drop = () => {};
    };
    const over = (e: MouseEvent) => document.elementFromPoint(e.clientX, e.clientY);
    const onBench = (e: MouseEvent) => !!over(e)?.closest('.lp-bench');
    const move = (e: PointerEvent) => {
      if (!moved && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
      moved = true;
      if (!this.element.contains(over(e))) wasOut = true;
      const at = onBench(e);
      ghost.hidden = at;
      Object.assign(ghost.style, { left: `${e.clientX}px`, top: `${e.clientY}px` });
      this.bench.carry(id, at ? { x: e.clientX, y: e.clientY } : null);
    };
    const put = (e: MouseEvent) => {
      const at = onBench(e) ? { x: e.clientX, y: e.clientY } : null;
      if (at) this.bench.add(id, at);
      if (at) {
        // The bench keeps showing it until it is really there.
        gone.abort();
        ghost.remove();
        this.drop = () => {};
      } else this.drop();
    };
    document.addEventListener('pointermove', move, options);
    document.addEventListener('pointerup', (e) => {
      if (moved && (wasOut || onBench(e))) put(e);
    }, options);
    document.addEventListener('pointerdown', (e) => {
      if (e === down) return;
      if (!onBench(e)) return this.drop();
      e.preventDefault();
      e.stopPropagation();
      if (e.button) this.drop();
      else put(e);
    }, options);
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      this.drop();
    }, options);
    document.addEventListener('pointercancel', () => this.drop(), options);
  }
  /** Covers the list while something from the bench is held over it. */
  private offer(): void {
    this.tray?.remove();
    this.tray = null;
    const { returning, mirror } = this.bench;
    if (!returning) return;
    const name = returning.blocks.length !== 1 ? KINDS[returning.kind]!.title : mirror?.patch.blocks[returning.blocks[0]!]?.name;
    this.tray = el('div', { className: 'pn-return', role: 'status' }, el('img', { src: this.pictures.get(returning.kind) ?? '', alt: '', width: 76 }), icon('trash'), el('p', { textContent: `Let go to remove ${name}` }), el('small', { textContent: 'Undo brings it back.' }));
    this.element.append(this.tray);
  }
}

let inHand: string | null = null;
/** Lets the bench take blocks that are dragged out of a library in a window of its own. */
export function takeDrops(host: HTMLElement, bench: Bench): void {
  host.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (inHand) bench.carry(inHand, { x: e.clientX, y: e.clientY });
  });
  host.addEventListener('dragleave', (e) => {
    if (inHand && !host.contains(e.relatedTarget as Node | null)) bench.carry(inHand, null);
  });
  host.addEventListener('drop', (e) => {
    const kind = e.dataTransfer?.getData(DRAG);
    if (!kind || !KINDS[kind]) return;
    e.preventDefault();
    inHand = null;
    window.focus();
    bench.add(kind, { x: e.clientX, y: e.clientY });
  });
}

/** Every word has to match somewhere. The start of the name counts most. */
function match(words: string[], name: string, also: string[], text: string): number {
  const title = name.toLowerCase();
  const extra = also.map((word) => word.toLowerCase());
  let total = 1;
  for (const word of words) {
    if (title.startsWith(word)) total += 10;
    else if (title.includes(word)) total += 6;
    else if (extra.some((other) => other.startsWith(word))) total += 5;
    else if (extra.some((other) => other.includes(word))) total += 3;
    else if (text.toLowerCase().includes(word)) total += 1;
    else return 0;
  }
  return total;
}

/** Takes a picture of every block with the lamp and the camera of the bench, and cuts it out of the mat. */
function photograph(mirror: Mirror, kinds: string[], into: Map<string, string>): void {
  const canvas = document.createElement('canvas');
  const stage = new Stage(canvas);
  const paint = new Paint(stage.gl);
  const [W, H, RATIO, EDGE] = [152, 144, 2, 6];
  for (const kind of kinds) {
    const p = piece(mirror, kind, [[kind, { ...fresh(mirror, kind, kind), name: KINDS[kind]!.title }]]);
    // The jack of a portal stands outside of its ring, so it is left out of the picture.
    if (isPortal(kind)) for (const s of p.sockets) s.x += s.dx * 1000;
    const scale = Math.min((W - 2 * EDGE) / p.w, (H - 2 * EDGE) / p.h);
    const view = { x: p.w / 2 - W / 2 / scale, y: p.h / 2 - H / 2 / scale, scale };
    stage.gear([p]);
    paint.marks('screens', p.drawn ?? []);
    const screen = still(p, true);
    paint.shows(screen.shows);
    paint.marks('levels', [...p.meters.map((m): Mark => ({ kind: 'bar', x: m.x, y: m.y, w: m.w, h: m.h, r: 1, color: [0.16, 0.19, 0.21] })), ...screen.marks]);
    paint.words([...p.words, ...screen.words].map((t) => ({ ...t, px: t.size * scale })), RATIO);
    stage.draw(view, W, H, RATIO);
    paint.draw(view, canvas.width, canvas.height, RATIO);
    const cut = document.createElement('canvas');
    const k = scale * RATIO;
    // Only the block itself, so that every picture is as large as it can be.
    Object.assign(cut, { width: Math.ceil(p.w * k), height: Math.ceil(p.h * k) });
    const pen = cut.getContext('2d')!;
    pen.beginPath();
    if (p.outline) for (const [x, y] of p.outline) pen.lineTo(x * k, y * k);
    else if (isPortal(kind)) pen.arc((p.w / 2) * k, (p.h / 2) * k, (p.w / 2) * k - 1, 0, 2 * Math.PI);
    else pen.roundRect(0, 0, p.w * k, p.h * k, (p.pack ? 14 : 6) * k);
    pen.clip();
    pen.drawImage(canvas, view.x * k, view.y * k);
    into.set(kind, cut.toDataURL('image/webp', 0.92));
  }
  stage.close();
}
